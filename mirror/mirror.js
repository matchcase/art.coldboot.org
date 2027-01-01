import {loadFace} from './canonical.js';
import {Memory, gallery} from './memory.js';
import {Portrait, REST_POSE} from './portrait.js';
import {Projection} from './projection.js';
import {exportPLY} from './export.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const still = params.get('still') === '1';
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

const status = text => { if ($('status').textContent !== text) $('status').textContent = text; };

class Mirror {
  async init() {
    const [face,seeds] = await Promise.all([loadFace(),gallery()]);
    this.memory = new Memory(seeds);
    await this.memory.open();
    this.portrait = new Portrait(face,this.memory);
    this.projection = new Projection($('gl'),params,this.portrait);
    this.portrait.listen($('gl'),()=>still || reduced || this.projection.drag || this.worker);
    this.session = this.fps = this.idleTime = 0;
    this.last = performance.now();
    this.bind();
    this.refresh();
    requestAnimationFrame(t => this.tick(t));
  }

  refresh() {
    const {base:{count},db,temporary} = this.memory;
    $('hud-mem').textContent = count;
    $('btn-capture').disabled = !this.portrait.viewer || !this.portrait.blendAlpha;
    const mode = this.worker ? this.absorbed ? 'Absorbed' :
      this.looking ? 'Gathering your features' : 'Looking for a face' : 'Collective portrait';
    const hint = !this.worker && this.projection.mode==='orbit3d' ? ' · drag to orbit' : '';
    status(this.message || mode+' · '+count+' portraits'+hint+(!db || temporary ? ' · session only' : ''));
  }

  note(open, restoreFocus = false) {
    $('note').inert = !open;
    $('btn-note').setAttribute('aria-expanded',open);
    $('confirm').hidden = true;
    if (open) $('btn-close').focus({preventScroll:true});
    else if (restoreFocus) $('btn-note').focus({preventScroll:true});
    else $('gl').focus({preventScroll:true});
  }
  hide() {
    if (!$('note').inert) this.note(false);
    $('gl').focus({preventScroll:true});
    document.body.classList.toggle('pure-black');
  }
  bind() {
    const view = this.projection;
    $('hud-vertices').textContent = (this.portrait.mesh.positions.length/3).toLocaleString('en-US');
    $('mode-select').value = view.mode;
    $('btn-invert').checked = view.invert;
    document.body.classList.toggle('glass',view.mode !== 'orbit3d');
    $('mode-select').onchange = e => {
      view.dirty = true;
      view.mode = e.target.value;
      document.body.classList.toggle('glass',view.mode !== 'orbit3d');
      this.refresh();
    };
    $('btn-invert').onchange = e => { view.dirty = true; view.invert = e.target.checked; };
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
    $('btn-capture').onclick = () => this.absorb(true);
    $('btn-cam').onclick = () => this.worker || this.starting ? this.stopCamera() : this.camera();
    $('btn-ply').onclick = () => exportPLY(this.projection);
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
        this.portrait.elapsed=0;
        this.portrait.galleryWeight=.35;
        this.portrait.idle(0);
        view.upload();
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
    window.addEventListener('keydown', e => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'h') this.hide();
      if (e.key === 'Escape' && !$('note').inert) this.note(false, true);
    });
  }

  absorb(force=false) {
    if (!this.portrait.viewer) return;
    this.absorbed=true;
    const saved=this.portrait.finish(force);
    this.projection.upload();
    saved?.then(()=>this.refresh());
    this.refresh();
  }

  depart() {
    this.absorb();
    this.looking=false;
    this.live=this.lastSeen=null;
    this.absorbed=false;
    this.refresh();
  }

  stopCamera(message = null) {
    this.depart();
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
    this.message = 'Starting camera · the collective portrait stays on this device';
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
          this.message = null;
          this.refresh();
        } else if (data.texture) this.detected(data);
        else if (data.missing) {
          this.looking=false;
          this.live=data.pose || null;
          if (this.lastSeen!=null && performance.now()-this.lastSeen>1200) this.depart();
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
    if (now-this.lastSample<65) return;
    this.lastSample=now;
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
    const now=performance.now();
    this.looking=true;
    this.live=data.pose;
    if (!this.absorbed) this.portrait.observe(data,(now-this.lastSeen)/1000);
    this.lastSeen=now;
    $('hud-track').textContent='468 + irises · '+data.delegate;
    this.refresh();
  }

  tick(now) {
    const dt=Math.min(.25,Math.max(0,(now-this.last)/1000));
    this.last=now;
    this.fps+=(1/Math.max(.001,dt)-this.fps)*(1-Math.exp(-3*dt));
    this.sample(now);
    const {portrait:p,projection:view}=this;
    const target=this.worker ? this.live || REST_POSE : p.pointer;
    const moving=p.follow(target,dt);
    if (this.worker || this.starting) {
      if (p.viewer && this.looking && now-this.lastSeen<600) {
        p.encounter(dt);
        view.upload();
        $('btn-capture').disabled=false;
      } else if (p.galleryWeight>0) {
        p.galleryWeight=Math.max(0,p.galleryWeight-dt*.55);
        p.idle(0);
        view.upload();
      }
    } else if (!still && !reduced) {
      this.idleTime+=dt;
      if (this.idleTime>=.12) {
        p.idle(this.idleTime);
        this.idleTime=0;
        view.upload();
      }
    }
    if (moving || view.dirty) view.draw();
    if (!$('hud').hidden) $('hud-fps').textContent = this.fps.toFixed(1);
    requestAnimationFrame(t => this.tick(t));
  }
}

new Mirror().init().catch(error => {
  console.error(error);
  status('Mirror unavailable · '+error.message);
});
