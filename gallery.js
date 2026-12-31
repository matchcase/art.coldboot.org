/* The two living specimens on the exhibition page.

   Mirror is the installation's own portrait module under a small, separate
   renderer. Gazer sets clauses from the installation's corpus and rewrites
   them around whatever has been read. Neither asks for a camera, both stop
   when they leave the screen, and the still underneath each canvas stays in
   place if its specimen cannot start. */

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm'; // must match mirror/portrait.js
const motion = matchMedia('(prefers-reduced-motion: reduce)');

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

/* Mirror's camera, and the height at which it places the portrait's eyes.
   Gazer uses that fraction to set a line of gold at the same level. */
const CAMERA = { fov: 32, distance: 58, center: -2.4 };
const EYE = { y: 2.8, z: 3.8 };
const halfField = Math.tan(CAMERA.fov / 2 * Math.PI / 180);
const EYE_LINE = .5 - .5 * (EYE.y - CAMERA.center) / ((CAMERA.distance - EYE.z) * halfField);

/* ---------------------------------------------------------------- driver */

const specimens = [];
let frame = 0, last = 0;

function tick(now) {
  const dt = clamp((now - last) / 1000, .001, .05);
  last = now;
  let running = false;
  for (const s of specimens) if (s.visible) { running = true; s.draw(dt); }
  frame = running ? requestAnimationFrame(tick) : 0;
}

function exhibit(element, draw) {
  const specimen = { draw, visible: false };
  specimens.push(specimen);
  new IntersectionObserver(entries => {
    specimen.visible = entries.at(-1).isIntersecting;
    if (specimen.visible && !frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  }).observe(element);
}

/* ---------------------------------------------------------------- Mirror */

const MORPH = 4.2;           // seconds, as in the installation
const FIRST_REST = 11, REST = 21;

function hasWebGL2() {
  const gl = document.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}

async function mirror(root) {
  if (!hasWebGL2()) return;
  const [THREE, { Portrait, texture }, { loadFace }] = await Promise.all([
    import(THREE_URL), import('./mirror/portrait.js'), import('./mirror/canonical.js'),
  ]);

  const image = async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    return texture(img);
  };
  // One likeness to begin with. The others are fetched shortly before their turn.
  const cache = [];
  const likeness = i => cache[i] ||= (async () => {
    const path = new URL(`mirror/gallery/${i}`, document.baseURI).href;
    const [albedo, relief, shape] = await Promise.all([
      image(path + '.webp'), image(path + '.png'), fetch(path + '.json').then(r => r.json()),
    ]);
    return { albedo, relief, shape: Float32Array.from(shape) };
  })().catch(error => { cache[i] = null; throw error; });

  const [face, first] = await Promise.all([loadFace(), likeness(0)]);
  const canvas = root.querySelector('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setClearColor(0x000000);
  const portrait = new Portrait(face);
  const scene = new THREE.Scene();
  scene.add(portrait.root);
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, .1, 300);
  camera.position.set(0, CAMERA.center, CAMERA.distance);

  const pointer = { x: 0, y: 0, until: 0 };
  const follow = e => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.until = performance.now() + 5000;
  };
  addEventListener('pointermove', follow, { passive: true });
  addEventListener('pointerdown', follow, { passive: true });

  let width = 0, height = 0, dirty = true;
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    width = w; height = h; dirty = true;
    // Fine horizontal lines need two samples per pixel, even on a 1x display.
    renderer.setPixelRatio(2);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = 2 * Math.atan(halfField * Math.max(1, .86 * h / w)) * 180 / Math.PI;
    camera.updateProjectionMatrix();
    portrait.uniforms.pixel.value = 2 * clamp(h / 840, .6, 1);
  }

  canvas.addEventListener('webglcontextlost', () => root.classList.remove('live'));
  canvas.addEventListener('webglcontextrestored', () => { dirty = true; root.classList.add('live'); });

  let clock = 1.2, yaw = .16, pitch = 0;
  let current = 0, active = first, target = null, upcoming = null;
  let rest = REST - FIRST_REST, elapsed = 0;

  exhibit(root, dt => {
    resize();
    const calm = motion.matches;

    // At rest the head drifts a little toward the page beside it.
    let toYaw = .13 + .15 * Math.sin(clock * .31), toPitch = .03 * Math.sin(clock * .23);
    const led = performance.now() < pointer.until;
    if (led) {
      const box = canvas.getBoundingClientRect();
      toYaw = .52 * clamp((pointer.x - box.left - box.width / 2) / (innerWidth * .5), -1, 1);
      toPitch = .24 * clamp((pointer.y - box.top - box.height * EYE_LINE) / (innerHeight * .6), -1, 1);
    }
    const k = ease(led ? 2.4 : 1.1, dt);
    if (calm && !dirty && Math.abs(toYaw - yaw) + Math.abs(toPitch - pitch) < .001) return;
    yaw += (toYaw - yaw) * k;
    pitch += (toPitch - pitch) * k;

    if (!calm) {
      clock += dt;
      if (target) {
        elapsed += dt;
        if (elapsed >= MORPH) { active = target; target = null; rest = 0; }
      } else {
        rest += dt;
        if (!upcoming && rest > REST - 7) {
          const next = (current + 1) % 3;
          upcoming = { index: next };
          likeness(next).then(p => { upcoming.portrait = p; }, () => { upcoming = null; rest = 0; });
        }
        if (rest > REST && upcoming?.portrait) {
          target = upcoming.portrait;
          current = upcoming.index;
          upcoming = null;
          elapsed = 0;
        }
      }
    }

    const progress = target ? elapsed / MORPH : 0;
    portrait.head.rotation.set(pitch, yaw, 0, 'YXZ');
    portrait.update(active, target || active, smooth(.16, .84, progress), progress, clock);
    renderer.render(scene, camera);
    if (dirty) { dirty = false; root.classList.add('live'); }
  });
}

/* ----------------------------------------------------------------- Gazer */

/* Clauses from gazer/gaze-text.js. The first two open the specimen. */
const CORPUS = [
  'light bends quietly across the silvered glass where every reflection keeps a faint afterimage of the room',
  'a narrow beam catches dust in the dark air and turns a pane of cold glass into a floating prism',
  'in the half-dark gallery the lens narrows until a single gold highlight survives at the edge of vision',
  'a reader rarely notices how quickly the eye skips across familiar words until the page begins to answer back',
  'the mirror remembers brightness longer than shadow holding a warm halo around each anchored contour',
  'through clear acrylic every angle folds inward so the image hovers just beyond the plane of touch',
  'whatever holds attention stays written in warm ink while the forgotten margin dissolves back into noise',
  'an archive is never static because every witness rewrites the surrounding page simply by lingering on one phrase',
  'echoes of earlier visitors persist beneath the new syntax like faint pencil notes along an old margin',
  'only the watched fragments remain intact as the rest of the record drifts apart and reforms around them',
  'nothing erased truly disappears when its residue returns in the next cadence of a borrowed sentence',
  'between one blink and the next the gaze settles and a single quiet syllable warms under steady focus',
  'the watching eye acts as both editor and compass holding one fragile sentence still in a moving room',
  'slow rain gathers along the harbor wall while a pale mist drifts over the dark surface of the tide',
  'each ripple carries the memory of the wind long after the water has folded back into quiet depth',
  'the current rearranges small stones along the shore the way an unseen glance reshapes a line of prose',
  'low clouds lean over the ocean until the horizon vanishes into a shimmering veil of salt and fog',
  'between two storms the river runs clear enough to read every sunken pebble resting in the sand',
  'after midnight the city settles into obsidian silence except where a warm lantern glows behind wet glass',
  'distant train lines trace thin threads of gold through the winter dark before fading beneath the station roof',
  'under a clear night sky the quiet street holds its breath waiting for the first pale edge of dawn',
  'in the stillness before morning small fragments of conversation linger like warm smoke along the narrow alley',
  'darkness makes even the faintest spark legible when every distraction retreats past the illuminated rim',
].map(clause => clause.split(' '));

const LINES = 6, GOLD_LINE = 1, LEADING = 1.46;
const MIDNIGHT = '#090c11', RESTING = [146, 158, 174], GOLD = [255, 210, 122];
const DWELL = 7;             // seconds of reading between two rewrites
const KEEP = .42, MOST_KEPT = 7;

const bare = text => text.toLowerCase().replace(/\.$/, '');
const cased = (text, capital) => capital ? text[0].toUpperCase() + text.slice(1) : text;

async function gazer(root) {
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  // Measure with the real face, but do not wait forever for it.
  await Promise.race([
    document.fonts?.load('400 32px Newsreader').catch(() => {}),
    new Promise(done => setTimeout(done, 2500)),
  ]);

  let W = 0, H = 0, dpr = 1, size = 0, leading = 0, left = 0, right = 0, top = 0, space = 0, xHeight = 0;
  let words = [], fading = [], cursor, widths = new Map();
  let recent = new Set();    // clauses on the page now, so a rewrite brings others
  let phase = 0;             // seconds since the last rewrite began
  const gaze = { x: 0, y: 0, until: 0 };
  const idle = { word: null, line: GOLD_LINE, left: 0, turn: 0 };

  const setFont = () => { ctx.font = `400 ${size}px Newsreader, Georgia, serif`; };
  const measure = text => {
    let w = widths.get(text);
    if (w === undefined) widths.set(text, w = ctx.measureText(text).width);
    return w;
  };
  const make = (text, line, x) =>
    ({ text, line, x, w: measure(text), attention: 0, glance: 0, alpha: 1, delay: 0 });

  /* Set words from the cursor until the measure is full, ragged right. */
  function setOpen(line, x, before, out, following) {
    for (;;) {
      const clause = CORPUS[cursor.clause], end = cursor.word === clause.length - 1;
      const text = cased(clause[cursor.word], !before || before.endsWith('.')) + (end ? '.' : '');
      if (x + measure(text) > right) return before;
      out.push(make(text, line, x));
      x += measure(text) + space;
      before = text;
      cursor = end ? { clause: following(), word: 0 } : { clause: cursor.clause, word: cursor.word + 1 };
    }
  }

  /* Fill the room between two surviving words with a run of consecutive words
     from one clause, chosen so that it fits almost exactly. A run that carries
     on from the word before it is preferred to one that merely fits. */
  function setClosed(line, x, limit, flush, before, after, out, used) {
    const room = limit - x, capital = !before || before.endsWith('.');
    const stop = /^[A-Z]/.test(after.text) ? '.' : '';
    let best = null;
    CORPUS.forEach((clause, c) => {
      for (let k = 0; k < clause.length; k++) {
        const continues = (c === cursor.clause && k === cursor.word) || (k > 0 && before && bare(before) === clause[k - 1]);
        let total = 0;
        for (let n = 1; k + n <= clause.length; n++) {
          const text = clause[k + n - 1];
          total += (n > 1 ? space : 0) + (n === 1 ? measure(cased(text, capital)) : measure(text));
          const slack = room - total - (stop ? measure('.') : 0);
          if (slack < -.05 * size * n) break;
          const cost = Math.abs(slack) / ((n + (flush ? 0 : 1)) * size) + (continues ? 0 : .06) +
            (used.has(c) && !continues ? .08 : 0) + (bare(text) === bare(after.text) ? .5 : 0) + Math.random() * .03;
          if (!best || cost < best.cost) best = { cost, clause: c, word: k, count: n, slack };
        }
      }
    });
    if (!best) return before;
    const gap = best.slack / (best.count + (flush ? 0 : 1));
    if (!flush) x += gap;
    for (let i = 0; i < best.count; i++) {
      const text = cased(CORPUS[best.clause][best.word + i], i === 0 && capital) + (i === best.count - 1 ? stop : '');
      out.push(make(text, line, x));
      x += measure(text) + space + gap;
      before = text;
    }
    used.add(best.clause);
    return before;
  }

  function layout() {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    dpr = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.max(2, Math.round(W * dpr));
    canvas.height = Math.max(2, Math.round(H * dpr));
    // The block is centered, and its second line sits on the portrait's eyes.
    leading = Math.max(17 * LEADING, H * (.5 - EYE_LINE) / (LINES / 2 - GOLD_LINE - .5));
    size = leading / LEADING;
    top = (H - LINES * leading) / 2;
    left = W * .09;
    right = W - left;
    setFont();
    widths = new Map();
    space = measure(' ');
    xHeight = ctx.measureText('x').actualBoundingBoxAscent || size * .43;

    words = [];
    fading = [];
    phase = 0;
    idle.word = null;
    cursor = { clause: 0, word: 0 };
    recent = new Set([0, 1, 2]);
    let before = '';
    for (let line = 0; line < LINES; line++)
      before = setOpen(line, left, before, words, () => (cursor.clause + 1) % CORPUS.length);

    // The page has already been read a little when the visitor arrives.
    words.filter(w => w.line === GOLD_LINE).sort((a, b) => b.w - a.w).slice(0, 2)
      .forEach((w, i) => { w.attention = 1 - .18 * i; });
  }

  function rewrite() {
    const kept = new Set(words.filter(w => w.attention > KEEP)
      .sort((a, b) => b.attention - a.attention).slice(0, MOST_KEPT));
    fading = words.filter(w => !kept.has(w));
    for (const w of fading) w.delay = Math.random() * .9;

    const next = [], used = new Set();
    const elsewhere = () => {
      const free = CORPUS.map((_, i) => i).filter(i => !used.has(i) && !recent.has(i));
      const c = free[Math.floor(Math.random() * free.length)] ?? 0;
      used.add(c);
      return c;
    };
    cursor = { clause: elsewhere(), word: 0 };
    let before = '';
    for (let line = 0; line < LINES; line++) {
      let x = left, flush = true;
      for (const w of [...kept].filter(k => k.line === line).sort((a, b) => a.x - b.x)) {
        if (w.x - x > space) before = setClosed(line, x, w.x - space, flush, before, w, next, used);
        w.attention *= .8;
        next.push(w);
        before = w.text;
        x = w.x + w.w + space;
        flush = false;
        // Let the sentence run on from the word that was kept.
        const found = [];
        CORPUS.forEach((clause, c) => clause.forEach((text, k) => {
          if (k < clause.length - 1 && text === bare(w.text)) found.push({ clause: c, word: k + 1 });
        }));
        if (!w.text.endsWith('.') && found.length) {
          cursor = found[Math.floor(Math.random() * found.length)];
          used.add(cursor.clause);
        } else cursor = { clause: elsewhere(), word: 0 };
      }
      before = setOpen(line, x, before, next, elsewhere);
    }
    for (const w of next) if (!kept.has(w)) {
      w.alpha = 0;
      w.delay = 1.7 + .24 * w.line + .5 * (w.x - left) / (right - left) + Math.random() * .3;
    }
    words = next;
    recent = used;
    phase = 0;
    idle.word = null;
  }

  /* With nobody at the page, attention wanders over it on its own, and keeps
     returning to the line level with the portrait's eyes. */
  function wander(dt) {
    idle.left -= dt;
    if (idle.left <= 0) {
      idle.turn++;
      const line = idle.turn % 2 ? GOLD_LINE : Math.floor(Math.random() * LINES);
      const pool = words.filter(w => w.line === line && w.alpha > .95 && w.text.length > 4 && w !== idle.word && w.attention < .6);
      idle.word = pool[Math.floor(Math.random() * pool.length)] || null;
      idle.left = idle.word ? 2.3 : .6;
    }
    return idle.word;
  }

  // Touching the page reads it. Entering the room is left to the link below.
  const look = e => {
    gaze.x = e.offsetX;
    gaze.y = e.offsetY;
    gaze.until = e.pointerType === 'mouse' ? Infinity : performance.now() + 3200;
  };
  canvas.addEventListener('pointerdown', look);
  canvas.addEventListener('pointermove', look);
  canvas.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') gaze.until = 0; });
  canvas.addEventListener('pointercancel', () => { gaze.until = 0; });

  function update(dt) {
    const calm = motion.matches;
    const reading = performance.now() < gaze.until;
    const wandering = !reading && !calm && phase > 4 ? wander(dt) : null;
    phase += dt;

    for (const w of words) {
      if (w.alpha < 1) {
        w.alpha = calm ? 1 : clamp((phase - w.delay) / .8, 0, 1);
        continue;
      }
      let hit = w === wandering ? .8 : 0;
      if (reading) {
        const dx = Math.max(0, Math.abs(gaze.x - w.x - w.w / 2) - w.w / 2) / (size * .7);
        const dy = (gaze.y - top - (w.line + .5) * leading) / (leading * .5);
        hit = Math.exp(-(dx * dx + dy * dy) * .9);
      }
      w.glance += (hit - w.glance) * ease(hit > w.glance ? 7 : 2.2, dt);
      if (hit > .3) w.attention = Math.min(1, w.attention + hit * hit * dt * .95);
      else if (!calm) w.attention *= Math.exp(-dt * .03);
    }
    if (fading.length) {
      for (const w of fading) w.alpha = calm ? 0 : Math.min(w.alpha, 1 - clamp((phase - w.delay) / .75, 0, 1));
      fading = fading.filter(w => w.alpha > 0);
    }
    if (!calm && phase > DWELL + 4) rewrite();
  }

  function paintWord(w) {
    if (w.alpha <= 0) return;
    const warmth = smooth(.05, .85, w.attention + .4 * w.glance);
    const y = top + (w.line + .5) * leading + xHeight / 2;
    ctx.globalAlpha = smooth(0, 1, w.alpha);
    ctx.fillStyle = `rgb(${RESTING.map((c, i) => Math.round(mix(c, GOLD[i], warmth)))})`;
    if (warmth > .5) {
      ctx.shadowColor = `rgba(255,210,122,${((warmth - .5) * .5).toFixed(3)})`;
      ctx.shadowBlur = size * .5 * dpr;
    }
    ctx.fillText(w.text, w.x, y);
    ctx.shadowBlur = 0;
    const line = smooth(.4, .8, w.attention);
    if (line > 0) {
      ctx.fillStyle = `rgba(255,210,122,${(.8 * line).toFixed(3)})`;
      ctx.fillRect(w.x, Math.round((y + size * .2) * dpr) / dpr, measure(w.text.replace(/\.$/, '')), 1);
    }
  }

  layout();
  let shown = false;
  exhibit(root, dt => {
    if (canvas.clientWidth !== W || canvas.clientHeight !== H) layout();
    update(dt);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = MIDNIGHT;
    ctx.fillRect(0, 0, W, H);
    setFont();
    ctx.textBaseline = 'alphabetic';
    fading.forEach(paintWord);
    words.forEach(paintWord);
    if (!shown) { shown = true; root.classList.add('live'); }
  });
}

const still = name => error => console.warn(`${name} specimen is showing its still.`, error);
gazer(document.getElementById('specimen-gazer')).catch(still('Gazer'));
mirror(document.getElementById('specimen-mirror')).catch(still('Mirror'));
