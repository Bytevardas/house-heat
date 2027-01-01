import {
  IncrementWrapStencilOp,
  KeepStencilOp,
  type Material,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  type OrthographicCamera,
  Plane,
  PlaneGeometry,
  Vector3,
  type WebGLRenderer,
} from 'three';

export function createSection(materials: ReadonlySet<Material>, waterline?: number) {
  const horizontal = new Plane(new Vector3(0, -1, 0));
  const planPlanes = [horizontal];

  const cap = new Mesh(
    new PlaneGeometry(26, 26),
    new MeshBasicMaterial({
      color: 0x263f3b,
      stencilWrite: true,
      stencilFunc: NotEqualStencilFunc,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    }),
  );
  cap.renderOrder = 1; // Cover transparent panes behind the cut.
  cap.visible = false;
  cap.frustumCulled = false;

  // The river fills the entire cut below the illustrated waterline. Keep
  // the submerged part of the site distinct from the timber section.
  const submerged = new Mesh(new PlaneGeometry(26, 1), cap.material.clone());
  submerged.material.color.set(0x397d78);
  submerged.renderOrder = 2;
  submerged.frustumCulled = false;
  const centreHeight = 4;
  if (waterline !== undefined) {
    submerged.position.y = waterline - centreHeight - 0.5;
    cap.add(submerged);
  }

  function beforeRender(renderer: WebGLRenderer) {
    if (!cap.visible) return;
    // Signed counts keep overlapping solids filled. Three caches one operation
    // for both faces, so override only backs until the cap restores KEEP.
    const gl = renderer.getContext();
    renderer.state.buffers.stencil.setOp(gl.KEEP, gl.INCR_WRAP, gl.INCR_WRAP);
    gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.DECR_WRAP, gl.DECR_WRAP);
  }

  function setView(interior: boolean, planHeight: number | null) {
    cap.visible = interior;
    submerged.visible = planHeight === null;
    const operation = interior ? IncrementWrapStencilOp : KeepStencilOp;
    for (const material of materials) {
      material.clippingPlanes = planHeight === null ? null : planPlanes;
      if (material.transparent) continue;
      material.stencilWrite = interior;
      // Occluded faces must count too, or closed shells leave false fills.
      material.stencilZPass = material.stencilZFail = operation;
    }
    if (!interior) return;
    if (planHeight === null) {
      cap.rotation.set(0, -Math.PI / 2, 0);
      return;
    }
    horizontal.constant = planHeight;
    cap.rotation.set(-Math.PI / 2, 0, 0);
    cap.position.set(0, planHeight, 0);
  }

  function move(camera: OrthographicCamera, cutX: number) {
    // Bias 20 µm east so float32 rounding keeps coplanar faces on one side.
    camera.near = cutX - camera.position.x + 0.00002;
    camera.updateProjectionMatrix();
    cap.position.set(cutX + 0.0001, centreHeight, 0);
  }

  function dispose() {
    submerged.material.dispose();
    submerged.geometry.dispose();
    cap.material.dispose();
    cap.geometry.dispose();
  }

  return { cap, setView, move, beforeRender, dispose };
}
