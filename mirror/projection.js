import {COUNT, STRIDE} from './portrait.js';

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec4 mean;
layout(location=1) in vec4 axisX;
layout(location=2) in vec4 axisY;
layout(location=3) in vec4 axisZ;
uniform vec3 right, up, eye;
uniform vec2 resolution, origin;
uniform mat2 pane;
uniform float scale, forward;
out vec2 local;
out vec4 color;

void main() {
  // Orthographic EWA. Project the full spatial covariance M M^T into
  // screen pixels, then Cholesky factor it to transform a unit Gaussian.
  mat3 M = mat3(axisX.xyz,axisY.xyz,axisZ.xyz);
  vec3 u = (right*M)*scale, v = (up*M)*scale;
  float a = dot(u,u), b = dot(u,v), c = dot(v,v);
  float s = sqrt(a+.21);
  float t = b/s;
  float h = sqrt(max(.01,c+.21-t*t));
  float opacity = abs(mean.w)*sqrt(max(0.,a*c-b*b))/(s*h);
  vec3 rgb = vec3(axisX.w,axisY.w,axisZ.w);
  float side = 1.-smoothstep(.3,.82,abs(forward));
  if (mean.w > 0.) {
    float front = smoothstep(-.32,.11,dot(eye,normalize(axisZ.xyz)));
    float facing = clamp((forward+.81)*2.6,0.,1.);
    opacity *= front*facing;
    // A grazing view sees mostly the shaded outer cheek.
    rgb += .42*side*rgb*(1.-rgb);
  } else {
    // The rear view is entirely translucent locks and neck. Catch the
    // back light on these fibers as they turn away from the face.
    float back = smoothstep(.25,.96,-forward);
    float light = max(.64*side,back);
    opacity = min(.98,opacity*(1.+3.*light));
    rgb += (1.-rgb)*vec3(.84,.69,.54)*light;
  }
  color = vec4(rgb,opacity);
  vec3 p = mean.xyz + vec3(0.,2.35,0.);
  vec2 center = vec2(dot(p,right),dot(p,up))*scale;
  local = vec2(float(gl_VertexID & 1),float(gl_VertexID >> 1))*6.-3.;
  vec2 pixel = origin + pane*(center + mat2(s,t,0.,h)*local);
  gl_Position = vec4(pixel*2./resolution,0.,1.);
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 local;
in vec4 color;
uniform vec2 resolution, origin;
uniform float halfPane;
out vec4 result;
void main() {
  float r2 = dot(local,local);
  if (r2 > 9.) discard;
  vec2 p = gl_FragCoord.xy - .5*resolution;
  vec2 edge = abs(p)*2./resolution;
  float fade = 1.-smoothstep(.86,1.,max(edge.x,edge.y));
  if (halfPane > 0.) {
    vec2 q = abs(p-origin)/halfPane;
    float radial = dot(p,normalize(origin));
    float transverse = abs(dot(p,normalize(vec2(origin.y,-origin.x))));
    fade *= smoothstep(0.,.14*halfPane,radial-transverse)
          * (1.-smoothstep(.88,1.,max(q.x,q.y)));
  }
  float alpha = color.a*exp(-.5*r2)*fade;
  result = vec4(color.rgb*alpha,alpha);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

export class Projection {
  constructor(canvas, params) {
    const gl = this.gl = canvas.getContext('webgl2', {alpha:false, depth:false, antialias:false});
    if (!gl) throw new Error('WebGL2 required');
    const program = gl.createProgram();
    gl.attachShader(program,compile(gl,gl.VERTEX_SHADER,vertex));
    gl.attachShader(program,compile(gl,gl.FRAGMENT_SHADER,fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.u = {};
    for (const key of ['right','up','eye','resolution','origin','pane','scale','halfPane','forward']) {
      this.u[key] = gl.getUniformLocation(program,key);
    }
    this.sorted = new Float32Array(COUNT*STRIDE);
    this.bins = new Uint32Array(8192);
    this.depth = new Uint16Array(COUNT);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,this.sorted.byteLength,gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,4,gl.FLOAT,false,STRIDE*4,i*16);
      gl.vertexAttribDivisor(i,1);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0,0,0,1);
    this.yaw = this.pitch = 0;
    this.zoom = 1;
    this.mode = ['pyramid4','peppers_single'].includes(params.get('mode')) ? params.get('mode') : 'orbit3d';
    this.invert = params.get('invert_pyramid') === '1';
    if (params.get('specimen') !== '1') {
      canvas.onpointerdown = e => {
        if (this.mode !== 'orbit3d' || document.body.classList.contains('pure-black')) return;
        canvas.setPointerCapture(e.pointerId);
        this.drag = [e.clientX,e.clientY];
      };
      canvas.onpointermove = e => {
        if (!this.drag || !canvas.hasPointerCapture(e.pointerId)) return;
        this.dirty = true;
        this.yaw -= (e.clientX-this.drag[0])*.008;
        this.pitch = Math.max(-1.25,Math.min(1.25,this.pitch+(e.clientY-this.drag[1])*.008));
        this.drag = [e.clientX,e.clientY];
      };
      canvas.onlostpointercapture = () => { this.drag = null; };
      canvas.onwheel = e => {
        this.dirty = true;
        if (this.mode === 'orbit3d') this.zoom = Math.max(.55, Math.min(2.3,this.zoom*Math.exp(-.001*e.deltaY)));
      };
      canvas.ondblclick = () => { this.dirty = true; this.yaw = this.pitch = 0; this.zoom = 1; };
    }
    this.resize();
  }
  resize(width, height) {
    this.dirty = true;
    const {gl,u} = this;
    const ratio = Math.min(devicePixelRatio,2);
    const cssW = width ?? (gl.canvas.clientWidth || innerWidth);
    const cssH = height ?? (gl.canvas.clientHeight || innerHeight);
    const w = gl.canvas.width = Math.max(2, Math.round(cssW*ratio));
    const h = gl.canvas.height = Math.max(2, Math.round(cssH*ratio));
    gl.viewport(0,0,w,h);
    gl.uniform2f(u.resolution,w,h);
  }

  // Linear time back-to-front depth sort, quantized to 0.01 cm per bin.
  sort(frame, x,y,z) {
    const {depth,bins,sorted} = this;
    bins.fill(0);
    for (let i = 0, k = 0; i < COUNT; i++, k += STRIDE) {
      const d = (4096+100*(frame[k]*x+frame[k+1]*y+frame[k+2]*z))|0;
      depth[i] = Math.max(0,Math.min(8191,d));
      bins[depth[i]]++;
    }
    let offset = 0;
    for (let i = 0; i < bins.length; i++) {
      const n = bins[i];
      bins[i] = offset;
      offset += n*STRIDE;
    }
    for (let i = 0, k = 0; i < COUNT; i++, k += STRIDE) {
      const d = depth[i], j = bins[d];
      for (let n = 0; n < STRIDE; n++) sorted[j+n] = frame[k+n];
      bins[d] += STRIDE;
    }
  }

  draw(frame, energy, pose) {
    const {gl,u,mode} = this;
    gl.clear(gl.COLOR_BUFFER_BIT);
    const {width,height} = gl.canvas;
    const pyramid = mode === 'pyramid4', orbit = mode === 'orbit3d';
    const half = .5*Math.min(width,height);
    const gap = .13*half, pane = .92*(half-gap)/2;
    const radius = pane+gap;
    const span = pyramid ? 2*pane : Math.min(height,width*1.24);
    // Soften the last traces of grain in the eyes after compositing.
    // The optical blur follows the size of one pane, with fixed framing.
    const blur = .006*span*energy/Math.min(devicePixelRatio,2);
    gl.canvas.style.filter = blur ? `blur(${blur}px)` : '';
    gl.uniform1f(u.halfPane,pyramid ? pane : 0);
    gl.uniform1f(u.scale,span/34*(orbit ? this.zoom : 1));
    for (let i = 0; i < (pyramid ? 4 : 1); i++) {
      const yaw = orbit ? this.yaw : i*Math.PI/2, pitch = orbit ? this.pitch : 0;
      const s = Math.sin(yaw), c = Math.cos(yaw), a = Math.sin(pitch), b = Math.cos(pitch);
      // Keep the underside of the nose from shining through the hair.
      const forward = Math.cos(pose.pitch)*Math.cos(yaw-pose.yaw)*b - a*Math.sin(pose.pitch);
      gl.uniform1f(u.forward,forward);
      this.sort(frame,s*b,a,c*b);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,this.sorted);
      gl.uniform3f(u.eye,s*b,a,c*b);
      gl.uniform3f(u.right,c,0,-s);
      gl.uniform3f(u.up,-s*a,b,-c*a);
      if (pyramid) {
        // South, east, north, west. Reflect locally, then turn each pane
        // toward the apex. Inversion rotates around each pane's own center.
        const flip = this.invert ? -1 : 1;
        gl.uniform2f(u.origin,s*radius,-c*radius);
        gl.uniformMatrix2fv(u.pane,false,[-c*flip,-s*flip,s*flip,-c*flip]);
      } else {
        gl.uniform2f(u.origin,0,0);
        gl.uniformMatrix2fv(u.pane,false,[orbit ? 1 : -1,0,0,1]);
      }
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,COUNT);
    }
  }
}
