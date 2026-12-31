import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm';
import {OrbitControls} from 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js/+esm';
import {loadFace, rotation} from './canonical.js';
import {gallery, Portrait, snapshot, texture} from './portrait.js';
import {exportPLY} from './export.js';

const $ = id => document.getElementById(id);
const status = message => { $('status').textContent = message; };
const params = new URLSearchParams(location.search);
const modes = ['orbit3d', 'pyramid4', 'peppers_single'];
const center = new THREE.Vector3(0, -2.4, 0);
const duration = 4200;
const idle = 13500;
const smooth = THREE.MathUtils.smoothstep;

class Projection {
  constructor(portrait) {
    this.renderer = new THREE.WebGLRenderer({canvas: $('gl'), antialias: true});
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000);
    this.scene = new THREE.Scene();
    this.scene.add(portrait.root);
    this.portrait = portrait;
    this.camera = new THREE.PerspectiveCamera(32, 1, .1, 300);
    this.camera.position.set(0, center.y, 58);
    this.controls = new OrbitControls(this.camera, $('gl'));
    this.controls.target.copy(center);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.minDistance = 30;
    this.controls.maxDistance = 110;
    this.controls.update();
    this.sides = Array.from({length:4}, () => this.camera.clone());
    this.invert = ['1','true'].includes(params.get('invert_pyramid'));
    this.setMode(modes.includes(params.get('mode')) ? params.get('mode') : 'orbit3d');
    window.addEventListener('resize', () => this.resize());
  }
  setMode(mode) {
    this.mode = mode;
    $('mode-select').value = mode;
    this.controls.enabled = mode === 'orbit3d';
    this.resize();
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(w,h,false);
    this.camera.aspect = w/h;
    this.camera.fov = THREE.MathUtils.radToDeg(2*Math.atan(Math.tan(16*Math.PI/180)*Math.max(1,.86*h/w)));
    this.camera.updateProjectionMatrix();
    $('btn-invert').classList.toggle('active', this.invert);
    for (let i = 0; i < 4; i++) {
      const c = this.sides[i], angle = i*Math.PI/2;
      c.position.set(Math.sin(angle)*58, center.y, Math.cos(angle)*58);
      c.lookAt(center);
      const pyramid = this.mode === 'pyramid4';
      c.aspect = pyramid ? 1 : this.camera.aspect;
      c.fov = pyramid ? 32 : this.camera.fov;
      c.updateProjectionMatrix();
      // Reflect horizontally in each glass pane's local space, then roll
      // around the apex. The single pane uses the front camera without roll.
      c.projectionMatrix.premultiply(new THREE.Matrix4().makeScale(-1,1,1));
      if (pyramid) c.projectionMatrix.premultiply(
        new THREE.Matrix4().makeRotationZ(-angle + (this.invert ? Math.PI : 0)));
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    }
  }
  render() {
    const r = this.renderer, w = innerWidth, h = innerHeight;
    r.setScissorTest(false);
    r.setViewport(0,0,w,h);
    r.clear();
    this.portrait.uniforms.pixel.value = r.getPixelRatio();
    if (this.mode !== 'pyramid4') {
      if (this.controls.enabled) this.controls.update();
      r.render(this.scene, this.controls.enabled ? this.camera : this.sides[0]);
      return;
    }
    const size = Math.floor(Math.min(w,h)/3);
    this.portrait.uniforms.pixel.value *= .65;
    r.setScissorTest(true);
    for (let i = 0; i < 4; i++) {
      const angle = i*Math.PI/2;
      const x = Math.round((w-size)/2 + size*Math.sin(angle));
      const y = Math.round((h-size)/2 + size*Math.cos(angle));
      r.setViewport(x,y,size,size);
      r.setScissor(x,y,size,size);
      r.render(this.scene, this.sides[i]);
    }
  }
}

class Mirror {
  async init() {
    const [face, portraits] = await Promise.all([loadFace(), gallery()]);
    this.gallery = portraits;
    this.memories = [];
    this.active = portraits[0];
    this.nextGallery = 0;
    this.visitors = 0;
    this.auto = true;
    this.pose = new THREE.Quaternion();
    this.targetPose = new THREE.Quaternion();
    this.portrait = new Portrait(face);
    this.projection = new Projection(this.portrait);
    this.bind();
    this.last = this.settled = performance.now();
    this.fps = 0;
    $('hud-splats').textContent = '468 / 898';
    $('hud-mem').textContent = this.gallery.length;
    this.readyStatus();
    requestAnimationFrame(t => this.tick(t));
  }
  readyStatus() {
    status(this.cameraMessage || (this.active.live ? 'Live portrait · 468 landmarks' :
      this.active.name + ' · Drag to orbit · Space to morph'));
  }
  bind() {
    const dismiss = () => { $('welcome').style.display = 'none'; this.settled = performance.now(); };
    $('welcome-demo').onclick = dismiss;
    $('welcome-cam').onclick = $('btn-cam').onclick = () => { dismiss(); this.enableWebcam(); };
    $('btn-capture').onclick = () => { dismiss(); this.triggerMorph(); };
    $('mode-select').onchange = e => this.projection.setMode(e.target.value);
    $('btn-invert').onclick = () => {
      this.projection.invert = !this.projection.invert;
      this.projection.resize();
    };
    $('btn-hud').onclick = () => {
      const open = $('hud').classList.toggle('open');
      $('btn-hud').classList.toggle('active',open);
      if (open) document.body.classList.remove('pure-black');
    };
    $('btn-clean').onclick = () => {
      if ($('hud').classList.contains('open')) $('btn-hud').click();
      document.body.classList.toggle('pure-black');
    };
    $('gl').addEventListener('pointerdown', () => document.body.classList.remove('pure-black'));
    $('btn-automorph').onclick = () => {
      this.auto = !this.auto;
      this.settled = performance.now();
      $('btn-automorph').classList.toggle('active', this.auto);
      $('btn-automorph').textContent = 'Auto-Morph: ' + (this.auto ? 'ON' : 'OFF');
    };
    $('btn-ply').onclick = () => {
      exportPLY(this.portrait);
      status('Exported colored 3D bust · PLY');
    };
    $('btn-fs').onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { status('Fullscreen unavailable in this browser'); }
    };
    window.addEventListener('keydown', e => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const action = {tab:'hud',' ':'capture',s:'ply',h:'clean'}[e.key.toLowerCase()];
      if (action) { e.preventDefault(); $('btn-' + action).click(); }
    });
    window.addEventListener('pagehide', () => this.stopCamera());
  }
  stopCamera(message) {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    this.starting = false;
    const video = $('webcam');
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    if (this.live) {
      if (this.active.live || this.target?.live) {
        this.active = this.gallery[0];
        this.target = null;
      }
      this.live.albedo.image.close();
      this.live.albedo.dispose();
      this.live = null;
    }
    this.lastSeen = null;
    this.weights = null;
    $('btn-cam').textContent = 'Enable Webcam';
    $('btn-cam').classList.remove('active');
    $('btn-cam').classList.add('primary');
    $('hud-track').textContent = 'Synthetic Gallery';
    for (const id of ['cam-preview','cam-overlay']) {
      const c = $(id);
      c.getContext('2d').clearRect(0,0,c.width,c.height);
    }
    this.cameraMessage = message;
    this.readyStatus();
  }
  async enableWebcam() {
    if (this.worker) return this.stopCamera();
    if (this.starting) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      return this.stopCamera('Webcam requires HTTPS or localhost · Gallery active');
    }
    this.starting = true;
    status('Starting webcam and MediaPipe…');
    try {
      const video = $('webcam');
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: {width:{ideal: 1280},height:{ideal: 960},facingMode:'user'}, audio:false
      });
      await video.play();
      const worker = this.worker = new Worker(new URL('./tracker.js', import.meta.url));
      video.srcObject.getVideoTracks()[0].onended = () => this.stopCamera('Camera disconnected · Gallery active');
      worker.onmessage = ({data}) => {
        if (data.error) return this.stopCamera('Tracking unavailable · ' + data.error);
        if (data.ready) {
          this.starting = false;
          $('btn-cam').classList.remove('primary');
          $('btn-cam').classList.add('active');
          $('btn-cam').textContent = 'Stop Webcam';
          this.cameraMessage = 'Looking for a face · Gallery active';
          this.readyStatus();
        } else if (data.bitmap) this.detected(data);
        else if (data.missing && this.lastSeen && performance.now()-this.lastSeen > 2200) {
          // A delayed inference or suspended tab is not evidence of an empty frame.
          this.lastSeen = null;
          this.weights = null;
          $('hud-track').textContent = 'Searching';
          this.cameraMessage = 'Looking for a face · Gallery active';
          this.target = null;
          this.active = this.gallery[0];
          this.readyStatus();
        }
        this.busy = false;
      };
      worker.onerror = () => this.stopCamera('Tracker could not load · Gallery active');
      worker.postMessage({});
    } catch (error) {
      this.stopCamera('Camera unavailable · ' + error.message + ' · Gallery active');
    }
  }
  async sample(now) {
    const worker = this.worker, video = $('webcam');
    if (!worker || this.busy || this.starting || video.readyState < 2 ||
        video.currentTime === this.lastVideoTime) return;
    this.busy = true;
    this.lastVideoTime = video.currentTime;
    try {
      const frame = await createImageBitmap(video);
      if (worker !== this.worker) return frame.close();
      worker.postMessage({frame, time: now}, [frame]);
    } catch {
      if (worker === this.worker) this.stopCamera('Camera frame unavailable · Gallery active');
    }
  }
  detected({points, weights, matrix, positions, bitmap, delegate}) {
    this.targetPose.copy(rotation(matrix));
    if (!this.live) {
      this.live = {live:true, name:'Live portrait', shape:positions, albedo:texture(bitmap)};
    } else {
      this.live.albedo.image.close();
      this.live.albedo.image = bitmap;
      this.live.albedo.needsUpdate = true;
    }
    this.live.desired = positions;
    this.live.weights = weights;
    if (!this.lastSeen) {
      this.weights = {...weights};
      this.live.shape.set(positions);
      this.active = this.live;
      this.target = null;
      this.cameraMessage = null;
      this.settled = performance.now();
      this.readyStatus();
    }
    this.lastSeen = performance.now();
    $('hud-track').textContent = '468 LM · ' + delegate;
    if (!$('hud').classList.contains('open')) return;
    const preview = $('cam-preview'), w = preview.width, h = preview.height;
    preview.getContext('2d').drawImage($('webcam'),0,0,w,h);
    const ctx = $('cam-overlay').getContext('2d');
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = 'rgba(120,245,255,.85)';
    for (const {x,y} of points) ctx.fillRect((1-x)*w-.75,y*h-.75,1.5,1.5);
  }
  triggerMorph() {
    if (this.target) return;
    if (this.lastSeen) {
      const previous = this.memories.at(-1);
      const captured = snapshot(this.live, ++this.visitors);
      this.memories.push(captured);
      if (this.memories.length > 5) {
        // A memory on screen must remain valid until its fade completes.
        const evict = this.memories[0] === this.active ? 1 : 0;
        this.memories.splice(evict, 1)[0].albedo.dispose();
      }
      $('hud-mem').textContent = this.gallery.length + this.memories.length;
      if (this.active.live) {
        this.active = captured;
        this.target = previous && this.nextGallery % 2 ?
          this.memories[0] : this.gallery[Math.floor(this.nextGallery/2) % this.gallery.length];
        this.nextGallery++;
      } else this.target = this.live;
    } else {
      const choices = this.gallery.concat(this.memories);
      this.target = choices[(choices.indexOf(this.active)+1) % choices.length];
    }
    this.elapsed = 0;
    status(this.active.name + ' → ' + this.target.name);
  }
  tick(now) {
    const dt = Math.max(.001, (now-this.last)/1000);
    this.last = now;
    this.fps = THREE.MathUtils.damp(this.fps, 1/dt, 4, dt);
    this.sample(now);
    const time = now / 1000;
    if (this.lastSeen) {
      const {shape, desired, weights} = this.live;
      for (let i=0; i<shape.length; i++) shape[i] = THREE.MathUtils.damp(shape[i],desired[i],19,dt);
      for (const key in weights) this.weights[key] = THREE.MathUtils.damp(this.weights[key],weights[key],22,dt);
    } else {
      this.targetPose.setFromEuler(new THREE.Euler(.03*Math.sin(time*.32),.22*Math.sin(time*.43),0));
    }
    this.pose.slerp(this.targetPose, 1-Math.exp(-12*dt));
    this.portrait.head.quaternion.copy(this.pose);
    // Preserve the sweep when rendering resumes after suspension.
    if (this.target) this.elapsed += Math.min(dt*1000, 200);
    if (this.target && this.elapsed >= duration) {
      this.active = this.target;
      this.target = null;
      this.settled = now;
      this.readyStatus();
    }
    if (this.auto && !this.target && now-this.settled >= idle) this.triggerMorph();
    const progress = this.target ? this.elapsed/duration : 0;
    this.portrait.update(this.active, this.target || this.active,
      smooth(progress,.16,.84), progress, time, this.weights);
    this.projection.render();
    $('hud-diff').textContent = this.target ?
      (progress < .16 ? 'SCAN' : progress < .84 ? 'MORPH' : 'SETTLE') + ' ' + Math.round(progress*100) + '%' : 'IDLE';
    if ($('hud').classList.contains('open')) $('hud-fps').textContent = this.fps.toFixed(1);
    requestAnimationFrame(t => this.tick(t));
  }
}

new Mirror().init().catch(error => {
  console.error(error);
  status('Initialization failed · ' + error.message);
});
