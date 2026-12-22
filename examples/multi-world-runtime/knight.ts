import * as T from 'three'
import { Facets, smooth, tau, type Point } from './geometry.js'

const plate = '#bbd2dc',
  shadow = '#49627b',
  steel = '#7495af',
  rim = '#ffe093',
  bronze = '#c1833a',
  gold = '#ffc458',
  inner = '#172837',
  leather = '#583e3c',
  dark = '#1a2432',
  ice = '#a9ffff',
  cloth = '#10788a'
const pi = Math.PI
const turn: Point = [pi / 2, 0, 0]

function helm(style: number) {
  const f = new Facets()
  f.gem(inner, [0, 0.04, 0], [0.284, 0.33, 0.269], 1)
  f.tube(
    style === 2 ? '#fff6dd' : plate,
    [0, 0.208, -0.002],
    0.18,
    0.316,
    0.23,
    12,
    undefined,
    [1, 1, 0.97],
  )
  f.gem(style === 2 ? rim : plate, [0, 0.28, 0], [0.23, 0.116, 0.223], 1)
  f.tube(bronze, [0, 0.1, 0], 0.323, 0.32, 0.047, 12)
  f.tube(gold, [0, 0.12, 0], 0.316, 0.325, 0.018, 12)
  f.tube(shadow, [0, -0.105, -0.01], 0.3, 0.227, 0.2, 12, undefined, [1, 1, 1.07])
  f.tube(steel, [0, -0.205, 0], 0.234, 0.219, 0.04, 12)
  for (const side of [-1, 1]) {
    const p = (x: number, y: number, z: number): Point => [x * side, y, z]
    f.box(ice, p(0.139, 0.042, 0.242), [0.139, 0.018, 0.045], [0, side * 0.38, -side * 0.12], 0.007)
    f.box(inner, p(0.128, 0.02, 0.25), [0.197, 0.026, 0.05], [0, side * 0.38, -side * 0.08])
    f.box(steel, p(0.257, 0.027, 0.003), [0.074, 0.292, 0.206], [0, 0, -side * 0.08], 0.026)
    f.tube(bronze, p(0.291, 0.065, -0.02), 0.09, 0.091, 0.048, 10, [0, 0, pi / 2])
    f.tube(gold, p(0.32, 0.065, -0.02), 0.053, 0.06, 0.016, 8, [0, 0, pi / 2])
    f.box(plate, p(0.13, -0.082, 0.254), [0.226, 0.167, 0.06], [0.05, side * 0.46, side * 0.13], 0.009)
    for (let i = 0; i < 3; i++)
      f.box(
        inner,
        p(0.082 + i * 0.041, -0.088, 0.312 - i * 0.019),
        [0.017, 0.074, 0.014],
        [0, side * 0.46, -side * 0.11],
      )
    f.box(
      style === 1 ? gold : rim,
      p(0.132, 0.104, 0.268),
      [0.275, 0.047, 0.049],
      [0, side * 0.436, side * 0.19],
      0.012,
    )
    if (style === 2) {
      // Swept gilded wings.
      for (let i = 0; i < 4; i++) {
        const start = p(0.294, 0.02 + i * 0.028, 0)
        const end = p(0.39 + i * 0.053, 0.2 + i * 0.107, -0.137 - i * 0.019)
        f.rod(i === 3 ? gold : rim, start, end, 0.068, 0.005, 5)
      }
    } else if (style === 3) {
      f.rod(bronze, p(0.26, 0.145, 0), p(0.45, 0.32, -0.02), 0.114, 0.088, 7)
      f.rod(rim, p(0.45, 0.32, -0.02), p(0.46, 0.58, 0.04), 0.09, 0.008, 7)
      f.gem(gold, p(0.39, 0.274, 0), [0.093, 0.042, 0.092])
    }
  }
  f.plate(
    rim,
    [
      [-0.053, 0.126],
      [0, 0.201],
      [0.053, 0.126],
      [0.031, -0.062],
      [0, -0.137],
      [-0.032, -0.062],
    ],
    0.034,
    [0, 0, 0.292],
  )
  f.gem(style === 3 ? '#f45429' : '#4beeea', [0, 0.134, 0.337], [0.039, 0.061, 0.025])
  if (style === 1) {
    f.rod(gold, [0, 0.316, 0], [0, 0.438, 0], 0.064, 0.048)
    f.gem('#dc5839', [0, 0.477, -0.12], [0.088, 0.14, 0.231], 1, [0.36, 0, 0])
    f.gem('#ef7152', [0, 0.5, -0.255], [0.092, 0.129, 0.223], 0, [0.15, 0, 0])
    f.rod('#b73730', [0, 0.501, -0.313], [0, 0.218, -0.598], 0.113, 0.012, 7)
  }
  if (style === 2) f.tube(gold, [0, 0.37, 0], 0.026, 0.126, 0.205, 6)
  if (style === 3) {
    f.tube(inner, [0, 0.26, 0], 0.198, 0.276, 0.162, 8)
    f.gem('#ee633a', [0, 0.302, 0.215], [0.068, 0.121, 0.041])
  }
  return f.build()
}
function kite() {
  const f = new Facets()
  function layer(scale: number, tint: string, z: number) {
    f.plate(
      tint,
      [
        [0, 0.592],
        [0.425, 0.383],
        [0.361, -0.183],
        [0, -0.65],
        [-0.361, -0.183],
        [-0.425, 0.383],
      ].map(([x, y]): [number, number] => [x * scale, y * scale]),
      0.042,
      [0, 0, z],
    )
  }
  layer(1, bronze, 0)
  layer(0.961, rim, 0.04)
  layer(0.885, '#194861', 0.08)
  layer(0.78, cloth, 0.109)
  f.plate(
    gold,
    [
      [0, 0.44],
      [0.068, 0.102],
      [0.284, 0.21],
      [0.23, 0.04],
      [0.086, -0.04],
      [0, -0.415],
      [-0.086, -0.04],
      [-0.23, 0.04],
      [-0.284, 0.21],
      [-0.068, 0.102],
    ],
    0.018,
    [0, 0, 0.157],
  )
  f.gem(rim, [0, 0.063, 0.197], [0.097, 0.128, 0.036])
  for (const x of [-1, 1])
    for (const y of [-0.093, 0.35])
      f.tube(gold, [x * (y > 0 ? 0.329 : 0.279), y, 0.14], 0.028, 0.028, 0.048, 8, turn)
  return f.build()
}

/** Geometries are immutable after construction and shared by every actor. */
export function forge() {
  const chest = new Facets()
    .tube(shadow, [0, 0.105, 0], 0.338, 0.234, 0.395, 9, undefined, [1, 0.98, 0.71])
    .gem(plate, [0, 0.269, 0], [0.416, 0.287, 0.271], 1)
    .tube(bronze, [0, 0.413, 0], 0.256, 0.367, 0.112, 10, undefined, [1, 1, 0.82])
    .tube(rim, [0, 0.455, 0], 0.27, 0.318, 0.06, 10, undefined, [1, 1, 0.8])
    .tube(leather, [0, -0.064, 0], 0.29, 0.302, 0.111, 10, undefined, [1, 1, 0.804])
    .box(gold, [0, -0.056, 0.232], [0.143, 0.122, 0.052], undefined, 0.015)
    .box(inner, [0, -0.056, 0.263], [0.082, 0.064, 0.018])
  for (const i of [-1, 1]) {
    chest.rod(gold, [0, 0.195, 0.255], [i * 0.254, 0.37, 0.159], 0.023, 0.033, 5)
    chest.rod(steel, [0, 0.04, 0.191], [i * 0.264, 0.18, 0.16], 0.032, 0.046, 5)
    chest.box(steel, [i * 0.263, -0.186, 0], [0.183, 0.25, 0.364], [0, 0, i * 0.253], 0.043)
  }
  chest.gem(bronze, [0, 0.25, 0.267], [0.085, 0.143, 0.033])
  chest.gem(ice, [0, 0.259, 0.296], [0.042, 0.076, 0.018])
  const sword = new Facets()
    .rod(leather, [0, -0.21, 0], [0, 0.18, 0], 0.038)
    .gem(gold, [0, -0.212, 0], [0.075, 0.079, 0.071])
    .rod(rim, [-0.203, 0.147, 0], [0.203, 0.147, 0], 0.045)
    .gem(gold, [0, 0.197, 0], [0.097, 0.104, 0.071])
    .plate(
      '#f3fcff',
      [
        [-0.075, 0.2],
        [0.075, 0.2],
        [0.058, 1.073],
        [0, 1.321],
        [-0.058, 1.073],
      ],
      0.04,
      [0, 0, -0.02],
    )
    .plate(
      steel,
      [
        [0, 0.2],
        [0.075, 0.2],
        [0.058, 1.073],
        [0, 1.321],
      ],
      0.045,
      [0, 0, -0.021],
    )
    .rod(ice, [0, 0.26, 0.03], [0, 1.148, 0.03], 0.01, 0.004, 5)
  const thigh = new Facets()
    .tube(inner, [0, -0.22, 0], 0.135, 0.113, 0.44, 8)
    .tube(steel, [0, -0.131, 0], 0.168, 0.144, 0.166, 8)
    .tube(rim, [0, -0.208, 0], 0.148, 0.147, 0.033, 8)
  const shin = new Facets()
    .tube(steel, [0, -0.206, 0], 0.144, 0.096, 0.407, 8)
    .tube(bronze, [0, -0.335, 0], 0.117, 0.119, 0.052, 8)
    .gem(plate, [0, -0.005, 0.079], [0.155, 0.168, 0.12])
    .rod(plate, [0, -0.101, 0.105], [0, -0.34, 0.103], 0.052, 0.022, 6)
  const boot = new Facets()
    .box(dark, [0, -0.066, 0.049], [0.252, 0.149, 0.409], undefined, 0.044)
    .box(steel, [0, -0.019, 0.109], [0.258, 0.124, 0.305], [0.096, 0, 0], 0.052)
  const upper = new Facets()
    .tube(inner, [0, -0.174, 0], 0.118, 0.101, 0.35, 9)
    .gem(steel, [0, 0, 0], [0.234, 0.198, 0.233], 1)
    .tube(rim, [0, -0.064, 0], 0.226, 0.234, 0.066, 10)
    .tube(plate, [0, 0.023, 0], 0.145, 0.23, 0.152, 10)
    .tube(bronze, [0, -0.167, 0], 0.163, 0.144, 0.041, 9)
  const lower = new Facets()
    .tube(steel, [0, -0.146, 0], 0.113, 0.099, 0.305, 8)
    .tube(plate, [0, -0.11, 0], 0.154, 0.122, 0.152, 8)
    .tube(gold, [0, -0.228, 0], 0.118, 0.113, 0.05, 8)
    .gem(leather, [0, -0.33, 0], [0.121, 0.147, 0.122], 1)
  const cape = new Facets()
    .plate(
      '#ffffff',
      [
        [-0.327, 0.4],
        [0.327, 0.4],
        [0.474, -0.672],
        [0.2, -0.841],
        [0.14, -0.724],
        [0, -0.77],
        [-0.418, -0.648],
      ],
      0.023,
      [0, 0, 0],
    )
    .build()
  return {
    chest: chest.build(),
    boot: boot.build(),
    thigh: thigh.build(),
    shin: shin.build(),
    upper: upper.build(),
    lower: lower.build(),
    sword: sword.build(),
    shield: kite(),
    cape,
    helm1: helm(1),
    helm2: helm(2),
    helm3: helm(3),
  }
}

type Kit = ReturnType<typeof forge>
const group = (parent: T.Object3D, at: Point) => {
  const item = new T.Group()
  item.position.set(...at)
  parent.add(item)
  return item
}

export function knight(parent: T.Object3D, kit: Kit, clothMap: T.Texture, enemy = false) {
  const metal = new T.MeshStandardMaterial({
    vertexColors: true,
    color: enemy ? '#8a575b' : '#ffffff',
    roughness: 0.47,
    metalness: 0.22,
    flatShading: true,
  })
  const fabric = new T.MeshStandardMaterial({
    map: clothMap,
    color: enemy ? '#bb2637' : '#09868e',
    roughness: 0.84,
    side: T.DoubleSide,
  })
  const root = group(parent, [0, 0, 0])
  const body = group(root, [0, 1.07, 0])
  function attach(parent: T.Object3D, part: keyof Kit, at: Point, mat = metal) {
    const p = new T.Mesh(kit[part], mat)
    p.position.set(...at)
    parent.add(p)
    return p
  }
  const torso = attach(body, 'chest', [0, 0.174, 0])
  const face = attach(torso, 'helm1', [0, 0.728, 0.025])
  const cape = attach(torso, 'cape', [0, 0.043, -0.31], fabric)
  const legs = [-1, 1].map((side) => {
    const thigh = attach(body, 'thigh', [side * 0.168, 0, 0])
    const shin = attach(thigh, 'shin', [0, -0.45, 0])
    const boot = attach(shin, 'boot', [0, -0.44, 0])
    return { side, thigh, shin, boot }
  })
  const arms = [-1, 1].map((side) => {
    const upper = attach(torso, 'upper', [side * 0.419, 0.301, 0])
    const lower = attach(upper, 'lower', [0, -0.335, 0])
    const hand = group(lower, [0, -0.332, 0])
    if (side > 0) attach(hand, 'shield', [0.02, 0, 0.069])
    else attach(hand, 'sword', [0, 0, 0])
    return { side, upper, lower, hand }
  })
  let style = 0
  function pose(time: number, helm: number, walk: boolean, strike = 0, guard = 0) {
    if (style !== helm) {
      style = helm
      face.geometry = helm === 2 ? kit.helm2 : helm === 3 ? kit.helm3 : kit.helm1
    }
    const phase = time * tau,
      breath = Math.sin(phase * 0.54)
    const swing = walk ? 0.25 : 0
    const drop =
      0.833 + (walk ? 0.032 * Math.cos(phase * 2) : 0.011 * breath - 0.079 * strike - 0.075 * guard)
    body.position.y = drop + 0.14
    torso.rotation.set(
      0.045 + 0.017 * breath + 0.271 * strike,
      0.09 * Math.sin(phase) * Number(walk) + 0.35 * strike,
      0.08 * guard,
    )
    face.rotation.set(-0.086 + 0.036 * breath - 0.13 * strike, 0.092 * Math.sin(phase * 0.29), 0)
    cape.rotation.x = 0.22 + 0.034 * Math.sin(phase * 2) + 0.18 * strike + (walk ? 0.1 : 0)
    for (const { side, thigh, shin, boot } of legs) {
      // Solve hip and knee against the supporting foot. Only the advancing
      // foot leaves the ground on the walk cycle.
      const z = walk ? swing * side * Math.cos(phase) : side * (0.14 + 0.095 * strike)
      const down = drop - (walk ? 0.142 * smooth(-side * Math.sin(phase)) : 0)
      const d = Math.min(0.8899, Math.hypot(z, down))
      thigh.rotation.x =
        -Math.atan2(z, down) - Math.acos((d * d + 0.45 ** 2 - 0.44 ** 2) / (2 * d * 0.45))
      shin.rotation.x = Math.acos((d * d - 0.45 ** 2 - 0.44 ** 2) / (2 * 0.45 * 0.44))
      boot.rotation.x = -shin.rotation.x - thigh.rotation.x
      boot.rotation.y = side * 0.12
    }
    for (const { side, upper, lower, hand } of arms) {
      const sword = side < 0
      upper.rotation.z = side * (0.17 + 0.052 * breath)
      upper.rotation.x =
        (sword ? -0.13 : -0.2) + side * swing * Math.cos(phase) - (sword ? strike * 1.13 : guard * 0.77)
      lower.rotation.x = (sword ? -0.63 : -0.78) + 0.07 * breath
      hand.rotation.order = 'ZXY'
      hand.rotation.x = -upper.rotation.x - lower.rotation.x + (sword ? 0.48 + strike * 1.07 : -0.07)
      hand.rotation.z = -upper.rotation.z + (sword ? 0.36 + 0.05 * breath : 0)
      hand.rotation.y = sword ? -0.45 : 0.5 - guard * 0.36
    }
  }
  return {
    root,
    pose,
    dispose() {
      parent.remove(root)
      metal.dispose()
      fabric.dispose()
    },
  }
}
