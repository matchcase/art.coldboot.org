import { EyeTracker, Fixation, createLandmarker } from './gaze-tracker.js';

const $ = id => document.getElementById(id);
const passage = $('passage');
const opening = passage.textContent.trim().split(/\s+/);
const note = $('note');
const video = $('webcam');
const fixation = $('fixation');
const tracker = new EyeTracker();
const calibration = tracker.calibration;
const words = opening.map(text => {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
});
passage.replaceChildren(...words.flatMap((span, i) => i ? [' ', span] : [span]));
const heat = words.map(() => 0);
const readingTime = 14000;
let boxes, pointer, elapsed = 0;
let worker, device, failed, percent, rewrite, serial = 0;
let camera, faces = [], lastFrame = 0, scan;
let message, messageUntil = 0;

function layout() {
  const left = passage.offsetLeft;
  const top = passage.offsetTop - passage.parentElement.scrollTop;
  boxes = words.map(span => ({
    x: left + span.offsetLeft + span.offsetWidth / 2,
    y: top + span.offsetTop + span.offsetHeight / 2,
    half: span.offsetWidth / 2,
  }));
  passage.classList.toggle('overflow', passage.offsetHeight > passage.parentElement.clientHeight - 20);
}
new ResizeObserver(layout).observe(passage);
window.addEventListener('resize', layout);
passage.parentElement.addEventListener('scroll', () => { pointer = null; layout(); });
document.fonts.ready.then(layout);

function tell(text, duration = 3800) {
  message = text;
  messageUntil = performance.now() + duration;
  updateStatus();
}

function updateStatus() {
  let status;
  if (performance.now() < messageUntil) status = message;
  else if (failed) status = 'Neural model unavailable offline';
  else if (!device) {
    status = 'Loading DistilBERT (q8, cached locally)' + (percent == null ? '' : ' · ' + percent + '%');
  } else {
    const hint = rewrite ? 'rewriting' : scan ? (faces.length ? 'look at the point' : 'waiting for a face') :
      camera && !faces.length ? 'waiting for a face' :
      $('pause').checked ? 'auto-rewrite paused' : 'linger on words to anchor them';
    status = 'DistilBERT · ' + device + ' · ' + hint;
  }
  if ($('status').textContent !== status) $('status').textContent = status;
  $('retry').hidden = !failed || performance.now() < messageUntil;
  $('btn-diffuse').disabled = !device || !!rewrite || !!scan;
  $('btn-calib').disabled = !!rewrite;
}

function restore(text) {
  passage.getAnimations().forEach(animation => animation.cancel());
  words.forEach((span, i) => {
    span.getAnimations().forEach(animation => animation.cancel());
    span.className = '';
    span.textContent = text[i];
  });
  rewrite = null;
  layout();
}

function unavailable() {
  worker?.terminate();
  if (rewrite) restore(rewrite.passage);
  device = null;
  failed = true;
  messageUntil = 0;
  updateStatus();
}

function loadModel() {
  failed = false;
  percent = null;
  updateStatus();
  try {
    worker = new Worker(new URL('./diffusion-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = unavailable;
    worker.onmessage = ({ data }) => {
      if (data.id != null && data.id !== rewrite?.id) return;
      switch (data.type) {
        case 'progress': percent = data.percent; break;
        case 'failed': return unavailable();
        case 'ready': device = data.device; break;
        case 'mask':
          for (const i of data.indices) words[i].className = 'mist';
          break;
        case 'wave':
          reveal(data.changes);
          if (data.done) {
            rewrite = null;
            heat.forEach((v, i) => heat[i] = v * .65);
          }
          break;
      }
      updateStatus();
    };
    worker.postMessage({ type: 'init' });
  } catch { unavailable(); }
}

// Recenter the column gently when a longer word adds a line. Keep all
// words on the same baseline together, including those that just wrapped.
function reveal(changes) {
  const top = boxes[0].y;
  for (const { index, text } of changes) {
    words[index].textContent = text;
    words[index].className = 'settle';
  }
  layout();
  const shift = top - boxes[0].y;
  if (shift && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    passage.animate([{ translate: '0 ' + shift + 'px' }, { translate: '0 0' }],
      { duration: 330, easing: 'ease-out' });
  }
}

function beginRewrite() {
  if (!device || rewrite || scan || note.open) return;
  elapsed = 0;
  rewrite = { id: ++serial, passage: words.map(w => w.textContent) };
  worker.postMessage({ type: 'rewrite', ...rewrite, heat });
  updateStatus();
}

function reset() {
  worker?.postMessage({ type: 'reset' });
  elapsed = 0;
  pointer = null;
  heat.fill(0);
  words.forEach(span => span.removeAttribute('style'));
  restore(opening);
  passage.parentElement.scrollTop = 0;
  updateStatus();
}

// The nearest line receives the most light. A broader falloff absorbs the
// uncertainty in the camera estimate without drawing a cursor.
function attend(x, y, gaze, dt) {
  const radius = gaze ? 49 : 21;
  let reading = false;
  boxes.forEach(({ x: cx, y: cy, half }, i) => {
    const dx = Math.max(0, Math.abs(x - cx) - half * .83);
    const distance = Math.hypot(dx, (y - cy) * 1.32);
    if (distance > radius * 1.1) return;
    const amount = Math.exp(-1.45 * (distance / radius) ** 2);
    if (amount <= .2) return;
    reading = true;
    heat[i] = Math.min(1, heat[i] + dt * amount / (gaze ? 1150 : 770));
  });
  return reading;
}

function live(now) {
  return calibration.ready && faces.length && now - lastFrame < 600;
}

function point(event) {
  if (note.open || scan || live(performance.now())) return;
  pointer = { x: event.clientX, y: event.clientY };
}
passage.addEventListener('pointermove', point);
passage.addEventListener('pointerdown', point);
passage.addEventListener('pointerleave', event => {
  if (event.pointerType === 'mouse') pointer = null;
});
passage.addEventListener('pointercancel', () => pointer = null);
passage.addEventListener('click', event => {
  const index = words.indexOf(event.target);
  if (scan || index < 0) return;
  if (!rewrite) {
    heat[index] = Math.min(1, heat[index] + .48);
    illuminate(index);
  }
  if (faces.length === 1 && !faces[0].blinking && performance.now() - lastFrame < 600) {
    calibration.refine(faces[0].raw, [event.clientX / innerWidth, event.clientY / innerHeight]);
  }
});

function illuminate(i) {
  const light = Math.round(100 * Math.sqrt(heat[i])) + '%';
  if (words[i].style.getPropertyValue('--light') !== light) words[i].style.setProperty('--light', light);
}

let last = performance.now(), previousTime = 0;
function tick(now) {
  const dt = Math.max(0, Math.min(100, now - last));
  last = now;
  if (messageUntil && now >= messageUntil) {
    messageUntil = 0;
    updateStatus();
  }
  if (boxes && !note.open && !scan && !rewrite && !document.hidden) {
    let reading = false;
    if (live(now)) {
      for (const face of faces) {
        if (face.blinking || face.x == null) continue;
        if (attend(face.x * innerWidth, face.y * innerHeight, true, dt)) reading = true;
      }
    } else if (pointer) {
      reading = attend(pointer.x, pointer.y, false, dt);
    }
    if (reading) {
      heat.forEach((value, i) => {
        heat[i] = value * Math.exp(-dt / 12500);
        illuminate(i);
      });
      if (device && !$('pause').checked) {
        elapsed += dt;
        if (elapsed >= readingTime) beginRewrite();
      }
    }
  }
  if (elapsed !== previousTime) {
    $('cycle').style.transform = 'scaleX(' + elapsed / readingTime + ')';
    previousTime = elapsed;
  }
  requestAnimationFrame(tick);
}

function showPoint() {
  const [x, y] = scan.target;
  fixation.style.left = x * 100 + '%';
  fixation.style.top = y * 100 + '%';
  fixation.firstElementChild.hidden = scan.rows.length > 0;
  fixation.hidden = false;
}

function startScan(centerOnly = false) {
  if (!camera || note.open || rewrite) return;
  messageUntil = 0;
  scan = new Fixation(centerOnly);
  pointer = null;
  showPoint();
  $('btn-calib').textContent = 'Cancel';
  updateStatus();
}

function endScan() {
  scan = null;
  fixation.hidden = true;
  $('btn-calib').textContent = 'Calibrate';
  updateStatus();
}

function cancelScan() {
  if (camera) camera.skipLock = true;
  endScan();
}

function observe(now) {
  if (note.open || rewrite || document.hidden) {
    if (scan) scan.last = null;
    return;
  }
  const reader = faces[0];
  if (scan?.points.length === 1 && !reader && scan.missingSince != null && now - scan.missingSince > 1500) {
    endScan();
    return;
  }
  if (!scan && !calibration.ready && reader && !camera.skipLock) startScan(true);
  if (!scan || !scan.observe(reader, now)) return;
  if (scan.target) return showPoint();
  const { accepted, error } = calibration.fit(scan.rows);
  const full = scan.rows.length > 1;
  endScan();
  tracker.tracks = [];
  if (accepted) camera.skipLock = false;
  if (full) tell((accepted ? 'Calibration' : 'Try again') + ' · residual ' + error.toFixed(3), 5500);
  else tell('Center locked · C to calibrate');
}

function drawMonitor() {
  if (!note.open || $('monitor').hidden) return;
  const canvas = $('preview');
  canvas.hidden = !camera;
  $('tracking').textContent = !camera ? 'Camera off' : !faces.length ? 'Waiting for a face' :
    faces[0].blinking ? 'Blink' : 'Iris tracking active';
  const top = heat.map((value, i) => ({ i, value })).filter(w => w.value >= .12)
    .sort((a, b) => b.value - a.value).slice(0, 6).map(w => words[w.i].textContent.replace(/[.,]/g, ''));
  $('anchors').textContent = top.length ? 'Anchors · ' + top.join(', ') : 'No anchors yet';
  if (!camera) return;
  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = Math.round(width * video.videoHeight / video.videoWidth);
  if (canvas.height !== height) canvas.height = height;
  ctx.setTransform(-1, 0, 0, 1, width, 0);
  ctx.drawImage(video, 0, 0, width, height);
  ctx.fillStyle = '#f3efe6';
  for (const face of faces) {
    if (face.blinking) continue;
    for (const { iris } of face.eyes) {
      ctx.beginPath();
      ctx.arc(iris.x * width, iris.y * height, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function stopCamera() {
  const previous = camera;
  camera = null;
  if (previous) {
    video.cancelVideoFrameCallback?.(previous.frame);
    previous.landmarker.close();
  }
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  tracker.tracks = [];
  faces = [];
  endScan();
  $('btn-cam').setAttribute('aria-pressed', 'false');
  $('btn-cam').textContent = 'Camera';
  $('btn-calib').hidden = true;
  drawMonitor();
}

function scheduleFrame() {
  const current = camera;
  const frame = now => {
    if (camera !== current) return;
    if (video.readyState >= 2 && now - lastFrame >= 40) {
      try {
        lastFrame = now;
        const result = camera.landmarker.detectForVideo(video, now);
        const hadFace = faces.length > 0;
        faces = tracker.update(result, video, now);
        if (hadFace !== (faces.length > 0)) {
          messageUntil = 0;
          updateStatus();
        }
        if (live(now)) pointer = null;
        observe(now);
        drawMonitor();
      } catch (error) {
        console.warn('Eye tracking stopped.', error);
        stopCamera();
        tell('Tracking stopped · use a pointer');
        return;
      }
    }
    scheduleFrame();
  };
  current.frame = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(frame) : requestAnimationFrame(frame);
}

async function toggleCamera() {
  if (camera) {
    stopCamera();
    return tell('Camera off');
  }
  $('btn-cam').disabled = true;
  tell('Starting camera');
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false,
    });
    await video.play();
    camera = { landmarker: await createLandmarker('CPU') };
    const [track] = video.srcObject.getVideoTracks();
    if (track.readyState === 'ended') throw new Error('Camera disconnected');
    track.onended = stopCamera;
    $('btn-cam').setAttribute('aria-pressed', 'true');
    $('btn-cam').textContent = 'Stop camera';
    $('btn-calib').hidden = false;
    tell('Camera on · looking for a face');
    scheduleFrame();
  } catch (error) {
    console.warn('Camera unavailable.', error);
    stopCamera();
    tell('Camera unavailable · use a pointer');
  } finally {
    $('btn-cam').disabled = false;
  }
}

$('btn-note').onclick = () => {
  note.showModal();
  $('residual').textContent = calibration.error == null ? '' : 'Residual ' + calibration.error.toFixed(3);
  drawMonitor();
};
$('close').onclick = () => note.close();
note.onclick = event => {
  if (event.target === note && event.clientX < note.getBoundingClientRect().left) note.close();
};
$('show-monitor').onchange = event => {
  $('monitor').hidden = !event.target.checked;
  drawMonitor();
};
$('pause').onchange = updateStatus;
$('btn-clear-calib').onclick = () => {
  calibration.clear();
  tracker.tracks = [];
  if (camera) camera.skipLock = false;
  endScan();
  $('residual').textContent = 'Calibration cleared';
};
$('btn-calib').onclick = () => scan ? cancelScan() : startScan();
$('btn-cam').onclick = toggleCamera;
$('btn-diffuse').onclick = beginRewrite;
$('btn-reset').onclick = reset;
$('retry').onclick = loadModel;
$('btn-fs').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { tell('Fullscreen unavailable'); }
};
document.addEventListener('fullscreenchange', () => {
  $('btn-fs').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
});
document.addEventListener('keydown', event => {
  if (note.open || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Space' && device && !scan) {
    event.preventDefault();
    beginRewrite();
  }
  if (event.key.toLowerCase() === 'c' && camera && !scan) startScan();
  if (event.key === 'Escape' && scan) cancelScan();
});
window.addEventListener('pagehide', stopCamera);
requestAnimationFrame(tick);
loadModel();
