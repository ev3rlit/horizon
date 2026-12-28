import {
  axisRotation,
  boxMesh,
  cylinderMesh,
  lookAt,
  mergeMeshes,
  sheetMesh,
  tubeMesh,
  type Camera,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Surface,
  type Vec3,
} from '@everlight/rendering/host'

const { sin, cos, PI, max, min } = Math
const centre: Vec3 = [0, 72, -60]
const origin: Vec3 = [0, 0, 0]

export function structureCamera(aspect: number, dx = 0, dy = 0, zoom = 1, travel = 0): Camera {
  // Dolly in a small arc beneath the inspection bridge, keeping the open roof in frame.
  const target: Vec3 = [0, 58, -71]
  const r = Math.hypot(target[1], target[2])
  const yaw = dx * 0.28,
    pitch = Math.atan2(target[1], -target[2]) + dy * 0.19
  const position: Vec3 = [
    sin(yaw) * cos(pitch) * r,
    min(4, target[1] - sin(pitch) * r + 2.85 * travel),
    target[2] + cos(yaw) * cos(pitch) * r,
  ]
  return {
    position,
    rotation: lookAt(position, target),
    fov: (1.3 * min(1.24, max(0.81, 0.67 / aspect))) / max(0.8, min(1.58, zoom)),
    near: 0.08,
  }
}

// The black blades have broad, planar facets and a narrow slit through the centre.
function blade(sign: number): Mesh {
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = []
  const top: Vec3 = [sign * 0.31, 14, 0],
    bottom: Vec3 = [sign * 0.27, -12, 0]
  const outer: Vec3 = [sign * 3, 0, 0],
    front: Vec3 = [sign * 0.35, 0, 2.2],
    back: Vec3 = [sign * 0.35, 0, -2.2]
  for (const tip of [top, bottom])
    for (const [a, b] of [
      [front, outer],
      [outer, back],
      [back, front],
    ]) {
      const x = tip[0] - a[0],
        y = tip[1] - a[1],
        z = tip[2] - a[2],
        u = b[0] - a[0],
        w = b[2] - a[2]
      const n = [y * w, z * u - x * w, -y * u],
        l = Math.hypot(...n)
      const facing = (tip === top ? 1 : -1) * sign * -1
      for (const p of [tip, a, b]) {
        positions.push(...p)
        normals.push(...n.map((k) => (facing * k) / l))
        uvs.push(p[0], p[1])
      }
    }
  return {
    id: sign > 0 ? 'east' : 'west',
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i),
  }
}

// A tilted orbital frame in world space. The graticules and their taps use the same basis.
function orbit(a: number, r: number): Vec3 {
  const x = cos(a) * r,
    y = sin(a) * r
  return [x * 0.863 + y * 0.237, 72 - x * 0.324 + y * 0.952, -60 - x * 0.387 - y * 0.186]
}

export function structureWorld(film = false): RenderWorld {
  const meshes: Mesh[] = [
    boxMesh('slab'),
    cylinderMesh('pipe', { segments: film ? 36 : 14 }),
    blade(-1),
    blade(1),
  ]
  const surfaces: Surface[] = [],
    instances: Instance[] = []
  const material = (id: string, kind: number, color: Vec3, detail = 0) => {
    surfaces.push({ id, program: 'survey', baseColor: [...color, 1], extra: [kind, detail, 0, 0] })
  }
  material('basalt', 1, [0.29, 0.3, 0.32])
  material('pier', 1, [0.205, 0.212, 0.218])
  material('recess', 1, [0.109, 0.121, 0.14])
  material('steel', 2, [0.144, 0.154, 0.17])
  material('sill', 2, [0.087, 0.091, 0.098])
  material('deck', 3, [0.126, 0.115, 0.108])
  material('railMesh', 3, [0.126, 0.129, 0.133], 1)
  material('sodium', 4, [2.45, 1.67, 0.98])
  material('aperture', 5, [0.115, 0.104, 0.098])
  material('filament', 6, [1.87, 1.2, 0.58])
  material('scale', 7, [0.885, 1, 1])
  material('minor', 7, [0.86, 0.93, 0.96], 1)
  material('beam', 8, [0.86, 0.96, 0.99])
  material('relay', 9, [0.84, 0.96, 1])
  material('atmosphere', 10, [0.9, 0.94, 0.964])
  function put(
    mesh: string,
    surface: string,
    position: Vec3,
    scale: number | Vec3 = 1,
    rotation?: Instance['rotation'],
  ) {
    instances.push({
      id: surface + '-' + instances.length,
      mesh,
      surface,
      position,
      scale,
      ...(rotation && { rotation }),
    })
  }
  const box = (mat: string, p: Vec3, s: Vec3) => put('slab', mat, p, s)
  let seed = 513
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  box('atmosphere', [0, 800, -200], [2000, 1, 2300])
  box('basalt', [0, 340, -609], [470, 1006, 24])
  box('recess', [0, -142, -232], [183, 8, 740])
  // Recessed expansion joints, service galleries, vertical conduits and overhanging piers.
  for (const side of [-1, 1]) {
    put(
      'slab',
      'recess',
      [side * 64, 320, -230],
      [22, 940, 806],
      axisRotation([0, 1, 0], Math.atan(0.166)),
    )
    for (let i = 0; i < 15; i++) {
      const z = 32 - i * 44 + (side < 0 ? -7 : 4),
        x = 32 + random() * 10,
        h = 686 + random() * 103
      const foot = -125 + random() * 28
      const pitch = side < 0 ? 1 : -1
      box('basalt', [side * (x + 9), (foot + h) / 2, z], [18, h - foot, 33])
      box('pier', [side * (x + 6), (foot + h) / 2, z - 16], [16, h - foot, 0.65])
      box('steel', [side * (x - 0.4), (foot + h) / 2, z + 12], [1, h - foot, 1.75])
      if (i < 9) {
        const cut = 40 + random() * 100
        box('pier', [side * x, (h + cut) / 2, z + 4], [14, h - cut, 15])
        box('sill', [side * x, cut, z + 4], [16, 0.82, 15.5])
        box('steel', [side * (x - 6), (h + cut) / 2, z - 4], [2, h - cut, 0.85])
        box('pier', [side * (x + 1), (foot + cut - 50) / 2, z - 6], [15, cut - 50 - foot, 19])
        for (let j = 0; j < 4; j++) {
          const diameter = [1.1, 2.8, 1.9, 0.8][j]
          put(
            'pipe',
            'steel',
            [side * (x + 3), (foot + h) / 2, z - 18 - j * 2.6],
            [diameter, h - foot, diameter],
          )
        }
        for (let j = 0; j < 5; j++) {
          const y = 22 + random() * 320
          box('sill', [side * (x + 3), y, z - 22], [6, 1.4, 12])
          box('steel', [side * (x + 0.5), y + 1, z - 22], [1.35, 0.22, 13])
        }
      }
      for (let j = 0; j < (i < 6 ? 6 : 2); j++) {
        const y = -22 + 72 * j + random() * 40
        const edge = x - (side > 0 && i === 3 && j === 1 ? 4 : 9) - random() * 3
        box('sill', [side * (edge + 6), y, z - 4], [12, 1.32, 24])
        box('steel', [side * edge, y + 1.48, z - 4], [0.138, 0.109, 24])
        for (let k = 0; k < 5; k++) {
          const p = z - 15 + k * 5.5
          box('steel', [side * edge, y + 1, p], [0.14, 1, 0.14])
          if (random() > 0.38) box('sodium', [side * (edge - 0.13), y + 0.84, p], [0.28, 0.2, 0.64])
        }
        put(
          'slab',
          'steel',
          [side * (edge + 4), y - 4, z - 13],
          [0.65, 10.4, 0.9],
          axisRotation([0, 0, 1], -pitch * 0.79),
        )
      }
    }
  }
  for (const z of [-174, -280, -415, -562]) {
    for (const y of [16, 120, 245, 360]) {
      const level = y + random() * 66
      box('sill', [0, level, z], [90, 2, 5])
      for (let i = -6; i <= 6; i++) {
        put(
          'slab',
          'steel',
          [i * 5, level - 3, z],
          [0.56, 7.2, 0.75],
          axisRotation([0, 0, 1], i % 2 ? -0.86 : 0.86),
        )
        box('sodium', [i * 5, level + 1, z + 2.75], [0.52, 0.36, 0.43])
      }
    }
  }

  // The canyon narrows into the distance with the roof slit off the optical axis.
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i]
    const [x, y, z] = inst.position
    if (z < -86 && inst.surface !== 'atmosphere') {
      instances[i] = { ...inst, position: [x + 0.166 * (z + 86), y, z] }
    }
  }
  const bridgeYaw = 1.16
  const bridge = (
    mat: string,
    t: number,
    y: number,
    z: number,
    length: number,
    height: number,
    width: number,
  ) => {
    put(
      'slab',
      mat,
      [cos(bridgeYaw) * t + sin(bridgeYaw) * z, y, -26.8 - sin(bridgeYaw) * t + cos(bridgeYaw) * z],
      [length, height, width],
      axisRotation([0, 1, 0], bridgeYaw),
    )
  }
  bridge('deck', 0, 7, 0, 140, 0.081, 3.24)
  for (const s of [-1, 1]) {
    bridge('sill', 0, 6.85, s * 1.61, 140, 0.36, 0.15)
    bridge('steel', 0, 8.11, s * 1.61, 140, 0.07, 0.065)
    bridge('steel', 0, 7.61, s * 1.61, 140, 0.036, 0.05)
    bridge('railMesh', 0, 7.335, s * 1.61, 140, 0.55, 0.014)
  }
  // Tie the walkway cross-members back into the left wall.
  for (const t of [-8.8, 4.4]) {
    const x = cos(bridgeYaw) * t,
      z = -26.8 - sin(bridgeYaw) * t
    put('slab', 'sill', [x - 18, -0.4, z], [38.64, 0.41, 0.47], axisRotation([0, 0, 1], 0.372))
  }
  for (let i = -10; i < 32; i++) {
    const t = i * 2.2
    bridge('sill', t, 6.82, 0, 0.16, 0.34, 3.49)
    for (const s of [-1, 1]) {
      bridge('steel', t, 7.54, s * 1.61, 0.054, 1.11, 0.064)
      if (i % 2 === 0 && s > 0) bridge('sodium', t + 1.1, 6.63, s * 1.59, 0.67, 0.045, 0.074)
    }
  }

  const tilt = axisRotation([1, 0, 0], 0.876)
  for (const part of ['east', 'west']) put(part, 'aperture', centre, 1, tilt)
  put('slab', 'filament', centre, [0.152, 25, 0.68], tilt)
  const taps: Mesh[] = []
  for (const [r, start, stop, w] of [
    [34, -0.756, 1.1, 1.28],
    [34, 1.27, 2.25, 0.74],
    [34, 2.39, 3.64, 1],
    [34, 4.26, 5.42, 0.49],
    [35, -0.58, 1.18, 0.07],
    [32, 3.64, 5.59, 0.06],
    [27, 1.3, 3.21, 0.5],
    [27, 3.38, 5.63, 0.72],
    [18, -0.79, 1.15, 0.44],
    [18, 1.85, 3.95, 0.42],
    [38, 1.1, 3.44, 0.082],
    [22, -2.4, -0.5, 0.06],
  ]) {
    const id = 'vernier' + meshes.length
    meshes.push(
      sheetMesh(id, {
        columns: film ? 384 : 110,
        rows: 1,
        at: (u, v) => orbit(start + (stop - start) * u, r + w * (v - 0.5)),
      }),
    )
    put(id, w < 0.1 ? 'minor' : 'scale', origin)
    if (w > 0.4)
      for (let i = 0; i < 25; i++) {
        const a = start + ((stop - start) * (i + 0.12)) / 25
        const len = i % 4 === 0 ? 1.61 + 0.86 * random() : 0.31 + random() * 0.55
        const tick = 'tick' + taps.length
        taps.push(
          sheetMesh(tick, {
            columns: 1,
            rows: 1,
            at: (u, v) => orbit(a + 0.0035 * u, r + w * 0.5 + len * v),
          }),
        )
      }
  }
  // Meter filaments: carry world-locked pulses, clipped by bridges, the two blades and walls.
  meshes.push(sheetMesh('strand', { columns: 1, rows: 1, at: (u, v) => [u - 0.5, 0.5 - v, 0] }))
  for (let i = 0; i < 56; i++) {
    const x = (i - 27.5) * 0.286 + (random() - 0.5) * 0.13
    const z = -67 - random() * 6
    put('strand', 'beam', [x, 53, z], [random() * 0.047 + (film ? 0.029 : 0.084), 417, 1])
    for (let j = 0; j < 4; j++)
      put('strand', 'beam', [x, random() * 163 - 12, z + 0.045], [random() * 0.88 + 0.1, 0.083, 1])
  }
  for (const s of [-1, 1])
    for (let i = 0; i < 9; i++) {
      const a = s > 0 ? 0.025 + i * 0.038 : PI + 0.196 - i * 0.047
      const p = orbit(a, i % 3 === 0 ? 27 : 34)
      const id = 'coupler' + s + '-' + i
      const points = Array.from({ length: 35 }, (_, j): Vec3 => {
        const t = j / 34,
          f = t * t * (3 - 2 * t)
        return [
          p[0] + (38 * s - p[0]) * t + sin(t * PI * 2.2) * 1.54 * s,
          p[1] + f * (i < 5 ? 22 : -14) + sin(t * PI * 2.5 + i * 0.2) * t * 2.1,
          p[2] + (s > 0 ? 20 : 7) * t,
        ]
      })
      taps.push(tubeMesh(id, { points, radius: 0.046, segments: 5 }))
    }
  meshes.push(
    mergeMeshes(
      'taps',
      taps.map((mesh) => ({ mesh })),
    ),
  )
  put('taps', 'relay', origin)
  if (film) {
    // A second row of stepped buttresses cuts into the light well beyond the instrument.
    for (let i = 0; i < 12; i++) {
      const z = -142 - i * 37
      const x = -8 - 6.55 * i + 3 * random()
      const low = 55 + random() * 75
      box('pier', [x + 23, low + 345, z], [46, 690, 36.4])
      box('sill', [x + 22, low, z], [46, 2.8, 37])
      for (let j = 0; j < 7; j++) {
        const w = 0.32 + random() * 2.65
        box(j % 3 ? 'basalt' : 'steel', [x - w / 2, low + 347, z - 14 + 4.8 * j], [w, 693, w * 0.78])
      }
    }
    // Set pipes into the joints. Work on copies so detail never changes the layout seed.
    const mainPiers = instances.filter((i) => i.surface === 'basalt' && i.position[2] > -220)
    for (const pier of mainPiers) {
      const [x, , z] = pier.position
      const sign = Math.sign(x)
      for (const side of [-1, 1]) {
        const lip = x - sign * 9
        const groove = z + side * 15.1
        box('sill', [lip, 305, groove], [0.34, 790, 0.85])
        for (let j = 0; j < 3; j++) {
          const size = 0.14 + random() * 0.28
          put('pipe', 'steel', [lip - 0.28 * sign, 305, groove + (j - 1) * 0.44], [size, 790, size])
        }
        for (let j = 0; j < 16; j++) {
          const y = j * 21 + (side < 0 ? 8 : 2)
          box('steel', [lip - sign * 0.31, y, groove], [0.66, 0.24, 1.86])
          if (random() < 0.27) box('sodium', [lip - sign * 0.68, y, groove], [0.12, 0.13, 0.36])
        }
      }
    }
    for (let i = -10; i < 32; i++) {
      const t = i * 2.2
      bridge('steel', t, 6.655, 0, 0.23, 0.055, 3.56)
      for (const side of [-1, 1]) {
        bridge('steel', t, 7.13, side * 1.61, 0.155, 0.22, 0.13)
        bridge('steel', t + 1.1, 6.69, side * 1.29, 2.2, 0.052, 0.064)
      }
      if (i % 2 === 0) {
        bridge('steel', t + 1.1, 6.71, 1.59, 0.85, 0.128, 0.15)
        bridge('sill', t + 1.1, 6.94, 1.75, 0.84, 0.18, 0.1)
      }
    }
  }
  return {
    id: 'structure',
    revision: film ? 2 : 1,
    meshes,
    surfaces,
    instances,
    textures: [],
    environment: {},
    lights: [],
  }
}

export const structureShader = `
  fn scan_surface(p:vec3f, eye:vec3f, normal:vec3f, uv:vec2f, tint:vec3f, extra:vec4f, layer:i32)->vec4f{
    let local=p-vec3f(0.0,72.0,-60.0);
    let ray=normalize(p-eye);
    let d=length(p-eye);
    let kind=extra.x;
    let arc=length(local*vec3f(1.0,0.66,1.0));
    let measure=arc/108.0;
    let pulse=scan_field(measure);
    let ice=vec3f(0.66,0.97,1.0);
    let steep=clamp(ray.y,0.0,1.0);
    let inner=exp(-25.0*pow(abs(ray.x+0.12-0.12*pow(steep,5.0)),2.0));
    let air=vec3f(0.384,0.408,0.418)+vec3f(0.445,0.451,0.457)*steep*steep;
    let mist=1.0-exp(-d*(0.00108+0.00046*steep+0.00065*inner));
    let film=vec2f(select(p.x,p.z,abs(normal.x)>0.65),p.y);
    let beam=0.003+noise2(vec2f((ray.x-0.22*ray.y)*19.0,ray.y*2.1))*0.079;
    let pockets=inner*(0.09+0.23*noise2(ray.xy*3.4)+0.08*noise2(vec2f(ray.x*76.0,ray.y*3.0)));
    let haze=(mist+min(d/136.0,1.0)*(beam+pockets))*(0.83+0.17*steep);
    let fog=clamp(haze,0.0,1.0);
    let finish=vec3f(0.95,0.96,0.976);
    var rgb=tint;
    if(kind<3.5){
      let n=abs(normal);
      let planar=select(film,p.xz,n.y>0.58);
      let panel=planar/vec2f(5.8,14.0);
      let joint=abs(fract(panel+0.5)-0.5);
      let id=floor(panel);
      let depth=noise2(planar*vec2f(0.29,0.089));
      let streak=noise2(planar*vec2f(3.7,0.19))*0.64+noise2(planar*vec2f(17.0,0.73))*0.36;
      let rough=noise2(planar*6.0)+noise2(planar*21.0)*0.65-0.825;
      let grain=hash21(floor(planar*65.0))-0.5;
      let mark=smoothstep(0.0016,0.0075,min(joint.x,joint.y));
      let rivet=length((abs(fract(panel)-0.5)-0.46)*vec2f(1.0,2.1));
      let seam=0.46+0.54*mark;
      let pitch=select(vec2f(1190.0,24.0),vec2f(1930.0,8.0),extra.y>0.5);
      let grate=abs(fract(uv*pitch)-0.5);
      if(kind>2.5 && max(grate.x,grate.y)<select(0.337,0.45,extra.y>0.5)){return vec4f(0.0,0.0,0.0,-1.0);}
      let top=max(0.0,normal.y);
      let lit=0.18+0.27*n.x+0.27*steep+top*0.84+0.32*max(0.0,-normal.x);
      let coat=0.03+0.64*depth+0.38*streak+0.27*hash21(id)+rough*0.51+grain*0.33;
      let shine=pow(max(0.0,streak),4.0)*max(0.0,steep-0.29)*0.74;
      let damp=0.43*shine+0.085*pow(1.0-abs(dot(ray,normal)),3.0);
      rgb=(tint*coat*lit+vec3f(damp))*(seam-0.32*(1.0-smoothstep(0.006,0.01,rivet)));
      if(kind>1.5){
        let reflected=reflect(ray,normal);
        let strip=exp(-abs(reflected.x+0.05)*24.0);
        rgb=tint*(0.41+lit*0.55+0.14*rough+0.31*grain)+vec3f(strip*max(0.0,reflected.y)*0.57);
      }
      let iso=1.0-smoothstep(0.01,0.036,abs(fract(arc*0.256*u.density)-0.5));
      let lattice=(1.0-mark)*smoothstep(0.74,0.95,hash21(id+0.36));
      let wet=0.21*max(0.0,streak-0.49)*smoothstep(0.55,0.89,steep)*smoothstep(0.43,0.66,depth);
      rgb+=vec3f(wet);
      rgb=mix(rgb,air,fog)+ice*(pulse.x*1.16+pulse.z*0.29+pulse.y*(0.065*iso+0.31*lattice));
    }else if(kind<4.5){
      rgb=mix(rgb,air,fog*0.8);
    }else if(kind<5.5){
      let vein=noise2(uv*vec2f(19.6,1.5));
      let light=max(0.0,dot(normal,normalize(vec3f(-0.55,0.73,-0.4))));
      rgb=vec3f(0.051,0.06,0.067)+tint*(vein*0.48+0.12+light*1.07)+vec3f(1.0,0.65,0.27)*0.25*exp(-abs(uv.x)*2.9);
      rgb=mix(rgb,air,0.126);
    }else if(kind<6.5){
      rgb=tint*(0.7+1.9*exp(-length(local)*0.65));
    }else if(kind<9.5){
      if(u.gain<=0.001){return vec4f(0.0,0.0,0.0,-1.0);}
      let level=min(1.0,0.52*pulse.y+0.67*u.gain);
      let flash=sin(u.phase*6.283185+uv.x*5.0)*0.5+0.5;
      if(kind<7.5){
        let offset=uv.x*63.0*u.density-u.phase*10.0;
        let teeth=abs(fract(offset)-0.5);
        let tall=fract(offset*0.2)>0.8;
        let bar=1.0-smoothstep(0.065,0.133,teeth);
        let edge=smoothstep(0.351,0.49,abs(uv.y-0.5));
        let ruler=bar*step(select(0.64,0.31,tall),uv.y);
        let shade=0.58+0.16*flash+0.6*edge+0.67*ruler;
        rgb=tint*(select(shade,1.02,extra.y>0.5)*level+pulse.z*1.12);
      }else if(kind<8.5){
        let dash=fract(p.y*.179+hash21(floor(p.xz*9.0))+u.phase*4.0);
        let v=0.54+0.78*step(0.93,dash)+0.39*step(0.37,hash21(floor(p.xz*2.0)));
        rgb=air*fog+tint*(0.57*v*level+pulse.x*1.7+pulse.z*.87)+vec3f(0.48)*smoothstep(115.0,218.0,p.y)+vec3f(0.064)*(1.0-smoothstep(0.0,54.0,p.y));
      }else{
        rgb=tint*(1.11*level+pulse.z*1.5);
      }
    }else{
      rgb=finish*1.29;
    }
    return vec4f(rgb,0.0);
  }
`
