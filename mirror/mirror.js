import {loadFace} from './canonical.js';
import {Memory, gallery} from './memory.js';
import {Portrait, COUNT, REST_POSE, DISSOLVE_SECONDS} from './portrait.js';
import {Projection} from './projection.js';
import {exportPLY} from './export.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const still = params.get('still') === '1';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const IDLE_MS = 45000;
const status = text => { if ($('status').textContent !== text) $('status').textContent = text; };

class Mirror {
  async init() {
    const [face,seeds] = await Promise.all([loadFace(),gallery()]);
    this.memory = new Memory(seeds);
    await this.memory.open();
    this.portrait = new Portrait(face);
    this.projection = new Projection($('gl'),params);
    this.turn = 0;
    this.collective = this.portrait.synthesize(await this.memory.contributors(this.turn));
    this.pose = {...REST_POSE};
    this.session = 0;
    this.fps = 0;
    this.last = this.settled = performance.now();
    this.bind();
    this.refresh();
    requestAnimationFrame(t => this.tick(t));
  }

  refresh() {
    const {count,db,temporary} = this.memory;
    $('hud-mem').textContent = count;
    const orbit = this.projection.mode === 'orbit3d';
    const caption = this.live ? (this.absorbed ? '' : ' · save on dissolve') : (orbit ? ' · drag to orbit' : '');
    const name = this.live && !this.absorbed ? 'Live mirror' : 'Collective memory';
    const storage = !db || temporary.length ? ' · session only' : '';
    const label = this.transition ? 'Dissolving · ' + count + ' portraits' :
      name + ' · ' + count + ' portraits' + caption + storage;
    status(this.message || label);
  }

  note(open, restoreFocus = false) {
    $('note').inert = !open;
    $('btn-note').setAttribute('aria-expanded',open);
    $('confirm').hidden = true;
    if (open) $('btn-close').focus({preventScroll:true});
    else if (restoreFocus) $('btn-note').focus({preventScroll:true});
    else document.activeElement.blur();
  }
  hide() {
    if (!$('note').inert) this.note(false);
    document.activeElement.blur();
    document.body.classList.toggle('pure-black');
  }
  bind() {
    const view = this.projection;
    $('hud-splats').textContent = COUNT.toLocaleString('en-US');
    $('mode-select').value = view.mode;
    $('btn-invert').checked = view.invert;
    $('btn-automorph').checked = !still && !reduced;
    document.body.classList.toggle('glass',view.mode !== 'orbit3d');
    $('mode-select').onchange = e => {
      view.dirty = true;
      view.mode = e.target.value;
      document.body.classList.toggle('glass',view.mode !== 'orbit3d');
      this.refresh();
    };
    $('btn-invert').onchange = e => { view.dirty = true; view.invert = e.target.checked; };
    $('btn-automorph').onchange = () => { this.settled = performance.now(); };
    $('btn-note').onclick = () => this.note(true);
    $('btn-close').onclick = e => this.note(false, !e.detail);
    $('btn-hud').onchange = e => {
      $('hud').hidden = !e.target.checked;
      $('hud-fps').textContent = this.fps.toFixed(1);
    };
    $('btn-clean').onclick = () => this.hide();
    $('gl').addEventListener('pointerdown', () => {
      document.body.classList.remove('pure-black');
      if (!$('note').inert) this.note(false);
    });
    $('btn-capture').onclick = () => this.dissolve();
    $('btn-cam').onclick = () => this.worker || this.starting ? this.stopCamera() : this.camera();
    $('btn-ply').onclick = () => exportPLY(this.portrait.frame);
    $('btn-reset').onclick = () => {
      $('confirm').hidden = false;
      $('cancel').focus();
    };
    $('cancel').onclick = () => { $('confirm').hidden = true; };
    $('erase').onclick = async () => {
      if (this.pending) return;
      this.pending = true;
      this.stopCamera();
      try {
        await this.memory.reset();
        this.turn = 0;
        this.collective = this.portrait.synthesize(await this.memory.contributors(0));
        this.transition = null;
        view.dirty = true;
        this.settled = performance.now();
        this.note(false);
      } catch {
        this.message = 'Could not erase saved portraits';
      } finally {
        this.pending = false;
        this.refresh();
      }
    };
    $('btn-fs').onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch { status('Fullscreen unavailable'); }
    };
    document.onfullscreenchange = () => {
      $('btn-fs').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    };
    window.addEventListener('resize', () => view.resize());
    window.addEventListener('pagehide', () => this.stopCamera());
    // A mouse click should leave Space available for the sculpture.
    for (const button of document.querySelectorAll('.chrome button')) {
      button.addEventListener('click', e => { if (e.detail) button.blur(); });
    }
    window.addEventListener('keydown', e => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'h') this.hide();
      if (e.key === 'Escape' && !$('note').inert) this.note(false, true);
      if (e.code === 'Space' && !e.target.closest('select,input,button')) {
        e.preventDefault();
        this.dissolve();
      }
    });
  }

  get active() {
    return this.live && !this.absorbed ? this.live.surface : this.collective;
  }

  async dissolve() {
    if (this.transition || this.pending) return;
    this.pending = true;
    if (this.live) this.message = null;
    this.source = this.active;
    try {
      if (this.live && !this.absorbed) {
        this.absorbed = true;
        await this.memory.save(this.live);
        this.turn = 0;
      } else this.turn++;
      const to = this.portrait.synthesize(await this.memory.contributors(this.turn));
      this.transition = {from:this.source,to,elapsed:0};
    } catch {
      this.message = 'Could not read gallery memory';
    } finally {
      this.source = null;
      this.pending = false;
      this.refresh();
    }
  }

  stopCamera(message = null) {
    this.session++;
    this.worker?.terminate();
    this.worker = this.live = this.lastSeen = null;
    this.starting = this.busy = false;
    const video = $('webcam');
    video.srcObject?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    $('btn-cam').textContent = 'Camera';
    $('btn-cam').setAttribute('aria-pressed','false');
    $('hud-track').textContent = 'Off';
    $('cam-preview').hidden = true;
    $('cam-preview').getContext('2d').clearRect(0,0,320,240);
    this.message = message;
    this.refresh();
  }
  async camera() {
    if (!navigator.mediaDevices?.getUserMedia) return this.stopCamera('Camera requires HTTPS or localhost');
    const session = ++this.session;
    this.starting = true;
    $('btn-cam').textContent = 'Stop camera';
    $('btn-cam').setAttribute('aria-pressed','true');
    this.message = 'Starting camera · absorbed faces are saved on this device';
    this.refresh();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video:{width:{ideal:960},height:{ideal:720},facingMode:'user'},audio:false
      });
      if (session !== this.session) return stream.getTracks().forEach(t => t.stop());
      const video = $('webcam');
      video.srcObject = stream;
      await video.play();
      if (session !== this.session) return;
      stream.getVideoTracks()[0].onended = () => this.stopCamera('Camera disconnected');
      const worker = this.worker = new Worker(new URL('./tracker.js',import.meta.url));
      worker.onerror = () => this.stopCamera('Face tracking unavailable');
      worker.onmessage = ({data}) => {
        if (session !== this.session) return;
        this.busy = false;
        if (data.error) return this.stopCamera('Face tracking unavailable');
        if (data.ready) {
          this.starting = false;
          this.message = 'Looking for a face';
          this.refresh();
        } else if (data.photo) this.detected(data);
        else if (data.missing && this.lastSeen && performance.now()-this.lastSeen > 1600) {
          if (!this.absorbed && $('btn-automorph').checked) this.dissolve();
          this.live = this.lastSeen = null;
          this.message = 'Looking for a face';
          this.refresh();
        }
      };
      worker.postMessage({});
    } catch {
      if (session === this.session) this.stopCamera('Camera unavailable · gallery active');
    }
  }
  async sample(now) {
    const worker = this.worker, video = $('webcam');
    if (!worker || this.starting || this.busy || video.readyState < 2 || video.currentTime === this.videoTime) return;
    this.busy = true;
    this.videoTime = video.currentTime;
    if (!$('hud').hidden && !$('note').inert) {
      const preview = $('cam-preview');
      preview.hidden = false;
      preview.getContext('2d').drawImage(video,0,0,320,240);
    }
    try {
      const frame = await createImageBitmap(video);
      if (this.worker !== worker) return frame.close();
      worker.postMessage({frame,time:now},[frame]);
    } catch {
      if (this.worker === worker) this.stopCamera('Camera frame unavailable');
    }
  }
  detected(data) {
    const {matrix:m, shape, delegate} = data;
    if (!this.live) {
      this.settled = performance.now();
      this.absorbed = false;
      this.message = null;
      $('hud-track').textContent = '468 · '+delegate;
    } else {
      for (let i = 0; i < shape.length; i++) shape[i] = .3*shape[i]+.7*this.live.shape[i];
    }
    this.lastSeen = performance.now();
    data.pose = {
      yaw: .72*Math.asin(Math.max(-1,Math.min(1,-m[2]))),
      pitch: .65*Math.atan2(m[6],m[10]),
      roll: .72*Math.atan2(m[1],m[0])
    };
    if (!this.absorbed) data.surface = this.portrait.synthesize([data,data,data,data]);
    this.live = data;
    this.refresh();
  }

  tick(now) {
    const dt = Math.max(.001,(now-this.last)/1000);
    this.last = now;
    this.fps += (1/dt-this.fps)*(1-Math.exp(-3*dt));
    this.sample(now);
    const target = this.live && !this.absorbed ? this.live.pose : REST_POSE;
    const follow = 1-Math.exp(-2.6*Math.min(dt,.1));
    let moving = false;
    for (const key in target) {
      const delta = target[key]-this.pose[key];
      if (Math.abs(delta) < .0001) this.pose[key] = target[key];
      else {
        this.pose[key] += delta*follow;
        moving = true;
      }
    }
    if (this.transition) {
      this.transition.elapsed += Math.min(dt,.25);
      if (this.transition.elapsed >= DISSOLVE_SECONDS) {
        this.collective = this.transition.to;
        this.transition = null;
        this.settled = now;
        this.refresh();
      }
    }
    const idle = now-this.settled;
    const due = this.live ? !this.absorbed && idle > 9000 : !this.worker && idle >= IDLE_MS;
    if (due && !this.starting && $('btn-automorph').checked) this.dissolve();
    // Leave the settled image on the glass, including the last frame
    // after a dissolve or the return from a tracked pose.
    const changing = moving || this.transition || (this.live && !this.absorbed);
    if (changing || this.projection.dirty) {
      this.projection.dirty = !!changing;
      const active = this.source || this.active;
      const {from = active,to = active,elapsed = 0} = this.transition || {};
      const energy = this.portrait.update(from,to,elapsed/DISSOLVE_SECONDS,this.pose);
      this.projection.draw(this.portrait.frame,energy,this.pose);
    }
    if (!$('hud').hidden) $('hud-fps').textContent = this.fps.toFixed(1);
    requestAnimationFrame(t => this.tick(t));
  }
}

new Mirror().init().catch(error => {
  console.error(error);
  status('Mirror unavailable · '+error.message);
});
