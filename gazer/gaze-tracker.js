import { Matrix, QrDecomposition } from './vendor/matrix.js';
import { OneEuroFilter } from './vendor/OneEuroFilter.js';

const PROFILE = 'gaze_text_calib_v3';
export const GRID = [[.5, .5], [.12, .16], [.88, .16], [.12, .84], [.88, .84]];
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

export class EyeTracker {
  constructor() {
    this.calibration = new Calibration();
    this.tracks = [];
    this.nextId = 0;
  }

  update(result, video, ms) {
    const available = this.tracks.filter(t => ms - t.lastSeen < 1500);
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
      if (!face.blinking && this.calibration.ready) {
        const prediction = this.calibration.predict(face.raw);
        track.xy = prediction.map((v, axis) => track.filters[axis].filter(v, ms / 1000));
      }
      viewers.push({ ...face, track, id: track.id, x: track.xy?.[0], y: track.xy?.[1],
        confidence: face.blinking ? 0 : Math.max(0.45, 1 - Math.abs(face.raw[4]) * 0.6) });
    }
    this.tracks = [...viewers.map(v => v.track), ...available];
    return viewers.sort((a, b) => a.id - b.id);
  }
}

// Each point has its own clock. A blink excludes the whole interval across
// it. Only confirmed absence discards the unfinished point.
export class Fixation {
  constructor(centerOnly) {
    this.points = centerOnly ? GRID.slice(0, 1) : GRID;
    this.rows = [];
    this.restart();
  }

  get target() { return this.points[this.rows.length]; }

  restart() {
    this.elapsed = 0;
    this.last = null;
    this.samples = [];
  }

  observe(face, now) {
    if (!face || face.blinking) {
      this.last = null;
      if (!face) {
        this.missingSince ??= now;
        if (now - this.missingSince > 1500) this.restart();
      } else {
        this.missingSince = null;
      }
      return false;
    }
    this.missingSince = null;
    if (this.last !== null) this.elapsed += Math.min(400, now - this.last);
    this.last = now;
    if (this.elapsed >= 200) this.samples.push(face.raw);
    if (this.elapsed < (this.points.length === 1 ? 1000 : 850) || this.samples.length < 3) return false;
    this.rows.push({ raw: medianSample(this.samples), target: this.target });
    this.restart();
    return true;
  }
}

// Fit screen coordinates as affine functions of the six measurements.
// Shrink toward a center-relative response so a single neutral sample is
// immediately useful, even before there are enough clicks to learn slopes.
function train(grid, clicks) {
  const center = grid[0].raw;
  const scale = [.025, .018, .10, .10, .08, .08].map((floor, i) =>
    Math.max(floor, Math.sqrt(grid.reduce((sum, r) => sum + (r.raw[i] - center[i]) ** 2, 0) / grid.length)));
  const features = raw => [1, ...raw.map((v, i) =>
    Math.max(-4, Math.min(4, (v - center[i]) / scale[i])))];
  const design = [], targets = [];
  function add(row, target, weight) {
    design.push(row.map(x => x * Math.sqrt(weight)));
    targets.push(target.map(x => x * Math.sqrt(weight)));
  }
  grid.forEach(({ raw, target }, i) => add(features(raw), target, i === 0 ? 3 : 1));
  clicks.forEach(({ raw, target }) => add(features(raw), target, .4));
  const prior = [[4, 0], [0, 6], [.48, 0], [0, .58], [-.85, 0], [0, .85]];
  prior.forEach((pair, i) => {
    const row = Array(7).fill(0);
    row[i + 1] = 1;
    add(row, pair.map(slope => slope * scale[i]), i >= 4 ? 1 : .45);
  });
  const weights = new QrDecomposition(new Matrix(design)).solve(new Matrix(targets));
  return raw => Matrix.rowVector(features(raw)).mmul(weights).getRow(0);
}

export class Calibration {
  constructor() {
    this.grid = [];
    this.clicks = [];
    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE));
      if (saved && [1, GRID.length].includes(saved.grid.length) && saved.clicks.length <= 20 &&
          [...saved.grid, ...saved.clicks].every(({ raw, target }) =>
            Array.isArray(raw) && raw.length === 6 && raw.every(v => Number.isFinite(v) && Math.abs(v) < 4) &&
            Array.isArray(target) && target.length === 2 && target.every(v => Number.isFinite(v) && v >= 0 && v <= 1))) {
        this.fit(saved.grid, saved.clicks, false);
      }
    } catch { /* Private browsing or corrupt profile. */ }
  }

  get ready() { return !!this.model; }

  predict(raw) { return this.model(raw).map(clamp); }

  fit(grid, clicks = [], save = true) {
    const predict = train(grid, clicks);
    const error = grid.reduce((sum, { raw, target }) => {
      const [x, y] = predict(raw);
      return sum + Math.hypot(x - target[0], y - target[1]);
    }, 0) / grid.length;
    if (!Number.isFinite(error) || error > .28) return { accepted: false, error };
    this.grid = grid;
    this.clicks = clicks;
    this.model = predict;
    this.error = grid.length === GRID.length ? error : null;
    // A neutral lock alone is specific to this sitting.
    if (save && (clicks.length || this.error !== null)) {
      try { localStorage.setItem(PROFILE, JSON.stringify({ grid, clicks })); }
      catch { /* The session can still use the fit. */ }
    }
    return { accepted: true, error };
  }

  refine(raw, target) {
    if (this.ready) this.fit(this.grid, [...this.clicks.slice(-19), { raw, target }]);
  }

  clear() {
    this.grid = [];
    this.clicks = [];
    this.model = null;
    this.error = null;
    try {
      for (const key of [PROFILE, 'gaze_text_calib_v2', 'gaze_text_calib_v1']) localStorage.removeItem(key);
    } catch { /* In-memory profile is already cleared. */ }
  }
}
