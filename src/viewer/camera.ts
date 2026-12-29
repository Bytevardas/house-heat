import { MathUtils, OrthographicCamera, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface CameraState {
  bearing: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

export function createCamera() {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const target = new Vector3(0, 1.9, 0);
  camera.position.set(14, 16, 23);
  camera.lookAt(target);

  function resize(width: number, height: number) {
    // Keep at least 25 × 17.4 metres in view without stretching the model.
    const scale = Math.min(width / 25, height / 17.4);
    camera.right = width / (2 * scale);
    camera.left = -camera.right;
    camera.top = height / (2 * scale);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
  }

  return { camera, target, resize };
}

export function attachCameraControls(
  canvas: HTMLCanvasElement,
  camera: OrthographicCamera,
  target: Vector3,
  onChange: () => void,
) {
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enablePan = false;
  controls.minPolarAngle = Math.PI / 10;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.minZoom = 0.65;
  controls.maxZoom = 3;
  controls.update();
  controls.saveState();
  controls.addEventListener('change', onChange);

  function getState(): CameraState {
    return {
      bearing: controls.getAzimuthalAngle(),
      canZoomIn: camera.zoom < controls.maxZoom,
      canZoomOut: camera.zoom > controls.minZoom,
    };
  }

  function zoom(factor: number) {
    camera.zoom = MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    onChange();
  }

  function dispose() {
    controls.removeEventListener('change', onChange);
    controls.dispose();
  }

  return { getState, zoom, reset: () => controls.reset(), dispose };
}
