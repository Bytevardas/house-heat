import { MathUtils, PCFSoftShadowMap, Scene, sRGBEncoding, WebGLRenderer } from 'three';
import { houses, type House } from '../plan.ts';
import type { AirField } from '../simulation/solver.ts';
import { createAirMap, type AirSample } from './airMap.ts';
import { createCameras, type CameraState } from './camera.ts';
import { probeHeight, sampleFlow, type FlowField, type FlowSample } from './flowField.ts';
import { createFlowLines } from './flowLines.ts';
import { readHouse } from './house.ts';
import { createLighting, type Lighting } from './lighting.ts';
import { positionAirMarkers } from './roomAnchors.ts';
import { createSection } from './section.ts';
import { createStoreyDisplay } from './storeys.ts';

export type Ventilation = 'closed' | 'open';
export type HouseView = 'exterior' | 'ground' | 'upper' | 'section';

export interface PlanFrame {
  width: number;
  height: number;
  scale: number;
  east: number;
  north: number;
  sample: AirSample | null;
  flow: ((east: number, north: number) => FlowSample | null) | null;
  flowHeightM: number;
}

type PlanObserver = (frame: PlanFrame | null) => void;

export interface View {
  canvas: HTMLCanvasElement;
  observePlan: (listener: PlanObserver) => () => void;
  setView: (mode: HouseView, sectionX: number) => void;
  setConditions: (lighting: Lighting, field: AirField | null) => void;
  setFlow: (flow: FlowField | null, open: boolean, playing: boolean) => void;
  setVentilation: (target: Ventilation) => void;
  attachAirMarkers: (layer: HTMLElement | null) => () => void;
  zoom: (factor: number) => void;
  reset: () => void;
  resetPlan: () => void;
  afterDraw: (listener: () => void) => () => void;
  dispose: () => void;
}

const travelDurationMs = 1200;

export async function createView(
  canvas: HTMLCanvasElement,
  onCameraChange: (camera: CameraState) => void,
  signal: AbortSignal,
  design: House = houses.courtyard,
  initiallyOpen = false,
): Promise<View | null> {
  const sectionRange = design.cut;
  const response = await fetch(`/${design.id}.glb`, { signal });
  if (!response.ok) throw new Error(`Model request failed (${response.status})`);
  const house = await readHouse(await response.arrayBuffer(), design);
  if (signal.aborted) {
    house.dispose();
    signal.throwIfAborted();
  }

  // Failed or superseded downloads must not consume a context and evict
  // the working canvas before the replacement can be drawn.
  const options: WebGLContextAttributes = { alpha: true, antialias: true, stencil: true };
  const context = canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options);
  if (!context?.getContextAttributes()?.stencil) {
    house.dispose();
    return null;
  }

  const renderer = new WebGLRenderer({ canvas, context, ...options });
  renderer.outputEncoding = sRGBEncoding;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const scene = new Scene();
  const storeys = createStoreyDisplay(house.storeys);
  const section = createSection(house.materials, design.waterline);
  const airMap = createAirMap();
  const lines = createFlowLines();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  scene.add(house.site, section.cap, storeys.stairEdges, airMap.mesh, lines.mesh);
  let airflow: FlowField | null = null;
  let flowOpen = false;
  let playing = false;
  let field: AirField | null = null;
  let planFrame: PlanFrame | null = null;
  let observerPlan: PlanObserver | null = null;
  const lighting = createLighting(
    scene,
    house.glass,
    house.water,
    [...house.materials, ...storeys.planMaterials],
    design.id === 'river',
  );
  const cameras = createCameras(canvas, cameraChanged, design.id);
  let mode: HouseView = 'exterior';
  let cutX: number | null = null;
  let frame: number | null = null;
  let disposed = false;
  let afterDraw: (() => void) | null = null;
  let resizePending = true;
  let markers: HTMLElement | null = null;
  let projectionChanged = true;
  let stop = Number(initiallyOpen);
  let phase = stop;
  if (initiallyOpen) house.poseOpenings(phase);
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

  function updateMarkers() {
    if (markers && cutX !== null) {
      markers.hidden = false;
      positionAirMarkers(markers, cameras.camera, cutX, design.id);
    }
    projectionChanged = false;
  }

  function attachAirMarkers(layer: HTMLElement | null) {
    markers = layer;
    if (!resizePending && !projectionChanged) updateMarkers();
    return () => {
      markers = null;
    };
  }

  function draw(now: number) {
    frame = null;
    if (renderer.getContext().isContextLost()) return;
    // Resizing clears the canvas, so defer it until this frame.
    if (resizePending) {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      cameras.resize(width, height);
      if (!bufferFits(width, height)) renderer.setSize(width, height, false);
      resizePending = false;
      projectionChanged = true;
    }
    if (phase !== stop) {
      const elapsed = Math.max(0, now - startedAt) / travelDurationMs;
      phase = stop === 1 ? Math.min(1, startPhase + elapsed) : Math.max(0, startPhase - elapsed);
      house.poseOpenings(MathUtils.smoothstep(phase, 0, 1));
      lighting.refreshShadows();
      if (phase !== stop) requestDraw();
    }
    const camera = cameras.camera;
    const scale = (canvas.clientWidth * camera.zoom) / (camera.right - camera.left);
    // Keep an endpoint field off screen until every leaf has reached it.
    const shown = phase === stop && stop === Number(flowOpen) ? airflow : null;
    const slice = mode === 'ground' || mode === 'upper' ? mode : cutX;
    lines.update(flowOpen ? shown : null, slice, canvas, scale, playing && !reduced.matches, now);
    airMap.mesh.visible = false;
    if ((field || shown) && (mode === 'ground' || mode === 'upper')) {
      const z = probeHeight[mode];
      const open = flowOpen;
      planFrame = {
        width: canvas.clientWidth,
        height: canvas.clientHeight,
        scale,
        east: camera.position.x,
        north: -camera.position.z,
        sample: field ? airMap.update(mode, field) : null,
        flow: shown ? (east, north) => sampleFlow(shown, open, [east, north, z]) : null,
        flowHeightM: z - (mode === 'ground' ? 0.46 : 3.59),
      };
    } else {
      planFrame = null;
    }
    section.beforeRender(renderer);
    renderer.render(scene, camera);
    observerPlan?.(planFrame);
    // Use this draw's camera matrices so the labels never trail a pan or cut.
    if (projectionChanged) {
      updateMarkers();
      canvas.ariaBusy = null;
    }
    const notify = afterDraw;
    afterDraw = null;
    notify?.();
  }

  function setView(next: HouseView, sectionX: number) {
    if (next === 'upper' && !design.upper) throw new RangeError('No upper floor');
    if (!Number.isFinite(sectionX)) throw new RangeError('Expected a finite section position');
    const position =
      next === 'section' ? MathUtils.clamp(sectionX, sectionRange.min, sectionRange.max) : null;
    if (disposed || (next === mode && position === cutX)) return;
    if (next !== mode) {
      mode = next;
      const interior = mode !== 'exterior';
      const planHeight = mode === 'ground' ? design.planHeight : mode === 'upper' ? 4.93 : null;
      renderer.localClippingEnabled = planHeight !== null;
      storeys.update(mode);
      section.setView(interior, planHeight);
      lighting.setView(interior, planHeight);
      cameras.select(mode);
      resizePending = true;
      onCameraChange(cameras.getState());
    }
    projectionChanged = true;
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
    projectionChanged = true;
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

  function setConditions(value: Lighting, next: AirField | null) {
    field = next;
    lighting.update(value, field !== null);
    requestDraw();
  }

  function setFlow(next: FlowField | null, open: boolean, animate: boolean) {
    if (next && !design.airflow) throw new Error('No wind field for this house');
    airflow = next;
    flowOpen = open;
    playing = animate;
    requestDraw();
  }

  function suspend() {
    // Three skips rendering while the context is lost. No overlay can
    // reference the old projection until a new frame has been drawn.
    canvas.ariaBusy = 'true';
    resizePending = true;
    planFrame = null;
    observerPlan?.(null);
    if (markers) markers.hidden = true;
  }

  function restore() {
    lighting.refreshShadows();
    requestDraw();
  }
  reduced.addEventListener('change', requestDraw);
  canvas.addEventListener('webglcontextlost', suspend);
  canvas.addEventListener('webglcontextrestored', restore);

  function dispose() {
    if (disposed) return;
    disposed = true;
    markers = null;
    observerPlan = null;
    reduced.removeEventListener('change', requestDraw);
    lines.dispose();
    airMap.dispose();
    if (frame !== null) cancelAnimationFrame(frame);
    observer.disconnect();
    canvas.removeEventListener('webglcontextlost', suspend);
    canvas.removeEventListener('webglcontextrestored', restore);
    canvas.ariaBusy = null;
    cameras.dispose();
    section.dispose();
    storeys.dispose();
    house.dispose();
    lighting.dispose();
    renderer.dispose();
  }

  return {
    canvas,
    afterDraw(listener) {
      afterDraw = listener;
      requestDraw();
      return () => {
        afterDraw = null;
      };
    },
    observePlan(listener) {
      observerPlan = listener;
      if (!resizePending && !projectionChanged) listener(planFrame);
      return () => {
        observerPlan = null;
      };
    },
    setView,
    setConditions,
    setFlow,
    setVentilation,
    attachAirMarkers,
    zoom: cameras.zoom,
    reset: cameras.reset,
    resetPlan: cameras.resetPlan,
    dispose,
  };
}
