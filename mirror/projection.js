import {SIZE} from './canonical.js';
import {sampleTone} from './memory.js';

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

export class Projection {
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
