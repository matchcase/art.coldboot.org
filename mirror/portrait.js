import {blend, portraitBuffer} from './memory.js';
import {Bust} from './bust.js';

export const REST_POSE={yaw:0,pitch:0};
export class Portrait {
  constructor(face,memory) {
    this.mesh=new Bust(face);
    this.memory=memory;
    this.display=portraitBuffer();
    this.mix=portraitBuffer();
    this.pose={...REST_POSE};
    this.pointer={...REST_POSE};
    this.elapsed=this.blendAlpha=0;
    this.galleryWeight=.35;
    this.idle(0);
  }
  listen(canvas,blocked) {
    const release=()=>Object.assign(this.pointer,REST_POSE);
    window.addEventListener('pointermove',event=>{
      if (blocked() || event.buttons || event.pointerType==='touch') return release();
      this.pointer.yaw=.24*(2*event.clientX/innerWidth-1);
      this.pointer.pitch=.14*(2*event.clientY/innerHeight-1);
    },{passive:true});
    canvas.addEventListener('pointerdown',release);
    document.documentElement.addEventListener('pointerleave',release);
    window.addEventListener('pointercancel',release);
    window.addEventListener('blur',release);
  }
  follow(target,dt) {
    let changed=false;
    for (const key of ['yaw','pitch']) {
      const delta=target[key]-this.pose[key];
      if (delta===0) continue;
      this.pose[key]+=delta*(Math.abs(delta)<.00005 ? 1 : 1-Math.exp(-2.2*dt));
      changed=true;
    }
    return changed;
  }
  idle(dt) {
    this.elapsed+=dt;
    this.galleryWeight=Math.min(.35,this.galleryWeight+dt*.035);
    const {base,seeds}=this.memory;
    const phase=this.elapsed/40, i=Math.floor(phase), t=phase-i;
    blend(this.mix,seeds[i%seeds.length],seeds[(i+1)%seeds.length],t*t*(3-2*t));
    blend(this.display,base,this.mix,this.galleryWeight);
    this.mesh.update(this.display.shape);
  }
  observe(sample,dt) {
    if (!this.viewer) this.viewer=sample;
    else blend(this.viewer,this.viewer,sample,1-Math.exp(-dt/.7));
  }
  encounter(dt) {
    const {base}=this.memory;
    const targetShare=Math.min(.28,Math.max(.12,1/(base.count+1)));
    this.blendAlpha+=(targetShare-this.blendAlpha)*(1-Math.exp(-dt/14));
    blend(this.display,base,this.viewer,this.blendAlpha);
    this.mesh.update(this.display.shape);
  }
  finish(force=false) {
    const save=this.viewer && (this.blendAlpha>=.03 || force && this.blendAlpha>0);
    this.viewer=null;
    this.blendAlpha=this.galleryWeight=0;
    if (save) return this.memory.commit(this.display);
    this.idle(0);
  }
}
