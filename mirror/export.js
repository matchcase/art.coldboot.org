import {COUNT, STRIDE} from './portrait.js';

function quaternion([a,d,g], [b,e,h], [c,f,i]) {
  const trace = a+e+i;
  if (trace > 0) {
    const s = 2*Math.sqrt(1+trace);
    return [s/4,(h-f)/s,(c-g)/s,(d-b)/s];
  }
  if (a > e && a > i) {
    const s = 2*Math.sqrt(1+a-e-i);
    return [(h-f)/s,s/4,(b+d)/s,(c+g)/s];
  }
  if (e > i) {
    const s = 2*Math.sqrt(1+e-a-i);
    return [(c-g)/s,(b+d)/s,s/4,(f+h)/s];
  }
  const s = 2*Math.sqrt(1+i-a-e);
  return [(d-b)/s,(c+g)/s,(f+h)/s,s/4];
}

// Standard degree-zero Gaussian PLY plus byte colors for point viewers.
// Capture the current world-space ellipsoids, including mid-diffusion.
export function ply(frame) {
  const fields = 'x y z nx ny nz f_dc_0 f_dc_1 f_dc_2 opacity scale_0 scale_1 scale_2 rot_0 rot_1 rot_2 rot_3'.split(' ');
  const header = ['ply','format binary_little_endian 1.0','element vertex '+COUNT,
    ...fields.map(key => 'property float '+key),
    ...['red','green','blue'].map(key => 'property uchar '+key),'end_header',''].join('\n');
  const data = new DataView(new ArrayBuffer(COUNT*(fields.length*4+3)));
  let offset = 0;
  for (let i = 0; i < frame.length; i += STRIDE) {
    const axes = [4,8,12].map(j => frame.slice(i+j,i+j+3));
    const scale = axes.map(v => Math.hypot(...v));
    const basis = axes.map((v,j) => v.map(x => x/scale[j]));
    // Keep the SH coefficients and RGB bytes in the same display gamut.
    const rgb = [7,11,15].map(j => Math.max(0,Math.min(1,frame[i+j])));
    const dc = rgb.map(v => (v-.5)/.28209479177387814);
    const alpha = Math.max(.000001,Math.min(.999999,Math.abs(frame[i+3])));
    for (const value of [frame[i],frame[i+1],frame[i+2], ...basis[2], ...dc,
      Math.log(alpha/(1-alpha)), ...scale.map(Math.log), ...quaternion(...basis)]) {
      data.setFloat32(offset,value,true);
      offset += 4;
    }
    for (const v of rgb) data.setUint8(offset++,Math.round(255*v));
  }
  return new Blob([header,data],{type:'application/octet-stream'});
}

export function exportPLY(frame) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(ply(frame));
  link.download = 'mirror-' + Date.now() + '.ply';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
