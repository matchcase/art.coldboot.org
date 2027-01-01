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
  const top = smooth(.32, 2.57, y-.95*exp(-x*x*.46));
  const lower = smooth(1.72, 3.91, -y-.23*abs(x));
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
      const sigma = (.154+.016*random())/sqrt(detail);
      points.push({a,b,c,l,m,n,pixel,mask:regions(x,y),veil,sigma,
        side:smooth(.22,.78,tex(0))});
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

// The canonical UV ends at the hairline and jaw. Use the temple strands
// and lower chin as color references for the locks and the neck beyond it.
function swatch({photo,gains}, x, y) {
  const rgb = [0,0,0];
  let samples = 0;
  for (let v = y-12; v <= y+12; v += 2) for (let u = x-12; u <= x+12; u += 2) {
    const k = 3*(v*SIZE+u);
    if (!(photo[k] || photo[k+1] || photo[k+2])) continue;
    for (let c = 0; c < 3; c++) rgb[c] += photo[k+c];
    samples++;
  }
  return rgb.map(v => v*gains[x < SIZE/2 ? 0 : 1]/(255*max(1,samples)));
}

// Compare cheek chromaticities, independent of exposure. Correct most
// of the cast between donors while retaining each portrait's own color.
function skinBalance(donors) {
  const tones = donors.slice(0,3).map(donor => {
    const left = swatch(donor,148,248), right = swatch(donor,364,248);
    const rgb = left.map((v,c) => .5*(v+right[c]));
    const luma = .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
    return rgb.map(v => luma > .04 ? v/luma : 1);
  });
  return tones.map(rgb => rgb.map((v,c) => {
    const target = (tones[0][c]+tones[1][c]+tones[2][c])/3;
    return min(1.24,max(.8,mix(1,target/max(.01,v),.8)));
  }));
}

function volumeColors(donors, balance, points, data) {
  for (const side of [-1,1]) {
    const sample = (region,x,y) => swatch(donors[region],SIZE/2+side*x,y)
      .map((v,c) => v*balance[region][c]);
    const hair = sample(0,218,203), brow = sample(0,45,96);
    const cheek = sample(1,98,260), chin = sample(2,38,430);
    for (let i = SURFACE; i < COUNT; i++) {
      const {x,y,z} = points[i];
      if (x*side < 0) continue;
      const locks = i < SURFACE+4250;
      for (let c = 0; c < 3; c++) {
        const skin = mix(chin[c],cheek[c],.23+.42*smooth(-12,-4,y));
        const root = mix(hair[c],brow[c],.15+.17*smooth(-4,5,z));
        data[i*9+6+c] = locks ? mix(root,skin,.27*smooth(4,-3,y)) : skin;
      }
    }
  }
}

// A soft shoulder rolls the brightest skin channels into white without
// flattening their detail. Apply only after mixing donors and lighting.
function display(value) {
  return value <= .81 ? max(0,value) : 1-.19*exp((.81-value)/.19);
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
    for (let k = 0; k < base.length; k += 3) {
      const mask = regions(base[k],base[k+1]);
      for (let j = 0; j < 3; j++) for (let d = 0; d < 3; d++) {
        shape[k+j] += donors[d].shape[k+j]*mask[d];
      }
    }
    const normal = normals(this.face, shape);
    // Per splat: position, smooth normal, unlit RGB.
    const data = new Float32Array(COUNT*9);
    const balance = skinBalance(donors);
    volumeColors(donors,balance,this.points,data);
    for (let i = 0; i < SURFACE; i++) {
      const {a,b,c,l,m,n,pixel,mask,veil,grain,side,sigma} = this.points[i];
      const k = i*9;
      for (let j = 0; j < 3; j++) {
        data[k+j] = shape[a+j]*l+shape[b+j]*m+shape[c+j]*n;
        data[k+3+j] = normal[a+j]*l+normal[b+j]*m+normal[c+j]*n;
      }
      let relief = 0;
      const uv = pixel*3;
      const step = sigma > .11 ? 6 : 3;
      const iris = abs(abs(pixel%SIZE-SIZE/2)-78) < 13 && abs(Math.floor(pixel/SIZE)-187) < 7;
      let catchlight = 0;
      for (let d = 0; d < 3; d++) {
        if (!mask[d]) continue;
        const donor = donors[d], {photo,gains,relief:map} = donor;
        const gain = mix(gains[0],gains[1],side);
        // Compress the extra contrast from boosting a low-key photograph.
        // Scale RGB together so the brighter planes of the face stay in gamut.
        const luma = (.2126*photo[uv]+.7152*photo[uv+1]+.0722*photo[uv+2])*gain/255;
        const shoulder = smooth(1,2,gain)*.45*max(0,luma-.5);
        const weight = gain*mask[d]/(255*(1+shoulder));
        // Bring existing corneal reflections forward. A closed eyelid
        // or a flat area of sclera has no isolated highlight to enhance.
        if (iris) {
          const contrast = photo[uv+1]-.5*(photo[uv+1-6*SIZE*3]+photo[uv+1+6*SIZE*3]);
          catchlight += mask[d]*smooth(38,122,contrast);
        }
        // Filter over a small footprint, keeping the finer eye samples sharp.
        for (let c = 0; c < 3; c++) {
          const q = uv+c;
          const neighbors = photo[q-step]+photo[q+step]+photo[q-step*SIZE]+photo[q+step*SIZE];
          data[k+6+c] += (.6*photo[q]+.1*neighbors)*weight*balance[d][c];
        }
        if (map) {
          const h = (map[4*pixel+2]/255*13-4);
          relief += (h-donor.shape[a+2]*l-donor.shape[b+2]*m-donor.shape[c+2]*n)*mask[d]*.35;
          for (let j = 0; j < 2; j++) {
            data[k+3+j] += .09*mask[d]*(map[4*pixel+j]/127.5-1-data[k+3+j]);
          }
        }
      }
      const detail = donors[3], q = uv+1;
      const fine = (detail.photo[q]-.5*(detail.photo[q-9]+detail.photo[q+9]))/255;
      const texture = .014*Math.tanh(fine*5+.25*grain);
      for (let c = 0; c < 3; c++) data[k+6+c] += texture+.66*catchlight;
      const offset = relief + .085*catchlight + grain*(.005+.34*(1-veil));
      for (let j = 0; j < 3; j++) data[k+j] += offset*data[k+3+j];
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
      const j = i*9;
      let x,y,z,nx,ny,nz,sx,syWidth,sz,angle,alpha,light;
      let gloss = 0, rim = 0;
      if (i < SURFACE) {
        x = mix(from[j],to[j],blend);
        y = mix(from[j+1],to[j+1],blend);
        z = mix(from[j+2],to[j+2],blend);
        nx = mix(from[j+3],to[j+3],blend);
        ny = mix(from[j+4],to[j+4],blend);
        nz = mix(from[j+5],to[j+5],blend);
        const len = 1/sqrt(nx*nx+ny*ny+nz*nz || 1);
        nx *= len; ny *= len; nz *= len;
        const key = max(0,-.47*nx+.39*ny+.79*nz);
        const fill = max(0,.65*nx+.18*ny+.74*nz);
        light = .62 + .27*key + .21*fill + .09*max(0,nz);
        gloss = .082*max(0,-.24*nx+.19*ny+.95*nz)**28;
        rim = .21*smooth(.55,1,abs(nx))*smooth(-.35,.18,nz);
        alpha = (.94+.03*sin(p.spin))*p.veil;
        sx = p.sigma*1.08;
        syWidth = p.sigma*.94;
        sz = p.sigma*.42;
        angle = p.spin;
      } else {
        ({x,y,z,angle,alpha,light} = p);
        nx = ny = 0; nz = 1;
        sx = p.size*1.92;
        syWidth = p.size*.74;
        sz = p.size*.96;
        light = max(.18,light+.47+.12*p.grain+.72*p.spark);
        rim = .1*p.spark;
        alpha = min(.98,alpha*1.88);
      }

      const size = 1-.57*p.fleck*(i < SURFACE ? energy : 1);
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
        alpha *= 1-energy*(.58-.42*p.fleck);
        light *= 1+energy*(.25+.35*p.fleck);
        gloss += energy*(.045+.27*p.fleck);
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
      for (let channel = 0; channel < 3; channel++) {
        const albedo = mix(from[j+6+channel],to[j+6+channel],blend);
        out[k+7+channel*4] = display(albedo*light + gloss + rim*(1-.22*channel));
      }
    }
    return energy;
  }
}
