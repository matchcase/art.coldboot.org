import {SIZE, exposure} from './canonical.js';

export function portraitBuffer() {
  return {shape:new Float32Array(468*3), texture:new Float32Array(SIZE*SIZE*3)};
}

// All stages operate in the same unclipped RGB space. Clamp only when
// uploading the final RGBA image so pale highlights keep their detail.
export function blend(out,a,b,t) {
  for (const key of ['shape','texture']) {
    const x=a[key], y=b[key], z=out[key];
    for (let i=0; i<z.length; i++) z[i]=x[i]+(y[i]-x[i])*t;
  }
  return out;
}

export function sampleTone(texture,sites,radius=9) {
  const rgb=[0,0,0];
  let n=0;
  for (const [x,y] of sites) for (let v=y-radius; v<=y+radius; v+=2) {
    for (let u=x-radius; u<=x+radius; u+=2) {
      const k=3*(SIZE*v+u);
      if (texture[k]+texture[k+1]+texture[k+2]<4) continue;
      for (let c=0; c<3; c++) rgb[c]+=texture[k+c];
      n++;
    }
  }
  return rgb.map(c=>c/Math.max(1,n));
}

export function normalizePortrait({photo,shape,gains=exposure(photo)}) {
  const rgb=sampleTone(photo,[[148,250],[364,250],[205,110],[307,110]]);
  const luma=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  const balance=rgb.map((v,i)=>Math.max(.82,Math.min(1.18,
    .48+.52*[1.24,.95,.8][i]*luma/Math.max(v,1))));
  const texture=new Float32Array(photo.length);
  for (let x=0; x<SIZE; x++) {
    const t=Math.min(1,Math.max(0,(x-115)/282));
    const gain=gains[0]+(gains[1]-gains[0])*t*t*(3-2*t);
    for (let i=x*3; i<photo.length; i+=SIZE*3) {
      for (let c=0; c<3; c++) texture[i+c]=photo[i+c]*balance[c]*gain;
    }
  }
  return {shape,texture};
}

export function gallery() {
  return Promise.all([0,1,2].map(async i => {
    const path = new URL('./gallery/' + i, import.meta.url).href;
    const image=new Image();
    image.src=path+'.webp';
    const [shape]=await Promise.all([fetch(path+'.json').then(r=>r.json()), image.decode()]);
    const ctx=new OffscreenCanvas(SIZE,SIZE).getContext('2d');
    ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,SIZE,SIZE).data;
    const photo=new Uint8Array(SIZE*SIZE*3);
    for (let p=0,i=0; p<photo.length; p+=3,i+=4) {
      photo[p]=rgba[i];
      photo[p+1]=rgba[i+1];
      photo[p+2]=rgba[i+2];
    }
    return normalizePortrait({shape:Float32Array.from(shape),photo});
  }));
}

function meanPortrait(seeds) {
  const mean={...portraitBuffer(),count:0};
  for (const seed of seeds) blend(mean,mean,seed,1/++mean.count);
  return mean;
}

export class Memory {
  constructor(seeds) {
    this.seeds=seeds;
    this.base=meanPortrait(seeds);
  }
  async open() {
    try {
      this.db=await new Promise((resolve,reject) => {
        const request=indexedDB.open('mirror-gallery',3);
        request.onupgradeneeded=({oldVersion})=>{
          const db=request.result;
          const store=db.createObjectStore('collective');
          if (!db.objectStoreNames.contains('portraits')) {
            store.put(this.base,'base');
            return;
          }
          // Fold legacy colour records into a single portrait in the same
          // upgrade transaction. Version one had no RGB information.
          const cursor=request.transaction.objectStore('portraits').openCursor();
          const mean=meanPortrait(this.seeds);
          cursor.onsuccess=()=>{
            const row=cursor.result;
            if (!row) {
              store.put(mean,'base');
              db.deleteObjectStore('portraits');
              return;
            }
            if (oldVersion===2 && row.value.photo && row.value.shape)
              blend(mean,mean,normalizePortrait(row.value),1/++mean.count);
            row.continue();
          };
        };
        let blocked=false;
        request.onsuccess=()=>blocked ? request.result.close() : resolve(request.result);
        request.onerror=()=>reject(request.error);
        request.onblocked=()=>{
          blocked=true;
          reject(new Error('Close other Mirror tabs to upgrade storage'));
        };
      });
      this.db.onversionchange=()=>{ this.db.close(); this.db=null; };
      this.base=await this.record() || this.base;
    } catch {
      this.db=null;
    }
  }
  record(value) {
    return new Promise((resolve,reject)=>{
      const tx=this.db.transaction('collective',value ? 'readwrite' : 'readonly');
      const store=tx.objectStore('collective');
      const request=value ? store.put(value,'base') : store.get('base');
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  async commit(display) {
    this.base={shape:display.shape.slice(),texture:display.texture.slice(),count:this.base.count+1};
    if (this.db) {
      try { await this.record(this.base); }
      catch { this.temporary=true; }
    }
  }
  async reset() {
    const clean=meanPortrait(this.seeds);
    if (this.db) await this.record(clean);
    this.base=clean;
    this.temporary=false;
  }
}
