import { EyeTracker, GRID, createLandmarker, medianSample } from './gaze-tracker.js';

const VIEWER_HALO_COLORS = [
  [255, 196, 108], // Warm amber-gold
  [126, 224, 255], // Pale cyan-ice
  [255, 146, 168], // Soft rose
  [168, 240, 188], // Sage-mint
];

const MASK_GLYPHS = ['·', '░', '▒', '∘', '∶', '⋯'];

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
          for (const cl of BASINS[name].clauses) {
            if (cl.includes(' ' + clean + ' ') || cl.startsWith(clean + ' ')) {
              scores[name] += w * 0.65;
              break;
            }
          }
        }
      }
    }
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

    const targets = [...this.words];
    let i = 0;
    while (i < S) {
      if (keptMask[i]) { i++; continue; }
      let j = i;
      while (j < S && !keptMask[j]) j++;
      const spanLen = j - i;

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

    const maskedIndices = [];
    for (let idx = 0; idx < S; idx++) {
      this.masked[idx] = !keptMask[idx];
      if (!keptMask[idx]) {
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
// 2. Gaze Attention Field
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
// 3. Main Interactive GAZE-TEXT Installation Controller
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
    this.tracker = new EyeTracker();
    this.landmarker = null;
    this.camReady = false;
    this.camViewers = [];
    this.lastInference = -1;
    this.lastVideoTime = -1;
    this.scan = null;
    this.previewUntil = 0;

    this.phase = 'dwell';
    this.phaseTimer = 0;
    this.dwellSeconds = 6.5;
    this.stepAccum = 0;
    this.passNum = 1;
    this.gazeBias = 1.6;
    this.layouts = [];
    this.fontPx = 28;
    this.fps = 60;
    this.lastFrame = performance.now();

    this.demoTargets = [[0.32, 0.36], [0.68, 0.64]];
    this.demoPos = [[0.32, 0.36], [0.68, 0.64]];
    this.demoNext = [0, 0];
  }

  init() {
    this.bindUI();
    if (this.showHud) {
      document.getElementById('btn-hud').classList.add('active');
      document.getElementById('hud').classList.add('open');
    }
    this.resize();
    window.addEventListener('resize', () => this.resize());
    const toolbar = document.querySelector('.topbar');
    if (toolbar) new ResizeObserver(() => this.resize()).observe(toolbar);
    document.fonts?.ready.then(() => this.fitText());
    document.fonts?.load('400 28px Newsreader').then(() => this.fitText(), () => {});
    window.addEventListener('pagehide', () => this.stopWebcam('Camera off.'));
    this.statusEl.setAttribute('role', 'status');
    if (this.cameraHint()) this.statusEl.textContent = this.cameraHint();
    this.loop(performance.now());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.max(2, Math.floor(this.width * dpr));
    this.canvas.height = Math.max(2, Math.floor(this.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.barBottom = Math.max(54, ...Array.from(document.querySelectorAll('.topbar .cluster, #btn-cam, #btn-fs'),
      el => el.getBoundingClientRect().bottom).filter(y => y < this.height * 0.4));
    this.paintBackdrop();
    this.fitText();
  }

  // Deep-water Aero backdrop with aurora arcs, painted once per resize
  paintBackdrop() {
    const W = this.width, H = this.height;
    const bd = this.backdrop = this.backdrop || document.createElement('canvas');
    bd.width = Math.max(2, Math.round(W));
    bd.height = Math.max(2, Math.round(H));
    const c = bd.getContext('2d');
    const base = c.createLinearGradient(0, 0, 0, H);
    base.addColorStop(0, '#020c24');
    base.addColorStop(0.6, '#041c48');
    base.addColorStop(1, '#083a7c');
    c.fillStyle = base;
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = 'lighter';
    const M = Math.max(W, H);
    const arcs = [
      [W * 0.10, H * 1.10 + M * 0.62, M * 1.02, '46,150,255', 0.17],
      [W * 0.70, H * 1.12 + M * 1.40, M * 1.58, '60,205,255', 0.15],
      [W * 1.12, H * 1.02 + M * 0.62, M * 0.86, '255,122,41', 0.13],
    ];
    for (const [x, y, r, rgb, a] of arcs) {
      const g = c.createRadialGradient(x, y, r * 0.72, x, y, r);
      g.addColorStop(0, `rgba(${rgb},0)`);
      g.addColorStop(0.80, `rgba(${rgb},${a * 0.22})`);
      g.addColorStop(0.985, `rgba(${rgb},${a})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
  }

  // Vertical band left free for prose by the glass bars and open HUD
  textBand() {
    const box = sel => document.querySelector(sel)?.getBoundingClientRect();
    const top = (box('.topbar .cluster')?.bottom || 60) + 20;
    let bottom = (box('.controls')?.top || this.height - 60) - 16;
    const tools = box('.topbar .cluster:last-child');
    if (tools && tools.top > this.height * 0.5) bottom = Math.min(bottom, tools.top - 16);
    if (this.showHud) {
      const hud = box('#hud');
      if (hud && hud.height) bottom = Math.min(bottom, hud.top - 16);
    }
    return [Math.round(top), Math.round(bottom)];
  }

  fitText() {
    this.band = this.textBand();
    let px = 54;
    for (; px > 15; px--) {
      this.fontPx = px;
      this.computeLayout();
      const last = this.layouts[this.layouts.length - 1];
      const spare = Math.round(px * 1.46) * 0.6;
      if (this.layouts.length === this.engine.words.length && last && last.y + px + spare <= this.band[1]) break;
    }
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

    this.clearButton = document.getElementById('btn-clear-calib');
    if (this.clearButton) {
      this.clearButton.hidden = !this.tracker.calibration.calibrated;
      this.clearButton.addEventListener('click', () => this.clearCalibration());
    }

    this.canvas.addEventListener('click', event => this.onCanvasClick(event));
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
      if (e.key === 'Escape' && this.scan) {
        this.scan = null;
        this.statusEl.textContent = 'Calibration closed.';
      } else if (e.shiftKey && e.key.toLowerCase() === 'r') this.clearCalibration();
      else if (e.key === 'Tab') { e.preventDefault(); this.toggleHud(); }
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
    this.previewUntil = 0;
    document.getElementById('btn-hud').classList.toggle('active', this.showHud);
    document.getElementById('hud').classList.toggle('open', this.showHud);
    this.fitText();
  }

  toggleMouse() {
    this.setMouse(!this.useMouse);
  }

  adjustBias(delta) {
    this.gazeBias = Math.max(0.4, Math.min(3.5, +(this.gazeBias + delta).toFixed(1)));
    this.statusEl.textContent = `Gaze attention bias set to +${this.gazeBias.toFixed(1)}`;
  }

  resetAll() {
    this.scan = null;
    this.engine.reset();
    this.field = new GazeAttentionField(this.engine.words.length);
    this.phase = 'dwell';
    this.phaseTimer = 0;
    this.passNum = 1;
    this.fitText();
    this.statusEl.textContent = 'Canvas reset: gaze at words to anchor them in gold.';
  }

  startCalibration() {
    if (!this.camReady) {
      this.statusEl.textContent = this.cameraHint() || 'Enable the webcam first, then press C to calibrate.';
      return;
    }
    const top = Math.min(0.35, (this.barBottom + 36) / this.height);
    const bottom = Math.max(0.65, 1 - 110 / this.height);
    const grid = GRID.map(([x, y]) => [x, Math.min(bottom, Math.max(top, y))]);
    this.scan = { grid, rows: [], samples: [], elapsed: 0 };
    this.statusEl.textContent = 'Look at each ring for 0.8 s or click it while looking. Esc cancels.';
  }

  clearCalibration() {
    this.scan = null;
    this.tracker.calibration.clear();
    if (this.clearButton) this.clearButton.hidden = true;
    this.statusEl.textContent = 'Saved eye calibration cleared. Press C to start a new scan.';
  }

  cameraHint() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return 'Webcam access requires HTTPS or localhost and a supported browser. Mouse and touch are available.';
    }
    return '';
  }

  setMouse(enabled) {
    this.useMouse = enabled;
    const btn = document.getElementById('btn-mouse');
    btn.classList.toggle('active', enabled);
    btn.textContent = `Mouse Gaze: ${enabled ? 'ON' : 'OFF'}`;
  }

  stopWebcam(message) {
    this.camReady = false;
    this.scan = null;
    this.camViewers = [];
    this.tracker.tracks = [];
    if (this.frameId != null) this.video.cancelVideoFrameCallback?.(this.frameId);
    this.video.srcObject?.getTracks().forEach(track => track.stop());
    this.video.srcObject = null;
    this.closeLandmarker();
    this.setMouse(true);
    const btn = document.getElementById('btn-cam');
    btn.textContent = 'Enable Webcam Eyes';
    btn.classList.remove('active');
    btn.classList.add('primary');
    const feed = document.getElementById('hud-feed');
    if (feed) feed.getContext('2d').clearRect(0, 0, feed.width, feed.height);
    this.fitText();
    this.statusEl.textContent = message;
  }

  closeLandmarker() {
    try { this.landmarker?.close(); }
    catch (error) { console.warn('Could not release the face detector.', error); }
    this.landmarker = null;
  }

  async loadDelegate(delegate) {
    this.delegate = delegate;
    this.landmarker = await createLandmarker(delegate);
  }

  async enableWebcam() {
    if (this.starting || this.recovering) return;
    if (this.camReady) return this.stopWebcam('Camera off. Mouse and touch are active.');
    const hint = this.cameraHint();
    if (hint) return this.stopWebcam(hint);
    this.starting = true;
    this.statusEl.textContent = 'Starting webcam and loading the iris tracker…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      this.video.srcObject = stream;
      await this.video.play();
      const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
      if (gl) {
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '';
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        if (!/swiftshader|llvmpipe|softpipe|software rasterizer/i.test(renderer)) {
          try { await this.loadDelegate('GPU'); }
          catch (error) { console.warn('GPU initialization failed. Retrying on CPU.', error); }
        }
      }
      if (!this.landmarker) await this.loadDelegate('CPU');
      const [track] = stream.getVideoTracks();
      if (track.readyState === 'ended') throw new Error('Camera disconnected');
      track.onended = () => this.stopWebcam('Camera disconnected. Mouse and touch are active.');
      this.camReady = true;
      this.setMouse(false);
      const btn = document.getElementById('btn-cam');
      btn.textContent = 'Stop Webcam';
      btn.classList.remove('primary');
      btn.classList.add('active');
      this.previewUntil = performance.now() + 6000;
      this.fitText();
      this.statusEl.textContent = this.tracker.calibration.calibrated
        ? 'Calibration loaded. Click words to refine, C to recalibrate, Shift+R to clear.'
        : 'Press C for a 9-point calibration. Tab toggles the Studio HUD.';
      this.scheduleFrame();
    } catch (error) {
      this.stopWebcam(`Camera unavailable (${error.message}). Using mouse and touch.`);
    } finally {
      this.starting = false;
    }
  }

  scheduleFrame() {
    if (this.video.requestVideoFrameCallback) {
      this.frameId = this.video.requestVideoFrameCallback(now => this.updateWebcamEyes(now));
    }
  }

  updateWebcamEyes(now) {
    if (!this.camReady || this.recovering) return;
    if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
      const ms = Math.max(this.lastInference + 1, Math.round(now));
      this.lastInference = ms;
      let result;
      try {
        result = this.landmarker.detectForVideo(this.video, ms);
      } catch (error) {
        this.recoverCamera(error);
        return;
      }
      this.camViewers = this.tracker.update(result, this.video, ms);
      if (this.scan) this.sampleCalibration(ms);
    }
    this.scheduleFrame();
  }

  async recoverCamera(error) {
    if (this.delegate === 'CPU') {
      this.stopWebcam(`Tracking stopped (${error.message}). Mouse and touch are active.`);
      return;
    }
    this.recovering = true;
    this.camViewers = [];
    const stream = this.video.srcObject;
    this.statusEl.textContent = 'Retrying eye tracking on CPU…';
    try {
      this.closeLandmarker();
      const cpu = await createLandmarker('CPU');
      if (stream !== this.video.srcObject) return cpu.close();
      this.landmarker = cpu;
      this.delegate = 'CPU';
      this.statusEl.textContent = 'CPU tracking active. C calibrates, Tab opens Studio HUD.';
      this.scheduleFrame();
    } catch (failure) {
      this.stopWebcam(`Eye tracker unavailable (${failure.message}). Using mouse and touch.`);
    } finally {
      this.recovering = false;
    }
  }

  sampleCalibration(ms) {
    const scan = this.scan;
    const reader = this.camViewers[0];
    const delta = ms - scan.last;
    scan.last = ms;
    if (!reader || reader.blinking || this.camViewers.length !== 1 || delta > 250) {
      scan.elapsed = 0;
      scan.samples = [];
      return;
    }
    scan.elapsed += delta || 0;
    if (scan.elapsed < 210) return;
    if (scan.check) {
      const error = Math.hypot((reader.x - 0.5) * this.width, (reader.y - 0.5) * this.height);
      scan.samples.push([error]);
      if (scan.elapsed >= 1500) {
        const px = Math.round(medianSample(scan.samples)[0]);
        this.statusEl.textContent = `${scan.check} · Center error ${px}px · Click words to refine · C retry · Shift+R clear`;
        this.scan = null;
        this.phaseTimer = 0;
      }
      return;
    }
    scan.samples.push(reader.raw);
    if (scan.elapsed >= 800 && scan.samples.length >= 3) this.acceptPoint();
  }

  acceptPoint() {
    const scan = this.scan;
    scan.rows.push({ raw: medianSample(scan.samples), target: scan.grid[scan.rows.length] });
    scan.samples = [];
    scan.elapsed = 0;
    if (scan.rows.length < GRID.length) return;
    const saved = this.tracker.calibration.fit(scan.rows);
    if (!saved) {
      this.statusEl.textContent = 'Scan unclear. Keep your head steady and follow all nine rings. Press C to retry.';
      this.scan = null;
      return;
    }
    scan.check = saved === true ? 'Calibration saved' : 'Session only';
    if (this.clearButton) this.clearButton.hidden = false;
    this.statusEl.textContent = 'Look at the center dot to check accuracy.';
  }

  onCanvasClick(event) {
    const { clientX: x, clientY: y } = event;
    const reader = this.camViewers[0];
    if (!this.camReady || this.camViewers.length !== 1 || reader.blinking ||
        performance.now() - this.lastInference > 200) return;
    if (this.scan) {
      if (this.scan.check) return;
      const [tx, ty] = this.scan.grid[this.scan.rows.length];
      if (Math.hypot(tx * this.width - x, ty * this.height - y) < 38 && this.scan.samples.length) {
        this.acceptPoint();
      }
      return;
    }
    if (this.phase !== 'dwell') return;
    const word = this.layouts.find(t => !t.masked && x >= t.x && x <= t.x + t.w &&
      y >= t.y && y <= t.y + t.h);
    if (word && this.tracker.calibration.refine(reader.raw, [x / this.width, y / this.height])) {
      this.statusEl.textContent = `Refined on “${word.text}” · C recalibrate · Shift+R clear`;
    }
  }

  getActiveViewers(nowSec) {
    const out = [...this.camViewers];
    if (this.useMouse && this.mouseActive) {
      out.push({ id: out.length, x: this.mousePos[0], y: this.mousePos[1], confidence: 0.96, blinking: false, raw: [0, 0, 0, 0] });
    }
    if (!out.length && !this.camReady && !this.starting && !this.mouseActive) {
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

  previewSize() {
    const w = Math.min(220, this.width * 0.34, this.height * 0.32);
    return { w, h: w * (this.video.videoHeight / this.video.videoWidth || 0.75) };
  }

  computeLayout() {
    const W = this.width, H = this.height;
    const S = this.engine.words.length;
    this.ctx.font = `400 ${this.fontPx}px Newsreader, Georgia, serif`;

    const marginX = Math.max(20, Math.round(W * 0.065));
    const [topY, bottomLimit] = this.band || [66, H - 56];
    const maxX = W - marginX;
    const lineH = Math.round(this.fontPx * 1.46);
    const spaceW = this.ctx.measureText(' ').width;

    const layouts = [];
    let cx = marginX;
    let cy = topY;

    for (let i = 0; i < S; i++) {
      const masked = this.engine.masked[i];
      const text = masked ? (this.engine.ghosts[i] || '····') : this.engine.words[i];
      const w = Math.max(this.fontPx * 0.45, this.ctx.measureText(text).width);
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
    if (this.scan) return;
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

    if (this.backdrop) ctx.drawImage(this.backdrop, 0, 0, W, H);
    else { ctx.fillStyle = '#04183c'; ctx.fillRect(0, 0, W, H); }

    // 1. Soft additive radial gaze halos beneath text
    const haloR = Math.max(116, 0.17 * Math.min(W, H));
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < viewers.length; i++) {
      const v = viewers[i];
      const [r, g, b] = VIEWER_HALO_COLORS[i % VIEWER_HALO_COLORS.length];
      const gx = v.x * W, gy = v.y * H;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, haloR);
      grad.addColorStop(0, `rgba(${r},${g},${b},0.26)`);
      grad.addColorStop(0.55, `rgba(${r},${g},${b},0.08)`);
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
        const cr = Math.round(44 + 34 * wave + 35 * inst);
        const cg = Math.round(112 + 52 * wave + 35 * inst);
        const cb = Math.round(176 + 60 * wave + 19 * inst);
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

        const br = 158 + 97 * heat;
        const bg = 190 + 34 * heat - 14 * heat * heat;
        const bb = 226 - 60 * heat - 62 * heat * heat;

        const r = Math.round(Math.max(0, Math.min(255, br * (1 - flash) + 165 * flash)));
        const g = Math.round(Math.max(0, Math.min(255, bg * (1 - flash) + 245 * flash)));
        const b = Math.round(Math.max(0, Math.min(255, bb * (1 - flash) + 255 * flash)));

        ctx.fillStyle = `rgb(${r},${g},${b})`;
        if (heat > 0.5) {
          ctx.shadowColor = `rgba(255, 150, 40, ${((heat - 0.5) * 1.5).toFixed(3)})`;
          ctx.shadowBlur = this.fontPx * 0.5;
        }
        ctx.fillText(tl.text, tl.x, tl.y);
        ctx.shadowBlur = 0;

        if (att > 0.42) {
          const ua = Math.min(0.68, (att - 0.42) * 1.05);
          ctx.fillStyle = `rgba(255, 206, 112, ${ua.toFixed(3)})`;
          ctx.fillRect(tl.x, tl.y + tl.h + 2, tl.w, 1.8);
        }
      }
    }

    // 3. Aero glass timeline tube showing dwell / diffusion cycle progress
    const progress = this.phase === 'diffusing'
      ? this.engine.stepIdx / Math.max(1, this.engine.totalSteps)
      : Math.min(1, this.phaseTimer / this.dwellSeconds);
    const tube = (w, top, mid, low) => {
      if (w < 6) return;
      const g = ctx.createLinearGradient(0, H - 15, 0, H - 9);
      g.addColorStop(0, top); g.addColorStop(0.5, mid); g.addColorStop(1, low);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(22, H - 15, w, 6, 3);
      ctx.fill();
    };
    tube(W - 44, 'rgba(0,8,30,0.75)', 'rgba(8,40,92,0.7)', 'rgba(130,200,255,0.4)');
    if (this.phase === 'diffusing') tube((W - 44) * progress, '#e6fbff', '#2ea8ff', '#8fe6ff');
    else tube((W - 44) * progress, '#ffe3bd', '#ff6a1f', '#ffc861');

    // 4. 9-Point Eye Calibration Overlay or Studio HUD update
    if (this.scan) this.drawCalibration();
    if (this.showHud) {
      if (nowSec - (this.hudAt || 0) > 0.15) { this.hudAt = nowSec; this.updateHud(viewers); }
      if (this.camReady && this.video.readyState >= 2) this.drawFeed();
    }

    // 5. Keep the gaze reticle visible for webcam readers even when HUD is closed
    if (!this.scan || this.scan.check) {
      viewers.forEach((v, i) => {
        if (!v.eyes && !this.showHud) return;
        const color = `rgb(${VIEWER_HALO_COLORS[i % 4].join(',')})`;
        ctx.save();
        ctx.translate(v.x * W, v.y * H);
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.shadowColor = '#020c24';
        ctx.shadowBlur = 6;
        ctx.lineWidth = 1.8;
        if (v.blinking) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, 2 * Math.PI);
        ctx.fill();
        if (this.showHud) {
          ctx.setLineDash([]);
          ctx.font = '500 12px "JetBrains Mono", monospace';
          ctx.fillText(`V${i + 1}`, 20, -6);
        }
        ctx.restore();
      });
    }

    // Floating eye-lock preview during calibration or initial camera acquisition when HUD is closed
    if (this.camReady && this.video.readyState >= 2 &&
        (this.scan || (!this.showHud && (!this.camViewers.length || nowSec * 1000 < this.previewUntil)))) {
      this.drawPreview();
    }
  }

  updateHud(viewers) {
    const set = (id, v) => { const el = document.getElementById(id); if (el && el.textContent !== v) el.textContent = v; };
    const top = this.topAnchoredWords();
    const calibState = this.tracker.calibration.calibrated
      ? (this.camReady ? `9-PT (${this.delegate})` : '9-PT SAVED')
      : (this.camReady ? `DEFAULT (${this.delegate})` : 'DEFAULT');
    set('hud-pass', String(this.passNum));
    set('hud-phase', this.phase.toUpperCase());
    set('hud-viewers', String(viewers.length));
    set('hud-bias', `+${this.gazeBias.toFixed(1)}`);
    set('hud-calib', calibState);
    set('hud-fps', this.fps.toFixed(1));
    set('hud-anchors', top.length ? `Anchored: ${top.join(', ')}` : 'Scanning for anchors');
  }

  drawEyeOverlay(ctx, w, h) {
    for (const viewer of this.camViewers) {
      if (!viewer.eyes) continue;
      ctx.strokeStyle = '#8ee5ff';
      ctx.lineWidth = 1.5;
      for (const { outline, iris } of viewer.eyes) {
        ctx.beginPath();
        for (const p of outline) ctx.lineTo((1 - p.x) * w, p.y * h);
        ctx.closePath();
        ctx.stroke();
        if (viewer.blinking) continue;
        ctx.fillStyle = '#ffcc60';
        ctx.beginPath();
        ctx.arc((1 - iris.x) * w, iris.y * h, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawFeed() {
    const cv = document.getElementById('hud-feed');
    if (!cv) return;
    const c = cv.getContext('2d');
    const cw = cv.width, ch = cv.height;
    c.save();
    c.translate(cw, 0);
    c.scale(-1, 1);
    c.drawImage(this.video, 0, 0, cw, ch);
    c.restore();
    this.drawEyeOverlay(c, cw, ch);
  }

  drawCalibration() {
    const ctx = this.ctx, scan = this.scan;
    const [tx, ty] = scan.check ? [0.5, 0.5] : scan.grid[scan.rows.length];
    ctx.save();
    ctx.fillStyle = 'rgba(2, 13, 38, 0.84)';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.translate(tx * this.width, ty * this.height);
    ctx.textAlign = 'center';
    ctx.font = '500 12px "JetBrains Mono", monospace';
    ctx.fillStyle = '#ffdf99';
    ctx.fillText(scan.check ? 'CHECK' : `${scan.rows.length + 1} / 9`, 0, ty > 0.6 ? -47 : 35);
    ctx.shadowColor = '#ffb449';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(130, 200, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.strokeStyle = '#ffc268';
    ctx.beginPath();
    const fraction = Math.min(1, scan.elapsed / (scan.check ? 1500 : 800));
    ctx.arc(0, 0, 24, -Math.PI / 2, (2 * fraction - 0.5) * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  drawPreview() {
    const ctx = this.ctx;
    const { w, h } = this.previewSize();
    const moveLeft = this.scan && !this.scan.check && GRID[this.scan.rows.length][0] > 0.5;
    const px = moveLeft ? 16 : this.width - w - 16;
    const py = this.height - h - 96;
    ctx.save();
    ctx.translate(px, py);
    ctx.beginPath();
    ctx.roundRect(-2, -2, w + 4, h + 30, 14);
    ctx.fillStyle = 'rgba(4, 18, 46, 0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(160, 218, 255, 0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, [12, 12, 0, 0]);
    ctx.clip();
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(this.video, 0, 0, w, h);
    ctx.restore();
    this.drawEyeOverlay(ctx, w, h);
    ctx.restore();

    const readers = this.camViewers;
    const label = !readers.length ? 'Finding eyes…' : this.scan && readers.length > 1 ?
      'One reader only' : readers[0].blinking ? 'Blink · held' : `Eyes locked · ${readers.length}`;
    ctx.fillStyle = readers.length ? '#8ee5ff' : '#ffd278';
    ctx.font = '500 11.5px "JetBrains Mono", monospace';
    ctx.fillText(label, 10, h + 8, w - 20);
    ctx.restore();
  }

  loop(now) {
    const elapsed = (now - this.lastFrame) / 1000;
    const dt = Math.min(0.05, Math.max(0.001, elapsed));
    this.lastFrame = now;
    if (elapsed > 0) this.fps = 1 / (0.9 / this.fps + 0.1 * elapsed);

    if (this.camReady && !this.video.requestVideoFrameCallback && this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      this.updateWebcamEyes(now);
    }
    if (now - this.lastInference > 450) this.camViewers = [];
    const viewers = this.getActiveViewers(now * 0.001);

    if (!this.scan) {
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

export const app = new GazeTextApp();
app.init();
