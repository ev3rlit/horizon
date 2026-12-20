import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { defineWorld } from '../../../src/engine/world'
import { compileGame } from '../../../src/engine/composition/simulation'
import { ref } from '../../../src/engine/composition/dsl'
import { reviewKit, planImport } from '../src/panels/library'
test('authoring exercise creates two independent projects, a portable kit and never overwrites existing work', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'authoring-exercise-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const dir = join(tmp, 'Panel Lab')
  const create = () =>
    promisify(execFile)(process.execPath, [
      '--import',
      'tsx',
      fileURLToPath(new URL('../scripts/authoring-sample.mjs', import.meta.url)),
      dir,
    ])
  await create()
  const read = async (...path: string[]) => parse(await readFile(join(dir, ...path), 'utf8'))
  async function project(folder: string) {
    const manifest = await read(folder, 'everlight.project.json')
    const world = defineWorld(await read(folder, manifest.entrypoints.world))
    return { manifest, world }
  }
  const a = await project('A'),
    b = await project('B')
  assert.notEqual(a.manifest.id, b.manifest.id)
  assert.equal(a.world.simulation, undefined)
  const kit = await read('vitals.library.yaml')
  const draft = reviewKit({}, { id: 'world', revision: 0, world: b.world }, kit)
  const result = planImport(draft, {
    'vitals@1/component.Health': 'Hull',
    'vitals@1/event.hit': 'impact',
    'field-kit@1/vitals-1-target': 'Skiff',
    'field-kit@1/vitals-2-target': 'Raft',
  })
  assert.equal(result.panels[0].title, '체력 실험실')
  const sim = compileGame(b.world.simulation!.game).create()
  sim.send('impact', { amount: 20 }, 'Skiff')
  assert.deepEqual(
    ['Skiff', 'Raft'].map((e) => sim.read(ref(e, 'Hull', 'current'))),
    [80, 100],
  )
  await assert.rejects(create(), /EEXIST/)
  assert.deepEqual(await project('B'), b)
})

test('the canvas CLI verifies portable kits, composes a stand-alone tab set, and refuses to replace a file', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'authoring-cli-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const file = (name: string) => fileURLToPath(new URL(name, import.meta.url))
  const kit = file('../examples/vitals.library.yaml')
  const run = async (...args: string[]) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [
          '--import',
          'tsx',
          file('../scripts/canvas.mjs'),
          ...args,
        ])
      ).stdout,
    )
  const checked = await run('check', kit)
  assert.deepEqual(checked.panels, ['vitals@1'])
  assert.equal(checked.canvases[0].tools.length, 9)
  assert.equal(checked.canvases[0].inputs['vitals-1-target'], 'entity')
  const output = join(tmp, 'dock.library.json')
  const changed = await run('tabs', kit, output, 'dock', 'field-kit@1')
  assert.equal(changed.result, 'dock@1')
  const reopened = await run('check', output)
  assert.deepEqual(reopened.panels, checked.panels)
  assert.deepEqual(reopened.canvases[0].inputs, checked.canvases[0].inputs)
  const raw = JSON.parse(await readFile(output, 'utf8'))
  assert.equal(raw.canvases[0].base, undefined)
  assert.equal(
    raw.canvases[0].changes.find((c: { kind: string }) => c.kind === 'arrange').layout.kind,
    'tabs',
  )
  await assert.rejects(run('tabs', kit, output, 'other'))
  assert.deepEqual(await run('check', output), reopened)
})
