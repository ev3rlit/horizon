import * as T from 'three'
import type { QuestId, Travel } from '../campaign/types'
import { angles, questProgress, reported } from '../content/quests'
import { springs, type Spring } from '../content/springs'
import type { HabitatId } from '../habitats'
import { clearGroup, type Hamlet, type Layout } from './models'
import { completed, places } from './model'

type Turn = [number, number, number]
const timber = 0x70533e,
  beam = 0x46342b,
  plank = 0x997752,
  linen = 0xded2b7,
  metal = 0xc99c52,
  slate = 0x526162,
  red = 0x8f493b,
  green = 0x557669,
  teal = 0x3d6360

// Each motif is written in local metres. Flatten all its repeated shapes into
// one batch per primitive; leave moving joints (wheel axle, bell) independent.
export function kit(root: T.Group) {
  const shapes = {
    beam: new T.BoxGeometry(),
    knob: new T.SphereGeometry(0.5, 14, 10),
    cap: new T.CylinderGeometry(0.29, 0.5, 1, 12),
    log: new T.CylinderGeometry(0.5, 0.5, 1, 12),
    rim: new T.TorusGeometry(0.47, 0.03, 7, 28),
  }
  type Shape = keyof typeof shapes
  const next = new T.Object3D()
  const batches = new Map<Shape, { matrix: T.Matrix4; color: T.Color }[]>()
  const part =
    (shape: Shape) =>
    (
      tint: number,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotation: Turn = [0, 0, 0],
    ) => {
      next.position.set(x, y, z)
      next.scale.set(w, h, d)
      next.rotation.set(...rotation)
      next.updateMatrix()
      if (!batches.has(shape)) batches.set(shape, [])
      batches.get(shape)!.push({ matrix: next.matrix.clone(), color: new T.Color(tint) })
    }
  function bake() {
    const material = new T.MeshStandardMaterial({ roughness: 0.88 })
    for (const [key, items] of batches) {
      const mesh = new T.InstancedMesh(shapes[key], material, items.length)
      for (const [i, item] of items.entries()) {
        mesh.setMatrixAt(i, item.matrix)
        mesh.setColorAt(i, item.color)
      }
      mesh.castShadow = mesh.receiveShadow = true
      root.add(mesh)
    }
  }
  return {
    box: part('beam'),
    ball: part('knob'),
    cap: part('cap'),
    log: part('log'),
    rim: part('rim'),
    bake,
  }
}
type Kit = ReturnType<typeof kit>

function tracks(k: Kit, x: number, z: number, hue: number) {
  for (let i = 0; i < 4; i++)
    k.ball(hue, x - 0.52 + i * 0.28, 0.026, z + (i % 2) * 0.18, 0.16, 0.04, 0.11, [0, -0.25, 0])
}
function wagon(k: Kit, art: Layout, x: number, z: number) {
  k.box(timber, x, 0.36, z, 1.4, 0.13, 0.83)
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const y = 0.49 + i * 0.114
      k.box(i % 2 ? plank : timber, x, y, z + dir * 0.38, 1.35, 0.097, 0.05)
      k.box(i % 2 ? timber : plank, x + dir * 0.675, y, z, 0.05, 0.097, 0.77)
    }
    art.place('Wheel', x + dir * 0.48, z + 0.43, 0.29, 0, 0.29)
    k.box(timber, x + 1.03, 0.245, z + dir * 0.29, 0.91, 0.092, 0.093, [0, 0, -0.38])
  }
  art.plant('bale', x, z, 0.47, 0.35, 0.42)
}
function titleScene({ plant, meadow, fence }: Layout) {
  for (let i = 0; i < 5; i++) fence(-4 + i * 2.4, -3.72, 2.4)
  plant('barn', -2.38, -7.25, 1, 0.13)
  plant('tree_green', 3.8, -7.2, 1.54, 0.18)
  plant('bale', 3.72, -3.21, 0.93, 0.24)
  for (const [x, z] of [
    [-1, -1.5],
    [2.75, 0.97],
    [1.4, 2.9],
    [-0.4, 2.4],
    [-2, 1],
    [3.44, -1],
  ])
    meadow(x, z, 1.14)
}
function parade(k: Kit, { plant, meadow, fence, place }: Layout, t: Travel) {
  for (let i = 0; i < 7; i++) fence(-7.2 + i * 2.4, -5.9, 2.4)
  plant('barn', -4.4, -7.56, 0.94, 0.042)
  place('Cottage', 4.4, -7.42, 1.07, -0.09)
  place('Belfry', 0, -7.45, 1.31)
  for (const dir of [-1, 1]) {
    plant('tree_green', dir * 5.6, -6.45, 1.24, dir * 0.42)
    plant('bale', dir * 4.26, -4.46, 0.72, -0.29)
    for (let i = 0; i < 5; i++) meadow(dir * (4.54 + 0.34 * Math.cos(i * 2.23)), 0.78 - i * 1.2, 1.35)
  }
  if (completed(t, 6)) tent(k, 5.66, -3.16)
  if (completed(t, 1))
    for (let n = 0; n < 4; n++)
      k.box([green, red, linen, slate][n], -3.77 + n * 0.71, 0.57, -5.78, 0.57, 0.73, 0.07)
  if (completed(t, 3)) mural(k, 2.52, -5.78)
  if (completed(t, 2)) place('Chime', -3.38, -4.45, 0.97)
  if (completed(t, 5)) place('Arrow', 3.31, -4.65)
  if (completed(t, 0)) tracks(k, 0.7, 1.1, timber)
}
function mural(k: Kit, x: number, z: number) {
  k.box(linen, x, 0.52, z, 2.25, 0.53, 0.07)
  for (let i = 0; i < 4; i++) {
    const coat = [plank, slate, red, green][i],
      cx = x - 0.85 + i * 0.55
    k.ball(coat, cx, 0.51, z + 0.04, 0.24, 0.18, 0.04)
    k.ball(coat, cx + 0.11, 0.6, z + 0.04, 0.12, 0.12, 0.05)
    for (const d of [-1, 1]) k.box(coat, cx + 0.075 * d, 0.39, z + 0.04, 0.052, 0.09, 0.04)
  }
}
function tent(k: Kit, x: number, z: number) {
  for (const d of [-1, 1]) {
    k.log(timber, x + d * 0.95, 0.76, z, 0.09, 1.52, 0.09)
    k.box(red, x + d * 0.53, 1.79, z, 1.33, 0.08, 1.85, [0, 0, -d * 0.51])
    for (let i = 0; i < 5; i++)
      k.box(i % 2 ? linen : metal, x + d * 0.53, 1.83, z + i * 0.38 - 0.76, 1.33, 0.09, 0.13, [
        0,
        0,
        -d * 0.51,
      ])
  }
}
// Three patches share the same stone crescent. A second row of flowers
// opens after communion and leaves the approach on the near side clear.
function flowerBed({ plant }: Layout, { region, x, z }: Spring, opened: boolean) {
  const bloom = region === 'farm' ? 'daisy' : region === 'grassland' ? 'poppy' : 'cornflower'
  const accent = bloom === 'daisy' ? 'cornflower' : 'daisy'
  plant('rock_flat', x - 0.32, z - 0.44, 0.58, 0.8, -0.04)
  plant('rock', x + 0.34, z - 0.47, 0.48, -0.9, -0.05)
  plant('fern', x - 0.43, z - 0.32, 0.59, 1.37)
  plant('fern', x + 0.42, z - 0.29, 0.48, -0.88)
  plant(bloom, x, z - 0.15, 1.85, 0.12)
  for (let i = 0; i < 9; i++) {
    const angle = (i - 4) * 0.56
    const dx = Math.sin(angle)
    const dz = -Math.cos(angle)
    plant('pebble', x + dx * 0.79, z + dz * 0.71, 1.4 + (i % 3) * 0.32, angle)
    if (i % 2 === 0) plant(bloom, x + dx * 0.53, z + dz * 0.44, 1.15, angle)
    else if (opened) plant(accent, x + dx * 0.66, z + dz * 0.58, 1.48, -angle)
  }
}

const localQuest: Partial<Record<HabitatId, QuestId>> = {
  farm: 'Q01',
  riverside: 'Q04',
  desert: 'Q07',
  snowfield: 'Q09',
}

function landmarkState(t: Travel | undefined, region: HabitatId) {
  const id = localQuest[region]
  if (!id || !t) return { solved: false, after: false, values: [] }
  const state = questProgress(t, id)
  return {
    solved: state?.step === 'report' || reported(t, id),
    after: state?.step === 'after',
    values: state?.puzzle?.values ?? [],
  }
}
type LandmarkState = ReturnType<typeof landmarkState>

function farm(k: Kit, art: Layout, t: Travel, state: LandmarkState) {
  const { plant, place, meadow, fence } = art
  const hand = completed(t, 0),
    pressed = state.solved || state.after
  for (const sign of [-1, 1]) fence(0, sign * (hand ? 1.4 : 1), hand ? 1.2 : 2, Math.PI / 2)
  if (hand) tracks(k, 0, 0, timber)
  place('Chime', -7, 0.27, 1.1, -0.15)
  wagon(k, art, 3, 2.14)
  fence(-5, -1.9, 2)
  for (const x of [-6, -4]) fence(x, -2.6, 1.4, Math.PI / 2)
  const chime = place('Bell', -4.86, -1.69, 0.54, 0, 0.53)
  place('Belfry', -9, -4.16, 1.02, 0.11)
  place('Market', -6, 5.18, 1, -0.06)
  for (const x of [-5.6, -4.4]) place('Target', x, -4.92)
  place('Chime', -3, 1.31, 0.8)
  if (completed(t, 2)) k.ball(timber, -3, 0.57, 1.47, 0.17, 0.16, 0.16)
  plant('barn', 9.62, -1.46, 0.91)
  const paddle = place('Wheel', 8.44, 0.08, 1.01, -0.8, 1.03)
  if (!state.solved) k.box(red, 7.82, 1.6, 0.42, 0.083, 0.67, 0.07, [0, 0, -0.19])
  for (const p of places.farm) if (p.id.startsWith('dirt') || p.id === 'mud') tracks(k, p.x, p.z, timber)
  for (const d of [-1, 1]) fence(-2 + d * 2.29, 5.47, 2.4)
  place('Arrow', -3.12, 5.14)
  if (completed(t, 6)) tent(k, -1, -6.24)
  plant('tree_green', -11.9, -3.2, 1.23, -0.26)
  plant('tree_green', -3.44, -7.53, 1.36, 1.56)
  plant('tree_green', 6.18, -6.3, 1.2, -0.91)
  plant('bale', -6.94, -2.4, 0.75, 0.72)
  plant('bale', -4.66, 5.53, 0.65, -0.67)
  for (const [x, z] of [
    [-4.2, -1.4],
    [-7.2, -3.2],
    [-7.6, 0.27],
    [-8.2, -3.7],
    [-6.89, 4.7],
    [0.4, -1.6],
    [7.62, 0.35],
    [9.4, 0.04],
    [-0.68, 5.25],
  ])
    meadow(x, z)
  return (seconds: number) => {
    paddle.rotation.z = pressed ? 0 : seconds * 0.63
    chime.rotation.z = 0.42 * Math.sin(seconds * 2.7)
  }
}
function area(k: Kit, art: Layout, t: Travel, id: HabitatId, state: LandmarkState) {
  const { place, plant, fence, meadow } = art
  const sign = places[id].find((p) => p.id === 'sign')
  if (sign) place('Arrow', sign.x - 0.1, sign.z - 0.67)
  if (id === 'farm') return farm(k, art, t, state)
  if (id !== 'snowfield') place('Arrow', 10, -0.68)
  if (id === 'grassland') {
    fence(-4, -2.8, 2.8)
    if (completed(t, 3)) mural(k, -4, -2.6)
    else for (let i = 0; i < 8; i++) plant('pebble', -4.8 + i * 0.33, -2.52, 0.7, i * 1.27)
    plant('bale', -4, 0.2, 0.83, 0.34)
    plant('tree_green', -5.91, -5.2, 1.22, 1.31)
    plant('tree_green', 8.62, -5.37, 1.34)
    tracks(k, 1, 2, beam)
    place('Belfry', 6, -1.42, 1.19, -0.09)
    place('Bell', 8, -1.3, 0.72, 0, 0.18)
    meadow(7, 1.73)
    meadow(-4.92, 0.22)
  } else if (id === 'riverside') {
    k.ball(timber, -5, 0.12, -1.1, 2.8, 0.71, 1.16)
    k.ball(plank, -5, 0.36, -1, 2.2, 0.27, 0.74)
    for (const d of [-1, 1]) {
      k.box(beam, -5 + d * 0.49, 0.48, -1, 0.18, 0.07, 0.92)
      k.log(timber, -5 + d * 0.56, 0.55, -1.07, 0.079, 0.26, 1.96, [1.4, -d * 0.76, 0])
    }
    for (let i = 0; i < 3; i++)
      k.rim(linen, -5 + 0.07 * i, 0.55, -0.6, 0.44, 0.4, 0.56, [0.52, -0.4, i * 0.12])
    for (const [x, z] of [
      [-3, -2.6],
      [1, 0.34],
      [7, -1.9],
    ])
      place('Belfry', x, z, 0.61)
    for (const [x, z] of [
      [-3.7, -2.7],
      [-2.25, -2.82],
      [1.75, 0.41],
      [5.95, -2.6],
      [7.65, -2.1],
    ])
      plant('reeds', x, z, 0.74)
    fence(4, 1.2, 1.6)
    if (state.solved) k.box(linen, 4, 0.7, 1.36, 0.81, 0.74, 0.06, [-0.1, 0, 0.1])
    for (let i = 0; i < 3; i++) fence(-3.58 + i * 1.98, 4.52, 1.98)
    for (let i = 0; i < 4; i++) {
      const fixed = completed(t, 1)
      k.box(
        [green, red, linen, slate][i],
        -3.74 + i * 1.33,
        fixed ? 0.53 : 0.06,
        fixed ? 4.44 : 3.71,
        0.71,
        0.73,
        0.07,
        [fixed ? 0 : 1.54, 0, 0],
      )
      if (fixed) {
        k.box(i % 2 ? metal : teal, -3.74 + i * 1.33, 0.29, 4.48, 0.7, 0.078, 0.03)
        for (const d of [-1, 1])
          k.cap(plank, -3.74 + i * 1.33 + d * 0.24, 0.91, 4.48, 0.068, 0.14, 0.055)
      }
    }
    if (completed(t, 5)) place('Arrow', 2, -2.64)
  } else if (id === 'woodland') {
    place('Cottage', -5, -0.81, 0.7)
    plant('barn', 3, 1.43, 0.56)
    plant('tree_amber', -7.53, -3.43, 1.1)
    plant('fern', -4.02, 0.24, 1.14)
    plant('log', 4.42, 2.12, 0.6, 0.44)
    for (const [x, z] of [
      [0, -2],
      [1, 2],
    ]) {
      k.log(timber, x, 0.49, z - 0.68, 0.09, 0.92, 0.09)
      k.box(x ? red : plank, x, 0.92, z - 0.68, 0.52, 0.34, 0.38)
      k.box(beam, x, 0.97, z - 0.47, 0.31, 0.07, 0.025)
      tracks(k, x, z, x ? red : 0x80572c)
    }
    plant('tree_autumn', 7, -1.41, 1.54)
    plant('log', 7, -0.32, 1.16, 0.09)
    plant('fern', 6.25, -0.13, 1.14)
    place('Bell', 7.91, -0.17, 0.54, 0, 0.48)
  } else if (id === 'desert') {
    k.log(timber, -5, 0.19, -1, 0.96, 0.47, 0.96)
    k.log(0x487b83, -5, 0.43, -1, 0.74, 0.06, 0.74)
    for (let i = 0; i < 9; i++) {
      const a = (i * Math.PI * 2) / 9
      plant('rock_flat', -5 + 0.41 * Math.cos(a), -1 + 0.41 * Math.sin(a), 0.31, a)
    }
    place('Belfry', 7, -1.4, 1.34)
    for (const [i, p] of places.desert
      .filter((p) => p.id.startsWith('panel') || p.id === 'mirror')
      .entries()) {
      const turn = ((Number((state.solved ? angles : state.values)[i]) || 0) * Math.PI) / 2
      k.log(beam, p.x, 0.64, p.z - 0.62, 0.09, 1.33, 0.09)
      k.box(metal, p.x, 1.25, p.z - 0.62, 0.89, 0.72, 0.15, [-0.48, turn, 0])
      k.box(0xaccbd2, p.x, 1.25, p.z - 0.62, 0.76, 0.61, 0.16, [-0.48, turn, 0])
    }
    wagon(k, art, completed(t, 6) ? -6.44 : -3, completed(t, 6) ? -0.8 : 3.3)
  } else {
    place('Cottage', -6, -2.01, 0.92)
    place('Arrow', -1, -1.7)
    for (const [x, z] of [
      [-7.8, -2.88],
      [-4.53, -3.09],
      [4.38, 1.15],
      [5.76, -3.34],
      [10, -2.23],
    ])
      plant('conifer', x, z, 0.66)
    k.box(beam, -4.67, 0.74, -0.95, 1.28, 0.68, 0.075)
    for (let i = 0; i < 3; i++) {
      const colored = state.solved || !!state.values[i]
      const tint = colored ? 0xffd784 : slate,
        x = -5.02 + i * 0.37
      k.ball(tint, x, 0.72, -0.9, 0.26, 0.24, 0.075)
      if (i < 2)
        for (const d of [-1, 1])
          k.ball(tint, x + d * 0.06, 0.85, -0.9, 0.08, 0.21, 0.075, [0, 0, -d * 0.15])
      else
        for (const d of [-1, 1])
          k.ball(tint, x + d * 0.112, 0.72, -0.9, 0.096, 0.19, 0.075, [0, 0, -d * 0.95])
    }
    fence(3, 1.31, 2.24)
    place('Belfry', 8, -1.42, 1.65)
    for (const p of places.snowfield) if (p.id.startsWith('print')) tracks(k, p.x, p.z, 0x5b778a)
  }
  return undefined
}
export function scenery(
  root: T.Group,
  library: Hamlet,
  vegetation: Parameters<Hamlet['arrangement']>[2],
  areaId?: HabitatId,
) {
  let last = '',
    update: ReturnType<typeof area>
  return (travel: Travel | undefined, mode: string, seconds: number) => {
    const title = mode === 'title' || !travel
    const region = areaId ?? 'farm'
    const state = landmarkState(title ? undefined : travel, region)
    const patch = springs.find((s) => s.region === region)
    const opened = !!patch && !!travel?.seen.includes(patch.id)
    const key = title
      ? 'title'
      : [
          mode,
          region,
          opened,
          state.solved,
          state.after,
          state.values,
          travel.stories.filter((s) => s.step === 'done').map((s) => s.id),
        ].join('/')
    if (key !== last) {
      clearGroup(root)
      const k = kit(root)
      const art = library.arrangement(root, region, vegetation, !!areaId)
      if (title) {
        titleScene(art)
        update = undefined
      } else if (mode === 'ending') {
        parade(k, art, travel)
        update = undefined
      } else {
        if (patch) flowerBed(art, patch, opened)
        update = area(k, art, travel, region, state)
      }
      art.finish()
      k.bake()
      last = key
    }
    update?.(seconds)
  }
}
