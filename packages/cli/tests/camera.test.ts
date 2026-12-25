import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  cameraAt,
  FlyCamera,
  fps,
  frameIndex,
  frameTime,
  timecode,
  defineWorld,
} from '../../../src/engine/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const load = (file: string) => readFileSync(root + file, 'utf8')
const boreal = 'examples/studio/worlds/01-boreal.json',
  krossa = 'examples/studio/worlds/03-krossa.json'
const world = defineWorld(JSON.parse(load(boreal)))
const sample = ['camera', '--world', '01-boreal', '--project', 'examples/studio']

test('camera reads match engine samples at elapsed time, frame and a fractional endpoint', () => {
  const report = cli(['inspect', ...sample, '--at', '9s', '--read-only']).value
  assert.deepEqual(report, {
    world: world.name,
    fps,
    duration: 30,
    lastFrame: 720,
    keys: world.camera.length,
    bookmarks: 0,
    time: 9,
    frame: 216,
    timecode: '00:09:00',
    pose: cameraAt(world.camera, 9),
  })
  assert.deepEqual(report.pose.eye, [-361, 265, 1160])
  assert.deepEqual(cli(['query', 'camera', '-f', boreal, '--frame', '216']).value, report.pose)
  assert.deepEqual(cli(['get', ...sample]).value, world.camera)
  const input = JSON.parse(load('packages/cli/examples/starter.world.json'))
  input.camera[1].at = 1.03
  const edge = cli(['inspect', 'camera', '--stdin', '--frame', '25'], 0, stringify(input)).value
  assert.equal(edge.lastFrame, 25)
  assert.equal(edge.time, 1.03)
  assert.equal(edge.timecode, timecode(1.03))
  assert.deepEqual(edge.pose, cameraAt(input.camera, 1.03))
  assert.equal(
    cli(['query', 'camera', '--stdin', '--frame', '26'], 1, JSON.stringify(input)).error.code,
    'camera.frame',
  )
  assert.equal(cli(['query', ...sample, '--at', '31s'], 1).error.code, 'world.duration')
})
test('a bookmark preserves its authored eye and focus, and recall uses the actual fly camera', () => {
  const rows = cli(['get', 'bookmarks', '--world', '03-krossa', '--project', 'examples/studio']).value
  const source = defineWorld(JSON.parse(load(krossa)))
  assert.deepEqual(rows, source.bookmarks)
  const mark = source.bookmarks![1]
  const info = cli(['inspect', 'bookmark', mark.id, '-f', krossa]).value
  assert.deepEqual(info.bookmark, mark)
  assert.equal(info.time, 20)
  assert.equal(info.timecode, '00:20:00')
  const restored = new FlyCamera(mark).pose()
  assert.deepEqual(info.pose, restored)
  assert.deepEqual(info.pose, cameraAt(source.camera, 20))
  const coast = defineWorld(JSON.parse(load('examples/studio/worlds/04-stokksnes.json')))
  const still = coast.bookmarks!.find((item) => item.id === 'still')!
  const saved = cli([
    'query',
    'camera',
    '--world',
    '04-stokksnes',
    '--project',
    'examples/studio',
    '--bookmark',
    'still',
  ]).value
  assert.deepEqual(saved, new FlyCamera(still).pose())
  assert.notDeepEqual(saved.eye, cameraAt(coast.camera, frameTime(still.frame)).eye)
  const q = [
    'query',
    'camera',
    '--world',
    '03-krossa',
    '--project',
    'examples/studio',
    '--bookmark',
    mark.id,
  ]
  const result = processRun([...q, '--pass-through'])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), restored)
  const raw = cli([
    'export',
    'bookmark',
    'braids',
    '--world',
    '03-krossa',
    '--project',
    'examples/studio',
  ]).value
  assert.deepEqual(raw, mark)
  const bare = ['complete', '--', 'inspect', 'bookmark', '--world', '03-krossa', 'b']
  const names = processRun(bare, undefined, undefined, root + 'examples/studio')
  assert.equal(names.stdout, 'braids\n')
  const selected = processRun(['complete', '--', 'query', 'camera', '-f', krossa, '--bookmark', 'v'])
  assert.equal(selected.stdout, 'veil\n')
})
test('the SDK observes every world without loading height fields, running simulation or using a renderer', async (t) => {
  const registry = createRegistry()
  let frames = 0,
    marks = 0
  const files = readdirSync(root + 'examples/studio/worlds').filter((name) =>
    /^\d+-.*\.json$/.test(name),
  )
  // Require the published set and exercise every additional local world.
  for (const name of [
    '00-rime',
    '01-boreal',
    '02-solace',
    '03-krossa',
    '04-stokksnes',
    '05-landmannalaugar',
    '06-namib',
    '07-jungfrau',
    '08-romsdalen',
  ])
    assert.ok(files.includes(name + '.json'), name)
  for (const file of files) {
    const path = 'examples/studio/worlds/' + file,
      text = load(path)
    const data = defineWorld(JSON.parse(text))
    const last = frameIndex(data.camera.at(-1)!.at)
    const run = async (...args: string[]) => {
      const command = parseArgv(['query', 'camera', '-f', path, ...args], registry, 'view', root).command
      const result = await execute(
        command,
        {
          project: root,
          permissions: ['read', 'filesystem'],
          read: async (name) => {
            assert.equal(name, path)
            return text
          },
        },
        registry,
      )
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      return result.value
    }
    for (const index of [0, Math.floor(last / 2), last]) {
      assert.deepEqual(await run('--frame', String(index)), cameraAt(data.camera, frameTime(index)))
      frames++
    }
    for (const item of data.bookmarks ?? []) {
      assert.deepEqual(await run('--bookmark', item.id), new FlyCamera(item).pose())
      marks++
    }
  }
  assert.ok(marks > 0)
  t.diagnostic(files.length + ' worlds, ' + frames + ' path frames and ' + marks + ' bookmarked views')
})
test('incompatible selectors, missing bookmarks and invalid source keys are located before evaluation', () => {
  assert.equal(
    cli(['inspect', 'camera', '--frame', '0', '--at', '0', '-f', 'absent.json'], 1).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(['query', 'camera', '--frame', '0', '--bookmark', 'a', '--stdin'], 1).error.code,
    'input.conflict',
  )
  assert.equal(cli(['get', ...sample, '--stdin'], 1).error.code, 'input.conflict')
  assert.equal(cli(['inspect', 'bookmark', 'dawn', '-f', boreal], 1).error.code, 'bookmark.missing')
  assert.deepEqual(cli(['query', ...sample, '--bookmark', 'dawn'], 1).error.path, [
    'arguments',
    'bookmark',
  ])
  const values = JSON.parse(load(boreal))
  values.camera[1].at = 0
  const invalid = cli(['query', 'camera', '--stdin'], 1, JSON.stringify(values))
  assert.deepEqual(invalid.locations[0].source, ['camera', 1, 'at'])
})
