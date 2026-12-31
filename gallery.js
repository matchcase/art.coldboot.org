/* Live contents of the two kiosks on the landing page, plus the drifting
   bokeh in the air between them. Everything is decorative: if WebGL2 or a
   canvas is missing the rendered pavilion still stands on its own. */
(function () {
  'use strict';

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* Shared pointer in client pixels; `at` lets idle motion take over again */
  const ptr = { x: innerWidth * 0.62, y: innerHeight * 0.4, at: -1e9 };
  addEventListener('pointermove', e => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.at = performance.now(); }, { passive: true });
  addEventListener('pointerdown', e => { ptr.x = e.clientX; ptr.y = e.clientY; ptr.at = performance.now(); }, { passive: true });

  function fit(canvas, cap, floor) {
    const d = Math.max(floor || 1, Math.min(devicePixelRatio || 1, cap));
    const w = Math.max(2, Math.round(canvas.clientWidth * d)), h = Math.max(2, Math.round(canvas.clientHeight * d));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true; }
    return false;
  }

  /* ---------------------------------------------------------------- MIRROR
     A bust strung from a few thousand gel beads, built from the same
     canonical face mesh the installation tracks. It turns toward the pointer
     and now and then comes apart and is strung again in another palette. */
  const VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 a_pos;
  layout(location=1) in vec3 a_nrm;
  layout(location=2) in vec4 a_dat;      // radius, part, seed, follow
  uniform vec2 u_rot; uniform float u_t, u_melt, u_px, u_mix;
  uniform vec3 u_pal[10];         // from/to pairs: cap, face, lips, eyes, collar
  out vec3 v_c, v_n; out float v_r, v_z, v_part;
  vec3 turn(vec3 p, float f){
    float cp=cos(u_rot.y*f), sp=sin(u_rot.y*f), cy=cos(u_rot.x*f), sy=sin(u_rot.x*f);
    p = vec3(p.x, p.y*cp - p.z*sp, p.y*sp + p.z*cp);
    return vec3(p.x*cy + p.z*sy, p.y, -p.x*sy + p.z*cy);
  }
  void main(){
    float seed=a_dat.z, part=a_dat.y;
    vec3 p=turn(a_pos, a_dat.w);
    v_n=turn(a_nrm, a_dat.w);
    // each bead leaves on its own schedule, rises, and curls round the globe
    float m=smoothstep(0.,1.,clamp(u_melt*1.9-seed*.9,0.,1.));
    float a=u_t*.55+seed*40.;
    vec3 away=vec3(cos(a)*(.5+seed), .9*sin(seed*91.+u_t*.4)+.15, sin(a)*(.5+fract(seed*7.)));
    p=mix(p, away*1.12+p*.32, m);
    if(part>5.5){ float b=u_t*(.12+seed*.2)+seed*60.; p=vec3(cos(b)*length(a_pos.xz), a_pos.y+sin(u_t*.5+seed*30.)*.12, sin(b)*length(a_pos.xz)); }
    p.y+=sin(u_t*1.1)*.012;
    float l=length(p); if(l>1.58) p*=1.58/l;
    float z=5.6-p.z;
    gl_Position=vec4(p.xy*vec2(3.2)/z, (z-3.5)/4.5*2.-1., 1.);
    v_r=a_dat.x*(1.+.35*m);
    v_z=z;
    if(m<.01 && part<5.5 && v_n.z<-.35){ gl_Position=vec4(2.,2.,2.,1.); }   // no seeing through to the far shell
    gl_PointSize=max(2., v_r*3.2/z*u_px);
    int i=int(part)*2;
    if(part>5.5) v_c=vec3(.86,.95,1.); else v_c=mix(u_pal[i],u_pal[i+1],smoothstep(seed-.15,seed+.15,u_mix*1.3-.15));
    v_part=part;
  }`;
  const FS = `#version 300 es
  precision highp float;
  in vec3 v_c, v_n; in float v_r, v_z, v_part; out vec4 o;
  vec3 sky(vec3 d){
    vec3 up=mix(vec3(.80,.94,1.),vec3(.10,.44,.95),smoothstep(0.,.9,d.y));
    return mix(vec3(.93,.96,1.),up,smoothstep(-.12,.10,d.y));
  }
  void main(){
    vec2 q=gl_PointCoord*2.-1.; q.y=-q.y;
    float r2=dot(q,q); if(r2>1.) discard;
    vec3 b=vec3(q,sqrt(1.-r2));
    float z=v_z-b.z*v_r;
    gl_FragDepth=(z-3.5)/4.5;
    vec3 body=normalize(v_n);
    vec3 n=normalize(b*.55+body*.8);
    vec3 L=normalize(vec3(-.50,.66,.62));
    float dif=max(dot(n,L),0.);
    vec3 amb=mix(vec3(.74,.84,.98),vec3(.55,.76,1.),n.y*.5+.5)*.62;
    vec3 c=v_c*(amb+vec3(1.,.96,.9)*dif*.72);
    c*=mix(.70,1.,smoothstep(-.5,.45,body.z));          // the far side of the head falls away
    c+=v_c*.32*pow(max(dot(b,-L),0.),2.);               // light gathered at the far wall of the bead
    vec3 R=reflect(vec3(0.,0.,-1.),b);
    float F=.05+.75*pow(1.-b.z,3.2);
    c=mix(c,sky(R),F);
    vec3 H=normalize(L+vec3(0.,0.,1.));
    c+=vec3(1.)*smoothstep(.955,.985,dot(b,H))*.95;     // the sun, as a small hard spot
    float edge=smoothstep(1.,.86,r2);
    o=vec4(min(c,1.),1.)*edge;
  }`;

  const PALETTES = [
    { cap: [0.07, 0.42, 0.95], face: [0.97, 0.97, 0.99], mark: [1.0, 0.40, 0.14], collar: [1.0, 0.35, 0.09] },
    { cap: [1.0, 0.36, 0.10], face: [0.98, 0.95, 0.92], mark: [0.10, 0.42, 0.92], collar: [0.12, 0.55, 1.0] },
    { cap: [0.20, 0.72, 1.0], face: [0.93, 0.97, 1.0], mark: [1.0, 0.48, 0.16], collar: [0.98, 0.98, 1.0] },
  ];

  function buildBust(text) {
    const V = [], T = [];
    for (const line of text.split('\n')) {
      const p = line.trim().split(/\s+/);
      if (p[0] === 'v') V.push([+p[1] / 10, +p[2] / 10, +p[3] / 10]);
      else if (p[0] === 'f') T.push([1, 2, 3].map(i => parseInt(p[i], 10) - 1));
    }
    const c = [0, 1, 2].map(k => V.reduce((s, v) => s + v[k], 0) / V.length);
    for (const v of V) { v[0] = (v[0] - c[0]) * 1.12; v[1] = (v[1] - c[1]) * 1.15 + 0.12; v[2] = (v[2] - c[2]) * 1.25 + 0.27; }

    let s = 20080607;
    const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const out = [];
    const cell = new Map();
    // dart throwing, so beads sit side by side instead of clumping
    function free(x, y, z, d) {
      const g = 0.05, i = Math.floor(x / g), j = Math.floor(y / g), k = Math.floor(z / g);
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let e = -1; e < 2; e++) {
        const list = cell.get((i + a) + ',' + (j + b) + ',' + (k + e));
        if (list) for (const q of list) if ((q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2 < d * d) return false;
      }
      const key = i + ',' + j + ',' + k;
      if (!cell.has(key)) cell.set(key, []);
      cell.get(key).push([x, y, z]);
      return true;
    }
    const put = (p, n, r, part, follow) => out.push(p[0], p[1], p[2], n[0], n[1], n[2], r, part, rnd(), follow);

    // a swimmer's cap: one clean plane from the forehead down to the nape
    const capped = p => p[1] > Math.min(0.79, 0.90 + (p[2] - 0.7) * 0.60);

    // face
    const eyeR = [0, 1].map(k => (V[33][k] + V[133][k]) / 2), eyeL = [0, 1].map(k => (V[263][k] + V[362][k]) / 2);
    const inEye = (p, e) => ((p[0] - e[0]) / 0.165) ** 2 + ((p[1] - e[1]) / 0.068) ** 2 < 1;
    const lipY = (V[13][1] + V[14][1]) / 2, lipW = Math.abs(V[61][0] - V[291][0]) / 2;
    const area = [], VN = V.map(() => [0, 0, 0]);
    let sum = 0;
    for (const [a, b, d] of T) {
      const u = V[b].map((q, k) => q - V[a][k]), w = V[d].map((q, k) => q - V[a][k]);
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      sum += Math.hypot(...n); area.push(sum);
      for (const i of [a, b, d]) for (let k = 0; k < 3; k++) VN[i][k] += n[k];
    }
    for (let i = 0; i < 26000; i++) {
      const t = rnd() * sum;
      let lo = 0, hi = area.length - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (area[m] < t) lo = m + 1; else hi = m; }
      let u = rnd(), w = rnd(); if (u + w > 1) { u = 1 - u; w = 1 - w; }
      const [a, b, d] = T[lo], q = 1 - u - w;
      const p = [0, 1, 2].map(k => V[a][k] * q + V[b][k] * u + V[d][k] * w);
      if (!free(p[0], p[1], p[2], 0.035)) continue;
      const n = [0, 1, 2].map(k => VN[a][k] * q + VN[b][k] * u + VN[d][k] * w), l = Math.hypot(...n) || 1;
      let part = capped(p) ? 0 : 1;
      if (inEye(p, eyeR) || inEye(p, eyeL)) part = 3;
      else if (Math.abs(p[0]) < lipW && ((p[0]) / lipW) ** 2 + ((p[1] - lipY) / 0.085) ** 2 < 1) part = 2;
      put(p, n.map(k => k / l), 0.0245, part, 1);
    }
    // cap, back of the head
    for (let i = 0; i < 26000; i++) {
      const y = 1 - 2 * rnd(), th = rnd() * Math.PI * 2, r = Math.sqrt(1 - y * y), x = r * Math.sin(th), z = r * Math.cos(th);
      if (z > 0.30 && y > -0.95 && y < 0.60 && Math.abs(x) < 0.80) continue;
      if (y < -0.66 || (y < -0.05 && z > -0.05)) continue;
      const tuck = 1 - 0.42 * smooth(0.15, -0.66, y);         // the skull narrows into the neck behind the jaw
      const p = [x * 0.825 * tuck, y * 1.03 + 0.17, z * 0.93 * (0.35 + 0.65 * tuck) - 0.16];
      if (!free(p[0], p[1], p[2], 0.037)) continue;
      put(p, [x, y, z], 0.026, capped(p) ? 0 : 1, 1);
    }
    // neck and collar
    for (let i = 0; i < 16000; i++) {
      const v = rnd(), th = rnd() * Math.PI * 2, r = 0.37 + 0.10 * v * v;
      const p = [Math.sin(th) * r, -0.58 - v * 0.52, Math.cos(th) * r * 0.95 - 0.20];
      if (free(p[0], p[1], p[2], 0.036)) put(p, [Math.sin(th), 0.1, Math.cos(th)], 0.0245, 1, 0.6);
    }
    for (let i = 0; i < 16000; i++) {
      const v = rnd(), th = rnd() * Math.PI * 2;
      const rx = 0.47 + v * 0.62, rz = 0.44 + v * 0.26;
      const p = [Math.sin(th) * rx, -1.06 - v * v * 0.26, Math.cos(th) * rz - 0.20];
      if (rnd() < v * 0.55 - 0.05) continue;
      if (free(p[0], p[1], p[2], 0.042)) put(p, [Math.sin(th) * 0.6, 0.72, Math.cos(th) * 0.6], 0.029 * (1 - v * 0.35), 4, 0.3);
    }
    for (let i = 0; i < 60; i++) {
      const r = 1.05 + rnd() * 0.42;
      put([r, (rnd() - 0.5) * 1.7, 0], [0, 0, 1], 0.012 + rnd() * 0.034, 6, 0);
    }
    return new Float32Array(out);
  }

  async function mirror() {
    const cv = document.getElementById('preview-mirror');
    const gl = cv.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) return null;
    const res = await fetch('assets/canonical_face_model.obj');
    if (!res.ok) return null;
    const data = buildBust(await res.text()), N = data.length / 10;
    const sh = (t, src) => {
      const x = gl.createShader(t); gl.shaderSource(x, src); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x));
      return x;
    };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [[0, 3, 0], [1, 3, 12], [2, 4, 24]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, o); });
    const U = {}; for (const k of ['u_rot', 'u_t', 'u_melt', 'u_px', 'u_mix', 'u_pal']) U[k] = gl.getUniformLocation(pr, k);
    gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0);
    // beads are opaque with a one pixel premultiplied edge
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const rot = [0.35, 0], EYE = [0.03, 0.12, 0.34];
    let from = 0, phase = 5;            // seconds into a 15 s cycle, melting for the last 5
    return function draw(t, dt) {
      fit(cv, 2, 2);                    // always supersampled: the beads are tiny
      const b = cv.getBoundingClientRect(), live = performance.now() - ptr.at < 6000;
      const tx = live ? clamp((ptr.x - b.left - b.width / 2) / (innerWidth * 0.42), -1, 1) * 0.85 : Math.sin(t * 0.45) * 0.5 + 0.12;
      const ty = live ? clamp((ptr.y - b.top - b.height / 2) / (innerHeight * 0.6), -1, 1) * 0.42 : Math.sin(t * 0.33) * 0.10;
      const k = 1 - Math.exp(-dt * 4.2);
      rot[0] += (tx - rot[0]) * k; rot[1] += (ty - rot[1]) * k;
      if (!calm) phase += dt;
      if (phase > 15) { phase = 0; from = (from + 1) % PALETTES.length; }
      const m = clamp((phase - 10) / 5, 0, 1), melt = Math.sin(Math.PI * m);
      const A = PALETTES[from], B = PALETTES[(from + 1) % PALETTES.length];
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(U.u_rot, rot[0], rot[1]);
      gl.uniform1f(U.u_t, t);
      gl.uniform1f(U.u_melt, melt);
      gl.uniform1f(U.u_mix, smooth(0.3, 0.7, m));
      gl.uniform1f(U.u_px, cv.height);
      gl.uniform3fv(U.u_pal, new Float32Array([A.cap, B.cap, A.face, B.face, A.mark, B.mark, EYE, EYE, A.collar, B.collar].flat()));
      gl.drawArrays(gl.POINTS, 0, N);
    };
  }

  /* ------------------------------------------------------------- GAZE-TEXT
     A drop of water rides over a page. What it passes over warms and stays;
     what it leaves alone comes apart into bokeh and returns as other words. */
  const PASSAGES = [
    'Light folds across the glass while every lingering glance keeps a word. The page forgets the rest and what you leave will turn to weather. A narrow beam finds dust in the air and calls it evidence. Read slowly and the sentence learns where you are looking. Nothing here is written until it is watched.',
    'Water holds the morning until somebody looks away. Each window repeats the sky in a slightly warmer voice and the street below answers in silver. Stay with one phrase and it will stay with you. The others drift out over the harbour and come back changed. By noon the whole city is legible.',
  ].map(p => p.split(' '));

  function gaze() {
    const cv = document.getElementById('preview-gaze');
    const c = cv.getContext('2d');
    if (!c) return null;
    let W = 0, H = 0, fs = 0, dpr = 1, words = [], lines = [], pass = 0, lensR = 0;
    const L = { x: 0, y: 0, vx: 0, vy: 0 };
    const font = s => `500 ${s}px Newsreader, Georgia, serif`;

    function layout() {
      dpr = Math.min(devicePixelRatio || 1, 2);
      W = cv.clientWidth; H = cv.clientHeight;
      const mx = W * 0.05, my = H * 0.075;
      // a phone gets the opening lines at a readable size
      const src = PASSAGES[0].slice(0, W < 520 ? 29 : undefined);
      const old = words;
      // largest type that fills the glass
      for (fs = H / 6; fs > 9; fs -= 0.5) {
        c.font = font(fs);
        const sp = c.measureText(' ').width, lh = fs * 1.36;
        let x = mx, y = my; words = []; lines = [[]];
        for (let i = 0; i < src.length; i++) {
          const wa = c.measureText(src[i]).width, wb = c.measureText(PASSAGES[1][i] || src[i]).width;
          const w = Math.max(wa, wb);
          if (x + w > W - mx) { x = mx; y += lh; lines.push([]); }
          const word = { a: src[i], b: PASSAGES[1][i] || src[i], wa, wb, x, y, w: wa, heat: 0, fog: 0, goal: 0, flip: 0, seed: (i * 0.618) % 1 };
          words.push(word); lines[lines.length - 1].push(word);
          x += w + sp;
        }
        if (y + lh <= H - my * 0.6) break;
      }
      words.forEach((w, i) => { if (old[i]) { w.heat = old[i].heat; w.fog = old[i].fog; w.flip = old[i].flip; w.goal = old[i].goal; w.w = w.flip ? w.wb : w.wa; } });
      settle(1);
      lensR = clamp(H * 0.21, 34, 130);
      if (!L.x) { L.x = W * 0.36; L.y = H * 0.45; }
    }

    // Line breaks are fixed; within a line, words make room as neighbours change
    function settle(k) {
      c.font = font(fs);
      const sp = c.measureText(' ').width, room = W * 0.90;
      for (const line of lines) {
        let need = -sp;
        for (const w of line) { w.w += ((w.flip ? w.wb : w.wa) - w.w) * k; need += w.w + sp; }
        const gap = need > room ? sp - (need - room) / Math.max(1, line.length - 1) : sp;
        let x = W * 0.05;
        for (const w of line) { w.x = x; x += w.w + gap; }
      }
    }

    const ink = (h, a) => {
      const k = smooth(0, 0.85, h);
      const mix = (p, q) => Math.round(p + (q - p) * k);
      return `rgba(${mix(44, 214)},${mix(88, 62)},${mix(142, 0)},${a})`;
    };

    function page(t, scale) {
      c.textBaseline = 'top';
      c.font = font(fs);
      for (const w of words) {
        const text = w.flip ? w.b : w.a, vis = 1 - smooth(0.15, 0.75, w.fog);
        if (vis > 0.01) {
          c.fillStyle = ink(scale ? 1 : w.heat, vis);
          c.fillText(text, w.x, w.y);
          if (w.heat > 0.45 && !scale) {
            c.fillStyle = `rgba(255,122,41,${(w.heat - 0.45) * 1.5 * vis})`;
            c.fillRect(w.x, w.y + fs * 1.10, c.measureText(text).width, Math.max(1.5, fs * 0.055));
          }
        }
        const f = smooth(0.2, 1, w.fog);
        if (f > 0.01) {
          const n = Math.max(2, Math.round(w.w / (fs * 0.5)));
          for (let i = 0; i < n; i++) {
            const s = (w.seed * 13.7 + i * 0.618) % 1, r = fs * (0.13 + 0.24 * s) * f;
            const x = w.x + (i + 0.5) / n * w.w + Math.sin(t * 0.9 + s * 20) * fs * 0.22;
            const y = w.y + fs * 0.62 + Math.cos(t * 0.7 + s * 31) * fs * 0.30;
            c.beginPath(); c.arc(x, y, r, 0, 7);
            c.fillStyle = s > 0.78 ? `rgba(255,140,60,${0.42 * f})` : `rgba(46,150,240,${0.30 * f})`; c.fill();
            c.lineWidth = 1; c.strokeStyle = `rgba(255,255,255,${0.85 * f})`; c.stroke();
          }
        }
      }
    }

    layout();
    if (document.fonts) document.fonts.load('500 24px Newsreader').then(() => layout(), () => {});
    let clock = 0;

    return function draw(t, dt) {
      if (fit(cv, 2) || cv.clientWidth !== W) layout();
      const b = cv.getBoundingClientRect(), now = performance.now();
      const px = ptr.x - b.left, py = ptr.y - b.top;
      const over = now - ptr.at < 5000 && px > -40 && py > -40 && px < W + 40 && py < H + 40;
      const gx = over ? px : W * (0.5 + 0.34 * Math.cos(t * 0.38 + 2.6));
      const gy = over ? py : H * (0.5 + 0.27 * Math.sin(t * 0.61 + 0.4));
      const k = 1 - Math.exp(-dt * (over ? 11 : 3));
      const ox = L.x, oy = L.y;
      L.x += (clamp(gx, lensR * 0.5, W - lensR * 0.5) - L.x) * k;
      L.y += (clamp(gy, lensR * 0.5, H - lensR * 0.5) - L.y) * k;
      L.vx += ((L.x - ox) - L.vx) * 0.2; L.vy += ((L.y - oy) - L.vy) * 0.2;

      clock += dt;
      if (clock > 2.4 && !calm) {
        clock = 0; pass++;
        for (const w of words) if (w.heat < 0.25 && w.goal === 0 && ((w.seed * 97 + pass * 0.37) % 1) < 0.17) w.goal = 1;
      }
      for (const w of words) {
        const dx = (w.x + w.w / 2 - L.x) / (lensR * 1.5 + w.w * 0.3), dy = (w.y + fs * 0.6 - L.y) / (lensR * 1.05);
        const hit = Math.exp(-(dx * dx + dy * dy) * 1.6);
        w.heat += (Math.max(hit, w.heat * 0.90) - w.heat) * (1 - Math.exp(-dt * (hit > w.heat ? 5 : 1.4)));
        if (hit > 0.35) w.goal = 0;
        w.fog += (w.goal - w.fog) * (1 - Math.exp(-dt * 2.3));
        if (w.goal === 1 && w.fog > 0.93) { w.flip = 1 - w.flip; w.goal = 0; }
      }

      settle(1 - Math.exp(-dt * 5));
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      page(t, 0);

      // the drop: shadow, gathered light, magnified page, then surface
      const x = L.x, y = L.y, R = lensR, sp = clamp(Math.hypot(L.vx, L.vy) / 60, 0, 0.12), an = Math.atan2(L.vy, L.vx);
      c.save();
      c.translate(x, y); c.rotate(an); c.scale(1 + sp, 1 - sp); c.rotate(-an);
      let g = c.createRadialGradient(R * 0.10, R * 0.30, R * 0.55, R * 0.10, R * 0.30, R * 1.28);
      g.addColorStop(0, 'rgba(8,70,150,.42)'); g.addColorStop(1, 'rgba(8,70,150,0)');
      c.fillStyle = g; c.beginPath(); c.arc(R * 0.1, R * 0.3, R * 1.28, 0, 7); c.fill();
      c.beginPath(); c.arc(0, 0, R, 0, 7); c.save(); c.clip();
      g = c.createLinearGradient(0, -R, 0, R);
      g.addColorStop(0, '#9fd6fb'); g.addColorStop(0.45, '#eef9ff'); g.addColorStop(1, '#ffffff');
      c.fillStyle = g; c.fillRect(-R, -R, 2 * R, 2 * R);
      c.scale(1.42, 1.42); c.translate(-x, -y);
      page(t, 1);
      c.restore();
      g = c.createRadialGradient(0, 0, R * 0.72, 0, 0, R);
      g.addColorStop(0, 'rgba(20,120,220,0)'); g.addColorStop(0.72, 'rgba(20,120,220,.20)'); g.addColorStop(1, 'rgba(6,66,160,.72)');
      c.fillStyle = g; c.beginPath(); c.arc(0, 0, R, 0, 7); c.fill();
      g = c.createRadialGradient(R * 0.22, R * 0.84, 0, R * 0.22, R * 0.84, R * 0.72);
      g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.save(); c.beginPath(); c.arc(0, 0, R * 0.985, 0, 7); c.arc(0, -R * 0.13, R * 0.93, 0, 7, true); c.clip('evenodd');
      c.fillStyle = g; c.fillRect(-R, -R, 2 * R, 2 * R); c.restore();
      c.beginPath(); c.ellipse(0, -R * 0.60, R * 0.62, R * 0.27, 0, 0, 7);
      g = c.createLinearGradient(0, -R * 0.87, 0, -R * 0.33);
      g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,.04)');
      c.fillStyle = g; c.fill();
      c.beginPath(); c.arc(0, 0, R - 0.5, 0, 7); c.lineWidth = 1; c.strokeStyle = 'rgba(8,70,160,.75)'; c.stroke();
      c.beginPath(); c.arc(0, 0, R - 2, 0, 7); c.strokeStyle = 'rgba(255,255,255,.7)'; c.stroke();
      c.restore();
    };
  }

  /* ------------------------------------------------------------------- air
     Sunlit bokeh: the overlapping discs of coldboot.org, out of focus. */
  function air() {
    const cv = document.getElementById('air'), c = cv.getContext('2d');
    if (!c) return null;
    const TINT = ['255,255,255', '190,232,255', '120,204,255', '255,176,110', '255,120,60'];
    const sprites = TINT.map(t => {
      const s = document.createElement('canvas'); s.width = s.height = 256;
      const k = s.getContext('2d'), g = k.createRadialGradient(128, 128, 0, 128, 128, 126);
      g.addColorStop(0, `rgba(${t},.30)`); g.addColorStop(0.80, `rgba(${t},.42)`); g.addColorStop(0.93, `rgba(${t},.85)`); g.addColorStop(1, `rgba(${t},0)`);
      k.fillStyle = g; k.fillRect(0, 0, 256, 256);
      return s;
    });
    let seed = 77; const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const D = Array.from({ length: 26 }, (_, i) => ({ x: rnd(), y: rnd(), r: 0.012 + rnd() ** 2 * 0.062, d: 0.3 + rnd(), v: 0.004 + rnd() * 0.008, a: 0.16 + rnd() * 0.34, s: i % 5, p: rnd() * 6 }));
    let ox = 0, oy = 0;
    return function draw(t, dt) {
      fit(cv, 1);
      const W = cv.width, H = cv.height, q = Math.max(W, 700);
      const k = 1 - Math.exp(-dt * 2);
      ox += ((ptr.x / innerWidth - 0.5) - ox) * k; oy += ((ptr.y / innerHeight - 0.5) - oy) * k;
      c.clearRect(0, 0, W, H);
      for (const b of D) {
        const y = 1.1 - ((b.y + t * b.v) % 1.2), x = b.x + Math.sin(t * 0.13 + b.p) * 0.018, r = b.r * q;
        const inGlass = W > 700 ? smooth(0.40, 0.46, x) * smooth(0.22, 0.28, y) * smooth(0.76, 0.68, y) : 0;   // keep the page readable
        c.globalAlpha = (1 - inGlass) * b.a * smooth(-0.1, 0.12, y) * smooth(0.86, 0.60, y);
        if (c.globalAlpha > 0.004) c.drawImage(sprites[b.s], x * W - ox * 46 * b.d - r, y * H - oy * 30 * b.d - r, r * 2, r * 2);
      }
      c.globalAlpha = 1;
    };
  }

  /* ---------------------------------------------------------------- driver */
  const acts = [];
  function run(el, draw) {
    if (!draw) return;
    const a = { draw, on: true };
    acts.push(a);
    new IntersectionObserver(es => { a.on = es[es.length - 1].isIntersecting; }).observe(el);
  }
  const $ = id => document.getElementById(id);
  run($('air'), air());
  run($('preview-gaze'), gaze());
  mirror().then(d => run($('preview-mirror'), d)).catch(e => console.warn('MIRROR preview unavailable:', e.message));

  let last = performance.now();
  requestAnimationFrame(function tick(now) {
    const dt = clamp((now - last) / 1000, 0.001, 0.05);
    last = now;
    // reduced motion: time stands still, only the pointer moves things
    for (const a of acts) if (a.on) a.draw(calm ? 3 : now / 1000, dt);
    requestAnimationFrame(tick);
  });
})();
