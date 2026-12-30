import {
  boxMesh,
  sheetMesh,
  lookAt,
  axisRotation,
  type Camera,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Surface,
  type Vec3,
} from '@everlight/rendering/host'
import { wgsl } from '@everlight/rendering'
import { emitterShell } from './emitter'

const { sin, cos, exp, pow, max, min, hypot } = Math
export const rangeMetres = 64
export function desertCamera(
  aspect: number,
  dx = 0,
  dy = 0,
  zoom = 1,
  travel = 0,
  detail = false,
): Camera {
  if (detail) {
    const eye: Vec3 = [25.5 * sin(dx + 0.19), 10.9 + dy * 17, 25.5 * cos(dx + 0.19) - travel]
    return { position: eye, rotation: lookAt(eye, [0, 15.05, 0]), near: 0.1, fov: 0.94 / zoom }
  }
  const radius = 62 - travel * 1.23
  const eye: Vec3 = [radius * sin(dx), max(2.8, 4.15 + dy * 22), radius * cos(dx)]
  return {
    position: eye,
    rotation: lookAt(eye, [0, 7.5, 0]),
    near: 0.1,
    fov: min(1.27, (0.6 * max(1, 1.06 / aspect)) / zoom),
  }
}

// The compact grid resolves the visible sand ripples and extends to the horizon
// with larger cells. Contact points and the holographic rulers use this same height.
export function sandHeight(x: number, z: number) {
  const r = hypot(x, z)
  const drift = sin(0.13 * x + 0.22 * z) + 0.44 * cos(0.31 * x - 0.16 * z)
  const ridges = sin(z * 0.73 + drift * 1.46 + 0.072 * x)
  const dunes =
    0.233 * drift +
    0.129 * ridges +
    0.083 * cos(0.57 * x + 0.23 * z + drift * 1.31) +
    0.024 * sin(1.06 * x - 0.95 * z + 2.4 * ridges) +
    0.013 * cos(1.92 * z + 1.4 * x + sin(x * 1.8))
  return 2.19 * exp((-r * r) / 396) + dunes * min(1, r * 0.054) * min(1, 82 / max(1, r))
}

// Domain-warped dune ridges and shorter lee-side ripples. Keep the exact same
// height function for the mesh, the rock placements and the three survey marks.
export function duneHeight(x: number, z: number) {
  const r = hypot(x, z)
  const wave =
    sin(0.107 * x + 0.23 * z) + 0.41 * sin(0.43 * x - 0.15 * z) + 0.17 * sin(0.96 * x + 0.47 * z)
  const dune = sin(0.37 * z - 0.043 * x + wave * 0.98)
  const crest = 1 - pow(0.5 - 0.49 * dune, 0.48)
  const grit = 0.012 * sin(x * 3.24 + z * 2.0 + wave * 8) + 0.008 * sin(x * 6 - z * 5 + 7 * wave)
  const drift = crest * (0.48 + 0.19 * cos(x * 0.42 - z * 0.213)) - 0.24 + grit
  return (
    1.45 * exp((-r * r) / 328) +
    (drift + 0.64 * sandHeight(x, z)) * min(1, r / 18) * min(1, 124 / max(1, r))
  )
}

function terrain(film: boolean, sample: (n: number) => number) {
  const spread = (t: number) => t * 42 + pow(t, 7) * 305
  const height = film ? duneHeight : sandHeight
  return sheetMesh('sand', {
    columns: film ? 824 : 400,
    rows: film ? 692 : 324,
    at: (u, v) => {
      const x = spread(2 * u - 1),
        z = 24 + spread((v - 0.56) * 1.8)
      // Commit the vertex precision before taking finite differences for normals.
      return [sample(x), sample(height(x, z)), sample(z)]
    },
  })
}

// Each side of the suspended object has a different cut at the top and a
// narrow bevel along the inside. Duplicate corner vertices keep the planes flat.
function blade(sign: number): Mesh {
  const positions: number[] = [],
    normals: number[] = [],
    indices: number[] = [],
    uvs: number[] = []
  const face = (a: Vec3, b: Vec3, c: Vec3) => {
    const [x, y, z] = b.map((v, i) => v - a[i]),
      [u, v, w] = c.map((n, i) => n - a[i])
    const n = [y * w - z * v, z * u - x * w, x * v - y * u]
    const length = hypot(...n)
    for (const p of [a, b, c]) {
      indices.push(positions.length / 3)
      positions.push(...p)
      normals.push(...n.map((value) => value / length))
      uvs.push(p[0], p[1])
    }
  }
  const ring = (y: number, width: number, depth: number, bevel: number) => {
    const cross: Vec3[] = [
      [0.06, y, depth * 0.87],
      [0.12, y, depth],
      [width * bevel, y, depth * 0.62],
      [width, y, depth * 0.18],
      [width * 0.87, y, -depth * 0.58],
      [0.06, y, -depth * 0.7],
    ]
    return cross.map(([x, y, z]): Vec3 => [sign * x, y, z])
  }
  const rings = [
    ring(5.82, 0.126, 0.026, 0.97),
    ring(11.5, 1.95, 0.98, 0.73),
    ring(11.72, 1.86, 0.94, 0.72),
    ring(16.2, 3.28, 1.79, 0.7),
    ring(19.6, 2.35, 1.46, 0.74),
    ring(19.71, 2.49, 1.43, 0.77),
    ring(sign === -1 ? 27.6 : 24.55, 0.132, 0.04, 0.97),
  ]
  for (let i = 1; i < rings.length; i++)
    for (let j = 0; j < 6; j++) {
      const a = rings[i - 1],
        b = rings[i],
        k = (j + 1) % 6
      face(a[j], a[k], b[j])
      face(b[j], a[k], b[k])
    }
  return {
    id: sign < 0 ? 'west' : 'east',
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    uvs: new Float32Array(uvs),
  }
}

function outcrop(k: number, film: boolean) {
  return sheetMesh('basalt' + k, {
    columns: film ? 52 : 29,
    rows: film ? 39 : 18,
    at: (u, v) => {
      const x = 2 * u - 1,
        z = 2 * v - 1
      const r = 1.0 - x * x - z * z
      const rock =
        0.74 +
        0.19 * sin(10 * x + 9 * z + k) +
        0.12 * cos(17 * x - 4 * z + sin(13 * z + k)) +
        0.06 * sin(30 * z + x * 21 + k) +
        0.042 * cos(63 * x + 51 * z)
      const fault = film
        ? 0.19 * sin(k + x * 8 - z * 2) +
          0.06 * sin(x * 25 + z * 8 + rock * 11) +
          0.026 * sin(94 * x - 14 * z)
        : 0
      return [x, pow(max(0, r), film ? 1.15 : 1.6) * (rock + fault) - 0.24 * (1 - r), z]
    },
  })
}

export function desertWorld(film = false, sample: (n: number) => number = (n) => n): RenderWorld {
  const meshes = [
    terrain(film, sample),
    boxMesh('box'),
    film ? emitterShell(-1) : blade(-1),
    film ? emitterShell(1) : blade(1),
    ...Array.from({ length: 4 }, (_, k) => outcrop(k, film)),
    sheetMesh('scale', { columns: 1, rows: 1, at: (u, v) => [u - 0.5, 1 - v, 0] }),
  ]
  const surfaces: Surface[] = []
  const height = film ? duneHeight : sandHeight
  const instances: Instance[] = []
  function surface(id: string, kind: number, ...data: number[]) {
    surfaces.push({ id, program: 'survey', extra: [kind, ...data] })
  }
  function put(mesh: string, surface: string, position: Vec3, scale: Vec3 | number = 1, angle = 0) {
    const vector = ([x, y, z]: Vec3): Vec3 => [sample(x), sample(y), sample(z)]
    const [x, y, z, w] = axisRotation([0, 1, 0], angle)
    instances.push({
      id: 'ash' + instances.length,
      mesh,
      surface,
      position: surface === 'stone' ? vector(position) : position,
      scale: typeof scale === 'number' ? sample(scale) : vector(scale),
      rotation: [sample(x), sample(y), sample(z), sample(w)],
    })
  }
  surface('sky', 0)
  surface('dunes', 1)
  surface('stone', 2)
  surface('obsidian', 3)
  surface('seam', 4)
  put('sand', 'dunes', [0, 0, 0])
  put('west', 'obsidian', [0, -1.55, 0])
  put('east', 'obsidian', [0, -1.55, 0])
  if (film) {
    meshes.push(
      sheetMesh('arcLamp', {
        columns: 2,
        rows: 80,
        at: (u, v) => {
          const y = 4.47 + 18.18 * v
          const q = Math.abs(y - 14.39) / (y > 14.39 ? 8.52 : 10.45)
          const width = 0.063 * min(1, 0.1 + 7 * q * (1 - q))
          return [(2 * u - 1) * width, y, 2.234 - 2.08 * q]
        },
      }),
    )
    put('arcLamp', 'seam', [0, 0, 0])
  } else put('box', 'seam', [0, 13.65, 0], [0.124, 18.7, 0.072])
  let seed = 803
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const rocks = [
    [-6, 32, 1.52],
    [-19, 30, 1.73],
    [15, 26, 1.32],
    [4.3, 20, 1.6],
    [-12.8, 23, 1.13],
    [23.2, 12, 2.54],
    [-4, 22, 1.03],
  ]
  for (let i = 0; i < 24; i++)
    rocks.push([(rand() - 0.5) * 91, (rand() - 0.25) * 45, rand() * 1.65 + 0.35])
  for (const [x, z, size] of rocks) {
    for (let i = 0; i < 6; i++) {
      const a = x + size * (i ? rand() * 2 - 1 : 0),
        b = z + size * (i ? rand() * 2 - 1 : 0),
        s = size * (i ? 0.05 + 0.39 * rand() : 1)
      put(
        'basalt' + Math.floor(4 * rand()),
        'stone',
        [a, height(a, b) - 0.035, b],
        [s, s * (0.38 + 0.185 * rand()), s * 0.83],
        6.28 * rand(),
      )
    }
  }
  if (film) {
    meshes.push(
      sheetMesh('chip', {
        columns: 6,
        rows: 5,
        at: (u, v) => {
          const x = u * 2 - 1,
            z = v * 2 - 1
          return [x, 0.72 - x * x - z * z + 0.13 * sin(18 * x + 13 * z), z]
        },
      }),
    )
    for (let k = 0; k < 1400; k++) {
      const [a, b, scale] = rocks[k % rocks.length]
      const radius = scale * (1 + rand() * 3)
      const angle = rand() * Math.PI * 2
      const x = k < 740 ? a + radius * cos(angle) : (rand() - 0.5) * 42
      const z = k < 740 ? b + radius * sin(angle) : 33 + rand() * 14
      const s = 0.018 + pow(rand(), 5) * (k < 740 ? 0.245 : 0.123)
      put(
        'chip',
        'stone',
        [x, height(x, z) - s * 0.081, z],
        [s, s * (0.24 + 0.55 * rand()), s * 0.69],
        angle,
      )
    }
  }
  for (const [i, [x, z, h]] of [
    [-16.55, 19.8, 4.7],
    [9.9, 5.9, 3.65],
    [13.9, 30.5, 8.6],
  ].entries()) {
    const id = 'mark' + i
    surface(id, 5, hypot(x, z) / rangeMetres, h, i)
    put('scale', id, [x, height(x, z) - 0.075, z], [1.86, h, 1])
  }
  put('box', 'sky', [0, 0, 0], 1400)
  return {
    id: 'desert',
    revision: film ? 2 : 1,
    meshes,
    surfaces,
    instances,
    lights: [],
    textures: [],
    environment: {},
  }
}

export const desertShader = wgsl`
  fn ash_fbm(p:vec2f)->f32{
    var a=p;
    var v=0.0;
    var w=0.5;
    for(var i=0;i<6;i++){
      v+=w*noise2(a);
      a=vec2f(1.68*a.x+1.19*a.y,-1.19*a.x+1.68*a.y)+5.81;
      w*=0.51;
    }
    return v;
  }
  fn skies(d:vec3f)->vec3f{
    let base=vec3f(0.685,0.601,0.518);
    let uv=d.xz/max(0.085,d.y+0.113);
    let cumulus=ash_fbm(uv*0.63+vec2f(2.4,6.3));
    let cloud=ash_fbm(uv*vec2f(1.55,1.85)+cumulus*2.68+d.x*.24);
    let light=pow(max(0.0,dot(d,normalize(vec3f(0.32,0.33,-1.0)))),14.0);
    var rgb=base+vec3f(0.95,0.99,1.0)*(cloud-0.469)*smoothstep(0.0,0.21,d.y)*0.48;
    rgb+=vec3f(0.117,0.129,0.148)*light+0.086*(cumulus-.42);
    let a=d.x+0.4*d.z;
    for(var i=0;i<3;i++){
      let k=f32(i);
      let h=ash_fbm(vec2f(a*20.0+8.0*k,k*5.0+0.41));
      let ridge=(0.003+0.027*h-0.007*k)*(.68+.34*sin(a*19.0+k))-.004;
      rgb=mix(base*(0.831-0.076*k),rgb,smoothstep(ridge-0.0012,ridge+0.00095,d.y));
    }
    return rgb;
  }
  fn scan_surface(p:vec3f, eye:vec3f, normal:vec3f, uv:vec2f, tint:vec3f, extra:vec4f, layer:i32)->vec4f{
    let kind=extra.x;
    let v=normalize(eye-p);
    let gold=vec3f(1.0,0.782,0.552);
    let r=length(p.xz);
    let light=normalize(vec3f(0.92,0.28,-0.65));
    let cut=p.y*12.2*u.density;
    let dc=max(0.0001,length(vec2f(dpdx(cut),dpdy(cut))));
    let dist=r/${rangeMetres}.0;
    let field=scan_field(dist);
    let rise=1.0-smoothstep(0.0,0.18,u.phase);
    var c=vec3f(0.0);
    if(kind<0.5){
      c=skies(-v);
    } else if(kind<2.5){
      let f=p.xz;
      let dune=noise2(f*0.9);
      let grit=hash21(floor(f*140.0));
      let nearSand=1.0-smoothstep(32.0,95.0,length(p-eye));
      let streaks=sin(20.0*p.z+9.0*p.x+5.0*dune+2.04*noise2(f*1.25))*nearSand;
      let q=vec2f(noise2(f*11.0),noise2(f*19.0))-.5;
      let n=normalize(normal+vec3f(q.x,0.0,q.y)*.116*nearSand+vec3f(-.059,0.0,.109)*streaks);
      let sun=max(0.0,dot(n,light));
      let edge=pow(max(dot(n,normalize(v+light)),0.0),16.0);
      let sand=0.098+0.12*sun+0.013*streaks+0.043*dune+edge*.16+0.080*(grit-.5)*nearSand;
      c=vec3f(1.07,0.928,0.821)*sand;
      if(kind>1.5){
        c=vec3f(.072,.067,.064)+vec3f(.54,.467,.369)*(pow(sun,3.0)+edge*.65)*(.47+.76*grit);
      }
      c*=1.0-.70*exp(-r*r*.012);
      let fog=1.0-exp(-.0017*max(0.0,length(eye-p)-65.0));
      c=mix(c,vec3f(.48,.418,.362),fog);
      let iso=(1.0-smoothstep(.09,1.04,abs(fract(cut+0.5)-0.5)/dc))*(1.0-smoothstep(.13,.59,dc));
      let reveal=field.y*smoothstep(14.0,28.0,r);
      let broad=field.z*(.10+.25*grit);
      let arc=field.x*(.94+.27*grit);
      let h=iso*reveal*(.30+.251*dune)*select(1.0,0.21,kind>1.5);
      let loose=ash_fbm(f*vec2f(.47,1.54)+vec2f(-sin(6.283185*u.phase)*.88,0.0));
      let sandstorm=smoothstep(.48,.91,loose)*.19*smoothstep(.14,.62,dune)*nearSand*field.z;
      c+=vec3f(.966,.79,.61)*sandstorm;
      let plume=pow(noise2(vec2f(f.x*.41-2.4*sin(6.283185*u.phase),f.y*.63+loose)),3.0);
      c+=gold*(h+broad+arc+0.25*plume*field.z);
      c+=gold*rise*u.gain*exp(-r*r*.78);
    } else if(kind<3.5){
      let n=normal*select(-1.0,1.0,dot(normal,v)>=0.0);
      let erosion=ash_fbm(p.xy*vec2f(3.8,1.71)+p.z*.5);
      let grain=hash21(floor(p.xy*90.0));
      let gloss=pow(max(0.0,dot(n,normalize(light+v))),6.0);
      let shine=max(0.0,dot(n,light));
      let bevel=smoothstep(.84,.96,abs(n.x));
      let vein=noise2(p.xy*vec2f(7.0,4.1)+sin(p.y)*5.0);
      let panel=abs(fract((p.y+.72*abs(p.x)+.67*p.z)*.32)-.5);
      let sil=(.092+erosion*.139+grain*.061+.52*shine+gloss*.65+.089*vein)*(.72+.28*smoothstep(0.0,.014,panel));
      c=vec3f(1.0,.874,.76)*(sil*(.78+erosion*.33)+bevel*.12);
      c*=.65+.34*smoothstep(5.0,22.5,p.y);
      c+=gold*(.224+.4*rise)*exp(-abs(p.x)*6.0);
    } else if(kind<4.5){
      c=gold*(1.47+rise*3.0);
    } else {
      let f=scan_field(extra.y);
      let s=vec2f((uv.x-.5)*1.86,1.0-uv.y);
      let y=s.y*extra.z;
      let tip=.62+.069*sin(extra.w+6.283185*u.phase);
      let shaft=abs(s.x)<.019 && s.y<tip;
      let rung=floor(y*4.75+.5);
      let tick=abs(y-rung/4.75)<.016 && abs(s.x)<.064+.39*pow(hash21(vec2f(rung,extra.w)),2.0) && s.y<tip;
      let dotPos=vec2f(s.x,y-2.5*u.phase);
      let grid=dotPos*vec2f(4.0,6.0);
      let seed=hash21(floor(grid));
      let offset=fract(grid)-.17-.6*vec2f(seed,fract(seed*13.0));
      let spark=length(offset)<.127 && abs(s.x)<.105+.53*pow(s.y,2.0) && seed<.35;
      let root=length(vec2f(s.x,y-.12));
      if(f.y<.02 || s.y>f.y*1.05 || !(shaft||tick||spark||root<.095)){return vec4f(-1.0);}
      c=gold*(select(1.05,1.82,spark)+2.4*exp(-root*9.0))*f.y;
    }
    return vec4f(c,0.0);
  }
`
