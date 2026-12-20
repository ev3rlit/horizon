import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { defineWorld, FlyCamera, frameTime, setKey, type Pose } from '../../../src/engine/index.js'
import {
  bookmark,
  bookmarks,
  camera,
  frames,
  override,
  world,
} from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const pass = 'packages/cli/examples/starter.world.json'
const base = defineWorld(JSON.parse(readFileSync(root + pass, 'utf8')))
const pose: Pose = { eye: [12, 7, 2], target: [-3, 8, -3], fov: 45 }
const mark = bookmark('ridge', '능선', frames(37), pose)
const saved = world(base.name, base, bookmarks(mark))
const cmd = ['compose', 'camera']
const source = [...cmd, '-f', pass]

test('camera composition uses the Studio key operation for insertion, near-key replacement and endpoint clamping', async (t) => {
  const { dir, call } = await project(t)
  const expected = structuredClone(base.camera)
  const key = setKey(expected, 1.542, pose)
  const result = cli(
    [...source, '--at', '1542ms', '--pose', '-', '--read-only'],
    0,
    stringify(pose),
  ).value
  assert.equal(key, frameTime(37))
  assert.deepEqual(result, world(base.name, base, override(camera(expected))))
  const near = structuredClone(result)
  near.camera[1].at = 1.542
  near.camera[2].at = 2.03
  const input = stringify(near)
  await writeFile(join(dir, 'near.yaml'), input)
  for (const index of [0, 37, 49]) {
    const update = { ...pose, fov: 30 + index }
    const path = structuredClone(near.camera)
    setKey(path, frameTime(index), update)
    const r = call(
      [...cmd, '-f', 'near.yaml', '--frame', String(index), '--pose', '-'],
      0,
      JSON.stringify(update),
    ).value
    assert.deepEqual(r.camera, path)
    assert.deepEqual(
      path.map((v: { at: number }) => v.at),
      [0, 1.542, 2.03],
    )
  }
  assert.equal(await readFile(join(dir, 'near.yaml'), 'utf8'), input)
})

test('a recalled camera becomes a path key and the exported path can be applied independently', () => {
  const output = processRun(
    [...cmd, '--stdin', '--bookmark', 'ridge', '--pass-through'],
    JSON.stringify(saved),
  )
  assert.equal(output.status, 0, output.stderr)
  assert.equal(output.stderr, '')
  const expected = structuredClone(saved.camera)
  setKey(expected, frameTime(mark.frame), new FlyCamera(mark).pose())
  const assembled = world(base.name, saved, override(camera(expected)))
  assert.deepEqual(JSON.parse(output.stdout), assembled)
  const exported = processRun(['get', 'camera', '--stdin', '--pass-through'], output.stdout)
  assert.equal(exported.status, 0, exported.stderr)
  const copied = cli([...source, '--with', '-'], 0, exported.stdout).value
  assert.deepEqual(copied, world(base.name, base, override(camera(expected))))
  assert.equal(copied.bookmarks, undefined)
})

test('diagnose the owner of a short path, invalid pose or conflicting time before changing any bytes', async (t) => {
  const { dir, call } = await project(t)
  const text = stringify(saved),
    file = join(dir, 'saved.yaml')
  await writeFile(file, text)
  const args = [...cmd, '-f', 'saved.yaml']
  const track = structuredClone(base.camera)
  track[1].at = 1
  const cut = call([...args, '--with', '-'], 1, JSON.stringify(track))
  assert.deepEqual(cut.locations[0].source, ['bookmarks', 0, 'frame'])
  assert.equal(cut.locations[0].file, 'saved.yaml')
  track[1].at = 0
  const bad = call([...args, '--with', '-'], 1, stringify(track))
  assert.deepEqual(bad.locations[0].source, [1, 'at'])
  assert.equal(bad.locations[0].file, '-')
  const lens = call([...args, '--frame', '3', '--pose', '-'], 1, JSON.stringify({ ...pose, fov: 150 }))
  assert.deepEqual(lens.locations[0].source, ['fov'])
  const focus = call(
    [...args, '--frame', '3', '--pose', '-'],
    1,
    JSON.stringify({ ...pose, target: pose.eye }),
  )
  assert.equal(focus.error.code, 'camera.key')
  assert.equal(call([...args, '--frame', '721', '--pose', 'missing.yaml'], 1).error.code, 'camera.frame')
  for (const invalid of [
    ['--pose', '-'],
    ['--bookmark', 'ridge', '--with', '-'],
    ['--at', '1s', '--with', '-'],
    ['--frame', '1', '--at', '1s', '--pose', '-'],
  ]) {
    assert.ok(
      ['input.conflict', 'input.required'].includes(
        call([...cmd, '-f', 'missing.yaml', ...invalid], 1).error.code,
      ),
    )
  }
  assert.equal(await readFile(file, 'utf8'), text)
})

test('a full track keeps its existing keys editable and rejects additional ones', async (t) => {
  const { dir, call } = await project(t)
  const track = Array.from({ length: 64 }, (_, at) => ({ ...pose, at }))
  const full = world(base.name, base, override(camera(track)))
  const original = JSON.stringify(full)
  await writeFile(join(dir, 'full.json'), original)
  const update = (frame: number, status: number) =>
    call(
      [...cmd, '-f', 'full.json', '--frame', String(frame), '--pose', '-'],
      status,
      JSON.stringify({ ...pose, fov: 30 }),
    )
  assert.equal(update(1, 1).error.code, 'camera.key')
  assert.equal(update(24, 0).value.camera[1].fov, 30)
  assert.equal(await readFile(join(dir, 'full.json'), 'utf8'), original)
})
