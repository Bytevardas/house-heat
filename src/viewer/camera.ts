import { MathUtils, MOUSE, OrthographicCamera, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { HouseId } from '../plan.ts';
import type { HouseView } from './scene.ts';

export interface CameraState {
  bearing: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

export function createCamera(mode: HouseView = 'exterior', house: HouseId = 'courtyard') {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const target = new Vector3(0, 1.9, 0);
  camera.position.set(14, 16, 23);
  let frameWidth = 25;
  let frameHeight = 17.4;

  if (mode === 'section') {
    target.set(0, 3.9, -0.75);
    camera.position.set(-30, target.y, target.z);
    frameWidth = 9.5;
    frameHeight = 8.3;
  } else if (mode !== 'exterior') {
    target.set(-0.05, 0, -0.75);
    camera.position.set(target.x, 30, target.z);
    camera.up.set(0, 0, -1);
    frameWidth = 14;
    frameHeight = 9.5;
  }
  if (house === 'river') {
    if (mode === 'exterior') {
      target.set(0, 3.24, 0);
      camera.position.set(15, 15.3, 24);
      frameWidth = 29;
      frameHeight = 21.8;
    } else if (mode === 'section') {
      target.set(0, 3.42, 0.3);
      camera.position.set(-30, target.y, target.z);
      frameWidth = 24.5;
      frameHeight = 9;
    } else {
      target.set(0, 0, 0.35);
      camera.position.set(0, 30, target.z);
      frameWidth = 10;
      frameHeight = 15.5;
    }
  }
  camera.lookAt(target);

  function resize(width: number, height: number) {
    const scale = Math.min(width / frameWidth, height / frameHeight);
    camera.right = width / (2 * scale);
    camera.left = -camera.right;
    camera.top = height / (2 * scale);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
  }

  return { camera, target, resize };
}

export function createCameras(
  canvas: HTMLCanvasElement,
  onChange: () => void,
  house: HouseId = 'courtyard',
) {
  function setup(mode: HouseView) {
    const { camera, target, resize } = createCamera(mode, house);
    const exterior = mode === 'exterior';
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(target);
    controls.enabled = exterior;
    controls.enableRotate = exterior;
    controls.enablePan = !exterior;
    controls.minZoom = exterior ? 0.65 : 1;
    controls.maxZoom = exterior ? 3 : 6;
    if (exterior) {
      controls.minPolarAngle = Math.PI / 10;
      controls.maxPolarAngle = Math.PI / 2 - 0.06;
    } else {
      controls.minPolarAngle = controls.maxPolarAngle = Math.PI / 2;
      controls.minAzimuthAngle = controls.maxAzimuthAngle = mode === 'section' ? -Math.PI / 2 : 0;
      controls.mouseButtons.LEFT = MOUSE.PAN;
      controls.touches.ONE = TOUCH.PAN;
      controls.listenToKeyEvents(canvas);
    }
    controls.update();
    controls.saveState();

    const offset = camera.position.clone().sub(target);

    function constrainPan() {
      const focus = controls.target;
      const span = 1 - 1 / camera.zoom;
      const limit = (value: number, centre: number, radius: number) =>
        MathUtils.clamp(value, centre - radius * span, centre + radius * span);
      if (house === 'river') {
        focus.z = limit(focus.z, target.z, mode === 'section' ? 11.5 : 7.35);
        focus.y = limit(focus.y, target.y, 3.6);
        focus.x = limit(focus.x, target.x, 4.25);
        return;
      }
      focus.z = limit(focus.z, target.z, 4);
      if (mode === 'section') {
        // The south terrace has a guard but no roof.
        const top = MathUtils.clamp(4.9 - focus.z, 4.4, 6.25);
        focus.y = Math.min(top, limit(focus.y, target.y, 3.6));
        return;
      }
      // The pool occupies the south-west corner outside both plans.
      focus.x = limit(focus.x, target.x, 6.4);
      focus.z = Math.min(focus.z, Math.max(1.05, focus.x + 0.4));
    }

    function change() {
      if (!exterior) {
        constrainPan();
        camera.position.copy(controls.target).add(offset);
      }
      onChange();
    }
    controls.addEventListener('change', change);

    function zoom(factor: number) {
      camera.zoom = MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
      camera.updateProjectionMatrix();
      change();
    }

    function getState(): CameraState {
      return {
        bearing: controls.getAzimuthalAngle(),
        canZoomIn: camera.zoom < controls.maxZoom,
        canZoomOut: camera.zoom > controls.minZoom,
      };
    }

    function dispose() {
      controls.removeEventListener('change', change);
      controls.dispose();
    }

    return { camera, controls, resize, getState, zoom, dispose };
  }

  // Keep the stair aligned when switching floors.
  const plan = setup('ground');
  const cameras = {
    exterior: setup('exterior'),
    ground: plan,
    upper: plan,
    section: setup('section'),
  };
  let active = cameras.exterior;
  function select(mode: HouseView) {
    active.controls.enabled = false;
    active = cameras[mode];
    active.controls.enabled = true;
  }

  function dispose() {
    cameras.exterior.dispose();
    plan.dispose();
    cameras.section.dispose();
  }

  return {
    select,
    get camera() {
      return active.camera;
    },
    getState: () => active.getState(),
    resize: (width: number, height: number) => active.resize(width, height),
    zoom: (factor: number) => active.zoom(factor),
    reset: () => active.controls.reset(),
    resetPlan: () => plan.controls.reset(),
    dispose,
  };
}
