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

// The landmark transform is column major. Remove rotation with its transpose,
// then solve for a uniform scale and translation on rigid facial anchors.
const anchors = [10,21,54,67,103,109,127,162,234,33,133,6,168,263,362,251,284,297,332,338,356,389,454];

export function fit({base, neighbors}, points, m, aspect) {
  const q = new Float32Array(base.length);
  for (let i = 0; i < COUNT; i++) {
    const {x, y, z} = points[i];
    for (let j = 0; j < 3; j++) {
      const k = j * 4;
      q[3*i+j] = (x-.5)*m[k] + (.5-y)/aspect*m[k+1] - z*m[k+2];
    }
  }
  const a = [0,0,0], b = [0,0,0];
  for (const i of anchors) for (let j = 0; j < 3; j++) {
    a[j] += q[3*i+j] / anchors.length;
    b[j] += base[3*i+j] / anchors.length;
  }
  let dot = 0, norm = 0;
  for (const i of anchors) for (let j = 0; j < 3; j++) {
    const t = q[3*i+j] - a[j];
    dot += t * (base[3*i+j] - b[j]);
    norm += t*t;
  }
  const scale = dot / Math.max(norm, 1e-8);
  for (let k = 0; k < q.length; k++) {
    q[k] = ((q[k]-a[k%3])*scale + b[k%3] - base[k]) * (k%3 === 2 ? .52 : 1);
  }
  const shape = base.slice();
  for (let i = 0; i < COUNT; i++) {
    const k = 3*i, ring = neighbors[i];
    const gain = .88 * Math.min(1, 1.6 / Math.hypot(q[k], q[k+1], q[k+2]));
    for (let j = 0; j < 3; j++) {
      let mean = 0;
      for (const v of ring) mean += q[v*3+j] / ring.length;
      shape[k+j] += gain * (.8*q[k+j] + .2*mean);
    }
  }
  return shape;
}

// Precompute the inverse UV map once in the worker. Only pixels inside a
// canonical triangle enter memory. This also works with the CPU delegate.
export class Atlas {
  constructor({uv, indices}) {
    const pixels = [], corners = [], weights = [];
    for (let t = 0; t < indices.length; t += 3) {
      const tri = indices.slice(t, t+3);
      const [ax,bx,cx] = tri.map(i => uv[2*i]*SIZE-.5);
      const [ay,by,cy] = tri.map(i => (1-uv[2*i+1])*SIZE-.5);
      const det = (by-cy)*(ax-cx) + (cx-bx)*(ay-cy);
      if (!det) continue;
      for (let y = Math.ceil(Math.min(ay,by,cy)); y <= Math.max(ay,by,cy); y++) {
        for (let x = Math.ceil(Math.min(ax,bx,cx)); x <= Math.max(ax,bx,cx); x++) {
          const a = ((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det;
          const b = ((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det;
          if (a < 0 || b < 0 || a+b > 1) continue;
          pixels.push(y*SIZE+x);
          corners.push(...tri);
          weights.push(a,b,1-a-b);
        }
      }
    }
    this.pixels = Uint32Array.from(pixels);
    this.corners = Uint16Array.from(corners);
    this.weights = Float32Array.from(weights);
  }

  bake({data, width, height}, points) {
    const {pixels, corners, weights} = this;
    const atlas = new Uint8Array(SIZE*SIZE*3);
    for (let i = 0, k = 0; i < pixels.length; i++, k += 3) {
      const a = points[corners[k]], b = points[corners[k+1]], c = points[corners[k+2]];
      const x = Math.floor(width*(a.x*weights[k]+b.x*weights[k+1]+c.x*weights[k+2]));
      const y = Math.floor(height*(a.y*weights[k]+b.y*weights[k+1]+c.y*weights[k+2]));
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const p = 4*(y*width+x);
      const dst = pixels[i]*3;
      atlas[dst] = data[p];
      atlas[dst+1] = data[p+1];
      atlas[dst+2] = data[p+2];
    }
    return atlas;
  }
}

// Meter the two halves of the UV face, excluding empty camera samples.
// Store gains alongside the original RGB so bright channels retain headroom
// until after donor blending and studio lighting.
export function exposure(photo) {
  const mean = [0,0], count = [0,0];
  for (let y = 117; y < 400; y += 5) for (let x = 126; x < 386; x += 5) {
    const k = (y*SIZE+x)*3, side = x < SIZE/2 ? 0 : 1;
    const luma = .2126*photo[k]+.7152*photo[k+1]+.0722*photo[k+2];
    if (luma < 2) continue;
    mean[side] += luma;
    count[side]++;
  }
  for (let i = 0; i < 2; i++) mean[i] /= Math.max(1,count[i]);
  const center = (mean[0]+mean[1])*.5;
  return mean.map(level => Math.min(3.6, 150/Math.max(1,.58*center+.42*level)));
}
