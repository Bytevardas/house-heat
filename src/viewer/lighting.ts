import {
  AmbientLight,
  Color,
  ColorManagement,
  DirectionalLight,
  MathUtils,
  type MeshStandardMaterial,
  type Scene,
} from 'three';
import { equinoxSun } from '../day.ts';

ColorManagement.legacyMode = false;

const nightSky = new Color(0x192641);
const twilight = new Color(0xf6d8b8);
const daySky = new Color(0xe9ede9);
const noonSun = new Color(0xfff0d7);
const daytimeAmbient = new Color(0xbfcbd9);
const interiorFill = new Color(0xffe6c6);

export type Lighting = ReturnType<typeof lightingAt>;

export function lightingAt(minutes: number) {
  const direction = equinoxSun(minutes, 38.72);
  const day = MathUtils.smoothstep(direction.up, -0.22, 0.22);
  const highSun = MathUtils.smoothstep(direction.up, 0, 0.5);
  const sky = new Color().lerpColors(nightSky, twilight, day).lerp(daySky, highSun);
  return { direction, day, highSun, sky: sky.getStyle() };
}

export function createLighting(
  scene: Scene,
  glass: MeshStandardMaterial,
  water: MeshStandardMaterial,
) {
  const ambient = new AmbientLight();
  const fill = new DirectionalLight(0xccdaff);
  fill.position.set(1, 2, -1);
  fill.shadow.autoUpdate = false;
  fill.shadow.mapSize.set(1024, 1024);
  Object.assign(fill.shadow.camera, { left: -8, right: 8, bottom: -8, top: 8, far: 20 });
  fill.shadow.normalBias = 0.008;
  fill.shadow.bias = -0.0002;
  const sun = new DirectionalLight();
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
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
  scene.add(ambient, sun, fill);

  let interior = false;
  let daylight = 1;

  function updateFill() {
    ambient.color.set(0x303d65).lerp(daytimeAmbient, daylight);
    if (interior) ambient.color.lerp(interiorFill, 0.23);
    if (fill.castShadow) {
      fill.intensity = 0.16 + 0.15 * daylight;
      return;
    }
    fill.intensity = interior ? 0.22 : 0.18 - 0.14 * daylight;
  }

  function setView(inside: boolean, planHeight: number | null) {
    interior = inside;
    fill.castShadow = planHeight !== null;
    ambient.intensity = fill.castShadow ? 0.74 : 1;
    fill.color.set(fill.castShadow ? 0xfffbf3 : 0xccdaff);
    if (planHeight === null) {
      fill.position.set(inside ? -2 : 1, 2, -1);
    } else {
      // Only the plan light starts below the ceiling. The sun still sees the roof.
      fill.position.set(-0.05, 1, -0.12).normalize().multiplyScalar(15);
      fill.shadow.camera.near = 15 - planHeight;
      fill.shadow.camera.updateProjectionMatrix();
      fill.shadow.needsUpdate = true;
    }
    updateFill();
  }

  function refreshShadows() {
    sun.shadow.needsUpdate = true;
    fill.shadow.needsUpdate = true;
  }

  function update({ direction, day, highSun }: Lighting) {
    const { east, up, south } = direction;
    sun.position.set(east, up, south).multiplyScalar(30);
    sun.intensity = MathUtils.smoothstep(up, 0, 0.32);
    sun.visible = up > 0;
    sun.color.set(0xff9a54).lerp(noonSun, highSun);
    sun.shadow.needsUpdate = true;
    daylight = day;
    updateFill();
    glass.emissive.set(0xffb358).multiplyScalar(0.85 * (1 - day));
    water.emissive.set(0x167c8c).multiplyScalar(1 - day);
  }

  function dispose() {
    sun.dispose();
    fill.dispose();
  }

  return { update, setView, refreshShadows, dispose };
}
