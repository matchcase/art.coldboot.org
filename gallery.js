/* The two living specimens on the exhibition page.

   Mirror reuses the installation's WebGL2 3D Gaussian splat renderer directly
   inside the specimen frame. Gazer previews the monochrome masked-diffusion
   passage using recorded DistilBERT outputs so the catalogue page opens
   immediately without fetching model weights until the visitor enters Gazer.
   Neither specimen requests a camera, both pause off-screen, and the still
   underneath each canvas remains visible if WebGL2 or Canvas cannot start. */

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

/* ---------------------------------------------------------------- driver */

const specimens = [];
let frame = 0;
let last = 0;

function tick(now) {
  const dt = clamp((now - last) / 1000, 0.001, 0.05);
  last = now;
  let running = false;
  for (const s of specimens) {
    if (s.visible) {
      running = true;
      s.draw(dt);
    }
  }
  frame = running ? requestAnimationFrame(tick) : 0;
}

function exhibit(element, draw) {
  const specimen = { draw, visible: false };
  specimens.push(specimen);
  new IntersectionObserver(entries => {
    specimen.visible = entries.at(-1).isIntersecting;
    if (specimen.visible && !frame) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }).observe(element);
}

/* ---------------------------------------------------------------- Mirror */

const FIRST_REST = 24;
const REST = 38;

// The catalogue can be served with the earlier installation modules.
// Use their still renderer only, applying the same diffusion in glass space.
function catalogueDissolve(portrait, stride) {
  let surface;
  return (from, to, phase, pose) => {
    if (!phase) return portrait.update(from, from, 0, pose, 0);
    surface ??= new Float32Array(from.length);
    const blend = smooth(0.18, 0.82, phase);
    for (let i = 0; i < surface.length; i++) surface[i] = mix(from[i], to[i], blend);
    portrait.update(surface, surface, 0, pose, 0);
    const { frame, points } = portrait;
    const energy = Math.sin(Math.PI * phase) ** 2;
    const width = 1 + 0.85 * energy;
    for (let i = 0, k = 0; i < points.length; i++, k += stride) {
      const p = points[i];
      frame[k] += energy * 0.50 * p.dx;
      frame[k + 1] += energy * 0.38 * p.dy;
      frame[k + 2] += energy * 0.55 * p.dz;
      frame[k + 3] *= (1 - 0.38 * energy) / (frame[k + 3] < 0 ? width : 1);
      // Axis vectors occupy xyz, with RGB in the three w components.
      for (let j = k + 4; j < k + stride; j += 4) {
        frame[j] *= width;
        frame[j + 1] *= width;
        frame[j + 2] *= width;
      }
    }
    return energy;
  };
}

function hasWebGL2() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}

async function mirror(root) {
  if (!hasWebGL2()) return;
  const [{ loadFace }, { Memory, gallery }, { Portrait, STRIDE, REST_POSE, DISSOLVE_SECONDS }, { Projection }] = await Promise.all([
    import('./mirror/canonical.js'),
    import('./mirror/memory.js'),
    import('./mirror/portrait.js'),
    import('./mirror/projection.js'),
  ]);

  const [face, seeds] = await Promise.all([loadFace(), gallery()]);
  const canvas = root.querySelector('canvas');
  const memory = new Memory(seeds);
  const portrait = new Portrait(face);
  const projection = new Projection(canvas, new URLSearchParams('mode=orbit3d&specimen=1'));

  let turn = 0;
  let active = portrait.synthesize(await memory.contributors(turn));
  let target = null;
  let pending = false;

  const hero = REST_POSE ?? { yaw: -0.04, pitch: -0.02, roll: 0 };
  const duration = DISSOLVE_SECONDS ?? 7.2;
  const update = DISSOLVE_SECONDS ? portrait.update.bind(portrait) : catalogueDissolve(portrait, STRIDE);
  const pose = { ...hero };
  const pointer = { yaw: 0, pitch: 0 };
  root.addEventListener('pointermove', e => {
    if (motion.matches || e.pointerType === 'touch') return;
    const box = root.getBoundingClientRect();
    pointer.yaw = -0.04 * clamp(2 * (e.clientX - box.left) / box.width - 1, -1, 1);
    pointer.pitch = 0.02 * clamp(2 * (e.clientY - box.top) / box.height - 1, -1, 1);
  }, { passive: true });
  const release = () => { pointer.yaw = pointer.pitch = 0; };
  root.addEventListener('pointerleave', release);
  root.addEventListener('pointercancel', release);

  let width = 0;
  let height = 0;
  let dirty = true;
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    width = w;
    height = h;
    dirty = true;
    projection.resize(w, h);
  }

  canvas.addEventListener('webglcontextlost', () => root.classList.remove('live'));
  canvas.addEventListener('webglcontextrestored', () => {
    dirty = true;
    root.classList.add('live');
  });

  let rest = FIRST_REST;
  let elapsed = 0;

  async function nextChimera() {
    if (pending || target) return;
    pending = true;
    try {
      turn += 1;
      const donors = await memory.contributors(turn);
      target = portrait.synthesize(donors);
      elapsed = 0;
    } finally {
      pending = false;
    }
  }

  exhibit(root, dt => {
    resize();
    if (!width || !height) return;
    if (motion.matches) release();
    const yaw = hero.yaw + pointer.yaw;
    const pitch = hero.pitch + pointer.pitch;
    const delta = Math.abs(yaw - pose.yaw) + Math.abs(pitch - pose.pitch);
    const k = motion.matches || delta < 0.0001 ? 1 : ease(0.7, dt);
    pose.yaw += (yaw - pose.yaw) * k;
    pose.pitch += (pitch - pose.pitch) * k;

    if (target) {
      elapsed += dt;
      if (elapsed >= duration || motion.matches) {
        active = target;
        target = null;
        rest = REST;
      }
    } else {
      if (!motion.matches) {
        rest -= dt;
        if (rest <= 0) nextChimera();
      }
      if (!dirty && !delta) return;
    }

    const phase = target ? elapsed / duration : 0;
    const energy = update(active, target || active, phase, pose);
    if (!DISSOLVE_SECONDS) {
      // Older projections use energy to zoom out. Keep the scale fixed
      // and apply the final optical softness here instead.
      const blur = 0.006 * Math.min(height, width * 1.24) * energy;
      canvas.style.filter = blur ? `blur(${blur}px)` : '';
    }
    projection.draw(portrait.frame, DISSOLVE_SECONDS ? energy : 0, pose);
    if (dirty) {
      dirty = false;
      root.classList.add('live');
    }
  });
}

/* ----------------------------------------------------------------- Gazer */

/* Four word-aligned passages: the opening text followed by three genuine
   DistilBERT masked-diffusion passes captured from the browser worker. */
const PASSAGES = [
  'Between two stations, I saw a room in the glass of the train. A man sat at a table with a sheet of paper in his hands. Each time we passed a light, he turned the page. Beyond him the rain fell on a row of empty seats.',
  'Between two doors, I saw a room in the glass of the train. A man sat at a table with a cup of tea in his hands. Each time we passed a switch, he turned the knob. Beyond him the shadow fell on a pile of blank tiles.',
  'Between two windows, I saw a room in the glass of the train. A man sat at a table with a stack of cigarettes in his hands. Each time we passed a sign, he turned the corner. Beyond him the moonlight fell on a fringe of gray trees.',
  'Between two windows, I saw a room in the glass of the train. A man sat at a table with a bowl of sandwiches in his hands. Each time we passed a plate, he turned the switch. Beyond him the blanket fell on a layer of hard cement.',
].map(line => line.split(' '));

const GROUND = '#0a0b0d';
const RESTING = [104, 108, 117];
const IVORY = [243, 239, 230];
const LEADING = 1.58;
const DWELL = 8.5;

async function gazer(root) {
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  await Promise.race([
    document.fonts?.load('400 28px Newsreader').catch(() => {}),
    new Promise(done => setTimeout(done, 2500)),
  ]);

  let W = 0;
  let H = 0;
  let dpr = 1;
  let size = 24;
  let leading = 38;
  let padX = 48;
  let top = 48;
  let space = 6;
  let xHeight = 11;

  let passIndex = 0;
  let phase = 0;
  let words = PASSAGES[0].map((text, index) => ({
    index,
    text,
    next: text,
    x: 0,
    y: 0,
    w: 0,
    heat: index === 9 || index === 23 ? 0.85 : 0,
    mist: 0,
    revealAt: -1,
    swapped: false,
  }));

  const gaze = { x: 0, y: 0, until: 0 };
  const idle = { index: 9, left: 2.2 };

  const setFont = () => {
    ctx.font = `400 ${size}px Newsreader, Georgia, serif`;
  };

  function reflow() {
    if (!W || !H) return;
    size = clamp(Math.min(W * 0.036, H * 0.062), 18, 28);
    leading = size * LEADING;
    padX = clamp(W * 0.095, 24, 72);
    setFont();
    space = ctx.measureText(' ').width;
    xHeight = ctx.measureText('x').actualBoundingBoxAscent || size * 0.43;

    const maxW = W - 2 * padX;
    let x = padX;
    let line = 0;
    for (const w of words) {
      w.w = ctx.measureText(w.text).width;
      if (x > padX && x + w.w > padX + maxW) {
        x = padX;
        line += 1;
      }
      w.x = x;
      w.line = line;
      x += w.w + space;
    }
    const lines = line + 1;
    top = Math.max(24, (H - lines * leading) / 2);
    for (const w of words) {
      w.y = top + (w.line + 0.5) * leading + xHeight / 2;
    }
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h || (w === W && h === H)) return;
    W = w;
    H = h;
    dpr = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(2, Math.round(W * dpr));
    canvas.height = Math.max(2, Math.round(H * dpr));
    reflow();
  }

  function triggerWave() {
    passIndex = (passIndex + 1) % PASSAGES.length;
    const nextWords = PASSAGES[passIndex];
    const changing = [];
    for (const w of words) {
      const candidate = nextWords[w.index];
      // Preserve any word the viewer lingered on as an anchor.
      if (candidate !== w.text && w.heat < 0.35) {
        w.next = candidate;
        w.swapped = false;
        changing.push(w);
      } else {
        w.next = w.text;
        w.swapped = true;
        w.revealAt = -1;
      }
    }
    changing.forEach((w, idx) => {
      const wave = idx % 8;
      w.revealAt = 0.75 + wave * 0.34 + (idx * 0.03);
    });
    phase = 0;
  }

  const look = e => {
    gaze.x = e.offsetX;
    gaze.y = e.offsetY;
    gaze.until = e.pointerType === 'mouse' ? Infinity : performance.now() + 3400;
  };
  canvas.addEventListener('pointerdown', look);
  canvas.addEventListener('pointermove', look);
  canvas.addEventListener('pointerleave', e => {
    if (e.pointerType === 'mouse') gaze.until = 0;
  });
  canvas.addEventListener('pointercancel', () => {
    gaze.until = 0;
  });

  function update(dt) {
    const calm = motion.matches;
    const reading = performance.now() < gaze.until;
    phase += dt;

    if (!reading && !calm) {
      idle.left -= dt;
      if (idle.left <= 0) {
        const candidates = [2, 9, 12, 21, 23, 32, 36, 40, 44, 47];
        idle.index = candidates[Math.floor(Math.random() * candidates.length)];
        idle.left = 2.6;
      }
    }

    let needReflow = false;
    for (const w of words) {
      let hit = 0;
      if (reading) {
        const dx = Math.max(0, Math.abs(gaze.x - (w.x + w.w / 2)) - w.w / 2) / (size * 0.8);
        const dy = (gaze.y - (w.y - xHeight * 0.4)) / (leading * 0.55);
        hit = Math.exp(-(dx * dx + dy * dy) * 1.1);
      } else if (!calm && w.index === idle.index) {
        hit = 0.75;
      }

      if (hit > 0.28) {
        w.heat = Math.min(1, w.heat + dt * hit * 0.9);
      } else if (!calm) {
        w.heat *= Math.exp(-dt * 0.08);
      }

      if (!calm && w.revealAt >= 0) {
        if (!w.swapped) {
          w.mist = clamp(phase / 0.45, 0, 1);
          if (phase >= w.revealAt) {
            w.text = w.next;
            w.swapped = true;
            needReflow = true;
          }
        } else {
          w.mist = Math.max(0, w.mist - dt * 1.35);
          if (w.mist <= 0.001) {
            w.mist = 0;
            w.revealAt = -1;
          }
        }
      }
    }

    if (needReflow) reflow();
    if (!calm && phase > DWELL) triggerWave();
  }

  let shown = false;
  exhibit(root, dt => {
    resize();
    if (!W || !H) return;
    update(dt);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = GROUND;
    ctx.fillRect(0, 0, W, H);
    setFont();
    ctx.textBaseline = 'alphabetic';

    for (const w of words) {
      const lit = smooth(0.05, 0.9, Math.sqrt(w.heat));
      const r = Math.round(mix(RESTING[0], IVORY[0], lit));
      const g = Math.round(mix(RESTING[1], IVORY[1], lit));
      const b = Math.round(mix(RESTING[2], IVORY[2], lit));
      const alpha = 1 - 0.88 * w.mist;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillText(w.text, w.x, w.y);
    }

    if (!shown) {
      shown = true;
      root.classList.add('live');
    }
  });
}

const still = name => error => console.warn(`${name} specimen is showing its still.`, error);
gazer(document.getElementById('specimen-gazer')).catch(still('Gazer'));
mirror(document.getElementById('specimen-mirror')).catch(still('Mirror'));
