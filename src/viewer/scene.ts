import { MathUtils, PCFSoftShadowMap, Scene, sRGBEncoding, WebGLRenderer } from 'three';
import { attachCameraControls, createCamera, type CameraState } from './camera.ts';
import { readHouse } from './house.ts';
import { createLighting, type Lighting } from './lighting.ts';

export type Ventilation = 'closed' | 'open';

export interface View {
  setLighting: (lighting: Lighting) => void;
  setVentilation: (target: Ventilation) => void;
  zoom: (factor: number) => void;
  reset: () => void;
  dispose: () => void;
}

const travelDurationMs = 1200;

export async function createView(
  canvas: HTMLCanvasElement,
  onCameraChange: (camera: CameraState) => void,
  signal: AbortSignal,
): Promise<View | null> {
  const options: WebGLContextAttributes = { alpha: true, antialias: true };
  const context = canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options);
  if (!context) return null;

  const response = await fetch('/courtyard.glb', { signal });
  if (!response.ok) throw new Error(`Model request failed (${response.status})`);
  const house = await readHouse(await response.arrayBuffer());
  if (signal.aborted) {
    house.dispose();
    signal.throwIfAborted();
  }

  const renderer = new WebGLRenderer({ canvas, context, ...options });
  renderer.outputEncoding = sRGBEncoding;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const scene = new Scene();
  scene.add(house.site);
  const lighting = createLighting(scene, house.glass, house.water);
  const { camera, target, resize } = createCamera();
  const controls = attachCameraControls(canvas, camera, target, renderCamera);
  let frame: number | null = null;
  let disposed = false;
  let resizePending = true;
  let stop = 0;
  let phase = 0;
  let startPhase = 0;
  let startedAt = 0;

  function requestDraw() {
    if (frame === null && !disposed) frame = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    frame = null;
    // Changing the backing size clears the canvas. Do it in the same frame as the draw.
    if (resizePending) {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      resize(width, height);
      renderer.setSize(width, height, false);
      resizePending = false;
    }
    if (phase !== stop) {
      const elapsed = Math.max(0, now - startedAt) / travelDurationMs;
      phase = stop === 1 ? Math.min(1, startPhase + elapsed) : Math.max(0, startPhase - elapsed);
      house.poseOpenings(MathUtils.smoothstep(phase, 0, 1));
      if (phase !== stop) requestDraw();
    }
    renderer.render(scene, camera);
  }

  function setVentilation(value: Ventilation) {
    const next = value === 'open' ? 1 : 0;
    if (next === stop) return;
    // Reverse from the last displayed point on the same easing curve.
    stop = next;
    startPhase = phase;
    startedAt = performance.now();
    requestDraw();
  }

  function renderCamera() {
    onCameraChange(controls.getState());
    requestDraw();
  }

  const observer = new ResizeObserver(() => {
    resizePending = true;
    renderCamera();
  });
  observer.observe(canvas);

  function setLighting(value: Lighting) {
    lighting.update(value);
    requestDraw();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (frame !== null) cancelAnimationFrame(frame);
    observer.disconnect();
    controls.dispose();
    house.dispose();
    lighting.dispose();
    renderer.dispose();
  }

  return { setLighting, setVentilation, zoom: controls.zoom, reset: controls.reset, dispose };
}
