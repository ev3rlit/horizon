import * as T from 'three'
import { Facets } from '../geometry'
import { brass, iron, log, mesh, oak, timber } from './models'
import { colors, X, Z, sites, type Person } from './settlement'
const leather = '#4f3028',
  white = '#ffe5b2',
  skin = ['#edb47a', '#c3865c', '#aa6345', '#edb788']
function tool(job: number) {
  const f = new Facets()
  if (job === 3 || job === 4) {
    f.tube('#a96228', [0, -0.17, 0.29], 0.22, 0.16, 0.27, 8)
    f.tube('#e8a54d', [0, -0.046, 0.29], 0.23, 0.23, 0.05, 8)
  } else {
    f.tube(oak, [0, 0.23, 0.17], 0.035, 0.047, 0.78, 7)
    f.box(iron, [0, 0.55, 0.17], [0.18, 0.2, 0.15])
    if (job === 1) {
      f.box('#abbac5', [0, 0.53, 0.33], [0.12, 0.25, 0.24], [0.18, 0, 0])
      f.box('#edf8e7', [0, 0.52, 0.47], [0.085, 0.33, 0.055], [0.18, 0, 0])
    } else if (job === 2) {
      for (const s of [-1, 1])
        f.rod('#95a9b1', [0, 0.59, 0.17], [0, 0.44, 0.17 + s * 0.41], 0.084, 0.014)
    } else {
      f.box('#87939b', [0, 0.56, 0.17], [0.24, 0.24, 0.47])
      f.box('#c4cdd0', [0, 0.56, 0.4], [0.27, 0.27, 0.06])
    }
  }
  return mesh(f)
}
function load(material: number) {
  const f = new Facets()
  if (material === 1) log(f, 0, 0, 0, 1.38, 0.165)
  else if (material === 2)
    for (let i = 0; i < 2; i++) f.box('#99969a', [0, i * 0.14, 0], [0.65, 0.142, 0.34])
  else {
    f.tube(oak, [0, 0, 0], 0.29, 0.21, 0.33, 9)
    for (let i = 0; i < 5; i++)
      f.gem(
        i % 2 ? '#ff383d' : '#9b2136',
        [Math.sin(i * 1.3) * 0.14, 0.2, Math.cos(i * 1.3) * 0.14],
        [0.11, 0.11, 0.11],
      )
  }
  return mesh(f)
}
export function citizen(i: number) {
  const tint = colors[i],
    face = skin[i % 4]
  const root = new T.Group(),
    torso = new T.Group()
  const f = new Facets()
  f.tube(tint, [0, 0.68, 0], 0.206, 0.31, 0.41, 8)
  f.tube(tint, [0, 0.99, 0], 0.294, 0.2, 0.39, 9)
  f.tube(white, [0, 0.52, 0], 0.302, 0.32, 0.062, 8)
  f.tube(leather, [0, 0.79, 0], 0.262, 0.258, 0.115, 9)
  f.box(brass, [0, 0.8, 0.25], [0.14, 0.094, 0.044])
  f.box(timber, [0.265, 0.75, 0.06], [0.137, 0.172, 0.217])
  f.box(leather, [0, 0.98, -0.244], [0.47, 0.435, 0.21], [-0.12, 0, 0])
  f.tube('#e5b672', [0, 1.19, -0.29], 0.107, 0.11, 0.6, 8, [0, 0, Math.PI / 2])
  for (const s of [-1, 1]) {
    f.tube(leather, [s * 0.19, 1.19, -0.29], 0.114, 0.116, 0.059, 8, [0, 0, Math.PI / 2])
    f.rod(timber, [s * 0.169, 1.16, 0.191], [s * 0.119, 0.827, 0.205], 0.033)
  }
  f.tube(white, [0, 1.19, 0], 0.249, 0.297, 0.135, 9)
  f.gem(tint, [0, 1.504, -0.042], [0.402, 0.435, 0.399], 1)
  f.gem(face, [0, 1.47, 0.166], [0.318, 0.328, 0.277], 1)
  for (const s of [-1, 1]) {
    f.gem('#35232a', [s * 0.133, 1.5, 0.411], [0.033, 0.052, 0.021], 1)
    f.box('#5e3625', [s * 0.13, 1.59, 0.397], [0.103, 0.028, 0.035])
    f.gem(face, [s * 0.315, 1.48, 0.138], [0.115, 0.082, 0.054])
  }
  f.gem('#ca8059', [0, 1.41, 0.436], [0.055, 0.063, 0.052])
  if (i % 2 === 0) f.gem(i === 4 ? '#efe0c0' : '#814528', [0, 1.29, 0.312], [0.238, 0.175, 0.121], 1)
  f.tube(tint, [0, 1.74, 0.042], 0.293, 0.423, 0.16, 10)
  f.tube(i % 2 ? white : brass, [0, 1.69, 0.042], 0.428, 0.439, 0.047, 10)
  if (i % 2) f.rod(tint, [0, 1.8, 0], [0.15, 2.02, -0.23], 0.28, 0.025)
  else f.rod('#f7d47b', [0.25, 1.73, 0], [0.51, 2.05, -0.19], 0.081, 0.015)
  torso.add(mesh(f))
  root.add(torso)
  const legs: T.Group[] = [],
    arms: T.Group[] = []
  for (const s of [-1, 1]) {
    const leg = new T.Group(),
      arm = new T.Group()
    leg.position.set(0.13 * s, 0.552, 0)
    arm.position.set(0.284 * s, 1.1, 0)
    const a = new Facets()
    a.tube('#504049', [0, -0.189, 0], 0.105, 0.092, 0.39, 7)
    a.tube(leather, [0, -0.368, 0], 0.131, 0.098, 0.22, 8)
    a.box(leather, [0, -0.479, 0.043], [0.216, 0.143, 0.32])
    leg.add(mesh(a))
    const b = new Facets()
    b.gem(tint, [0, -0.062, 0], [0.146, 0.19, 0.165], 1)
    b.tube(white, [0, -0.228, 0.019], 0.105, 0.084, 0.224, 8, [-0.17, 0, 0])
    b.tube(timber, [0, -0.34, 0.052], 0.1, 0.104, 0.115, 8)
    b.gem(face, [0, -0.432, 0.085], [0.104, 0.108, 0.11], 1)
    arm.add(mesh(b))
    legs.push(leg)
    arms.push(arm)
    root.add(leg)
    torso.add(arm)
  }
  const grip = new T.Group()
  arms[1].add(grip)
  grip.position.set(0, -0.44, 0)
  const tools = Array.from({ length: 6 }, (_, k) => tool(k + 1))
  tools.forEach((obj) => grip.add(obj))
  const cargo = [load(1), load(2), load(3)]
  cargo.forEach((obj) => {
    obj.position.set(0, 1.067, 0.53)
    torso.add(obj)
  })
  const ring = new T.Mesh(
    new T.RingGeometry(0.69, 0.79, 40),
    new T.MeshBasicMaterial({ color: '#ffec77', side: T.DoubleSide }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.145
  root.add(ring)
  function draw(p: Person, tick: number, active: boolean) {
    const t = Math.max(0, Math.min(1, (tick - p.from) / Math.max(1, p.until - p.from)))
    const walk = p.next !== p.at
    const dx = X(p.next) - X(p.at),
      dz = Z(p.next) - Z(p.at)
    const clock = tick * 0.25
    const stride = Math.sin(t * Math.PI * 3)
    const swing = Math.sin((tick - p.from) * 1.64 - 0.6)
    const walking = walk ? Math.abs(stride) * 0.098 : 0
    root.position.set(
      2 * (X(p.at) + dx * t) + ((i % 3) - 1) * 0.19,
      0.032,
      2 * (Z(p.at) + dz * t) + (i % 2 ? 0.11 : -0.11),
    )
    if (Math.abs(root.position.x + 4) < 2.47 && Math.abs(root.position.z) < 0.95) root.position.y = 0.125
    const lot = sites.find((item) => item.door === p.target)?.lot
    root.rotation.y = walk
      ? Math.atan2(dx, dz)
      : p.job === 5 && lot !== undefined
        ? Math.atan2(X(lot) - X(p.at), Z(lot) - Z(p.at))
        : p.job === 1
          ? -2.18
          : p.job === 2
            ? Math.PI
            : p.job === 3
              ? 0.16
              : 0.6 * Math.sin(i)
    const carrying = p.cargo > 0 && !p.work
    const working = p.work > 0 && p.job !== 4
    const bend = working ? 0.29 + 0.18 * swing : carrying ? -0.07 : 0
    torso.position.set(
      0,
      walking + Math.sin(clock * 3 + i) * 0.016 + 0.92 * (1 - Math.cos(bend)),
      -0.86 * Math.sin(bend),
    )
    torso.rotation.x = bend
    legs[0].rotation.x = walk ? stride * 0.66 : 0
    legs[1].rotation.x = -legs[0].rotation.x
    arms[0].rotation.x = carrying ? -1.48 : working ? -0.62 : walk ? -stride * 0.45 : 0
    arms[1].rotation.x = carrying ? -1.48 : working ? -1.46 + swing * 1.06 : walk ? stride * 0.45 : 0
    grip.rotation.x = working ? 0.9 : 0
    tools.forEach((obj, k) => (obj.visible = !carrying && p.job === k + 1 && p.job !== 4))
    cargo.forEach((obj, k) => (obj.visible = carrying && p.cargo === k + 1))
    ring.visible = active
  }
  return { root, draw }
}
