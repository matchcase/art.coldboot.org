import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm';
import {PLYExporter} from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/exporters/PLYExporter.js/+esm';
import {SIZE} from './canonical.js';

// A PLY carries vertex colors. Sample inside the triangles too, so the
// exported texture retains the eyes, lips and other high-frequency areas.
function sampleFace(portrait) {
  const {uniforms: u, skin} = portrait;
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(u.photoA.value.image, 0, 0);
  ctx.globalAlpha = u.blend.value;
  ctx.drawImage(u.photoB.value.image, 0, 0);
  const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const {position, destination, uv} = skin.geometry.attributes;
  const coords = Array.from({length: position.count}, (_,i) => [
    ...new THREE.Vector3().fromBufferAttribute(position, i)
      .lerp(new THREE.Vector3().fromBufferAttribute(destination, i), u.blend.value).toArray(),
    uv.getX(i), uv.getY(i)
  ]);
  let indices = skin.geometry.index.array;
  for (let pass = 0; pass < 3; pass++) {
    const edges = new Map(), next = [];
    function midpoint(a, b) {
      const key = Math.min(a,b)*65536 + Math.max(a,b);
      if (!edges.has(key)) {
        edges.set(key, coords.length);
        coords.push(coords[a].map((value,k) => (value + coords[b][k]) / 2));
      }
      return edges.get(key);
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i+1], c = indices[i+2];
      const d = midpoint(a,b), e = midpoint(b,c), f = midpoint(c,a);
      next.push(a,d,f, d,b,e, f,e,c, d,e,f);
    }
    indices = next;
  }
  const vertices = [], colors = [], color = new THREE.Color();
  for (const [x,y,z,s,t] of coords) {
    vertices.push(x,y,z);
    const k = 4 * (Math.floor((1-t)*SIZE) * SIZE + Math.floor(s*SIZE));
    colors.push(...color.fromArray(pixels,k).multiplyScalar(1/255).convertSRGBToLinear().toArray());
  }
  const g = new THREE.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export function exportPLY(portrait) {
  const group = new THREE.Group();
  portrait.root.updateMatrixWorld(true);
  for (const part of [portrait.skin, portrait.cap, portrait.body]) {
    const g = part === portrait.skin ? sampleFace(portrait) : part.geometry.clone();
    if (!g.attributes.color) {
      const colors = [];
      const normal = g.attributes.normal;
      const color = new THREE.Color(0x518ca8);
      for (let i = 0; i < normal.count; i++) {
        const k = .23 + .77*Math.abs(normal.getY(i));
        colors.push(color.r*k, color.g*k, color.b*k);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    }
    group.add(new THREE.Mesh(g.applyMatrix4(part.matrixWorld)));
  }
  const data = new PLYExporter().parse(group, undefined, {excludeAttributes: ['uv']});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], {type: 'application/octet-stream'}));
  link.download = 'mirror-' + Date.now() + '.ply';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
