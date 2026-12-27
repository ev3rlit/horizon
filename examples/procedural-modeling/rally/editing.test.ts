import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  inspectModelArguments,
  materializeModel,
  pickModelFace,
  type ModelArgument,
} from '../../../packages/engine/src/modeling'
import { projectModelPreview } from '../../../packages/editor/src/host/model-preview'
import { base, edited, joints } from './parts'
import { buildCar } from './car'
import { value } from './fender'
import {
  fit,
  propose,
  readProject,
  saveProject,
  openEditor,
  profiles,
  projectSource,
  replayEdits,
} from './editing'
import { problem } from '../../../tests/support/operation'

function directory(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'rally-edit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
test('V3.1: the Inspector projection, CLI and structured fender edit agree on owner, location and revision', async (t) => {
  const root = directory(t)
  await saveProject(root, base)
  const item = readProject(root)
  const doc = openEditor(item.source, item.assets, item.revision)
  t.after(() => doc.dispose())
  const { model } = doc.read()
  const artifact = value(materializeModel(model.parts, 0))
  const map = projectModelPreview(artifact, -0.44, 0.33, 340, 240)
  const hit = Array.from({ length: map.width * map.height }, (_, i) =>
    map.hit(i % map.width, Math.floor(i / map.width)),
  ).find((h) => h && artifact.instances.some((d) => d.id === h.instance && d.part === 'left'))!
  assert.equal(value(pickModelFace(artifact, hit)).part, 'left')
  const arg = inspectModelArguments(model, 'left').find(
    (a) => a.call === 'flare' && a.field === 'delta',
  )!
  assert.deepEqual(arg.affects, ['left'])
  const entry = fileURLToPath(new URL('../../../packages/cli/src/main.ts', import.meta.url))
  const run = (args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          entry,
          ...args,
          '-f',
          'source.json',
          '--assets',
          'assets.json',
          '--project',
          item.folder,
          '--json',
        ],
        { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
      ),
    ).value
  const info = run(['inspect', 'model', '--part', 'left'])
  const field = info.arguments.find((a: ModelArgument) => a.call === arg.call && a.field === arg.field)
  const file = readFileSync(join(item.folder, 'source.json'), 'utf8')
  assert.deepEqual(
    JSON.parse(file.slice(field.source.start.offset, field.source.end.offset)),
    arg.before,
  )
  const local = propose(doc, 'flare', 'delta', [-0.012, 0, 0])
  const dry = run([
    'edit',
    'model',
    '--call',
    'flare',
    '--field',
    'delta',
    '--value',
    '[-0.012,0,0]',
    '--dry-run',
  ])
  assert.deepEqual(dry.requests[0], { ...local, scope: info.scope, expectedFileRevision: info.revision })
  assert.equal(readFileSync(join(item.folder, 'source.json'), 'utf8'), file)
  assert.equal(
    problem(value(doc.stage({ ...local, affects: ['right'] })).complete()).code,
    'model.affects',
  )
  const reloaded = openEditor(item.source, item.assets, item.revision)
  t.after(() => reloaded.dispose())
  assert.equal(problem(reloaded.stage(local)).code, 'model.stale')
})
test('V3.2: missing assets, mixed versions and physical interference reject different candidates atomically', (t) => {
  const doc = openEditor(projectSource(base), profiles())
  t.after(() => doc.dispose())
  const before = doc.read()
  for (const [name, batch] of [
    ['model.missingAsset', [propose(doc, 'wheel', 'asset', 'missing')]],
    ['model.assetVersion', [propose(doc, 'wheel', 'asset', 'wide')]],
    ['rally.interference', fit(doc, 'oversize')],
  ] as const) {
    const job = value(doc.stage(batch))
    assert.equal(problem(job.complete()).code, name)
    assert.equal(doc.read().model, before.model)
    assert.equal(doc.read().evaluation, before.evaluation)
    assert.equal(doc.read().file, before.file)
  }
})
test('V3.2–4: partial replay, reverse order, undo, relocation and a further edit from the saved kit', async (t) => {
  const root = directory(t)
  const result = await replayEdits(root)
  assert.deepEqual(result.state, edited)
  assert.deepEqual(result.steps.find((s) => s.operation === 'finish')?.created, [])
  assert.deepEqual(result.steps.find((s) => s.operation === 'mirror')?.created, [])
  assert.equal(result.steps.find((s) => s.operation === 'flare')?.created.length, 1)
  const copy = join(directory(t), 'copy')
  cpSync(root, copy, { recursive: true })
  const kit = readProject(copy)
  const doc = openEditor(projectSource(base), kit.assets)
  t.after(() => doc.dispose())
  for (const request of [
    () => fit(doc, 'wide'),
    () => [propose(doc, 'finish', 'value', 'red')],
    () => [propose(doc, 'flare', 'delta', [-0.012, 0, 0])],
    () => [propose(doc, 'rightMirror', 'position', [0.973, 0.911, 0.539])],
  ])
    value(value(doc.stage(request())).complete())
  assert.deepEqual(doc.read().model.plan.source, kit.source)
  const car = buildCar(kit.state)
  const posed = car.artifact(kit.state)
  assert.ok(posed.instances.some((i) => i.part === 'LeftFrontFender'))
  assert.notDeepEqual(joints(kit.state).get('LeftFrontHub'), joints(base).get('LeftFrontHub'))
  const next = { ...kit.state, flare: 0, revision: 2 }
  await saveProject(copy, next, kit.revision)
  assert.deepEqual(readProject(copy).state, next)
  assert.deepEqual(readProject(root).state, edited)
})
test('V3.4: stale file, interrupted commit, altered asset and directory traversal preserve the prior entry', async (t) => {
  const root = directory(t)
  const revision = await saveProject(root, base)
  const index = join(root, 'manifest.json')
  const before = readFileSync(index, 'utf8')
  await assert.rejects(saveProject(root, edited, 'old'), /staleFile/)
  await assert.rejects(
    saveProject(root, edited, revision, () => {
      throw Error('interrupted')
    }),
  )
  assert.equal(readFileSync(index, 'utf8'), before)
  const restored = readProject(root)
  assert.deepEqual(restored.state, base)
  const file = join(restored.folder, 'assets.json')
  writeFileSync(file, '{}')
  assert.throws(() => readProject(root), /assets.json/)
  writeFileSync(index, JSON.stringify({ ...JSON.parse(before), directory: '../outside' }))
  assert.throws(() => readProject(root), /directory/)
})
