import { Matrix, QrDecomposition } from './vendor/matrix.js';
import { OneEuroFilter } from './vendor/OneEuroFilter.js';

const PROFILE = 'gaze_text_calib_v2';
export const GRID = [0.16, 0.5, 0.84].flatMap(y => [0.1, 0.5, 0.9].map(x => [x, y]));
const clamp = x => Math.min(0.98, Math.max(0.02, x));

export async function createLandmarker(delegate) {
  const { FilesetResolver, FaceLandmarker } = await import('./vendor/vision_bundle.mjs');
  const wasm = new URL('./vendor/wasm', import.meta.url).href;
  const fileset = await FilesetResolver.forVisionTasks(wasm);
  return FaceLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: new URL('../assets/models/face_landmarker.task', import.meta.url).href,
      delegate,
    },
    runningMode: 'VIDEO',
    numFaces: 4,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
}

// Project the iris onto the two axes of its socket in image pixels. Both
// coordinates use corner distance, so the vertical scale doesn't collapse
// with the eyelid. Only the horizontal screen axis is mirrored.
function eye(points, a, b, lid, base, iris, width, height) {
  const dx = (points[b].x - points[a].x) * width;
  const dy = (points[b].y - points[a].y) * height;
  const d2 = dx * dx + dy * dy;
  if (d2 < 36) return null;
  const u = (points[iris].x - points[a].x) * width;
  const v = (points[iris].y - points[a].y) * height;
  return {
    x: 0.5 - (u * dx + v * dy) / d2,
    y: (v * dx - u * dy) / d2,
    open: Math.hypot((points[lid].x - points[base].x) * width,
      (points[lid].y - points[base].y) * height) / Math.sqrt(d2),
    outline: [a, lid, b, base].map(i => points[i]),
    iris: points[iris],
  };
}

function measure(result, i, width, height) {
  const p = result.faceLandmarks[i];
  const m = result.facialTransformationMatrixes[i]?.data;
  const scores = result.faceBlendshapes[i]?.categories;
  if (p.length < 478 || !m || !scores) return null;
  const left = eye(p, 33, 133, 159, 145, 468, width, height);
  const right = eye(p, 362, 263, 386, 374, 473, width, height);
  if (!left || !right) return null;
  const s = Object.fromEntries(scores.map(c => [c.categoryName, c.score]));
  const blinking = Math.max(s.eyeBlinkLeft, s.eyeBlinkRight) > 0.48 ||
    Math.min(left.open, right.open) < 0.11;
  const yaw = Math.atan2(-m[2], Math.hypot(m[0], m[1]));
  const pitch = Math.atan2(m[6], m[10]);
  const raw = [
    (left.x + right.x) / 2, (left.y + right.y) / 2,
    (s.eyeLookOutRight - s.eyeLookInRight + s.eyeLookInLeft - s.eyeLookOutLeft) / 2,
    (s.eyeLookDownLeft - s.eyeLookUpLeft + s.eyeLookDownRight - s.eyeLookUpRight) / 2,
    yaw, pitch,
  ];
  if (!raw.every(Number.isFinite)) return null;
  return { raw, blinking, eyes: [left, right], nose: p[1] };
}

export function medianSample(samples) {
  return samples[0].map((_, i) => {
    const sorted = samples.map(row => row[i]).sort((a, b) => a - b);
    return (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
  });
}

// Scale using the grid only. Floors prevent tiny head tremors or a nearly
// constant blendshape from dominating a calibration with very little motion.
function train(rows) {
  const grid = rows.slice(0, GRID.length);
  const mean = grid[0].raw.map((_, i) => grid.reduce((sum, r) => sum + r.raw[i], 0) / grid.length);
  const scale = [0.018, 0.012, 0.08, 0.08, 0.065, 0.065].map((floor, i) =>
    Math.max(floor, Math.sqrt(grid.reduce((sum, r) => sum + (r.raw[i] - mean[i]) ** 2, 0) / grid.length)));
  function features(raw) {
    const [x, y, u, v, yaw, pitch] = raw.map((n, i) =>
      Math.max(-3, Math.min(3, (n - mean[i]) / scale[i])));
    return [1, x, y, u, v, yaw, pitch, x * y, x * x, y * y];
  }

  // Solve the augmented least-squares problem directly with ml-matrix QR.
  // Leave the intercept free and shrink quadratic terms more than linear ones.
  // Give the neutral fixation more influence than a single peripheral
  // sample. Keep the subsequent accuracy check entirely out of the fit.
  const weights = rows.map((_, i) => i === 4 ? Math.sqrt(3) : 1);
  const design = rows.map((r, i) => features(r.raw).map(x => x * weights[i]));
  const targets = rows.map((r, i) => r.target.map(x => x * weights[i]));
  const penalties = [0, 0.35, 0.35, 0.8, 0.8, 1, 1, 1.5, 3, 3];
  for (let i = 1; i < penalties.length; i++) {
    design.push(penalties.map((p, j) => i === j ? Math.sqrt(p) : 0));
    targets.push([0, 0]);
  }
  const coefficients = new QrDecomposition(new Matrix(design)).solve(new Matrix(targets));
  return raw => Matrix.rowVector(features(raw)).mmul(coefficients).getRow(0);
}

export class Calibration {
  constructor() {
    this.rows = [];
    try {
      const rows = JSON.parse(localStorage.getItem(PROFILE));
      if (Array.isArray(rows) && rows.length >= GRID.length && rows.length <= GRID.length + 24 &&
          rows.every(({ raw, target }) => Array.isArray(raw) && raw.length === 6 &&
            raw.every(v => Number.isFinite(v) && Math.abs(v) < 4) &&
            Array.isArray(target) && target.length === 2 && target.every(v => Number.isFinite(v) && v >= 0 && v <= 1))) {
        this.fit(rows, false);
      }
    } catch { /* Private browsing or corrupt profile. */ }
  }

  get calibrated() { return this.rows.length > 0; }

  predict(raw) {
    if (this.calibrated) return this.model(raw).map(clamp);
    // Approximate feedback before the first grid, in screen coordinates.
    const [x, y, u, v, yaw, pitch] = raw;
    return [0.5 + 2.4 * x + 0.36 * u - yaw, 0.62 + 3 * y + 0.5 * v + pitch].map(clamp);
  }

  fit(rows, save = true) {
    const predict = train(rows);
    const grid = rows.slice(0, GRID.length);
    const error = grid.reduce((sum, {raw, target}) => {
      const [x, y] = predict(raw);
      return sum + Math.hypot(x - target[0], y - target[1]);
    }, 0) / grid.length;
    // A stationary or incoherent scan must not replace a working profile.
    if (!Number.isFinite(error) || error > 0.19) return false;
    this.rows = rows;
    this.model = predict;
    if (save) {
      try { localStorage.setItem(PROFILE, JSON.stringify(rows)); }
      catch { return 'session'; }
    }
    return true;
  }

  refine(raw, target) {
    if (!this.calibrated) return false;
    const clicks = this.rows.slice(GRID.length).slice(-23);
    return this.fit([...this.rows.slice(0, GRID.length), ...clicks, { raw, target }]);
  }

  clear() {
    this.rows = [];
    this.model = null;
    try {
      localStorage.removeItem(PROFILE);
      localStorage.removeItem('gaze_text_calib_v1');
    } catch { /* In-memory profile is already cleared. */ }
  }
}

export class EyeTracker {
  constructor() {
    this.calibration = new Calibration();
    this.tracks = [];
    this.nextId = 0;
  }

  update(result, video, ms) {
    const available = this.tracks.filter(t => ms - t.lastSeen < 450);
    const viewers = [];
    for (let i = 0; i < result.faceLandmarks.length; i++) {
      const face = measure(result, i, video.videoWidth, video.videoHeight);
      if (!face) continue;
      // Reassociate by proximity instead of sharing filter history by array index.
      const distance = t => Math.hypot(face.nose.x - t.nose.x, face.nose.y - t.nose.y);
      available.sort((a, b) => distance(a) - distance(b));
      const track = available.length && distance(available[0]) < 0.18 ? available.shift() : {
        id: this.nextId++,
        filters: [new OneEuroFilter(30, 1.2, 4), new OneEuroFilter(30, 1.2, 4)],
      };
      track.nose = face.nose;
      track.lastSeen = ms;
      if (!face.blinking) {
        const prediction = this.calibration.predict(face.raw);
        track.xy = prediction.map((v, axis) => track.filters[axis].filter(v, ms / 1000));
      }
      viewers.push({ ...face, track, id: track.id, x: track.xy?.[0], y: track.xy?.[1],
        confidence: face.blinking ? 0 : Math.max(0.45, 1 - Math.abs(face.raw[4]) * 0.6) });
    }
    this.tracks = [...viewers.map(v => v.track), ...available];
    return viewers.filter(v => v.track.xy).sort((a, b) => a.id - b.id);
  }
}
