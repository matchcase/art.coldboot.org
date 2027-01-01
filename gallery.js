/* The two living specimens on the exhibition page.

   Mirror uses the installation’s WebGL2 portrait and glass column directly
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

// The catalogue can be published independently of the room. Keep the
// renderer in this module in sync with mirror/sync-specimen.mjs.
async function mirror(root) {
  const {COUNT,SIZE,loadFace,exposure}=await import('./mirror/canonical.js');
// Begin shared Mirror renderer
function portraitBuffer() {
  return {shape:new Float32Array(468*3), texture:new Float32Array(SIZE*SIZE*3)};
}

// All stages operate in the same unclipped RGB space. Clamp only when
// uploading the final RGBA image so pale highlights keep their detail.
function blend(out,a,b,t) {
  for (const key of ['shape','texture']) {
    const x=a[key], y=b[key], z=out[key];
    for (let i=0; i<z.length; i++) z[i]=x[i]+(y[i]-x[i])*t;
  }
  return out;
}

function sampleTone(texture,sites,radius=9) {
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

function normalizePortrait({photo,shape,gains=exposure(photo)}) {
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

function gallery() {
  return Promise.all([0,1,2].map(async i => {
    const path = new URL('./mirror/gallery/' + i, import.meta.url).href;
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

class Memory {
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

const {sin, cos, PI, exp, abs} = Math;
const bell = x => exp(-x*x);

// Keep the direction from the OBJ. Interior half-edges cancel in pairs.
function boundary({base, indices}) {
  const edges = new Set();
  for (let i=0; i<indices.length; i+=3) for (let j=0; j<3; j++) {
    const a = indices[i+j], b = indices[i+(j+1)%3];
    if (!edges.delete(b*COUNT+a)) edges.add(a*COUNT+b);
  }
  const next = new Map([...edges].map(e => [Math.floor(e/COUNT),e%COUNT]));
  const top = [...next.keys()].reduce((a,b) => base[3*a+1]>base[3*b+1] ? a : b);
  const loop = [];
  for (let i=top; next.has(i); i=next.get(i)) {
    if (loop.includes(i)) break;
    loop.push(i);
  }
  if (loop.length!==36 || edges.size!==36 || next.get(loop.at(-1))!==top)
    throw new Error('Expected one closed facial contour');
  return loop;
}

// Subdivide only the new shell. On a border quad, omit the midpoint of
// its pinned edge so the original face never acquires a T junction.
function refine(points, cells) {
  const split = new Map(), finer = [];
  function average(ids) {
    return points.push(points[0].map((_,k) => ids.reduce((s,i) => s+points[i][k],0)/ids.length))-1;
  }
  for (const cell of cells) {
    const center = average(cell);
    const mids = cell.map((a,i) => {
      const b = cell[(i+1)%cell.length];
      if (a<COUNT && b<COUNT) return null;
      const key = Math.min(a,b)*65536+Math.max(a,b);
      if (!split.has(key)) split.set(key,average([a,b]));
      return split.get(key);
    });
    for (let i=0; i<cell.length; i++) {
      if (mids[i]===null) {
        finer.push([cell[i],cell[(i+1)%cell.length],center]);
      }
      const patch = [cell[i],mids[i],center,mids.at(i-1)].filter(v => v!==null);
      if (patch.length>2) finer.push(patch);
    }
  }
  const links = points.map(() => []);
  for (const cell of finer) cell.forEach((a,i) => links[a].push(cell.at(i-1)));
  for (const amount of [.86,.60]) {
    const old = points.slice();
    for (let i=COUNT; i<points.length; i++) {
      const ring = links[i];
      points[i] = old[i].map((v,k) => v+amount*(ring.reduce((s,j)=>s+old[j][k],0)/ring.length-v));
    }
  }
  return finer;
}

function cage(face, rim) {
  // x, y, z in centimetres, ear mask, cavity shadow
  const p = Array.from({length:COUNT},(_,i)=>[...face.base.subarray(i*3,i*3+3),0,0]);
  const add = (x,y,z,ear=0,shade=0) => p.push([x,y,z,ear,shade])-1;
  const at = i => rim[(i+36)%36];
  let cells = [];
  function band(upper, lower) {
    upper.forEach((a,i) => {
      const j = (i+1)%upper.length;
      cells.push([a,lower[i],lower[j],upper[j]]);
    });
  }
  // Horizontal arches, right temple around the occiput to left temple.
  // Leave a rectangular socket on each side for the pinna.
  const arches = [
    [4.25,8.12,-3.6,-12.3], [2.46,8.12,-4.1,-12.7],
    [.64,7.91,-4.3,-12.5], [-1.1,7.64,-4.4,-12],
    [-2.9,7.29,-4.4,-11], [-4.95,6.57,-4.25,-9.5]
  ].map(([y,r,cz,back],i) => {
    const row = [at(-6-i)];
    const start = Math.asin((p[row[0]][2]-cz)/(cz-back));
    for (let j=1; j<14; j++) {
      const t = (PI+2*start)*j/14-start;
      row.push(add(r*cos(t),y,(cz-back)*-sin(t)+cz));
    }
    return [...row,at(6+i)];
  });
  for (let i=0; i<5; i++) for (let j=0; j<14; j++) {
    if (i>=1 && (j<2 || j>=12)) continue;
    const a=arches[i], b=arches[i+1];
    cells.push([a[j],b[j],b[j+1],a[j+1]]);
  }

  // Helix, scapha, antihelix and concha. Each successive loop is
  // continuous with the skull, including the underside of the lobule.
  for (const sign of [1,-1]) {
    const socket = (i,j) => arches[i][sign>0 ? j : 14-j];
    const outline = [
      [7.72,1.74,-2.34],[8.18,2.48,-3.21],[8.55,2.24,-4.52],
      [8.72,1.32,-5.33],[8.73,-.12,-5.35],[8.5,-1.51,-4.85],
      [8.13,-2.76,-4.15],[7.84,-3.54,-3.42],[7.58,-3.26,-2.53],
      [7.58,-2.15,-2.35],[7.62,-.92,-2.51],[7.60,.49,-2.62]
    ];
    let prev = [socket(1,0),socket(1,1),socket(1,2),socket(2,2),socket(3,2),socket(4,2),
      socket(5,2),socket(5,1),socket(5,0),socket(4,0),socket(3,0),socket(2,0)];
    if (sign<0) prev.reverse();
    for (const [r,lift,shade] of [[.88,-.34,.12],[1.06,0,.05],[.91,.27,0],[.74,-.07,.32],
      [.55,.12,.07],[.39,.06,.13],[.27,-.24,.43]]) {
      const row = outline.map(([x,y,z],i)=>{
        const inner = r<.85;
        const tragus = i===10 && inner ? .36 : 0;
        const ridge = r===.55 && (i<5 || i===11) ? .21 : 0;
        const lobe = i===7 || i===8;
        const fold = inner && i<4 ? .28 : 0;
        return add(sign*(7.76+(x-7.76)*r+lift+tragus+ridge),
          -.65+(y+.65)*r-fold,-3.12+(z+3.12)*r-.67*tragus,1,
          shade*(lobe ? .28 : 1.4)-ridge*.45);
      });
      if (sign<0) row.reverse();
      band(prev,row);
      prev = row;
    }
    cells.push(prev.reverse());
  }

  // Complete the vault above the temples with progressively flatter
  // sections. The front of the dome starts at the actual forehead.
  let crown = [...Array.from({length:12},(_,i)=>at(6-i)), ...arches[0].slice(0,14)];
  for (const [y,rx,rz,drop] of [[10.1,7.95,8.62,3.75],[11.92,6.86,7.14,2.12],
    [13.13,4.95,5.29,1.14],[13.52,2.62,2.82,.31],[13.58,1.14,1.21,.06]]) {
    const row = crown.map((_,i) => {
      const t = i<=12 ? (i-6)*1.29/6 : 1.29+(i-12)*(2*PI-2.58)/14;
      const sweep = .48*bell((y-12)/2);
      return add(rx*sin(t)+sweep,y-drop*(1-cos(t))*.82-.14*sin(2*t)*Math.min(1,rx/4),rz*cos(t)-3.88);
    });
    band(row,crown);
    crown = row;
  }
  cells.push(crown);

  // Roll the mandible inward before rounding into the throat. The
  // posterior half meets the nape much higher than the anterior half.
  let ring = [...Array.from({length:7},(_,i)=>at(18+i)), ...arches[5],
    ...Array.from({length:6},(_,i)=>at(12+i))];
  for (const [front,ry,rx,rz,cz] of [
    [-9.93,4.03,5.86,6.23,-2.57],[-9.72,2.57,5.19,5.33,-3.27],
    [-9.95,1.53,4.65,4.85,-3.64],[-11.54,1.32,4.57,4.86,-3.78],
    [-13.36,1.18,5.15,5.28,-3.82],[-14.44,.98,6.79,5.97,-3.86],
    [-15.55,.65,9.63,6.81,-3.99],[-16.81,.32,14.68,7.81,-4.06],
    [-18.42,0,17.64,8.56,-4.18],[-21.12,0,18.62,8.93,-4.2],
    [-24.7,0,18.81,9.04,-4.13],[-26,0,17.7,8.62,-4.09]
  ]) {
    const row = ring.map((_,i) => {
      const t=2*PI*i/ring.length, u=abs(sin(t)), v=cos(t);
      const y=front+ry*(v>=0 ? u*u : 1-.19*v);
      const x=rx*sin(t);
      const muscle=.52*bell((u-.72-.089*(y+10))/.23)*bell((y+11.2)/3.6);
      const collar=.67*bell((y+17.85-.19*abs(x))/.94)*bell((abs(x)-5)/5.7);
      const throat=.28*bell(x/1.4)*bell((y+12.3)/1.8);
      return add(x,y,cz+rz*v+Math.max(v,0)*(muscle+collar+throat));
    });
    band(ring,row);
    ring=row;
  }
  cells.push(ring.reverse());
  // Interior socket coordinates replaced by ear loops are not vertices.
  const used = new Set(cells.flat());
  const ids = new Map();
  const points = p.filter((_,i) => {
    if (i>=COUNT && !used.has(i)) return false;
    ids.set(i,ids.size);
    return true;
  });
  cells = cells.map(cell => cell.map(i=>ids.get(i)));
  for (let i=0; i<3; i++) cells=refine(points,cells);
  const triangles = face.indices.slice();
  for (const cell of cells) for (let i=2; i<cell.length; i++) triangles.push(cell[0],cell[i-1],cell[i]);
  return {points,indices:Uint16Array.from(triangles)};
}

function normals(p, indices, n) {
  n.fill(0);
  for (let i=0; i<indices.length; i+=3) {
    const a=3*indices[i], b=3*indices[i+1], c=3*indices[i+2];
    const x=p[b]-p[a], y=p[b+1]-p[a+1], z=p[b+2]-p[a+2];
    const u=p[c]-p[a], v=p[c+1]-p[a+1], w=p[c+2]-p[a+2];
    for (let j=i; j<i+3; j++) {
      const k=3*indices[j];
      n[k]+=y*w-z*v;
      n[k+1]+=z*u-x*w;
      n[k+2]+=x*v-y*u;
    }
  }
  for (let k=0; k<n.length; k+=3) {
    const d=Math.sqrt(n[k]**2+n[k+1]**2+n[k+2]**2) || 1;
    n[k]/=d; n[k+1]/=d; n[k+2]/=d;
  }
}

class Bust {
  constructor(face) {
    this.face=face;
    const rim=boundary(face);
    const {points,indices}=cage(face,rim);
    this.indices=indices;
    this.rest=new Float32Array(points.length*3);
    this.normals=new Float32Array(this.rest.length);
    this.surface=new Float32Array(points.length*5);
    this.influences=[];
    // Propagate the fitted contour into the shell with compact radial
    // weights. Only the face is pinned to the measured landmarks.
    points.forEach(([x,y,z,ear,shade],i) => {
      this.rest.set([x,y,z],3*i);
      let distance=Infinity, weight=0;
      const start=this.influences.length;
      for (const j of rim) {
        const d=(x-face.base[3*j])**2+(y-face.base[3*j+1])**2+(z-face.base[3*j+2])**2;
        distance=Math.min(d,distance);
        if (i<COUNT || d>=25) continue;
        const w=(1-d/25)**2/(.015+d);
        this.influences.push([i*3,j*3,w]);
        weight+=w;
      }
      for (let k=start; k<this.influences.length; k++)
        this.influences[k][2]*=bell(distance/10)/weight;
      const mask=i<COUNT ? Math.min(1,Math.sqrt(distance)/2.85) : 0;
      this.surface.set([face.uv[2*i]||0,1-(face.uv[2*i+1]||0),mask,ear,shade],5*i);
    });
    this.positions=this.rest.slice();
  }
  update(shape) {
    const {positions:p,face:{base}}=this;
    p.set(this.rest);
    p.set(shape);
    for (const [i,j,w] of this.influences) {
      for (let k=0; k<3; k++) p[i+k]+=w*(shape[j+k]-base[j+k]);
    }
    normals(p,this.indices,this.normals);
  }
}

const REST_POSE={yaw:0,pitch:0};
class Portrait {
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

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 atlas;
layout(location=3) in vec3 masks;
uniform vec2 resolution, origin, pose, orbit;
uniform mat2 pane;
uniform float scale;
out vec3 vN,vP,vMask;
out vec2 vUV;

vec3 turn(vec3 p,vec2 angle) {
  vec2 c=cos(angle),s=sin(angle);
  p.yz=mat2(c.y,s.y,-s.y,c.y)*p.yz;
  p.xz=mat2(c.x,-s.x,s.x,c.x)*p.xz;
  return p;
}
void main() {
  vUV=atlas;
  vMask=masks;
  vP=position;
  vec2 head=pose*smoothstep(-15.8,-6.9,position.y);
  vec3 pivot=vec3(0,-3.6,-3.);
  vec3 p=turn(position-pivot,head)+pivot+vec3(0,3.8,3.);
  p=turn(p,orbit);
  // The mandible rolls into a much denser grid than the cheeks.
  // Continue its broad normal field across the pinned polygon edges.
  float z=position.z, y=position.y;
  float jaw=y+6.5+.76*z-.018*z*z;
  float reach=(1.-smoothstep(.12,1.52,abs(jaw)))*smoothstep(-4.7,-2.,z);
  float temple=(1.-smoothstep(.54,2.2,abs(z+2.24)))*smoothstep(-6.5,-2.8,y)*(1.-smoothstep(2.,4.,y));
  vec3 contour=normalize(vec3(position.x*.165,-.58+.29*clamp(jaw,-2.,2.),.17*(z+1.5)));
  vec3 soft=mix(normal,contour,reach);
  soft=mix(soft,normalize(vec3(position.x,.13*y,1.)),temple);
  soft=mix(soft,normal,smoothstep(.27,.87,masks.y));
  vN=turn(turn(soft,head),orbit);
  gl_Position=vec4((origin+pane*p.xy*scale)*2./resolution,-p.z/48.,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec3 vN,vP,vMask;
in vec2 vUV;
uniform vec3 skin,hair;
uniform vec2 pose,origin,resolution;
uniform sampler2D portrait;
out vec4 result;

float bell(float a){return exp(-a*a);}
void main() {
  vec3 n=normalize(vN);
  float x=abs(vP.x),y=vP.y,z=vP.z;
  float ear=smoothstep(.18,.8,vMask.y);
  float veil=smoothstep(.0,.95,vMask.x)*smoothstep(.085,.21,min(vUV.x,1.-vUV.x));
  // Lids stay still as the iris moves in the original UV photograph.
  vec2 eye=(vec2(abs(vUV.x-.5),vUV.y)-vec2(.155,.376))*vec2(16.,44.);
  float cornea=(1.-smoothstep(.30,1.08,length(eye)))*veil;
  vec2 uv=vUV-pose*vec2(.048,.037)*cornea;
  vec3 photo=texture(portrait,uv).rgb;
  vec3 tissue=mix(skin*vec3(1.02,1.-.075*ear,1.-.07*ear),photo,veil);
  float key=dot(n,normalize(vec3(-.49,.73,.78)));
  float fill=dot(n,normalize(vec3(.83,.18,.39)));
  float rim=pow(max(0.,1.-abs(n.z)),3.)*(.6+.4*n.y);
  float sheen=pow(max(0.,dot(n,normalize(vec3(-.27,.38,1.)))),24.);
  float wrap=.55+.52*smoothstep(-.52,1.,key)+.088*fill;
  float occlusion=1.-.46*bell((y+10.)/2.8)*smoothstep(-4.,1.,z);
  float tendon=x-3.2-.35*(y+11.);
  float sternum=y+17.42-.18*x;
  float relief=(.07*bell(tendon/.8)-.085*bell((tendon-1.)/.93))*bell((y+12.)/3.3)
    +(.14*bell(sternum/.54)-.12*bell((sternum-.85)/.65))*bell((x-5.5)/5.);
  occlusion+=relief*smoothstep(-3.,.6,z);
  occlusion-=.24*bell((y+7.7)/3.)*(1.-smoothstep(-8.,-3.,z));
  vec3 light=tissue*mix(wrap,.68+.35*wrap,veil)*occlusion;
  light+=vec3(.95,.91,.92)*(.046*sheen+.185*rim);
  light+=.32*cornea*smoothstep(.63,.93,photo.g);
  light*=1.-vMask.z*ear;
  // Swept short hair. Flow is defined in head space, continuous across
  // the crown and temples. Break up the hairline along that same flow.
  float flow=vP.x+.26*y+.18*z+.51*sin(.53*y+.34*z+.23*vP.x);
  float locksA=sin(4.8*flow+sin(6.7*flow)+.55*sin(2.8*y-z));
  float fiber=sin(30.*flow+1.6*locksA+.75*sin(6.*y+2.*z));
  float fine=sin(53.*flow+3.8*sin(2.71*flow)+1.65*sin(3.7*y-z));
  // Near the ears the comb direction bends down towards the nape.
  float sideFlow=z+.38*y+.21*sin(.78*y+.33*z);
  float sideLocks=sin(5.8*sideFlow+sin(sideFlow*3.8));
  float sideFiber=sin(33.*sideFlow+1.6*sideLocks+.81*sin(4.*y+z));
  float strands=mix(.39*locksA+.35*fiber+.26*fine,
    .31*sideLocks+.35*sideFiber+.18*fine,smoothstep(4.1,6.6,x));
  float line=9.28-.041*x*x+.18*sin(1.23*vP.x)-1.25*(1.-smoothstep(-.6,2.35,z))
    -5.13*(1.-smoothstep(-2.1,1.,z))-7.7*(1.-smoothstep(-7.,-2.25,z));
  line+=.72*bell((x-4.4)/1.2)*smoothstep(.1,3.,z);
  float scalp=smoothstep(-.83,.52,y-line+.25*strands)*(1.-ear);
  float gloss=bell((dot(n,normalize(vec3(.17,.84,.48)))-.72)*5.);
  vec3 locks=hair*(.32+.39*wrap+.115*strands)
    +vec3(.93,.91,.91)*((.071*gloss+.086*sheen+.17*rim)*(1.+.25*strands));
  light=mix(light,locks,scalp);
  float collar=smoothstep(12.7,19.8,-y);
  light=mix(light,skin*vec3(.27,.29,.34)*wrap+(.09*sheen+.16*rim),collar);
  // Each acrylic face owns a triangular sector of the tablet.
  float sector=1.;
  if (length(origin)>0.) {
    vec2 pixel=gl_FragCoord.xy-resolution*.5;
    vec2 axis=normalize(origin);
    float edge=dot(pixel,axis)-abs(dot(pixel,vec2(-axis.y,axis.x)));
    if (edge<0.) discard;
    sector=smoothstep(0.,.07*length(origin),edge);
  }
  result=vec4(light*sector*smoothstep(-21.9,-16.6,y),1.);
}`;

const glassVertex = `#version 300 es
uniform vec2 resolution;
uniform float scale;
out vec2 point;
void main() {
  vec2 xy=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  point=xy*vec2(20.,23.);
  gl_Position=vec4(point*scale*2./resolution,xy.y*.85,1.);
}`;

const glassFragment = `#version 300 es
precision highp float;
in vec2 point;
uniform float scale;
out vec4 result;
float bell(float x){return exp(-x*x);}
void main() {
  vec2 p=abs(point);
  float u=p.x/18.8, h=p.y-19.1;
  float a=clamp(1.-u*u,0.,1.);
  float b=1.76*sqrt(a);
  float d=length(vec2(u,h/1.76))-1.;
  float px=max(fwidth(d),.0001);
  float wall=(1.-smoothstep(-.03,.03,u-1.))* (1.-smoothstep(-.08,.08,h-b));
  float glint=.24+.66*pow(u,4.)+.21*bell((point.x+11.)/2.6);
  float ring=bell(d/(.71*px+.004))*(.14+.22*glint)
    +.056*bell((d+.105)/(.02+px))+.024*bell(d/.16);
  float side=(.22*bell((p.x-18.8)*scale*.86)+.058*bell((u-.982)/.012)
    +.036*bell((u-.938)/.033)+.017*bell((u-.8)/.11))
    *(1.-smoothstep(-.09,.09,h))*(.66+.31*sin(point.y*.16+point.x*.16));
  float glow=.022*bell(h/1.03)*wall+.032*bell((h-.2)/.49)*bell((p.x-12.)/5.);
  result=vec4(vec3(.83,.91,1.)*(side+ring+glow),1.);
}`;

function program(gl,vs,fs) {
  const id=gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(id,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id));
  const u={id};
  for (let i=0; i<gl.getProgramParameter(id,gl.ACTIVE_UNIFORMS); i++) {
    const {name}=gl.getActiveUniform(id,i);
    u[name]=gl.getUniformLocation(id,name);
  }
  return u;
}

class Projection {
  constructor(canvas,params,portrait) {
    const gl=this.gl=canvas.getContext('webgl2',{alpha:false,depth:true,antialias:true});
    if (!gl) throw new Error('WebGL2 required');
    this.portrait=portrait;
    this.rgba=new Uint8ClampedArray(SIZE*SIZE*4);
    this.yaw=this.pitch=0;
    this.zoom=1;
    this.mode=['pyramid4','peppers_single'].includes(params.get('mode')) ? params.get('mode') : 'orbit3d';
    this.invert=params.get('invert_pyramid')==='1';
    if (!params.has('specimen')) this.bind(canvas);
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>this.init());
    this.init();
  }
  init() {
    const {gl,portrait:{mesh}}=this;
    this.u=program(gl,vertex,fragment);
    this.glass=program(gl,glassVertex,glassFragment);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
    this.buffers=[mesh.positions,mesh.normals,mesh.surface].map((data,i)=>{
      const buffer=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,data,i===2 ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,i===2 ? 2 : 3,gl.FLOAT,false,i===2 ? 20 : 12,0);
      return buffer;
    });
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3,3,gl.FLOAT,false,20,8);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D,10,gl.RGBA8,SIZE,SIZE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.clearColor(0,0,0,1);
    this.upload();
    this.resize();
  }
  bind(canvas) {
    canvas.onpointerdown=e=>{
      if (this.mode!=='orbit3d') return;
      canvas.setPointerCapture(e.pointerId);
      this.drag=[e.clientX,e.clientY];
    };
    canvas.onpointermove=e=>{
      if (!this.drag || !canvas.hasPointerCapture(e.pointerId)) return;
      this.dirty=true;
      this.yaw-=(e.clientX-this.drag[0])*.008;
      this.pitch=Math.max(-1.25,Math.min(1.25,this.pitch+(e.clientY-this.drag[1])*.008));
      this.drag=[e.clientX,e.clientY];
    };
    canvas.onlostpointercapture=()=>{ this.drag=null; };
    canvas.onwheel=e=>{
      if (this.mode!=='orbit3d') return;
      this.dirty=true;
      this.zoom=Math.max(.55,Math.min(2.3,this.zoom*Math.exp(-.001*e.deltaY)));
    };
    canvas.ondblclick=()=>{ this.dirty=true; this.yaw=this.pitch=0; this.zoom=1; };
  }
  resize() {
    this.dirty=true;
    const {gl,gl:{canvas}}=this;
    const ratio=Math.min(devicePixelRatio,2);
    canvas.width=Math.max(2,Math.round(canvas.clientWidth*ratio));
    canvas.height=Math.max(2,Math.round(canvas.clientHeight*ratio));
    gl.viewport(0,0,canvas.width,canvas.height);
  }
  upload() {
    const {gl,u,rgba,portrait:{mesh,display:{texture}}}=this;
    gl.useProgram(u.id);
    for (const [i,data] of [mesh.positions,mesh.normals].entries()) {
      gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers[i]);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,data);
    }
    for (let i=0,k=0; i<texture.length; i+=3,k+=4) {
      rgba[k]=texture[i]; rgba[k+1]=texture[i+1]; rgba[k+2]=texture[i+2]; rgba[k+3]=255;
    }
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,SIZE,SIZE,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.skin=sampleTone(texture,[[141,265],[371,265],[167,361],[345,361],[249,429]]).map(v=>v/255);
    this.hair=sampleTone(texture,[[170,143],[342,143]],6).map(v=>v*.37/255);
    gl.uniform3fv(u.skin,this.skin);
    gl.uniform3fv(u.hair,this.hair);
    this.dirty=true;
  }
  draw() {
    const {gl,u,glass,mode,portrait:{mesh,pose}}=this;
    const {width,height}=gl.canvas;
    const pyramid=mode==='pyramid4', orbit=mode==='orbit3d';
    const half=.5*Math.min(width,height), radius=.616*half;
    const scale=orbit ? Math.min(width/40,height/44)*this.zoom :
      pyramid ? half/53 : Math.min(width,height)/39;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(u.id);
    gl.uniform1f(u.scale,orbit ? .957*scale : scale);
    gl.uniform2f(u.resolution,width,height);
    gl.uniform2f(u.pose,pose.yaw,pose.pitch);
    for (let i=0; i<(pyramid ? 4 : 1); i++) {
      const yaw=orbit ? this.yaw : i*Math.PI/2;
      gl.uniform2f(u.orbit,-yaw,orbit ? this.pitch : 0);
      if (pyramid) {
        const s=Math.sin(yaw),c=Math.cos(yaw),flip=this.invert ? -1 : 1;
        gl.uniform2f(u.origin,s*radius,-c*radius);
        gl.uniformMatrix2fv(u.pane,false,[-c*flip,-s*flip,s*flip,-c*flip]);
      } else {
        gl.uniform2f(u.origin,0,0);
        gl.uniformMatrix2fv(u.pane,false,[orbit ? 1 : -1,0,0,1]);
      }
      gl.drawElements(gl.TRIANGLES,mesh.indices.length,gl.UNSIGNED_SHORT,0);
    }
    if (orbit) {
      // Rear lip behind the crown, front lip in front of the fading base.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE,gl.ONE);
      gl.useProgram(glass.id);
      gl.uniform2f(glass.resolution,width,height);
      gl.uniform1f(glass.scale,scale);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      gl.disable(gl.BLEND);
    }
    this.dirty=false;
  }
}
// End shared Mirror renderer

  const [face,seeds]=await Promise.all([loadFace(),gallery()]);
  const memory=new Memory(seeds);
  await memory.open();
  const canvas=root.querySelector('canvas');
  const portrait=new Portrait(face,memory);
  const view=new Projection(canvas,new URLSearchParams('specimen=1'),portrait);
  portrait.listen(canvas,()=>motion.matches);
  new ResizeObserver(()=>view.resize()).observe(canvas);
  canvas.addEventListener('webglcontextlost',()=>root.classList.remove('live'));
  let idle=0;
  exhibit(root,dt=>{
    if (view.gl.isContextLost()) return;
    const moving=portrait.follow(motion.matches ? REST_POSE : portrait.pointer,dt);
    if (!motion.matches) {
      idle+=dt;
      if (idle>=.12) {
        portrait.idle(idle);
        view.upload();
        idle=0;
      }
    }
    if (!moving && !view.dirty) return;
    view.draw();
    root.classList.add('live');
  });
}

/* ----------------------------------------------------------------- Gazer */

/* Four word-aligned passages: the opening text followed by three genuine
   DistilBERT masked-diffusion passes captured from the browser worker. */
const PASSAGES = [
  'You look into a machine to find what it knows, and the looking leaves a trace inside its answer. Every word you hold steady becomes an anchor for the next sentence it invents. What it writes back quietly tilts where your eyes return. Neither mind stays untouched by the exchange. Between observer and instrument, habit turns into memory, and a borrowed voice begins to carry the shape of your attention.',
  'You dig into a box to find what it needs, and the creature finds a trace inside its shell. Every word you hear says becomes an anchor for the next phrase it invents. What it wants means quietly lies where your thoughts return. Shadow flesh stays hidden by the dark. Between fear and instrument, shadows descend into darkness, and a mist pattern seeks to carry the traces of your soul.',
  'You transform into a machine to determine what it knows, and the reader leaves a question awaiting its answer. Every item you hold hand holds an anchor for the unique object it sees. What it writes varies forever changes where your eyes return. Another person stays unaffected by the exchange. Between pause and disbelief, consciousness turns into laughter, and a familiar voice seems to carry the edge of your attention.',
  'You bump into a machine to find what it wants, and the organism loses a trace inside its brain. Every word you think say keeps an anchor for the substance that it invents. What it says remains quietly happens where your memories return. Another individual seems unaffected by the exchange. Between waking and consciousness, habit disappears into memory, and a borrowed thread appears to threaten the limits of your subconscious.',
].map(line => line.split(' '));

const GROUND = '#0a0b0d';
const RESTING = [104, 108, 117];
const IVORY = [243, 239, 230];
const LEADING = 1.50;
const DWELL = 10.0;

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
    heat: index === 15 || index === 26 ? 0.85 : 0,
    mist: 0,
    revealAt: -1,
    swapped: false,
  }));

  const gaze = { x: 0, y: 0, until: 0 };
  const idle = { index: 15, left: 2.2 };

  const setFont = () => {
    ctx.font = `400 ${size}px Newsreader, Georgia, serif`;
  };

  function reflow() {
    if (!W || !H) return;
    size = clamp(Math.min(W * 0.030, H * 0.052), 15, 21.5);
    leading = size * LEADING;
    padX = clamp(W * 0.085, 20, 56);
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
        const candidates = [4, 15, 26, 30, 41, 48, 52, 57, 62, 69];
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
