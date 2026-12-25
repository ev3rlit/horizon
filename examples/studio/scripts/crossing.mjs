// One continuous take to the centreline's most distant intersection.
// Run with: node examples/studio/scripts/crossing.mjs crossing.json
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { cameraAt, fps, parseWorld, rad, serializeWorld, surveyCamera } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { scoutWorld } from './viewpoints.mjs'
import { crossSection } from './sections/terrain.mjs'

const output = process.argv[2]
if (!output || extname(output).toLowerCase() !== '.json' || process.argv.length !== 3)
  throw Error('사용법  node examples/studio/scripts/crossing.mjs 새파일.json')
const source = await readFile(new URL('../worlds/03-krossa.json', import.meta.url), 'utf8')
const { json } = await scoutWorld(source, {
  sites: '256',
  count: '6',
  frame: '0',
  height: '28',
  ceiling: '820',
  detail: true,
})
const world = parseWorld(json)
const { terrain } = await compileExample(world)
const start = world.bookmarks.find((mark) => mark.id === 'vista-6')
const { sight } = crossSection(start, terrain, world.water?.level)
const row = sight.map((s) => s?.[0] ?? -1).reduce((best, d, i, a) => (d > a[best] ? i : best), 0)
const [range, bed] = sight[row]
assert.equal(row, 195)
assert.ok(Math.abs(range - 21123.37) < 0.01)
const [x, y, z] = start.eye
const vx = start.target[0] - x,
  vz = start.target[2] - z
const length = Math.hypot(vx, vz)
const heading = (Math.atan2(vx, -vz) * 180) / Math.PI
const pitch = (Math.atan((start.target[1] - y) / length) * 180) / Math.PI

// Every 4 seconds: eye Y in metres, bearing offset, pitch and vertical FOV in degrees.
// Angles are unwrapped. Turn toward the morning sun and then back down the valley.
const framing = [
  [y, 0, pitch, 41],
  [568, 1, -3.8, 41],
  [577, 3, -7, 42],
  [573, 4, -10, 43],
  [558, 3, -10, 44],
  [573, 1, -9, 45],
  [627, -4, -12, 46],
  [621, -13, -15, 47],
  [566, -19, -14, 48],
  [538, -16, -9, 48],
  [612, -7, -7, 47],
  [732, 2, -11, 46],
  [690, 11, -16, 46],
  [559, 15, -15, 47],
  [416, 12, -13, 48],
  [323, 5, -10, 49],
  [304, -1, -6, 49],
  [348, -5, -4, 48],
  [411, -6, -6, 47],
  [462, -4, -9, 47],
  [521, 4, -8, 46],
  [571, 20, -6, 45],
  [590, 44, -4, 44],
  [732, 75, -5, 43],
  [917, 108, -8, 43],
  [1020, 136, -11, 44],
  [1157, 157, -13, 45],
  [1284, 170, -15, 46],
  [1360, 177, -14, 46],
  [1372, 179, -10, 44],
  [bed + 180, 180, -8, 42],
]
const duration = (framing.length - 1) * 4
const shape = framing.map(([altitude, yaw, tilt, fov], i) => ({
  at: i * 4,
  eye: [altitude, yaw, tilt],
  target: [0, 0, 0],
  fov,
}))
// Integral of 3u²-2u³. The first and last 20 seconds together cover
// the same distance as 20 seconds at cruise speed.
const ramp = 20
function distance(t) {
  const u = Math.min(t, duration - t) / ramp
  const s = ramp * u ** 3 * (1 - u * 0.5)
  const full = duration - ramp
  const delta = u >= 1 ? t - ramp * 0.5 : t < ramp ? s : full - s
  return (range * delta) / full
}
function key(at) {
  if (at === 0) return { at, eye: start.eye, target: start.target, fov: start.fov }
  const {
    eye: [h, yaw, tilt],
    fov,
  } = cameraAt(shape, at)
  const a = rad(heading + yaw)
  const t = distance(at) / length
  const eye = [x + vx * t, h, z + vz * t]
  const target = [
    eye[0] + length * Math.sin(a),
    h + length * Math.tan(rad(tilt)),
    eye[2] - length * Math.cos(a),
  ]
  return { at, eye, target, fov }
}
world.name = 'Krossá · 설산을 향해'
// Preserve the starting terrain. Add the outer relief and lift the deck
// high enough to keep the returning view down the valley open.
world.terrain.elevation.surround = true
world.environment.cloudBase = 1320
world.camera = Array.from({ length: duration / 2 + 1 }, (_, i) => key(i * 2))
world.bookmarks = [
  [0, 'departure', '계곡의 시작', 'mass-01'],
  [24, 'saddle', '첫 고개', 'ridge-01'],
  [44, 'crown', '능선을 넘어', 'mass-04'],
  [60, 'lowland', '강이 열린 자리', 'river-08'],
  [80, 'ascent', '설산을 향해', 'glacier-01'],
  [100, 'east', '동쪽 하늘', 'mist-02'],
  [120, 'arrival', '지나온 골짜기', 'glacier-04'],
].map(([t, id, label, reference]) => ({
  id,
  label,
  reference,
  frame: t * fps,
  ...cameraAt(world.camera, t),
}))
const report = surveyCamera(world, terrain)
assert.ok(
  !report.outside && !report.submerged && !report.noDirection && report.minimum.meters > 20,
  JSON.stringify(report),
)
await writeFile(output, serializeWorld(world), { flag: 'wx' })
console.log(output, '·', row, '·', range, 'm ·', world.camera.at(-1).eye, report)
