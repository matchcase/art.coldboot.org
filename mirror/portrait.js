import {SIZE} from './canonical.js';

const SURFACE = 13700;
export const COUNT = 19800;
export const STRIDE = 16;
const TAU = 2*Math.PI;
const {sin, cos, sqrt, abs, exp, max, min} = Math;
const clamp = x => min(1, max(0, x));
const mix = (a,b,t) => a + (b-a)*t;
export function smooth(a,b,x) {
  const t = clamp((x-a)/(b-a));
  return t*t*(3-2*t);
}

function randomStream() {
  let state = 91283;
  return () => (state = state*16807 % 2147483647) / 2147483647;
}

function normals({indices}, p) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3;
    const x = p[b]-p[a], y = p[b+1]-p[a+1], z = p[b+2]-p[a+2];
    const u = p[c]-p[a], v = p[c+1]-p[a+1], w = p[c+2]-p[a+2];
    for (const k of [a,b,c]) {
      n[k] += y*w-z*v;
      n[k+1] += z*u-x*w;
      n[k+2] += x*v-y*u;
    }
  }
  for (let k = 0; k < n.length; k += 3) {
    const d = Math.hypot(n[k], n[k+1], n[k+2]) || 1;
    for (let j = 0; j < 3; j++) n[k+j] /= d;
  }
  return n;
}

// Eye sockets sweep down on either side of the bridge. The lower boundary
// follows the nasolabial folds. Use the same field on positions and albedo.
function regions(x,y) {
  const top = smooth(.65, 2.4, y-.95*exp(-x*x*.46));
  const lower = smooth(2.05, 3.75, -y-.23*abs(x));
  return [top, 1-top-lower, lower];
}

function samples({base, indices, uv}, random) {
  const triangles = [];
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a,b,c] = indices.slice(i,i+3).map(j => j*3);
    const x = base[b]-base[a], y = base[b+1]-base[a+1], z = base[b+2]-base[a+2];
    const u = base[c]-base[a], v = base[c+1]-base[a+1], w = base[c+2]-base[a+2];
    const area = .5*Math.hypot(y*w-z*v, z*u-x*w, x*v-y*u);
    const X = abs(base[a]+base[b]+base[c])/3, Y = (base[a+1]+base[b+1]+base[c+1])/3;
    const detail = 1 + 4.6*exp(-((X-3.1)**2*.48+(Y-2.6)**2*1.65))
      + 1.9*exp(-(X*X*.18+(Y+4.25)**2*1.3)) + .7*exp(-(X*X*.32+(Y+1)**2*.6));
    total += area*detail;
    triangles.push({a,b,c,total,detail});
  }

  const points = [];
  for (let i = 0; i < triangles.length; i++) {
    const {a,b,c,total:sum,detail} = triangles[i];
    // One guaranteed sample per triangle plus an area-weighted low
    // discrepancy sequence. Keep barycentric addresses stable across faces.
    const count = i+1 + Math.round(sum/total*(SURFACE-triangles.length)) - points.length;
    const phase = random();
    for (let j = 0; j < count; j++) {
      const r = sqrt((j+.12+.76*random())/count), s = (phase+j*.618033989)%1;
      const l = 1-r, m = r*(1-s), n = r*s;
      const x = base[a]*l+base[b]*m+base[c]*n;
      const y = base[a+1]*l+base[b+1]*m+base[c+1]*n;
      const z = base[a+2]*l+base[b+2]*m+base[c+2]*n;
      const tex = d => uv[a/3*2+d]*l+uv[b/3*2+d]*m+uv[c/3*2+d]*n;
      const pixel = Math.floor(tex(0)*SIZE) + SIZE*Math.floor((1-tex(1))*SIZE);
      const veil = smooth(-1.9, 2.6, z) * smooth(8.35,5.15,y+.047*x*x)
        * smooth(-9.45,-7.6,y-.057*x*x);
      const sigma = (.116+.036*random())/sqrt(detail);
      points.push({a,b,c,l,m,n,pixel,mask:regions(x,y),veil,sigma});
    }
  }
  return points;
}

// A volume of swept locks, shadow below the mandible, neck tendons and
// clavicle arcs. Vary their direction and scatter independently in depth.
function volume(i, random, noise) {
  const side = random() < .5 ? -1 : 1;
  const t = random(), f = random();
  const scatter = .16 + 1.35*f*f;
  let x,y,z,angle,light,alpha;
  if (i < 3200) {
    const u = random()*2-1;
    const sweep = t*Math.PI;
    x = u*7.3 + 1.25*sin(sweep*1.55) + .55*sin(6*u+3*t);
    y = 6.5 + 4.6*sin(sweep) - 6.8*t**4 - u*u*(4.4+1.4*t) + .48*sin(7*u+2*sweep);
    z = -3.1 + (7.3-3.2*u*u)*cos(sweep);
    angle = -.35 + 1.25*u + 1.8*t;
    light = .25 + .41*(.5-.5*u)**2 + .18*sin(8*u+5*t);
    alpha = (.08+.47*random()**3)*smooth(0,.22,t);
  } else if (i < 4250) {
    const a = t*1.6;
    x = side*(7.05-1.2*t)*cos(a);
    y = 6.2 - 11*random() - 2*t + sin(a*3);
    z = -.8-8.7*sin(a);
    angle = 1.4+side*.55*t;
    light = .36-.11*side;
    alpha = .12+.36*random()**3;
  } else if (i < 4750) {
    x = side*(6.5*t);
    y = -8.1 + 4.4*t*t;
    z = 3.5 - 5.5*t*t - 2*random();
    angle = side*t;
    light = .37;
    alpha = .28*random();
  } else if (i < 5450) {
    x = side*(4.5-2.9*t + noise()*.84);
    y = -4.8-9.3*t;
    z = -3.8 + 4*t + noise()*1.45;
    angle = side*1.24;
    light = .47-.16*side;
    alpha = .38*random()*smooth(0,.3,t);
  } else {
    x = side*(1.2+13*t);
    y = -13.4 + 1.65*sin(t*3.9) - 1.75*t - 2.6*random()**2;
    z = .9-4*t + 2*noise();
    angle = side*(.36-.86*t);
    light = .52-.13*side;
    alpha = (.09+.45*random()**2)*smooth(1,.37,t);
  }
  x += noise()*scatter;
  y += noise()*scatter;
  z += noise()*scatter;
  alpha *= smooth(14.3,10,y)*smooth(-17.5,-12.8,y)*smooth(16,12,abs(x))*(1-.78*f*f);
  const size = .034+.129*random()**2;
  return {x,y,z,angle,light,alpha,size};
}

// Match exposure across visitors using the face interior only.
function exposure(photo) {
  let sum = 0, count = 0;
  for (let y = 117; y < 400; y += 5) for (let x = 126; x < 386; x += 5) {
    sum += photo[y*SIZE+x];
    count++;
  }
  return min(2.8, 157/max(1,sum/count));
}

export class Portrait {
  constructor(face) {
    this.face = face;
    const random = randomStream();
    const noise = () => sqrt(-2*Math.log(random())) * cos(TAU*random());
    this.points = samples(face, random);
    for (let i = SURFACE; i < COUNT; i++) this.points.push(volume(i-SURFACE,random,noise));
    for (const p of this.points) {
      p.dx = noise(); p.dy = noise(); p.dz = noise();
      p.spin = TAU*random();
      p.grain = noise();
      p.spark = random()**12;
      // A second, finer population catches light between the broad grains.
      p.fleck = smooth(.18,.52,p.spark);
    }
    this.frame = new Float32Array(COUNT*STRIDE);
  }

  synthesize(donors) {
    const {base} = this.face;
    const shape = new Float32Array(base.length);
    const levels = donors.map(d => exposure(d.photo));
    for (let k = 0; k < base.length; k += 3) {
      const mask = regions(base[k],base[k+1]);
      for (let j = 0; j < 3; j++) for (let d = 0; d < 3; d++) {
        shape[k+j] += donors[d].shape[k+j]*mask[d];
      }
    }
    const normal = normals(this.face, shape);
    const data = new Float32Array(SURFACE*7);
    for (let i = 0; i < SURFACE; i++) {
      const {a,b,c,l,m,n,pixel,mask,veil,grain} = this.points[i];
      const k = i*7;
      for (let j = 0; j < 3; j++) {
        data[k+j] = shape[a+j]*l+shape[b+j]*m+shape[c+j]*n;
        data[k+3+j] = normal[a+j]*l+normal[b+j]*m+normal[c+j]*n;
      }
      let value = 0, relief = 0;
      for (let d = 0; d < 3; d++) {
        if (!mask[d]) continue;
        const donor = donors[d], map = donor.relief;
        value += donor.photo[pixel]*levels[d]*mask[d]/255;
        if (map) {
          const h = (map[4*pixel+2]/255*13-4);
          relief += (h-donor.shape[a+2]*l-donor.shape[b+2]*m-donor.shape[c+2]*n)*mask[d]*.35;
          for (let j = 0; j < 2; j++) {
            data[k+3+j] += .18*mask[d]*(map[4*pixel+j]/127.5-1-data[k+3+j]);
          }
        }
      }
      const grainMap = donors[3].photo;
      const fine = (grainMap[pixel]-.5*(grainMap[pixel-3]+grainMap[pixel+3]))*levels[3]/255;
      value += fine*.21;
      const offset = relief + (value-.6)*.13 + grain*(.022+.34*(1-veil));
      for (let j = 0; j < 3; j++) data[k+j] += offset*data[k+3+j];
      data[k+6] = value;
    }
    return data;
  }

  update(from, to, phase, pose, breath) {
    const out = this.frame;
    const blend = smooth(.29,.71,phase);
    const energy = sin(Math.PI*phase)**2;
    const {yaw,pitch,roll} = pose;
    const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
    const cr = cos(roll), sr = sin(roll);
    // Rz Ry Rx, shared by the means, tangent frames and normals.
    const xx = cr*cy, xy = cr*sy*sp-sr*cp, xz = cr*sy*cp+sr*sp;
    const yx = sr*cy, yy = sr*sy*sp+cr*cp, yz = sr*sy*cp-cr*sp;
    const zx = -sy, zy = cy*sp, zz = cy*cp;
    for (let i = 0; i < COUNT; i++) {
      const p = this.points[i], k = i*STRIDE;
      let x,y,z,nx,ny,nz,sx,syWidth,sz,angle,alpha,light;
      if (i < SURFACE) {
        const j = i*7;
        x = mix(from[j],to[j],blend);
        y = mix(from[j+1],to[j+1],blend);
        z = mix(from[j+2],to[j+2],blend);
        nx = mix(from[j+3],to[j+3],blend);
        ny = mix(from[j+4],to[j+4],blend);
        nz = mix(from[j+5],to[j+5],blend);
        const len = 1/sqrt(nx*nx+ny*ny+nz*nz || 1);
        nx *= len; ny *= len; nz *= len;
        const value = mix(from[j+6],to[j+6],blend);
        const key = smooth(-.28,1,-.66*nx+.5*ny+.55*nz-.038*x);
        const gleam = max(0,-.42*nx+.34*ny+.84*nz)**24;
        light = (.29+.89*key)*max(.065,value*1.46-.28)+.14*gleam;
        const fine = smooth(.052,.126,p.sigma);
        light += (.028+.047*fine)*p.grain + (.08+.17*fine)*p.spark;
        light += .24*max(0,nx)**4;
        alpha = (.87+.10*sin(p.spin))*p.veil;
        sx = p.sigma*1.11;
        syWidth = p.sigma*.80;
        sz = p.sigma*.32;
        angle = p.spin;
      } else {
        ({x,y,z,angle,alpha,light} = p);
        nx = ny = 0; nz = 1;
        sx = p.size*1.5;
        syWidth = p.size*.58;
        sz = p.size*.78;
        light += .16*p.grain+.64*p.spark+.055;
        alpha *= 1.18;
      }

      const size = 1-.61*p.fleck;
      sx *= size; syWidth *= size; sz *= size;
      // Stationary Gaussian variates keep trajectories continuous. An
      // incompressible curl field bends their paths as variance grows.
      if (energy > 0) {
        const a = phase*4;
        const u = y*.36+a, v = z*.38-a, w = x*.38+a;
        x += energy*(5.6*p.dx + 1.8*(sin(v)+cos(u)) + .15*x);
        y += energy*(4.6*p.dy + 1.8*(sin(w)+cos(v)) + .09*y);
        z += energy*(6.1*p.dz + 1.8*(sin(u)+cos(w)));
        const broadening = 1+energy*(.13+.14*p.spark);
        sx *= broadening; syWidth *= broadening; sz *= 1+energy*.95;
        angle += energy*p.spin*.45;
        alpha *= 1-energy*(.85-.58*p.fleck);
        light = mix(light,.71+.29*p.fleck,energy);
      }

      const head = i < SURFACE+4750;
      const lift = head ? .14 : .23;
      out[k] = head ? xx*x+xy*y+xz*z : x;
      out[k+1] = (head ? yx*x+yy*y+yz*z : y) + lift*breath;
      out[k+2] = head ? zx*x+zy*y+zz*z : z;
      // Negative encodes a two-sided volume sample for the renderer.
      out[k+3] = i < SURFACE ? alpha : -alpha;

      // Rotate a tangent basis in its own plane, then scale its three
      // columns by the standard deviations of the 3D ellipsoid.
      const length = sqrt(nx*nx+nz*nz) || 1;
      const tx = nz/length, tz = -nx/length;
      const ca = cos(angle), sa = sin(angle);
      const ax = tx*ca + ny*tz*sa, ay = length*sa, az = tz*ca - ny*tx*sa;
      const bx = -tx*sa + ny*tz*ca, by = length*ca, bz = -tz*sa - ny*tx*ca;
      if (head) {
        out[k+4] = sx*(xx*ax+xy*ay+xz*az);
        out[k+5] = sx*(yx*ax+yy*ay+yz*az);
        out[k+6] = sx*(zx*ax+zy*ay+zz*az);
        out[k+8] = syWidth*(xx*bx+xy*by+xz*bz);
        out[k+9] = syWidth*(yx*bx+yy*by+yz*bz);
        out[k+10] = syWidth*(zx*bx+zy*by+zz*bz);
        out[k+12] = sz*(xx*nx+xy*ny+xz*nz);
        out[k+13] = sz*(yx*nx+yy*ny+yz*nz);
        out[k+14] = sz*(zx*nx+zy*ny+zz*nz);
      } else {
        out[k+4] = sx*ax; out[k+5] = sx*ay; out[k+6] = sx*az;
        out[k+8] = syWidth*bx; out[k+9] = syWidth*by; out[k+10] = syWidth*bz;
        out[k+12] = out[k+13] = 0; out[k+14] = sz;
      }
      const tone = clamp(light)*3;
      const lo = Math.min(2,Math.floor(tone));
      for (let channel = 0; channel < 3; channel++) {
        out[k+7+channel*4] = mix(palette[lo][channel],palette[lo+1][channel],tone-lo)/255;
      }
    }
    return energy;
  }
}

const palette = [[0,0,0],[26,27,31],[154,156,162],[240,236,228]];
