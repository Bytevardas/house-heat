import { PCFSoftShadowMap, Scene, sRGBEncoding, WebGLRenderer } from 'three';
import { attachCameraControls, createCamera, type CameraState } from './camera.ts';
import { readHouse } from './house.ts';
import { createLighting, type Lighting } from './lighting.ts';

export interface View {
  setLighting: (lighting: Lighting) => void;
  zoom: (factor: number) => void;
  reset: () => void;
  dispose: () => void;
}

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
  signal.throwIfAborted();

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

  function renderCamera() {
    onCameraChange(controls.getState());
    renderer.render(scene, camera);
  }

  function fitViewport() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    resize(width, height);
    renderer.setSize(width, height, false);
    renderCamera();
  }

  const observer = new ResizeObserver(fitViewport);
  observer.observe(canvas);

  function setLighting(value: Lighting) {
    lighting.update(value);
    renderer.render(scene, camera);
  }

  function dispose() {
    observer.disconnect();
    controls.dispose();
    house.dispose();
    lighting.dispose();
    renderer.dispose();
  }

  return { setLighting, zoom: controls.zoom, reset: controls.reset, dispose };
}
