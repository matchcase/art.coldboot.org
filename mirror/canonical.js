import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm';

export const COUNT = 468;
export const SIZE = 512;

// Keep landmark order. OBJLoader expands the triangles, losing the correspondence
// between the position indices and the landmarker's first 468 predictions.
export async function loadFace() {
  const response = await fetch(new URL('../assets/canonical_face_model.obj', import.meta.url));
  if (!response.ok) throw new Error('Cannot load canonical face');
  const positions = [], texcoords = [], indices = [], uv = new Float32Array(COUNT * 2);
  const neighbors = Array.from({length: COUNT}, () => new Set());
  for (const line of (await response.text()).split('\n')) {
    const [tag, ...values] = line.trim().split(/\s+/);
    if (tag === 'v') positions.push(...values.map(Number));
    if (tag === 'vt') texcoords.push(values.map(Number));
    if (tag !== 'f') continue;
    const triangle = values.map(pair => {
      const [v, t] = pair.split('/').map(Number);
      uv.set(texcoords[t - 1], (v - 1) * 2);
      return v - 1;
    });
    indices.push(...triangle);
    for (const i of triangle) for (const j of triangle) if (i !== j) neighbors[i].add(j);
  }
  if (positions.length !== COUNT * 3 || indices.length !== 898 * 3)
    throw new Error('Unexpected MediaPipe topology');
  return {base: Float32Array.from(positions), uv, indices, neighbors: neighbors.map(s => [...s])};
}

export function geometry(face, positions) {
  const g = new THREE.BufferGeometry();
  g.setIndex(face.indices);
  g.setAttribute('uv', new THREE.BufferAttribute(face.uv, 2));
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

export function rotation(matrix) {
  const pose = new THREE.Matrix4().fromArray(matrix);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(pose)).normalize();
}

// Orthographic similarity fit constrained by MediaPipe's metric Procrustes
// rotation. Invert Y and Z and use image width for Z before removing the pose.
// Estimate translation and a single uniform scale on relatively rigid anchors.
const anchors = [10, 21, 54, 67, 103, 109, 127, 162, 234, 33, 133, 6, 168,
  263, 362, 251, 284, 297, 332, 338, 356, 389, 454];
export function fit(face, points, matrix, aspect) {
  const inverse = rotation(matrix).invert();
  const q = points.slice(0, COUNT).map(p =>
    new THREE.Vector3(p.x - .5, (.5 - p.y) / aspect, -p.z).applyQuaternion(inverse));
  const a = new THREE.Vector3(), b = new THREE.Vector3(), tmp = new THREE.Vector3();
  for (const i of anchors) {
    a.add(q[i]);
    b.add(tmp.fromArray(face.base, i * 3));
  }
  a.divideScalar(anchors.length);
  b.divideScalar(anchors.length);
  let dot = 0, length = 0;
  for (const p of q) p.sub(a);
  for (const i of anchors) {
    dot += q[i].dot(tmp.fromArray(face.base, i * 3).sub(b));
    length += q[i].lengthSq();
  }
  const scale = dot / Math.max(length, 1e-8);
  const delta = q.map((p, i) => {
    p.multiplyScalar(scale).add(b).sub(tmp.fromArray(face.base, i * 3));
    p.z *= .52; // monocular depth is less reliable
    return p.clampLength(0, 1.35);
  });
  const out = face.base.slice();
  for (let i = 0; i < COUNT; i++) {
    const ring = face.neighbors[i];
    tmp.set(0, 0, 0);
    for (const j of ring) tmp.add(delta[j]);
    tmp.multiplyScalar(.32 / ring.length).addScaledVector(delta[i], .68);
    const k = 3 * i;
    out[k] += tmp.x * .82;
    out[k+1] += tmp.y * .82;
    out[k+2] += tmp.z * .82;
  }
  return out;
}

// Rasterize directly in atlas space. Shared triangle edges are filled by the
// GPU's coverage rules, avoiding canvas clipping seams and per-triangle draws.
export class Atlas {
  constructor(face, canvas = new OffscreenCanvas(SIZE, SIZE)) {
    this.renderer = new THREE.WebGLRenderer({canvas, alpha: false, depth: false});
    this.renderer.setSize(SIZE, SIZE, false);
    this.photo = new THREE.Texture();
    this.photo.flipY = false;
    this.photo.generateMipmaps = false;
    this.photo.minFilter = THREE.LinearFilter;
    this.source = new THREE.BufferAttribute(new Float32Array(COUNT * 2), 2);
    const g = geometry(face, face.base);
    g.setAttribute('sourceUV', this.source);
    this.camera = new THREE.Camera();
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: {photo: {value: this.photo}, relief: {value: false}},
      vertexShader: `
        attribute vec2 sourceUV;
        varying vec2 sampleUV;
        varying vec3 surface;
        void main() {
          sampleUV = sourceUV;
          surface = vec3(normal.xy * .5 + .5, (position.z + 4.) / 13.);
          gl_Position = vec4(uv * 2. - 1., 0., 1.);
        }`,
      fragmentShader: `
        uniform sampler2D photo;
        uniform bool relief;
        varying vec2 sampleUV;
        varying vec3 surface;
        void main() {
          gl_FragColor = relief ? vec4(surface, 1.) : texture2D(photo, sampleUV);
        }`
    }));
    this.mesh.frustumCulled = false;
  }
  bake(frame, points, reliefPositions = null) {
    const g = this.mesh.geometry;
    if (reliefPositions) {
      g.setAttribute('position', new THREE.BufferAttribute(reliefPositions, 3));
      g.computeVertexNormals();
    }
    this.mesh.material.uniforms.relief.value = !!reliefPositions;
    for (let i = 0; i < COUNT; i++) this.source.setXY(i, points[i].x, points[i].y);
    this.source.needsUpdate = true;
    this.photo.image = frame;
    this.photo.needsUpdate = true;
    this.renderer.render(this.mesh, this.camera);
    return this.renderer.domElement;
  }
}
