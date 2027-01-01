import {COUNT} from './canonical.js';

const {sin, cos, PI, exp, abs} = Math;
const bell = x => exp(-x*x);

// Keep the direction from the OBJ. Interior half-edges cancel in pairs.
export function boundary({base, indices}) {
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

export class Bust {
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
