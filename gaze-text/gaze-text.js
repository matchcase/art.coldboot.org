/**
 * GAZE-TEXT: Multi-Viewer Webcam Eye-Tracked Masked Text Diffusion Installation
 * Faithful browser port of github.com/matchcase/mirror (src/gaze_text/{eye_tracker,canvas,app}.py).
 * Uses MediaPipe FaceLandmarker (Iris landmarks 468/473 + Eye-Look blendshapes + 3D Head Pose)
 * with 4-corner ridge-regressed affine calibration and blink-freezing, 100% client-side.
 */

const MP_VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18';
const MP_WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const FACE_MODEL_URL = '../assets/models/face_landmarker.task';

const VIEWER_HALO_COLORS = [
  [255, 196, 108], // Warm amber-gold
  [126, 224, 255], // Pale cyan-ice
  [255, 146, 168], // Soft rose
  [168, 240, 188], // Sage-mint
];

const MASK_GLYPHS = ['·', '░', '▒', '∘', '∶', '⋯'];

const CALIBRATION_CORNERS = [
  [0.10, 0.14],
  [0.90, 0.14],
  [0.90, 0.86],
  [0.10, 0.86],
];

// ---------------------------------------------------------------------------
// 1. Semantic Corpus & Client-Side Gaze-Biased Masked Diffusion Engine
// ---------------------------------------------------------------------------
const BASINS = {
  optics: {
    keywords: ['light', 'glass', 'mirror', 'prism', 'lens', 'shadow', 'gold', 'amber', 'reflection', 'horizon', 'surface', 'glow', 'beam', 'refraction', 'silver', 'image', 'vision', 'iris', 'window', 'shimmer', 'halo', 'focus'],
    clauses: [
      'light bends quietly across the silvered glass where every reflection keeps a faint afterimage of the room',
      'a narrow beam catches dust in the dark air and turns a pane of cold glass into a floating prism',
      'in the half-dark gallery the lens narrows until a single gold highlight survives at the edge of vision',
      'refraction splits the surface into pale cyan sparks that settle wherever two gazes cross in silence',
      'the mirror remembers brightness longer than shadow holding a warm halo around each anchored contour',
      'through clear acrylic every angle folds inward so the image hovers just beyond the plane of touch',
    ],
  },
  memory: {
    keywords: ['memory', 'archive', 'trace', 'echo', 'history', 'remember', 'forget', 'remain', 'past', 'ghost', 'page', 'record', 'layer', 'witness', 'residue', 'persist', 'drift', 'fade', 'return', 'fragment'],
    clauses: [
      'whatever holds attention stays written in warm ink while the forgotten margin dissolves back into noise',
      'an archive is never static because every witness rewrites the surrounding page simply by lingering on one phrase',
      'echoes of earlier visitors persist beneath the new syntax like faint pencil notes along an old margin',
      'only the watched fragments remain intact as the rest of the record drifts apart and reforms around them',
      'memory acts like a selective lens preserving the amber trace of what was read while releasing the periphery',
      'nothing erased truly disappears when its residue returns in the next cadence of a borrowed sentence',
    ],
  },
  water: {
    keywords: ['water', 'rain', 'tide', 'ocean', 'river', 'mist', 'cloud', 'drift', 'wave', 'current', 'salt', 'shore', 'raindrop', 'storm', 'harbor', 'fog', 'wind', 'depth', 'foam', 'ripple'],
    clauses: [
      'slow rain gathers along the harbor wall while a pale mist drifts over the dark surface of the tide',
      'each ripple carries the memory of the wind long after the water has folded back into quiet depth',
      'the current rearranges small stones along the shore the way an unseen glance reshapes a line of prose',
      'low clouds lean over the ocean until the horizon vanishes into a shimmering veil of salt and fog',
      'a sudden wave brightens the dark channel before settling back into steady nocturnal motion',
      'between two storms the river runs clear enough to read every sunken pebble resting in the sand',
    ],
  },
  machine: {
    keywords: ['attention', 'token', 'weight', 'model', 'signal', 'circuit', 'syntax', 'grammar', 'matrix', 'code', 'state', 'lattice', 'vector', 'entropy', 'diffusion', 'mask', 'register', 'proof', 'layer', 'logic'],
    clauses: [
      'inside the transformer every watched token raises its attention weight and bends the distribution of the screen',
      'masked positions shimmer with competing hypotheses until reverse diffusion locks the highest-confidence syntax into place',
      'a sparse lattice of signals passes through twelve parallel layers turning fleeting eye motion into live grammar',
      'entropy drops word by word as probability mist crystallizes around the anchored vector of human focus',
      'each forward pass balances strict formal constraints against the quiet drift of stochastic resampling',
      'registers clear and refill at sixty frames per second translating subtle gaze geometry into living text',
    ],
  },
  body: {
    keywords: ['eye', 'gaze', 'breath', 'hand', 'pulse', 'still', 'blink', 'glance', 'read', 'reader', 'quiet', 'voice', 'skin', 'nerve', 'sleep', 'awake', 'watch', 'listen', 'heart', 'face'],
    clauses: [
      'a reader rarely notices how quickly the eye skips across familiar words until the page begins to answer back',
      'between one blink and the next the gaze settles and a single quiet syllable warms under steady focus',
      'reading becomes a physical dialogue where breath and saccade sculpt the text without lifting a hand',
      'the watching eye acts as both editor and compass holding one fragile sentence still in a moving room',
      'when two viewers stand together their glances weave competing trails of amber and ice across the paragraph',
      'stay still for three seconds and the words beneath your sight grow luminous while everything outside shifts',
    ],
  },
  night: {
    keywords: ['night', 'dark', 'gold', 'lantern', 'star', 'midnight', 'train', 'street', 'silence', 'lamp', 'city', 'tokyo', 'stone', 'winter', 'glow', 'dawn', 'moon', 'neon', 'window', 'quiet'],
    clauses: [
      'after midnight the city settles into obsidian silence except where a warm lantern glows behind wet glass',
      'distant train lines trace thin threads of gold through the winter dark before fading beneath the station roof',
      'under a clear night sky the quiet street holds its breath waiting for the first pale edge of dawn',
      'amber lamps reflect across damp stone turning ordinary pavement into a shifting field of soft constellations',
      'in the stillness before morning small fragments of conversation linger like warm smoke along the narrow alley',
      'darkness makes even the faintest spark legible when every distraction retreats past the illuminated rim',
    ],
  },
};

const BASIN_NAMES = Object.keys(BASINS);

class GazeMaskedDiffusionEngine {
  constructor(targetWords = 155) {
    this.targetWords = targetWords;
    this.words = [];
    this.masked = [];
    this.ghosts = [];
    this.plan = [];
    this.stepIdx = 0;
    this.totalSteps = 28;
    this.reset();
  }

  reset() {
    const out = [];
    const pool = [
      ...BASINS.optics.clauses,
      ...BASINS.body.clauses,
      ...BASINS.memory.clauses,
      ...BASINS.machine.clauses,
      ...BASINS.night.clauses,
      ...BASINS.water.clauses,
    ];
    let idx = 0;
    while (out.length < this.targetWords) {
      const clause = pool[idx % pool.length];
      const ws = clause.split(' ');
      for (let i = 0; i < ws.length && out.length < this.targetWords; i++) {
        out.push(i === ws.length - 1 ? ws[i] + '.' : (i === 0 ? ws[i][0].toUpperCase() + ws[i].slice(1) : ws[i]));
      }
      idx++;
    }
    this.words = out;
    this.masked = new Array(out.length).fill(false);
    this.ghosts = [...out];
    this.plan = [];
    this.stepIdx = this.totalSteps;
  }

  scoreBasins(keptMask, gazeWeights, biasStrength) {
    const scores = {};
    for (const name of BASIN_NAMES) scores[name] = 0.25;
    for (let i = 0; i < this.words.length; i++) {
      if (!keptMask[i] && gazeWeights[i] < 0.15) continue;
      const clean = this.words[i].toLowerCase().replace(/[^a-z]/g, '');
      const w = (keptMask[i] ? 1.5 : 0.4) * (0.3 + gazeWeights[i] * biasStrength);
      for (const name of BASIN_NAMES) {
        if (BASINS[name].keywords.includes(clean)) {
          scores[name] += w * 3.0;
        } else {
          // Mild lexical proximity match across clauses
          for (const cl of BASINS[name].clauses) {
            if (cl.includes(' ' + clean + ' ') || cl.startsWith(clean + ' ')) {
              scores[name] += w * 0.65;
              break;
            }
          }
        }
      }
    }
    // Softmax with temperature controlled by biasStrength
    const temp = Math.max(0.35, 1.35 - 0.28 * biasStrength);
    let maxS = -Infinity;
    for (const n of BASIN_NAMES) maxS = Math.max(maxS, scores[n]);
    const probs = {};
    let sum = 0;
    for (const n of BASIN_NAMES) {
      probs[n] = Math.exp((scores[n] - maxS) / temp);
      sum += probs[n];
    }
    for (const n of BASIN_NAMES) probs[n] /= sum;
    return probs;
  }

  sampleBasin(probs) {
    let r = Math.random();
    for (const n of BASIN_NAMES) {
      r -= probs[n];
      if (r <= 0) return n;
    }
    return BASIN_NAMES[0];
  }

  startPass(keptMask, gazeWeights, biasStrength) {
    const S = this.words.length;
    const probs = this.scoreBasins(keptMask, gazeWeights, biasStrength);

    // Build fresh target tokens conditioned on the gaze-biased basin distribution,
    // leaving anchored tokens completely untouched!
    const targets = [...this.words];
    let i = 0;
    while (i < S) {
      if (keptMask[i]) { i++; continue; }
      let j = i;
      while (j < S && !keptMask[j]) j++;
      const spanLen = j - i;

      // Sample coherent clauses biased strongly toward what the reader gazed at
      const fill = [];
      while (fill.length < spanLen) {
        const bName = this.sampleBasin(probs);
        const clauses = BASINS[bName].clauses;
        const clause = clauses[Math.floor(Math.random() * clauses.length)];
        const ws = clause.split(' ');
        const startOffset = fill.length === 0 && i > 0 && !this.words[i - 1].endsWith('.') ? Math.floor(Math.random() * Math.min(4, ws.length - 1)) : 0;
        for (let k = startOffset; k < ws.length && fill.length < spanLen; k++) {
          let tok = ws[k];
          if (fill.length === 0 && (i === 0 || this.words[i - 1].endsWith('.'))) {
            tok = tok[0].toUpperCase() + tok.slice(1);
          } else if (k === ws.length - 1 && fill.length < spanLen - 1) {
            tok = tok + '.';
          }
          fill.push(tok);
        }
      }
      for (let k = 0; k < spanLen; k++) targets[i + k] = fill[k];
      i = j;
    }

    // Confidence-ordered reverse diffusion schedule: slots adjacent to gold anchors crystallize first!
    const maskedIndices = [];
    for (let idx = 0; idx < S; idx++) {
      this.masked[idx] = !keptMask[idx];
      if (!keptMask[idx]) {
        // Compute distance to nearest kept anchor
        let minDist = 99;
        for (let d = 1; d <= 12; d++) {
          if ((idx - d >= 0 && keptMask[idx - d]) || (idx + d < S && keptMask[idx + d])) {
            minDist = d;
            break;
          }
        }
        const priority = minDist * 0.45 + Math.random() * 4.2;
        maskedIndices.push({ idx, target: targets[idx], priority });
        const bName = this.sampleBasin(probs);
        const kw = BASINS[bName].keywords;
        this.ghosts[idx] = kw[Math.floor(Math.random() * kw.length)];
      }
    }
    maskedIndices.sort((a, b) => a.priority - b.priority);

    // Partition into `totalSteps` parallel unmasking waves (cosine MDLM schedule)
    this.plan = Array.from({ length: this.totalSteps }, () => []);
    const totalM = maskedIndices.length;
    for (let k = 0; k < totalM; k++) {
      const step = Math.min(this.totalSteps - 1, Math.floor((k / Math.max(1, totalM)) * this.totalSteps));
      this.plan[step].push(maskedIndices[k]);
    }
    this.stepIdx = 0;
    return probs;
  }

  step() {
    if (this.stepIdx >= this.totalSteps) return [];
    const wave = this.plan[this.stepIdx++] || [];
    const born = [];
    for (const item of wave) {
      this.words[item.idx] = item.target;
      this.masked[item.idx] = false;
      born.push(item.idx);
    }
    // Shimmer ghost words on remaining masked positions
    if (this.stepIdx % 3 === 0) {
      for (let i = 0; i < this.words.length; i++) {
        if (this.masked[i] && Math.random() < 0.25) {
          const b = BASINS[BASIN_NAMES[Math.floor(Math.random() * BASIN_NAMES.length)]];
          this.ghosts[i] = b.keywords[Math.floor(Math.random() * b.keywords.length)];
        }
      }
    }
    return born;
  }

  get done() {
    return this.stepIdx >= this.totalSteps;
  }
}

// ---------------------------------------------------------------------------
// 2. Ridge-Regressed 4-Corner Affine Gaze Calibration (exact port of eye_tracker.py)
// ---------------------------------------------------------------------------
function solveLinear5x5(A, b) {
  const n = 5;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col] || 1e-9;
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map(row => row[n]);
}

class GazeCalibration {
  constructor() {
    this.priorX = [-0.82, 0.0, 0.55, 0.0, 0.50];
    this.priorY = [0.0, -0.95, 0.0, 0.52, 0.56];
    this.weightsX = [...this.priorX];
    this.weightsY = [...this.priorY];
    this.calibrated = false;
    this.load();
  }

  predict(raw) {
    const f = [raw[0], raw[1], raw[2], raw[3], 1.0];
    let sx = 0, sy = 0;
    for (let i = 0; i < 5; i++) { sx += this.weightsX[i] * f[i]; sy += this.weightsY[i] * f[i]; }
    return [Math.max(0.02, Math.min(0.98, sx)), Math.max(0.02, Math.min(0.98, sy))];
  }

  fit(rawSamples, targetXY) {
    if (rawSamples.length < 4) return false;
    const reg = [0.08, 0.08, 0.12, 0.12, 1e-4];
    const A = Array.from({ length: 5 }, () => new Array(5).fill(0));
    const bx = new Array(5).fill(0);
    const by = new Array(5).fill(0);

    for (let i = 0; i < 5; i++) {
      A[i][i] = reg[i];
      bx[i] = reg[i] * this.priorX[i];
      by[i] = reg[i] * this.priorY[i];
    }
    for (let k = 0; k < rawSamples.length; k++) {
      const f = [rawSamples[k][0], rawSamples[k][1], rawSamples[k][2], rawSamples[k][3], 1.0];
      const [tx, ty] = targetXY[k];
      for (let i = 0; i < 5; i++) {
        bx[i] += f[i] * tx;
        by[i] += f[i] * ty;
        for (let j = 0; j < 5; j++) A[i][j] += f[i] * f[j];
      }
    }
    this.weightsX = solveLinear5x5(A, bx);
    this.weightsY = solveLinear5x5(A, by);
    this.calibrated = true;
    try {
      localStorage.setItem('gaze_text_calib_v1', JSON.stringify({ wx: this.weightsX, wy: this.weightsY }));
    } catch (_) {}
    return true;
  }

  load() {
    try {
      const raw = localStorage.getItem('gaze_text_calib_v1');
      if (!raw) return;
      const d = JSON.parse(raw);
      if (Array.isArray(d.wx) && d.wx.length === 5 && Array.isArray(d.wy) && d.wy.length === 5) {
        this.weightsX = d.wx;
        this.weightsY = d.wy;
        this.calibrated = true;
      }
    } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// 3. Gaze Attention Field (exact port of canvas.py)
// ---------------------------------------------------------------------------
class GazeAttentionField {
  constructor(seqLen) {
    this.seqLen = seqLen;
    this.attention = new Float32Array(seqLen);
    this.instantHeat = new Float32Array(seqLen);
    this.birthFlash = new Float32Array(seqLen);
    this.anchorMask = new Uint8Array(seqLen);
  }

  resetForNewPass(keptMask) {
    for (let i = 0; i < this.seqLen; i++) {
      this.anchorMask[i] = keptMask[i] ? 1 : 0;
      this.attention[i] = keptMask[i] ? Math.max(0.35, Math.min(1.0, this.attention[i] * 0.75)) : 0.0;
      this.instantHeat[i] = 0.0;
    }
  }

  triggerBirth(indices) {
    for (const idx of indices) this.birthFlash[idx] = 1.0;
  }

  update(dt, layouts, viewers, winW, winH, accumulating) {
    dt = Math.max(0, Math.min(0.1, dt));
    const decayInst = Math.exp(-dt * 5.5);
    const decayAtt = Math.exp(-dt * 0.065);
    for (let i = 0; i < this.seqLen; i++) {
      this.birthFlash[i] = Math.max(0, this.birthFlash[i] - dt * 1.55);
      this.instantHeat[i] *= decayInst;
      if (accumulating) this.attention[i] *= decayAtt;
    }
    if (!layouts.length || !viewers.length) return;

    const ry = Math.max(46, 0.088 * Math.min(winW, winH));
    const rx = ry * 1.65;
    const inv2rx2 = 1 / (2 * rx * rx);
    const inv2ry2 = 1 / (2 * ry * ry);

    for (const v of viewers) {
      const px = v.x * winW;
      const py = v.y * winH;
      for (const tl of layouts) {
        const dx = tl.cx - px;
        const dy = tl.cy - py;
        const w = Math.exp(-(dx * dx * inv2rx2 + dy * dy * inv2ry2)) * v.confidence;
        if (w > this.instantHeat[tl.idx]) this.instantHeat[tl.idx] = w;
        if (accumulating && !tl.masked) {
          this.attention[tl.idx] = Math.min(1.0, this.attention[tl.idx] + w * dt * 0.78);
        }
      }
    }
  }

  selectAnchors(keepFraction = 0.24, minKeep = 10) {
    const S = this.seqLen;
    let maxAtt = 0;
    for (let i = 0; i < S; i++) if (this.attention[i] > maxAtt) maxAtt = this.attention[i];
    const kept = new Uint8Array(S);
    const gazeW = new Float32Array(S);

    if (maxAtt < 0.08) {
      for (let c = 0; c < 4; c++) {
        const p = Math.floor(Math.random() * Math.max(1, S - 6)) + 3;
        for (let d = -1; d <= 1; d++) { kept[p + d] = 1; gazeW[p + d] = 0.6; }
      }
      return { kept, gazeW };
    }

    const order = Array.from({ length: S }, (_, i) => i).sort((a, b) => this.attention[b] - this.attention[a]);
    const targetK = Math.max(minKeep, Math.floor(S * keepFraction));
    const thresh = Math.max(0.14, this.attention[order[Math.min(targetK, S - 1)]]);
    for (let i = 0; i < S; i++) {
      if (this.attention[i] >= thresh) kept[i] = 1;
      const norm = Math.min(1, this.attention[i] / Math.max(maxAtt, 1e-4));
      gazeW[i] = kept[i] ? Math.max(norm, 0.55) : norm * 0.2;
    }
    return { kept, gazeW };
  }
}

// ---------------------------------------------------------------------------
// 4. Main Interactive GAZE-TEXT Installation Controller
// ---------------------------------------------------------------------------
class GazeTextApp {
  constructor() {
    this.canvas = document.getElementById('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.video = document.getElementById('webcam');
    this.statusEl = document.getElementById('status');

    const params = new URLSearchParams(location.search);
    this.showHud = params.get('hud') === '1';
    this.useMouse = true;
    this.mousePos = [0.5, 0.48];
    this.mouseActive = false;

    this.engine = new GazeMaskedDiffusionEngine(150);
    this.field = new GazeAttentionField(this.engine.words.length);
    this.calibration = new GazeCalibration();

    this.landmarker = null;
    this.camReady = false;
    this.lastVideoTime = -1;
    this.camViewers = [];
    this.smoothed = new Map();

    // Calibration state
    this.calibStep = -1;
    this.calibHold = 0;
    this.calibRaw = [];
    this.calibTargets = [];

    // Diffusion loop state
    this.phase = 'dwell'; // 'dwell' | 'diffusing'
    this.phaseTimer = 0;
    this.dwellSeconds = 6.5;
    this.stepAccum = 0;
    this.passNum = 1;
    this.gazeBias = 1.6;
    this.layouts = [];
    this.fontPx = 28;
    this.fps = 60;
    this.lastFrame = performance.now();

    // Ambient synthetic readers when neither webcam nor pointer has moved yet
    this.demoTargets = [[0.32, 0.36], [0.68, 0.64]];
    this.demoPos = [[0.32, 0.36], [0.68, 0.64]];
    this.demoNext = [0, 0];
  }

  init() {
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindUI();
    if (this.showHud) document.getElementById('btn-hud').classList.add('active');
    this.loop(performance.now());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.max(2, Math.floor(this.width * dpr));
    this.canvas.height = Math.max(2, Math.floor(this.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.computeLayout();
  }

  bindUI() {
    const hideWelcome = () => { const w = document.getElementById('welcome'); if (w) w.style.display = 'none'; };
    document.getElementById('welcome-mouse').addEventListener('click', hideWelcome);
    document.getElementById('welcome-cam').addEventListener('click', () => { hideWelcome(); this.enableWebcam(); });
    document.getElementById('btn-cam').addEventListener('click', () => { hideWelcome(); this.enableWebcam(); });
    document.getElementById('btn-calib').addEventListener('click', () => this.startCalibration());
    document.getElementById('btn-mouse').addEventListener('click', () => this.toggleMouse());
    document.getElementById('btn-diffuse').addEventListener('click', () => this.triggerDiffusion());
    document.getElementById('btn-bias-down').addEventListener('click', () => this.adjustBias(-0.3));
    document.getElementById('btn-bias-up').addEventListener('click', () => this.adjustBias(0.3));
    document.getElementById('btn-hud').addEventListener('click', () => this.toggleHud());
    document.getElementById('btn-reset').addEventListener('click', () => this.resetAll());
    document.getElementById('btn-fs').addEventListener('click', () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });

    const onPtr = (clientX, clientY) => {
      this.mousePos = [
        Math.max(0.02, Math.min(0.98, clientX / Math.max(1, this.width))),
        Math.max(0.02, Math.min(0.98, clientY / Math.max(1, this.height))),
      ];
      this.mouseActive = true;
    };
    this.canvas.addEventListener('pointermove', e => onPtr(e.clientX, e.clientY));
    this.canvas.addEventListener('pointerdown', e => onPtr(e.clientX, e.clientY));

    window.addEventListener('keydown', e => {
      if (e.key === 'Tab') { e.preventDefault(); this.toggleHud(); }
      else if (e.key === ' ') { e.preventDefault(); this.triggerDiffusion(); }
      else if (e.key === 'c' || e.key === 'C') { this.startCalibration(); }
      else if (e.key === 'g' || e.key === 'G') { this.toggleMouse(); }
      else if (e.key === '+' || e.key === '=') { this.adjustBias(0.3); }
      else if (e.key === '-' || e.key === '_') { this.adjustBias(-0.3); }
      else if (e.key === 'r' || e.key === 'R') { this.resetAll(); }
    });
  }

  toggleHud() {
    this.showHud = !this.showHud;
    document.getElementById('btn-hud').classList.toggle('active', this.showHud);
  }

  toggleMouse() {
    this.useMouse = !this.useMouse;
    const btn = document.getElementById('btn-mouse');
    btn.classList.toggle('active', this.useMouse);
    btn.textContent = `Mouse Gaze: ${this.useMouse ? 'ON' : 'OFF'}`;
  }

  adjustBias(delta) {
    this.gazeBias = Math.max(0.4, Math.min(3.5, +(this.gazeBias + delta).toFixed(1)));
    this.statusEl.textContent = `Gaze attention bias set to +${this.gazeBias.toFixed(1)}`;
  }

  resetAll() {
    this.engine.reset();
    this.field = new GazeAttentionField(this.engine.words.length);
    this.phase = 'dwell';
    this.phaseTimer = 0;
    this.passNum = 1;
    this.computeLayout();
    this.statusEl.textContent = 'Canvas reset: gaze at words to anchor them in gold.';
  }

  startCalibration() {
    if (!this.camReady) {
      this.statusEl.textContent = 'Enable Webcam Eye Tracking first to run 4-corner eye calibration.';
      return;
    }
    this.calibStep = 0;
    this.calibHold = 0;
    this.calibRaw = [];
    this.calibTargets = [];
    this.statusEl.textContent = 'Calibration started: look steadily at each glowing amber ring.';
  }

  async enableWebcam() {
    if (this.camReady) return;
    this.statusEl.textContent = 'Starting webcam & loading MediaPipe multi-viewer iris tracker…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      this.video.srcObject = stream;
      await this.video.play();

      const vision = await import(MP_VISION_CDN);
      const fileset = await vision.FilesetResolver.forVisionTasks(MP_WASM_CDN);
      this.landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 4,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      this.camReady = true;
      this.useMouse = false;
      document.getElementById('btn-mouse').classList.remove('active');
      document.getElementById('btn-mouse').textContent = 'Mouse Gaze: OFF';
      const camBtn = document.getElementById('btn-cam');
      camBtn.textContent = 'Webcam Eyes Active';
      camBtn.classList.remove('primary');
      camBtn.classList.add('active');
      this.statusEl.textContent = this.calibration.calibrated
        ? 'Multi-viewer webcam iris tracking active (calibrated). Press [C] to recalibrate.'
        : 'Multi-viewer webcam iris tracking active. Press [C] for quick 4-corner calibration!';
    } catch (err) {
      console.error(err);
      this.statusEl.textContent = `Camera unavailable (${err.message || err}); using mouse/touch gaze.`;
    }
  }

  updateWebcamEyes(nowMs, dt) {
    if (!this.camReady || !this.landmarker || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    const res = this.landmarker.detectForVideo(this.video, nowMs);
    const viewers = [];
    if (res.faceLandmarks && res.faceLandmarks.length) {
      const order = res.faceLandmarks.map((_, i) => i).sort((a, b) => res.faceLandmarks[a][1].x - res.faceLandmarks[b][1].x);
      for (let slot = 0; slot < order.length; slot++) {
        const fi = order[slot];
        const lms = res.faceLandmarks[fi];
        let minX = 1, minY = 1, maxX = 0, maxY = 0;
        for (let i = 0; i < Math.min(468, lms.length); i++) {
          if (lms[i].x < minX) minX = lms[i].x;
          if (lms[i].y < minY) minY = lms[i].y;
          if (lms[i].x > maxX) maxX = lms[i].x;
          if (lms[i].y > maxY) maxY = lms[i].y;
        }

        // Euler angles from facial transformation matrix (port of _euler_from_fmat)
        let pitch = 0, yaw = 0;
        if (res.facialTransformationMatrixes && res.facialTransformationMatrixes[fi]) {
          const m = res.facialTransformationMatrixes[fi].data;
          const sy = Math.hypot(m[0], m[1]);
          if (sy > 1e-5) {
            pitch = Math.atan2(m[6], m[10]);
            yaw = Math.atan2(-m[2], sy);
          } else {
            pitch = Math.atan2(-m[9], m[5]);
            yaw = Math.atan2(-m[2], sy);
          }
        }

        const bs = {};
        if (res.faceBlendshapes && res.faceBlendshapes[fi]) {
          for (const c of res.faceBlendshapes[fi].categories) bs[c.categoryName] = c.score;
        }
        const blinking = (bs.eyeBlinkLeft || 0) > 0.55 && (bs.eyeBlinkRight || 0) > 0.55;

        const bsDx = 0.5 * (
          ((bs.eyeLookOutRight || 0) - (bs.eyeLookInRight || 0)) +
          ((bs.eyeLookInLeft || 0) - (bs.eyeLookOutLeft || 0))
        );
        const bsDy = 0.5 * (
          ((bs.eyeLookDownLeft || 0) - (bs.eyeLookUpLeft || 0)) +
          ((bs.eyeLookDownRight || 0) - (bs.eyeLookUpRight || 0))
        );

        let irisDx = 0, irisDy = 0;
        if (lms.length >= 478) {
          const lw = Math.abs(lms[133].x - lms[33].x) + 1e-5;
          const lh = Math.abs(lms[145].y - lms[159].y) + 1e-5;
          const lrx = ((lms[468].x - 0.5 * (lms[33].x + lms[133].x)) / lw) * 2.0;
          const lry = ((lms[468].y - 0.5 * (lms[159].y + lms[145].y)) / lh) * 2.0;

          const rw = Math.abs(lms[263].x - lms[362].x) + 1e-5;
          const rh = Math.abs(lms[374].y - lms[386].y) + 1e-5;
          const rrx = ((lms[473].x - 0.5 * (lms[362].x + lms[263].x)) / rw) * 2.0;
          const rry = ((lms[473].y - 0.5 * (lms[386].y + lms[374].y)) / rh) * 2.0;

          irisDx = -0.5 * (lrx + rrx);
          irisDy = 0.5 * (lry + rry);
        }

        const eyeDx = Math.max(-1.2, Math.min(1.2, 0.65 * bsDx + 0.35 * irisDx));
        const eyeDy = Math.max(-1.2, Math.min(1.2, 0.65 * bsDy + 0.35 * irisDy));
        const raw = [yaw, pitch, eyeDx, eyeDy];
        let [sx, sy] = this.calibration.predict(raw);

        if (this.smoothed.has(slot)) {
          const [px, py] = this.smoothed.get(slot);
          if (blinking) {
            sx = px; sy = py;
          } else {
            const speed = Math.hypot(sx - px, sy - py);
            const alpha = Math.max(0.14, Math.min(0.62, 0.14 + speed * 1.6));
            sx = (1 - alpha) * px + alpha * sx;
            sy = (1 - alpha) * py + alpha * sy;
          }
        }
        this.smoothed.set(slot, [sx, sy]);
        const conf = blinking ? 0.35 : Math.max(0.45, Math.min(1.0, 1.0 - Math.abs(yaw) * 0.6));
        viewers.push({ id: slot, x: sx, y: sy, confidence: conf, blinking, raw, box: [minX, minY, maxX, maxY] });
      }
    }
    this.camViewers = viewers;

    // 4-corner calibration hold sampling
    if (this.calibStep >= 0 && viewers.length > 0 && !viewers[0].blinking) {
      this.calibHold += dt;
      if (this.calibHold > 0.35) {
        this.calibRaw.push([...viewers[0].raw]);
        this.calibTargets.push(CALIBRATION_CORNERS[this.calibStep]);
      }
      if (this.calibHold >= 1.35) {
        this.calibStep++;
        this.calibHold = 0;
        if (this.calibStep >= CALIBRATION_CORNERS.length) {
          this.calibration.fit(this.calibRaw, this.calibTargets);
          this.calibStep = -1;
          this.statusEl.textContent = '4-corner eye calibration saved! Gaze across words to anchor them in gold.';
        }
      }
    }
  }

  getActiveViewers(nowSec) {
    const out = [...this.camViewers];
    if (this.useMouse && this.mouseActive) {
      out.push({ id: out.length, x: this.mousePos[0], y: this.mousePos[1], confidence: 0.96, blinking: false, raw: [0, 0, 0, 0] });
    }
    if (!out.length) {
      // Gentle simulated 2-reader demo until visitor moves pointer or enables webcam
      const unmasked = this.layouts.filter(tl => !tl.masked && tl.text.length >= 5);
      for (let i = 0; i < 2; i++) {
        if (nowSec >= this.demoNext[i]) {
          if (unmasked.length) {
            const pick = unmasked[Math.floor(Math.random() * unmasked.length)];
            this.demoTargets[i] = [
              Math.max(0.08, Math.min(0.92, pick.cx / Math.max(1, this.width))),
              Math.max(0.12, Math.min(0.88, pick.cy / Math.max(1, this.height))),
            ];
          }
          this.demoNext[i] = nowSec + 1.5 + Math.random() * 1.4;
        }
        const [tx, ty] = this.demoTargets[i];
        let [px, py] = this.demoPos[i];
        px = 0.88 * px + 0.12 * tx + Math.sin(nowSec * 2.1 + i * 2) * 0.002;
        py = 0.88 * py + 0.12 * ty + Math.cos(nowSec * 1.7 + i * 1.3) * 0.0015;
        this.demoPos[i] = [px, py];
        out.push({ id: i, x: px, y: py, confidence: 0.88, blinking: false, raw: [0, 0, 0, 0] });
      }
    }
    return out;
  }

  computeLayout() {
    const W = this.width, H = this.height;
    const area = W * H;
    const S = this.engine.words.length;
    this.fontPx = Math.max(17, Math.min(38, Math.round(Math.sqrt(area / Math.max(S * 7.2, 160)))));
    this.ctx.font = `400 ${this.fontPx}px Newsreader, Georgia, serif`;

    const marginX = Math.max(20, Math.round(W * 0.065));
    const topY = Math.max(66, Math.round(H * 0.105));
    const bottomLimit = H - 56;
    const maxX = W - marginX;
    const lineH = Math.round(this.fontPx * 1.46);
    const spaceW = this.ctx.measureText(' ').width;

    const layouts = [];
    let cx = marginX;
    let cy = topY;

    for (let i = 0; i < S; i++) {
      const masked = this.engine.masked[i];
      const text = masked ? (this.engine.ghosts[i] || '····') : this.engine.words[i];
      const w = Math.max(22, this.ctx.measureText(text).width);
      if (cx + w > maxX && cx > marginX + 1) {
        cx = marginX;
        cy += lineH;
      }
      if (cy + this.fontPx <= bottomLimit) {
        layouts.push({
          idx: i, text, masked, x: cx, y: cy, w, h: this.fontPx,
          cx: cx + w * 0.5, cy: cy + this.fontPx * 0.5,
        });
      }
      cx += w + spaceW;
    }
    this.layouts = layouts;
  }

  triggerDiffusion() {
    const { kept, gazeW } = this.field.selectAnchors(0.24, 10);
    this.field.resetForNewPass(kept);
    this.engine.startPass(kept, gazeW, this.gazeBias);
    this.phase = 'diffusing';
    this.phaseTimer = 0;
    this.stepAccum = 0;
    this.passNum++;
    this.computeLayout();
  }

  topAnchoredWords() {
    const pairs = [];
    for (let i = 0; i < this.engine.words.length; i++) {
      if (this.field.attention[i] > 0.25 && !this.engine.masked[i]) {
        pairs.push([this.field.attention[i], this.engine.words[i].replace(/[.,]/g, '')]);
      }
    }
    pairs.sort((a, b) => b[0] - a[0]);
    const seen = new Set();
    const out = [];
    for (const [, w] of pairs) {
      const lw = w.toLowerCase();
      if (lw.length >= 4 && !seen.has(lw)) { seen.add(lw); out.push(w); }
      if (out.length >= 6) break;
    }
    return out;
  }

  draw(nowSec, viewers) {
    const ctx = this.ctx;
    const W = this.width, H = this.height;

    ctx.fillStyle = '#07090d';
    ctx.fillRect(0, 0, W, H);

    // 1. Soft additive radial gaze halos beneath text
    const haloR = Math.max(116, 0.17 * Math.min(W, H));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < viewers.length; i++) {
      const v = viewers[i];
      const [r, g, b] = VIEWER_HALO_COLORS[i % VIEWER_HALO_COLORS.length];
      const gx = v.x * W, gy = v.y * H;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, haloR);
      grad.addColorStop(0, `rgba(${r},${g},${b},0.20)`);
      grad.addColorStop(0.55, `rgba(${r},${g},${b},0.06)`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gx, gy, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 2. Render every word with attention heat, amber-gold glow, golden underline, & mask shimmer
    ctx.font = `400 ${this.fontPx}px Newsreader, Georgia, serif`;
    ctx.textBaseline = 'top';

    for (const tl of this.layouts) {
      const att = this.field.attention[tl.idx];
      const inst = this.field.instantHeat[tl.idx];
      const flash = this.field.birthFlash[tl.idx];
      const isAnchor = this.field.anchorMask[tl.idx] === 1;

      if (tl.masked) {
        const wave = 0.5 + 0.5 * Math.sin(nowSec * 9.0 + tl.idx * 0.73);
        const cr = Math.round(32 + 26 * wave + 35 * inst);
        const cg = Math.round(48 + 34 * wave + 35 * inst);
        const cb = Math.round(68 + 46 * wave + 45 * inst);
        let txt = tl.text;
        if (((Math.floor(nowSec * 11) + tl.idx * 3) % 7) === 0) {
          const g = MASK_GLYPHS[(tl.idx + Math.floor(nowSec * 8)) % MASK_GLYPHS.length];
          txt = g.repeat(Math.max(2, Math.min(tl.text.length, 5)));
        }
        const jy = Math.sin(nowSec * 16.0 + tl.idx * 1.9) * 1.2;
        ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
        ctx.fillText(txt, tl.x, tl.y + jy);
      } else {
        const heat = Math.max(0, Math.min(1, att * 0.9 + inst * 0.55 + (isAnchor ? 0.28 : 0)));
        if (heat > 0.30) {
          const ga = Math.min(0.11, (heat - 0.30) * 0.16);
          ctx.fillStyle = `rgba(255, 198, 92, ${ga.toFixed(3)})`;
          ctx.fillRect(tl.x - 2, tl.y - 1, tl.w + 4, tl.h + 4);
        }

        const br = 98 + 157 * heat;
        const bg = 108 + 122 * heat - 14 * heat * heat;
        const bb = 126 + 52 * heat - 58 * heat * heat;

        const r = Math.round(Math.max(0, Math.min(255, br * (1 - flash) + 165 * flash)));
        const g = Math.round(Math.max(0, Math.min(255, bg * (1 - flash) + 245 * flash)));
        const b = Math.round(Math.max(0, Math.min(255, bb * (1 - flash) + 255 * flash)));

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(tl.text, tl.x, tl.y);

        if (att > 0.42) {
          const ua = Math.min(0.68, (att - 0.42) * 1.05);
          ctx.fillStyle = `rgba(255, 206, 112, ${ua.toFixed(3)})`;
          ctx.fillRect(tl.x, tl.y + tl.h + 2, tl.w, 1.8);
        }
      }
    }

    // 3. Subtle bottom timeline hairline showing dwell / diffusion cycle progress
    const progress = this.phase === 'diffusing'
      ? this.engine.stepIdx / Math.max(1, this.engine.totalSteps)
      : Math.min(1, this.phaseTimer / this.dwellSeconds);
    ctx.fillStyle = '#161a22';
    ctx.fillRect(40, H - 12, W - 80, 2);
    ctx.fillStyle = this.phase === 'diffusing' ? '#78e1ff' : '#f5c36c';
    ctx.fillRect(40, H - 12, (W - 80) * progress, 2);

    // 4. Interactive 4-Corner Eye Calibration Overlay ([C])
    if (this.calibStep >= 0) {
      const [tx, ty] = CALIBRATION_CORNERS[this.calibStep];
      const cx = tx * W, cy = ty * H;
      const frac = Math.min(1, this.calibHold / 1.35);
      ctx.fillStyle = 'rgba(5, 7, 11, 0.72)';
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = '#ffd278';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 30 - 12 * frac, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#fff0c8';
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '500 14px "JetBrains Mono", monospace';
      ctx.fillStyle = '#ebf0f7';
      ctx.textAlign = 'center';
      ctx.fillText(`EYE CALIBRATION (${this.calibStep + 1}/4): Look steadily at the glowing ring…`, W * 0.5, H * 0.5);
      ctx.textAlign = 'left';
    }

    // 5. Operator Studio HUD ([Tab])
    if (this.showHud) {
      const top = this.topAnchoredWords();
      ctx.fillStyle = 'rgba(8, 12, 18, 0.86)';
      ctx.fillRect(0, 50, W, 44);
      ctx.font = '400 12px "JetBrains Mono", monospace';
      ctx.fillStyle = '#d7f0ff';
      ctx.fillText(
        `GAZE-TEXT | PASS #${this.passNum} | PHASE: ${this.phase.toUpperCase()} | VIEWERS: ${viewers.length} | BIAS: +${this.gazeBias.toFixed(1)} | ${this.fps.toFixed(1)} FPS | CALIB: ${this.calibration.calibrated ? 'YES' : 'DEFAULT'}`,
        16, 57,
      );
      ctx.fillStyle = '#f5ce82';
      ctx.fillText(
        `ANCHORS: ${top.length ? top.join(', ') : '(scanning…)'}  |  [Tab]HUD [Space]Re-Diffuse [C]Calib [G]Mouse [+/-]Bias [R]Reset`,
        16, 75,
      );

      for (let i = 0; i < viewers.length; i++) {
        const v = viewers[i];
        const [r, g, b] = VIEWER_HALO_COLORS[i % VIEWER_HALO_COLORS.length];
        const gx = v.x * W, gy = v.y * H;
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(gx, gy, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(`V${i + 1}`, gx + 18, gy - 6);
      }

      // Corner webcam feed + tracked face bounding boxes
      if (this.camReady && this.video.readyState >= 2) {
        const cw = 184, ch = 138;
        const px = W - cw - 16, py = H - ch - 52;
        ctx.save();
        ctx.translate(px + cw, py);
        ctx.scale(-1, 1);
        ctx.drawImage(this.video, 0, 0, cw, ch);
        ctx.restore();
        ctx.strokeStyle = '#6ed2f5';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px, py, cw, ch);
        for (const v of this.camViewers) {
          if (!v.box) continue;
          const [x0, y0, x1, y1] = v.box;
          const bx = px + (1 - x1) * cw;
          const bw = (x1 - x0) * cw;
          const by = py + y0 * ch;
          const bh = (y1 - y0) * ch;
          ctx.strokeStyle = '#f5c774';
          ctx.strokeRect(bx, by, bw, bh);
        }
      }
    }
  }

  loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.fps = this.fps * 0.9 + (1 / dt) * 0.1;

    this.updateWebcamEyes(now, dt);
    const viewers = this.getActiveViewers(now * 0.001);

    if (this.calibStep < 0) {
      if (this.phase === 'dwell') {
        this.phaseTimer += dt;
        this.field.update(dt, this.layouts, viewers, this.width, this.height, true);
        if (this.phaseTimer >= this.dwellSeconds) {
          this.triggerDiffusion();
        }
      } else {
        this.field.update(dt, this.layouts, viewers, this.width, this.height, false);
        this.stepAccum += dt;
        while (this.stepAccum >= 0.075 && !this.engine.done) {
          this.stepAccum -= 0.075;
          const born = this.engine.step();
          if (born.length) {
            this.field.triggerBirth(born);
            this.computeLayout();
          }
        }
        if (this.engine.done) {
          this.phase = 'dwell';
          this.phaseTimer = 0;
        }
      }
    }

    this.draw(now * 0.001, viewers);
    requestAnimationFrame(ts => this.loop(ts));
  }
}

new GazeTextApp().init();
