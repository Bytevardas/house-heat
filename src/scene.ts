import {
  AmbientLight,
  Color,
  ColorManagement,
  DirectionalLight,
  MathUtils,
  OrthographicCamera,
  PCFSoftShadowMap,
  Scene,
  sRGBEncoding,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { readHouse } from './house.ts';
import { equinoxSun } from './day.ts';

ColorManagement.legacyMode = false;

const nightSky = new Color(0x192641);
const twilight = new Color(0xf6d8b8);
const daylight = new Color(0xe9ede9);
const noonSun = new Color(0xfff0d7);
const daytimeAmbient = new Color(0xbfcbd9);

export function lightingAt(minutes: number) {
  const direction = equinoxSun(minutes, 38.72);
  const day = MathUtils.smoothstep(direction.up, -0.22, 0.22);
  const highSun = MathUtils.smoothstep(direction.up, 0, 0.5);
  const sky = new Color().lerpColors(nightSky, twilight, day).lerp(daylight, highSun);
  return { direction, day, highSun, sky: sky.getStyle() };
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

export interface CameraState {
  bearing: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

type Lighting = ReturnType<typeof lightingAt>;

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
  const { site, glass, water } = house;
  const ambient = new AmbientLight();
  const fill = new DirectionalLight(0xccdaff);
  fill.position.set(1, 2, -1);
  const sun = new DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {
    left: -14,
    right: 14,
    bottom: -14,
    top: 14,
    near: 1,
    far: 60,
  });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00028;
  sun.shadow.normalBias = 0.017;
  scene.add(site, ambient, sun, fill);

  const { camera, target, resize } = createCamera();
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enablePan = false;
  controls.minPolarAngle = Math.PI / 10;
  controls.maxPolarAngle = Math.PI / 2 - 0.06;
  controls.minZoom = 0.65;
  controls.maxZoom = 3;
  controls.update();
  controls.saveState();

  function renderCamera() {
    onCameraChange({
      bearing: controls.getAzimuthalAngle(),
      canZoomIn: camera.zoom < controls.maxZoom,
      canZoomOut: camera.zoom > controls.minZoom,
    });
    renderer.render(scene, camera);
  }

  function zoom(factor: number) {
    camera.zoom = MathUtils.clamp(camera.zoom * factor, controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    renderCamera();
  }

  controls.addEventListener('change', renderCamera);

  function fitViewport() {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    resize(width, height);
    renderer.setSize(width, height, false);
    renderCamera();
  }

  const observer = new ResizeObserver(fitViewport);
  observer.observe(canvas);

  function setLighting({ direction, day, highSun }: Lighting) {
    const { east, up, south } = direction;
    sun.position.set(east, up, south).multiplyScalar(30);
    sun.intensity = MathUtils.smoothstep(up, 0, 0.32);
    sun.visible = up > 0;
    sun.color.set(0xff9a54).lerp(noonSun, highSun);
    fill.intensity = 0.18 - 0.14 * day;
    ambient.color.set(0x303d65).lerp(daytimeAmbient, day);
    glass.emissive.set(0xffb358).multiplyScalar(0.85 * (1 - day));
    water.emissive.set(0x167c8c).multiplyScalar(1 - day);
    renderer.render(scene, camera);
  }

  function dispose() {
    observer.disconnect();
    controls.removeEventListener('change', renderCamera);
    controls.dispose();
    house.dispose();
    sun.dispose();
    fill.dispose();
    renderer.dispose();
  }

  return { setLighting, zoom, reset: () => controls.reset(), dispose };
}
