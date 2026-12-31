import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm';
import {COUNT, geometry, SIZE} from './canonical.js';

export function texture(image) {
  const map = new THREE.Texture(image);
  map.flipY = false;
  map.needsUpdate = true;
  return map;
}

async function image(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return texture(img);
}

export async function gallery() {
  return Promise.all(['Nacre', 'Onyx', 'Opal'].map(async (name, i) => {
    const path = new URL('./gallery/' + i, import.meta.url).href;
    const [albedo, relief, shape] = await Promise.all([
      image(path + '.webp'), image(path + '.png'), fetch(path + '.json').then(r => r.json())
    ]);
    return {name, albedo, relief, shape: Float32Array.from(shape)};
  }));
}

export function snapshot(live, number) {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  canvas.getContext('2d').drawImage(live.albedo.image, 0, 0);
  return {
    name: 'Visitor ' + number, albedo: texture(canvas), shape: live.shape.slice(),
    weights: {...live.weights}
  };
}

const vertexShader = `
  attribute vec3 destination, targetNormal;
  uniform float blend;
  varying vec2 atlas;
  varying vec3 viewDir, n, p;
  void main() {
    p = mix(position, destination, blend);
    n = normalMatrix * normalize(mix(normal, targetNormal, blend));
    atlas = vec2(uv.x, 1. - uv.y);
    vec4 mv = modelViewMatrix * vec4(p, 1.);
    viewDir = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;
const fragmentShader = `
  varying vec2 atlas;
  varying vec3 viewDir, n, p;
  uniform sampler2D photoA, photoB, reliefA, reliefB;
  uniform float blend, energy, sweep, syntheticA, syntheticB;
  uniform mat3 normalMatrix;
  void main() {
    vec3 photo = mix(texture2D(photoA, atlas).rgb, texture2D(photoB, atlas).rgb, blend);
    float sculpture = mix(syntheticA, syntheticB, blend);
    vec3 packedMap = mix(texture2D(reliefA, atlas).rgb, texture2D(reliefB, atlas).rgb, blend);
    vec2 xy = packedMap.rg * 2. - 1.;
    vec3 mapped = normalMatrix * vec3(xy, sqrt(max(0., 1. - dot(xy, xy))));
    vec3 N = normalize(mix(n, mapped, .24 * sculpture)), V = normalize(viewDir);
    float rim = pow(1. - max(dot(N,V), 0.), 2.5);
    vec3 L = normalize(vec3(-.65,.79,.74));
    float key = smoothstep(-.55, .9, dot(N,L));
    float pearl = pow(max(0.,dot(normalize(L+V), N)), 32.);
    float value = dot(photo, vec3(.23,.67,.1));
    vec3 porcelain = mix(vec3(.025,.086,.17), vec3(.94,1.04,1.12), value);
    vec3 skin = mix(photo, porcelain, .25 + .50 * sculpture);
    float relief = mix(1., .74 + .34 * packedMap.b, sculpture);
    vec3 color = skin * mix(vec3(.41,.55,.72),vec3(1.14,1.16,1.2),key) * relief;
    color += vec3(.75,.94,1.) * pearl * .11;
    color += vec3(.24,.88,1.1) * rim * (1. - .78*smoothstep(4.6,6.5,p.z));
    color += vec3(.06,.15,.21) * pow(max(N.x,0.),3.);
    float d = abs(p.y - sweep);
    float beam = exp(-d * 1.6) * .57 + exp(-d * 20.);
    float lines = pow(.5 + .5 * cos(p.y * 37.), 5.);
    color += energy * vec3(.26,.88,1.) * (beam + lines * .16 + .15 * rim);
    gl_FragColor = vec4(color,1.);
  }
`;

// The canonical OBJ ends at the oval. Extend its border into a separate,
// dark glass cranial shell so the original 898 facial triangles stay intact.
const oval = [10,109,67,103,54,21,162,127,234,93,132,58,172,136,150,149,176,148,
  152,377,400,378,379,365,397,288,361,323,454,356,389,251,284,332,297,338];
const rings = 26;
function skull() {
  const g = new THREE.BufferGeometry(), indices = [];
  const count = oval.length;
  for (let j = 0; j < rings; j++) for (let i = 0; i < count; i++) {
    const a = j*count + i, b = j*count + (i+1)%count;
    if (j === rings-1) indices.push(a, rings*count, b);
    else indices.push(a, a+count, b, b, a+count, b+count);
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((count * rings + 1) * 3), 3));
  g.setIndex(indices);
  return g;
}

function fitSkull(g, shape) {
  for (let i = 0; i < oval.length; i++) {
    const k = oval[i]*3;
    const x = shape[k], y = shape[k+1], z = shape[k+2];
    for (let j = 0; j < rings; j++) {
      const t = j / rings, angle = t * Math.PI / 2;
      const r = Math.cos(angle);
      const bulge = Math.sin(t * Math.PI);
      const top = Math.max(0, y/8);
      g.attributes.position.setXYZ(j * oval.length + i,
        x * (r + bulge * (.045 + .135 * top)),
        y * r + 4.4 * bulge * top + t * 1.9 + Math.max(0,-y/9) * bulge * 1.5,
        z + (-11.2 - z) * Math.sin(angle) * (1 - .22*top*r));
    }
  }
  g.attributes.position.setXYZ(oval.length*rings, 0, 1.9, -11.2);
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals();
}

function glass(uniforms, body) {
  return new THREE.ShaderMaterial({
    uniforms, side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 p,n,v;
      void main() {
        p = position;
        n = normalMatrix * normal;
        vec4 mv = modelViewMatrix * vec4(position,1.);
        v = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 p,n,v;
      uniform float energy, sweep;
      void main(){
        vec3 N = normalize(n), V = normalize(v);
        float rim = pow(1. - abs(dot(N,V)), 2.1);
        float edge = pow(abs(dot(N, normalize(vec3(-.65,.68,.4)))), 5.);
        float line = pow(.5+.5*cos(p.y*17. + p.z*.86), 6.);
        vec3 color = vec3(.012,.045,.092) + vec3(.16,.39,.52)*edge;
        color += vec3(.23,.84,1.)*(.81*rim + line * (.09 + rim*.35) + energy*exp(-abs(p.y-sweep)*1.6));
        float opacity = ${body ? 'smoothstep(-17.,-10.,p.y)' : '1.'};
        gl_FragColor = vec4(color * opacity, 1.);
      }`
  });
}

function shoulders() {
  const points = [[.01,-17],[16,-17],[14,-15],[11,-13.8],[7,-12.6],[4.4,-11.2],
    [3.7,-9],[3.55,-6],[3.25,-3],[0,-2]].map(([x,y]) => new THREE.Vector2(x,y));
  const g = new THREE.LatheGeometry(new THREE.SplineCurve(points).getPoints(50), 96);
  g.scale(1,1,.78);
  g.translate(0,0,-3);
  // Merge shading at the duplicate lathe seam.
  const normal = g.attributes.normal;
  for (let i = 0; i <= 50; i++) {
    const n = new THREE.Vector3().fromBufferAttribute(normal,i)
      .add(new THREE.Vector3().fromBufferAttribute(normal,96*51+i)).normalize();
    for (const j of [i,96*51+i]) normal.setXYZ(j,n.x,n.y,n.z);
  }
  return g;
}

// Blink, smile, jaw and brow fields act in canonical centimetres. Use changes
// relative to capture for visitors, since their snapshot includes expression.
function animateFace(base, portrait, weights, out) {
  out.set(portrait.shape);
  if (portrait.live || !weights) return;
  const amount = name => (weights[name] || 0) - (portrait.weights?.[name] || 0);
  const jaw = amount('jawOpen'), brow = amount('browInnerUp');
  for (let i = 0; i < COUNT; i++) {
    const k = i*3, x = base[k], y = base[k+1], u = Math.abs(x);
    const side = x > 0 ? 'Left' : 'Right';
    const lid = Math.exp(-((u-3.16)**2*.7 + (y-2.62)**2*2.4));
    const arch = Math.exp(-((u-3.2)**2*.24 + (y-4.6)**2));
    const lip = Math.exp(-((u-2.45)**2*.35 + (y+4.3)**2*.6));
    const smile = amount('mouthSmile'+side) * lip;
    out[k] += Math.sign(x) * smile * .52;
    out[k+1] += smile * .75 - (y-2.61) * lid * amount('eyeBlink'+side)*1.05
      + arch * (.5*brow + .35*amount('browOuterUp'+side) - .4*amount('browDown'+side))
      - 1.55*jaw*THREE.MathUtils.smoothstep(-y, 4, 5)*Math.max(0,1-u*u/44);
  }
}

export class Portrait {
  constructor(face) {
    this.face = face;
    this.root = new THREE.Group();
    this.head = new THREE.Group();
    this.root.add(this.head);
    const uniforms = this.uniforms = {};
    for (const key of ['blend','energy','sweep','photoA','photoB','reliefA','reliefB','syntheticA','syntheticB','time','pixel'])
      uniforms[key] = {value: 0};
    const g = geometry(face, face.base.slice());
    this.end = geometry(face, face.base.slice());
    g.setAttribute('destination', this.end.attributes.position);
    g.setAttribute('targetNormal', this.end.attributes.normal);
    this.skin = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide
    }));
    this.cap = new THREE.Mesh(skull(), glass(uniforms, false));
    this.body = new THREE.Mesh(shoulders(), glass(uniforms, true));
    this.head.add(this.skin, this.cap);
    this.root.add(this.body);
    this.shellShape = face.base.slice();
    addHalo(this.root, uniforms);
  }
  update(a, b, blend, progress, time, weights) {
    const u = this.uniforms;
    u.time.value = time;
    u.blend.value = blend;
    u.energy.value = Math.sin(Math.PI * progress);
    u.sweep.value = 12 - 24 * progress;
    u.photoA.value = a.albedo;
    u.photoB.value = b.albedo;
    u.reliefA.value = a.relief || b.relief || a.albedo;
    u.reliefB.value = b.relief || a.relief || b.albedo;
    u.syntheticA.value = a.relief ? 1 : 0;
    u.syntheticB.value = b.relief ? 1 : 0;
    this.root.position.y = .16 * Math.sin(time * 1.28);
    // A settled gallery portrait only changes its transform and uniforms.
    if (!weights && a === b && this.still === a) return;
    this.still = !weights && a === b ? a : null;
    const g = this.skin.geometry;
    for (const [mesh, portrait] of [[g, a], [this.end, b]]) {
      animateFace(this.face.base, portrait, weights, mesh.attributes.position.array);
      mesh.attributes.position.needsUpdate = true;
      mesh.computeVertexNormals();
    }
    for (const i of oval) for (let k = 3*i; k < 3*i+3; k++) {
      this.shellShape[k] = THREE.MathUtils.lerp(g.attributes.position.array[k],
        this.end.attributes.position.array[k], blend);
    }
    fitSkull(this.cap.geometry, this.shellShape);
  }
}

// A sparse volume of luminous dust, two inclined orbital filaments and a
// separate wave of sparks. No displacement is applied to the skin itself.
function addHalo(root, uniforms) {
  const positions = [], params = [];
  const random = THREE.MathUtils.seededRandom;
  random(918);
  for (let i = 0; i < 4600; i++) {
    const angle = random()*Math.PI*2;
    let x, y, z;
    if (i < 2100) {
      const r = 8.6 + random()**1.6 * 9;
      y = random()*27 - 13;
      x = r*Math.cos(angle);
      z = r*Math.sin(angle) - 5;
    } else if (i < 3600) {
      const r = (i < 3000 ? 12 : 12.65) + random()**4 * .42;
      x = r*Math.cos(angle);
      y = r*Math.sin(angle);
      z = -5 + x * (i < 3000 ? .15 : -.28);
    } else {
      x = Math.cos(angle)*8;
      y = random()*19 - 9;
      z = Math.sin(angle)*6;
    }
    positions.push(x,y,z);
    params.push(random(),random(), i >= 3600 ? 2 : i >= 2100 ? 1 : 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('params',new THREE.Float32BufferAttribute(params,3));
  root.add(new THREE.Points(g,new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 params;
      uniform float time, energy, sweep, pixel;
      varying float light;
      void main() {
        vec3 p = position;
        float phase = time * (.3 + params.x) + params.y * 30.;
        light = (.42 + .31*sin(phase*2.)) * (.5 + params.y);
        float size = 1.8 + pow(params.x, 4.)*4.8;
        if (params.z < .5) {
          float a = time * .085 * params.x;
          p.xz = mat2(cos(a), sin(a), -sin(a), cos(a))*p.xz;
          p.y += sin(phase) * .64;
          if (p.z > 0.) light *= .43;
          p.xz *= 1. + energy * .22;
        } else if (params.z < 1.5) {
          size *= .96;
          light *= 1.42;
          p.z += sin(time*.5) * p.y*.18;
        } else {
          light *= energy * 2. * exp(-abs(p.y-sweep)*.29);
          p.xz *= 1. + energy * params.y * .95;
          p.y += energy * sin(phase)*1.6;
        }
        vec4 mv = modelViewMatrix * vec4(p,1.);
        gl_PointSize = pixel * size * (1. + .6*energy) * 55. / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float light;
      void main(){
        vec2 d = gl_PointCoord * 2. - 1.;
        float q = dot(d,d);
        gl_FragColor = vec4(.42,.85,1., light*(exp(-q*6.) + .72*exp(-q*22.)));
      }`
  })));
}
