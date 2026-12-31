import { BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, Vector2 } from 'three';
import type { FlowField } from './flowField.ts';
import { streamlines, upstreamSeconds, type Slice, type StreamPoint } from './streamlines.ts';

// The camera always sees east/right and north/up in plan. Looking east
// in section, north is left. Preserve the actual 3D centreline throughout.
function geometryFor(field: FlowField, slice: Slice) {
  const lines = streamlines(field, slice);
  const section = typeof slice === 'number';
  const positions: number[] = [],
    sides: number[] = [],
    timing: number[] = [],
    indices: number[] = [];
  const dx = (p: StreamPoint, q: StreamPoint) => (section ? p[1] - q[1] : q[0] - p[0]);
  const dy = (p: StreamPoint, q: StreamPoint) => (section ? q[2] - p[2] : q[1] - p[1]);
  for (const line of lines) {
    const phase = upstreamSeconds(field, line);
    const arc: number[] = [];
    let length = 0;
    for (const [i, p] of line.entries()) {
      const q = line[i - 1];
      if (q) length += Math.hypot(dx(q, p), dy(q, p));
      arc.push(length);
    }
    const spacing = length / Math.max(1, Math.round(length / 1.48));
    for (const [i, p] of line.entries()) {
      const before = line[i - 1] ?? p,
        after = line[i + 1] ?? p;
      const normal = new Vector2(-dy(before, after), dx(before, after)).normalize();
      const base = positions.length / 3;
      for (const side of [1, -1]) {
        positions.push(p[0], p[2], -p[1]);
        sides.push(side * normal.x, side * normal.y, side);
        timing.push(p[3] + phase, arc[i] ?? 0, spacing);
      }
      if (i) indices.push(base - 2, base - 1, base, base, base - 1, base + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('ribbon', new Float32BufferAttribute(sides, 3));
  geometry.setAttribute('travel', new Float32BufferAttribute(timing, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function createFlowLines() {
  const pixels = new Vector2();
  const scale = { value: 1 };
  const clock = { value: 0 };
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    uniforms: { pixels: { value: pixels }, scale, clock },
    vertexShader: `
      attribute vec3 ribbon;
      attribute vec3 travel;
      uniform vec2 pixels;
      varying vec4 stroke;
      void main(){
        gl_Position=projectionMatrix * modelViewMatrix * vec4(position,1.);
        gl_Position.xy+=ribbon.xy*pixels;
        stroke=vec4(ribbon.z,travel);
      }
    `,
    fragmentShader: `
      uniform float scale;
      uniform float clock;
      varying vec4 stroke;
      void main(){
        float y=abs(stroke.x)*5.5;
        float x=(mod(stroke.z,stroke.w)-0.5*stroke.w)*scale;
        float arrow=length(vec2(x-2.5,y)-vec2(-5.6,3.3)*
          clamp(dot(vec2(x-2.5,y),vec2(-5.6,3.3))/42.25,0.,1.));
        float distancePx=min(y,arrow-0.18);
        float coverage=1.-smoothstep(1.2,2.1,distancePx);
        float core=1.-smoothstep(0.35,1.12,distancePx);
        float seconds=abs(mod(stroke.y-clock+4.,8.)-4.);
        float pulse=1.-smoothstep(0.06,0.68,seconds);
        vec3 ink=mix(vec3(0.031,0.235,0.231),vec3(0.06,0.57,0.55),arrow < y ? 0. : pulse);
        gl_FragColor=vec4(mix(vec3(1.),ink,core),coverage*mix(0.58,0.94,core));
      }
    `,
  });
  const mesh = new Mesh(new BufferGeometry(), material);
  mesh.renderOrder = 0.75;
  mesh.frustumCulled = false;
  mesh.visible = false;
  let previous: Slice | undefined;
  let source: FlowField | undefined;
  let lastTime: number | null = null;

  function update(
    field: FlowField | null,
    slice: Slice | null,
    canvas: Pick<HTMLCanvasElement, 'clientWidth' | 'clientHeight'>,
    pixelsPerMetre: number,
    playing: boolean,
    now: number,
  ) {
    mesh.visible = field !== null && slice !== null;
    if (!field || slice === null) {
      lastTime = null;
      return;
    }
    if (field !== source || slice !== previous) {
      mesh.geometry.dispose();
      mesh.geometry = geometryFor(field, slice);
      previous = slice;
      source = field;
    }
    // Animation is in physical seconds, independent of solar acceleration.
    // Zoom changes line weight in metres, never the projected velocity.
    const size = Math.max(0.66, Math.min(1, pixelsPerMetre / 64));
    pixels.set((11 * size) / canvas.clientWidth, (11 * size) / canvas.clientHeight);
    scale.value = pixelsPerMetre / size;
    if (playing && lastTime !== null) clock.value = (clock.value + (now - lastTime) / 1000) % 8;
    lastTime = playing ? now : null;
  }

  return {
    mesh,
    update,
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
