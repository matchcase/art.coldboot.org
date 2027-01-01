// Indexed binary PLY. Sample the same atlas, skin and brow swatches as
// the renderer, leaving the studio lights out of the exported albedo.
import {SIZE} from './canonical.js';

function smooth(a,b,x) {
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

export function ply({portrait:{mesh},skin,hair,rgba}) {
  const {positions,normals,surface,indices}=mesh;
  const count=positions.length/3;
  const header=['ply','format binary_little_endian 1.0','element vertex '+count,
    ...['x','y','z','nx','ny','nz'].map(k=>'property float '+k),
    ...['red','green','blue'].map(k=>'property uchar '+k),
    'element face '+indices.length/3,'property list uchar int vertex_indices','end_header',''].join('\n');
  const data=new DataView(new ArrayBuffer(count*27+indices.length/3*13));
  let offset=0;
  for (let i=0; i<count; i++) {
    for (const a of [positions,normals]) for (let k=0; k<3; k++) {
      data.setFloat32(offset,a[3*i+k],true);
      offset+=4;
    }
    const x=positions[3*i], y=positions[3*i+1], z=positions[3*i+2];
    const [u,v,mask,ear,shade]=surface.subarray(i*5,i*5+5);
    const pixel=(Math.floor(u*SIZE)+SIZE*Math.floor(v*SIZE))*4;
    const line=9.28-.041*x*x+.18*Math.sin(1.23*x)-1.25*(1-smooth(-.6,2.35,z))
      -5.13*(1-smooth(-2.1,1,z))-7.7*(1-smooth(-7,-2.25,z))
      +.72*Math.exp(-(((Math.abs(x)-4.4)/1.2)**2))*smooth(.1,3,z);
    const scalp=smooth(-.83,.52,y-line)*(1-smooth(.18,.8,ear));
    const veil=smooth(0,.95,mask)*smooth(.085,.21,Math.min(u,1-u));
    const fade=smooth(-21.9,-16.6,y)*(1-.72*smooth(12.7,19.8,-y));
    for (let c=0; c<3; c++) {
      const base=(skin[c]*255*(1-veil)+rgba[pixel+c]*veil)*(1-shade);
      const rgb=base*(1-scalp)+hair[c]*255*scalp;
      data.setUint8(offset++,Math.min(255,Math.round(fade*rgb)));
    }
  }
  for (let i=0; i<indices.length; i+=3) {
    data.setUint8(offset++,3);
    for (let j=i; j<i+3; j++,offset+=4) data.setInt32(offset,indices[j],true);
  }
  return new Blob([header,data],{type:'application/octet-stream'});
}

export function exportPLY(projection) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(ply(projection));
  link.download='mirror-'+Date.now()+'.ply';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
