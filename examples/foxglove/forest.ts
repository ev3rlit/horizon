import * as T from 'three'
import { hash, noise } from '../../src/engine/field-noise'
import { smooth } from '../../src/engine/time'
import { plane, rotate } from '../../src/engine/modeling'
import { bake } from './geometry'
import { ball, branch, part, tip } from './models'
import { meadow, shrines } from './rules'

const circle = 2 * Math.PI
const wind = { value: 0 },
  fox = { value: new T.Vector2() }
const edge = (x: number, z: number) => Math.hypot(x / meadow.x, z / meadow.z)
function field(x: number, z: number) {
  const light = noise(x * 0.23, z * 0.23, 35) * 0.69 + noise(x * 0.59, z * 0.59, 67) * 0.31
  const patch = noise(x * 1.13, z * 1.13, 702)
  const trail = Math.min(
    Math.abs(z + 0.33 * x - 1.6 * Math.sin(x * 0.47 + 1) - 1.7),
    Math.abs(x + 1.6 * Math.sin(z * 0.4) - 17),
    Math.abs(x - 3 * Math.sin(z * 0.31) + 19),
  )
  const soil = (1 - smooth(0.13, 1.38, trail + patch * 0.78)) * (0.5 + 0.5 * noise(x, z, 32))
  const shade = smooth(0.83, 1.1, edge(x, z)) * 0.73 + 0.27 * smooth(0.73, 1, Math.hypot(x / 13, z / 9))
  return { light, patch, soil, shade }
}
const deep = new T.Color('#216449'),
  fresh = new T.Color('#95d940'),
  earth = new T.Color('#e7b875'),
  cool = new T.Color('#154541')
function turf(x: number, z: number) {
  const { light, patch, soil, shade } = field(x, z)
  return deep
    .clone()
    .lerp(fresh, smooth(0.05, 0.93, light + 0.13 * patch))
    .lerp(new T.Color('#d5ac34'), smooth(12, 31, -x) * 0.65)
    .lerp(new T.Color('#168e8a'), smooth(10, 29, x) * 0.7)
    .lerp(earth, soil)
    .lerp(cool, shade)
}
function ground(scene: T.Scene) {
  // One shared ground map. RGB = linear pigment. Alpha = blade density.
  const n = 640,
    data = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const x = (((i % n) + 0.5) / n - 0.5) * 120,
      z = ((Math.floor(i / n) + 0.5) / n - 0.5) * 100
    const c = turf(x, z),
      { soil, patch } = field(x, z)
    data.set(
      [255 * c.r, 255 * c.g, 255 * c.b, 255 * (0.48 + patch * 0.51) * Math.max(0, 1 - soil * 1.5)],
      4 * i,
    )
  }
  const atlas = new T.DataTexture(data, n, n)
  atlas.magFilter = atlas.minFilter = T.LinearFilter
  atlas.needsUpdate = true
  const floor = new T.Mesh(
    bake(rotate(-Math.PI / 2, 0, 0, plane(120, 100))),
    new T.MeshLambertMaterial({ map: atlas }),
  )
  const uv = floor.geometry.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
  floor.receiveShadow = true
  scene.add(floor)
  const positions: number[] = [],
    rgb: number[] = [],
    normals: number[] = []
  // Reuse the same 8 m blade patch. The GPU samples the world field at each blade.
  for (let i = 0; i < 3400; i++) {
    const x = hash(i, 0, 873) * 8,
      z = hash(i, 1, 873) * 8
    const base = new T.Color().setScalar(0.58 + hash(i, 3, 314) * 0.26)
    const top = new T.Color(1.1 + hash(i, 3, 873) * 0.55, 1.16 + hash(i, 3, 873) * 0.28, 0.94)
    const height = 0.16 + hash(i, 4, 873) * 0.41
    for (let b = 0; b < 4; b++) {
      const a = hash(i, b, 113) * circle,
        dx = Math.cos(a),
        dz = Math.sin(a)
      const w = 0.022 + 0.039 * hash(i, b, 738)
      const h = height * (0.64 + 0.63 * hash(i, b, 73)),
        u = x + dx * 0.09,
        v = z + dz * 0.09
      positions.push(
        u - dz * w,
        0,
        v + dx * w,
        u + dz * w,
        0,
        v - dx * w,
        u + dx * h * 0.5,
        h,
        v + dz * h * 0.5,
      )
      rgb.push(base.r, base.g, base.b, base.r, base.g, base.b, top.r, top.g, top.b)
      for (let j = 0; j < 3; j++) normals.push(0, 1, 0)
    }
  }
  const blades = new T.BufferGeometry()
  for (const [name, array] of Object.entries({ position: positions, color: rgb, normal: normals }))
    blades.setAttribute(name, new T.Float32BufferAttribute(array, 3))
  const leaf = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
  leaf.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { wind, fox, atlas: { value: atlas } })
    shader.vertexShader =
      'uniform sampler2D atlas; uniform float wind; uniform vec2 fox;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
   vec3 transformed = position;
   vec2 world = position.xz+modelMatrix[3].xz;
   vec4 sampleField = texture2D(atlas,world/vec2(120.,100.)+0.5);
   vColor.rgb*=sampleField.rgb;
   transformed.y*=sampleField.a*sampleField.a;
   float blade = transformed.y;
   vec2 delta = world-fox;
   float sway = sin(world.x*1.65+world.y*0.66-wind*2.3)+0.55*sin(world.x*3.2-wind*4.3);
   transformed.x += blade*0.57*sway;
   float push = 1.0-smoothstep(0.16,0.93,length(delta));
   transformed.xz+=delta*push*blade*3.3;
   transformed.y*=1.0-0.82*push;`,
      )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal *= faceDirection;',
    )
  }
  for (let i = -7; i < 7; i++)
    for (let j = -6; j < 6; j++) {
      const grass = new T.Mesh(blades, leaf)
      grass.position.set(i * 8, 0, j * 8)
      grass.receiveShadow = true
      scene.add(grass)
    }
}
function tree(seed: number, pine: boolean) {
  const pieces = [branch('#644134', [0, 0, 0], [0, 3.8, 0], 0.49)]
  for (let i = 0; i < 7; i++) {
    const a = (i * circle) / 7,
      x = Math.cos(a),
      z = Math.sin(a)
    pieces.push(branch('#79513a', [0, 0.64, 0], [x * 1.08, 0.02, z * 1.08], 0.24))
    pieces.push(branch('#604133', [0, 1.35 + i * 0.16, 0], [x * 1.23, 3.1 + i * 0.15, z * 1.23], 0.16))
  }
  if (pine) {
    for (let j = 0; j < 4; j++) {
      const w = 1.95 - j * 0.33,
        y = 2.14 + j * 1.05
      pieces.push(
        tip(['#125441', '#146947', '#20804d', '#409a4c'][j], [0, y, 0], [w, 2.72, w], [0, j, 0]),
      )
      for (let i = 0; i < 8; i++) {
        const a = (i * circle) / 8 + j
        pieces.push(
          tip(
            ['#246545', '#257848', '#439540', '#61ab43'][j],
            [Math.cos(a) * w * 0.53, y - 0.29, Math.sin(a) * w * 0.53],
            [w * 0.47, 1.72, w * 0.45],
            [Math.sin(a) * -0.36, 0, Math.cos(a) * 0.36],
          ),
        )
      }
    }
  } else {
    const palettes = [
      ['#1c6040', '#368539', '#6eb52d', '#98ce46'],
      ['#135b4b', '#217948', '#4a9b35', '#73b73d'],
      ['#20643c', '#519433', '#8ebe32', '#c2d943'],
    ]
    const palette =
      seed === 4
        ? ['#923d20', '#c66b1b', '#ec9e29', '#ffce4b']
        : seed === 5
          ? ['#104c46', '#14634d', '#208267', '#52bba2']
          : palettes[seed % 3]
    for (let i = 0; i < 18; i++) {
      const a = i * 2.4,
        y = 3.05 + i * 0.132,
        r = 1.32 * (1 - (i / 18) ** 3),
        x = Math.cos(a) * r,
        z = Math.sin(a) * r
      const w = 0.77 + hash(seed, i, 987) * 0.72
      pieces.push(ball(palette[Math.floor(i / 6)], [x, y, z], [w, w * 0.81, w], [0, a, 0]))
      for (let k = 0; k < 5; k++) {
        const b = a + k * 1.256
        pieces.push(
          part(
            'stone',
            palette[Math.floor(i / 6) + 1],
            [x + w * 0.65 * Math.cos(b), y + w * 0.45, z + w * 0.65 * Math.sin(b)],
            [0.39, 0.32, 0.45],
            [0, b, 0.3],
          ),
        )
      }
    }
  }
  return pieces
}
const fern = Array.from({ length: 12 }, (_, i) => {
  const a = i * 2.4,
    r = 0.21 + i * 0.025
  return part(
    'gem',
    ['#348037', '#6bb836', '#a9d741'][i % 3],
    [Math.cos(a) * r, 0.23, Math.sin(a) * r],
    [0.13, 0.52, 0.084],
    [0, -a, 0.68 + i * 0.053],
  )
})
const shroom = [
  branch('#fff1c5', [0, 0, 0], [0, 0.36, 0], 0.089),
  ball('#ee3c21', [0, 0.39, 0], [0.285, 0.189, 0.28]),
  ball('#fff2c9', [0.08, 0.56, 0], [0.056, 0.03, 0.06]),
  ball('#fff2c9', [-0.103, 0.52, 0.118], [0.049, 0.044, 0.05]),
]
const shrine = [
  part('box', '#465960', [0, 0.16, 0], [1.42, 0.32, 1.24]),
  part('box', '#738388', [0, 0.41, 0], [1.13, 0.23, 1]),
  part('stem', '#51636c', [0, 1.36, 0], [0.61, 1.8, 0.59]),
  part('box', '#76948c', [0, 2.2, 0], [1.1, 0.24, 1.05]),
  part('box', '#3b524b', [0, 2.36, 0], [0.79, 0.13, 0.83]),
  ball('#79a735', [-0.36, 2.39, -0.13], [0.48, 0.18, 0.47]),
  part('gem', '#203e48', [0, 1.44, 0.51], [0.32, 0.56, 0.08]),
  part('gem', '#44fff4', [0, 1.44, 0.566], [0.2, 0.4, 0.062]),
  part('gem', '#43f6ea', [0, 3.02, 0], [0.288, 0.49, 0.29]),
]
type Placement = [number, number, number, number]
export function forest(scene: T.Scene) {
  ground(scene)
  const mat = new T.MeshLambertMaterial({ vertexColors: true })
  const visible: ((x: number, z: number) => void)[] = []
  function scatter(
    parts: Parameters<typeof bake>[0],
    places: Placement[],
    shadow = true,
    canopy = false,
  ) {
    const mesh = new T.InstancedMesh(bake(parts), mat, places.length)
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    const o = new T.Object3D()
    visible.push((cx, cz) => {
      mesh.count = 0
      for (const [x, z, size, a] of places) {
        if (Math.abs(x - cx) > 23 || Math.abs(z - cz) > 20) continue
        // Sink foreground trees as the hero passes behind them.
        const reveal = canopy ? smooth(3, 6.5, Math.hypot(x - cx, z - cz - 2)) : 1
        o.position.set(x, (reveal - 1) * size * 7.2, z)
        o.rotation.y = a
        o.scale.setScalar(size)
        o.updateMatrix()
        mesh.setMatrixAt(mesh.count++, o.matrix)
      }
      mesh.instanceMatrix.needsUpdate = true
    })
    scene.add(mesh)
  }
  const trees: Placement[][] = [[], [], [], [], [], []]
  function plant(x: number, z: number, size: number, a: number, kind: number) {
    if (shrines.some((w) => Math.hypot(x - w.x, z - w.z - 2) < 3.2)) return
    trees[x < -16 ? 4 : x > 16 ? 5 : z < -15 ? 3 : kind].push([x, z, size, a])
  }
  for (let layer = 0; layer < 3; layer++) {
    const n = layer ? 80 : 27
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.4 * layer + hash(i, layer, 7) * 0.45) * circle) / n
      if (!layer && i % 7 === 0) continue
      const r = Math.max(0, layer - 1) * 3.25 + hash(i, layer, 821) * 1.8
      const x = Math.cos(a) * ((layer ? meadow.x + 1 : 14.05) + r)
      const z = Math.sin(a) * ((layer ? meadow.z + 1 : 10.1) + r) + (Math.sin(a) > 0 ? 3.15 : 0)
      plant(x, z, 0.67 + hash(i, layer, 833) * 0.56, a, Math.floor(hash(i, layer, 99) * 4))
    }
  }
  for (let i = 0; i < 100; i++) {
    const x = hash(i, 4, 30) * 76 - 38,
      z = hash(i, 3, 42) * 56 - 28
    if (edge(x, z) > 0.96 || Math.hypot(x / 18, z / 15) < 1) continue
    plant(x, z, 0.66 + hash(i, 4, 87) * 0.43, i, i % 4)
  }
  trees.forEach((list, i) => scatter(tree(i, i === 3), list, true, true))
  const rocks: Placement[] = [],
    leaves: Placement[] = [],
    caps: Placement[] = []
  for (let i = 0; i < 1200; i++) {
    const a = hash(i, 0, 6) * circle,
      r = hash(i, 1, 6) * 3.9
    const x = i < 216 ? Math.cos(a) * (12.95 + r) : hash(i, 1, 717) * 88 - 44,
      z = i < 216 ? Math.sin(a) * (9.3 + r) : hash(i, 4, 627) * 66 - 33
    if (i >= 216 && Math.hypot(x / 14, z / 11) < 1) continue
    const size = hash(i, 2, 6)
    if (i % 4 === 0) rocks.push([x, z, 0.35 + size * (edge(x, z) > 0.98 ? 1.16 : 0.57), a])
    else if (i % 4 === 1) caps.push([x, z, 0.48 + size * 0.91, a])
    else leaves.push([x, z, 0.67 + size, a])
  }
  for (let i = 0; i < 640; i++) {
    const x = hash(i, 1, 376) * 80 - 40,
      z = hash(i, 2, 376) * 58 - 29
    rocks.push([x, z, 0.055 + hash(i, 4, 33) * 0.14, i])
    if (edge(x, z) > 0.68) leaves.push([x + 0.2, z, 0.5, i])
  }
  scatter(
    [
      part('stone', '#748581', [0, 0.19, 0], [0.94, 0.65, 0.74], [0, 0, 0.22]),
      part('stone', '#a2a993', [0.63, 0, 0.31], [0.46, 0.42, 0.52]),
      part('lump', '#71972f', [-0.17, 0.62, -0.09], [0.56, 0.19, 0.48]),
    ],
    rocks,
  )
  scatter(fern, leaves)
  scatter(shroom, caps)
  scatter(
    shrine,
    shrines.map(({ x, z }) => [x, z, 0.87, -Math.sign(x) * 0.45]),
  )
  for (const [j, color] of ['#fffbdf', '#ffbe15', '#cfa0ff'].entries()) {
    const places: Placement[] = []
    for (let i = 0; i < 308; i++) {
      const x = hash(i, j, 793) * 86 - 43,
        z = hash(i, j, 940) * 64 - 32
      if (Math.hypot(x, z) < 2 || field(x, z).soil > 0.37) continue
      for (let k = 0; k < 4; k++)
        places.push([
          x + hash(i, k, 292) * 1.25,
          z + hash(i, k, 316) * 0.94,
          0.46 + hash(i, k, 81) * 0.8,
          i,
        ])
    }
    const petals = Array.from({ length: 5 }, (_, i) => {
      const a = (i * circle) / 5
      return part(
        'stone',
        color,
        [Math.cos(a) * 0.069, 0.29, Math.sin(a) * 0.069],
        [0.064, 0.044, 0.056],
      )
    })
    scatter(
      [
        branch('#5a9833', [0, 0, 0], [0, 0.29, 0], 0.018),
        ...petals,
        part('stone', '#ffa012', [0, 0.325, 0], [0.05, 0.04, 0.05]),
      ],
      places,
      false,
    )
  }
  let lastX = Infinity,
    lastZ = Infinity
  return (t: number, p: Pick<T.Vector3, 'x' | 'z'>) => {
    wind.value = t
    fox.value.set(p.x, p.z)
    if (Math.hypot(lastX - p.x, lastZ - p.z) > 0.035) {
      lastX = p.x
      lastZ = p.z
      visible.forEach((update) => update(p.x, p.z))
    }
  }
}
