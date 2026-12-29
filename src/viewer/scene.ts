import { MathUtils, PCFSoftShadowMap, Scene, sRGBEncoding, WebGLRenderer } from 'three';
import { createCameras, type CameraState } from './camera.ts';
import { readHouse } from './house.ts';
import { createLighting, type Lighting } from './lighting.ts';
import { createSection } from './section.ts';
import { createStoreyDisplay } from './storeys.ts';

export type Ventilation = 'closed' | 'open';
export type HouseView = 'exterior' | 'ground' | 'upper' | 'section';

// Metres east of the plot centre. Start on the lower stair flight.
export const sectionRange = { min: -5.75, max: 5.7, initial: -1.41 };

export interface View {
  setView: (mode: HouseView, sectionX: number) => void;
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
  const options: WebGLContextAttributes = { alpha: true, antialias: true, stencil: true };
  const context = canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options);
  if (!context?.getContextAttributes()?.stencil) return null;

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
  const storeys = createStoreyDisplay(house.storeys);
  const section = createSection(house.materials);
  scene.add(house.site, section.cap, storeys.stairEdges);
  const lighting = createLighting(scene, house.glass, house.water);
  const cameras = createCameras(canvas, cameraChanged);
  let mode: HouseView = 'exterior';
  let cutX: number | null = null;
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

  function bufferFits(width: number, height: number) {
    const ratio = renderer.getPixelRatio();
    return (
      canvas.width === Math.floor(width * ratio) && canvas.height === Math.floor(height * ratio)
    );
  }

  function draw(now: number) {
    frame = null;
    // Resizing clears the canvas, so defer it until this frame.
    if (resizePending) {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      cameras.resize(width, height);
      if (!bufferFits(width, height)) renderer.setSize(width, height, false);
      resizePending = false;
    }
    if (phase !== stop) {
      const elapsed = Math.max(0, now - startedAt) / travelDurationMs;
      phase = stop === 1 ? Math.min(1, startPhase + elapsed) : Math.max(0, startPhase - elapsed);
      house.poseOpenings(MathUtils.smoothstep(phase, 0, 1));
      lighting.refreshShadows();
      if (phase !== stop) requestDraw();
    }
    section.beforeRender(renderer);
    renderer.render(scene, cameras.camera);
  }

  function setView(next: HouseView, sectionX: number) {
    if (!Number.isFinite(sectionX)) throw new RangeError('Expected a finite section position');
    const position =
      next === 'section' ? MathUtils.clamp(sectionX, sectionRange.min, sectionRange.max) : null;
    if (disposed || (next === mode && position === cutX)) return;
    if (next !== mode) {
      mode = next;
      const interior = mode !== 'exterior';
      const planHeight = mode === 'ground' ? 1.8 : mode === 'upper' ? 4.93 : null;
      renderer.localClippingEnabled = planHeight !== null;
      storeys.update(mode);
      section.setView(interior, planHeight);
      lighting.setView(interior, planHeight);
      cameras.select(mode);
      resizePending = true;
      onCameraChange(cameras.getState());
    }
    cutX = position;
    if (cutX !== null) section.move(cameras.camera, cutX);
    requestDraw();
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

  function cameraChanged() {
    if (disposed) return;
    onCameraChange(cameras.getState());
    requestDraw();
  }

  const observer = new ResizeObserver(() => {
    if (disposed || (!resizePending && bufferFits(canvas.clientWidth, canvas.clientHeight))) return;
    resizePending = true;
    requestDraw();
  });
  onCameraChange(cameras.getState());
  observer.observe(canvas);

  function setLighting(value: Lighting) {
    lighting.update(value);
    requestDraw();
  }

  function restore() {
    lighting.refreshShadows();
    requestDraw();
  }
  canvas.addEventListener('webglcontextrestored', restore);

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (frame !== null) cancelAnimationFrame(frame);
    observer.disconnect();
    canvas.removeEventListener('webglcontextrestored', restore);
    cameras.dispose();
    section.dispose();
    storeys.dispose();
    house.dispose();
    lighting.dispose();
    renderer.dispose();
  }

  return {
    setView,
    setLighting,
    setVentilation,
    zoom: cameras.zoom,
    reset: cameras.reset,
    dispose,
  };
}
