import assert from 'node:assert/strict'
import { access, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { channelValue, type Channel } from '../../../packages/engine/src/composition'
import { parseWorld } from '../../../packages/engine/src/world'
import { evaluate } from '../../../packages/engine/src/time'
import { frameTime, timecode } from '../../../packages/engine/src/shot'

const dir = process.env.OUT ?? 'artifacts/composition'
const files = (await readdir('examples/studio/works'))
  .filter((file) => /^\d\d-[a-z0-9-]+\.ts$/.test(file))
  .sort()
const measure = z.object({
  width: z.int().positive(),
  height: z.int().positive(),
  mean: z.number(),
  p99: z.number(),
})
const record = z.object({
  file: z.string(),
  device: z.string(),
  peak: z.int(),
  values: z.array(z.string()),
  change: measure,
  undo: measure,
  repeat: measure,
  miss: z.array(z.string()),
  hit: z.array(z.string()),
})
const labels: Record<Channel, string> = {
  'environment.clouds': '구름량',
  'environment.haze': '대기 밀도',
  'environment.azimuth': '방위각',
  'environment.elevation': '태양 고도',
  'render.bloom': '블룸',
  'render.exposure': '노출',
}
const entries = []
for (const file of files) {
  const id = file.slice(0, -3)
  const read = (name: string) => readFile(join(dir, id + '-' + name), 'utf8')
  const data = record.parse(JSON.parse(await read('studio.json')))
  assert.equal(data.file, id)
  assert.ok(data.change.mean > 0.3 && data.undo.mean <= 0.5 && data.undo.p99 <= 3)
  assert.notDeepEqual(data.miss, data.hit)
  for (const image of ['frame-active', 'frame-base', 'active', 'rules'])
    await access(join(dir, id + '-' + image + '.png'))
  const world = parseWorld(await readFile('examples/studio/worlds/' + id + '.json', 'utf8'))
  const saved = parseWorld(await read('saved.json'))
  const edited = parseWorld(await read('rules.json'))
  assert.ok(world.simulation && saved.simulation && edited.simulation)
  const { simulation, ...scene } = saved
  assert.deepEqual({ ...scene, simulation: world.simulation }, world)
  assert.deepEqual(simulation.game, world.simulation.game)
  assert.notDeepEqual(edited.simulation.game, world.simulation.game)
  const t = frameTime(data.peak)
  const frame = evaluate(world, t)
  const channels = world.simulation.bindings.map(({ channel }, i) => {
    const base = channelValue(world, channel)
    const current = channelValue(frame, channel)
    assert.equal(Number(current.toFixed(3)), Number(data.values[i]), id + ' · ' + channel)
    return { label: labels[channel], base, current }
  })
  entries.push({
    id,
    title: world.name,
    time: timecode(t),
    frame: data.peak,
    seed: world.seed,
    device: data.device,
    width: data.change.width,
    height: data.change.height,
    channels,
    mean: data.change.mean,
    rollback: data.undo.mean,
    repeat: data.repeat.mean,
  })
}
assert.ok(entries.length)
const html = await readFile('examples/studio/scripts/composition-gallery.html', 'utf8')
const report = JSON.stringify(entries).replaceAll('<', '\\u003c')
await writeFile(
  join(dir, 'index.html'),
  html.replace('/*REPORT*/', () => report),
)
console.log(entries.length + '개 작품 · ' + join(dir, 'index.html'))
