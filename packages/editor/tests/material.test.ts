import assert from 'node:assert/strict'
import test from 'node:test'
import wall from '../../../docs/features/procedural-material/verification/wall.source.json'
import { materialTool } from '../../../examples/rendering/materials/tool'
import { createMaterialScene } from '../src/material-stage'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { createMaterialSession, materialChannel } from '../src/material-session'

test('The editor preserves the previous preview across validation, replacement and undo', async () => {
  let evaluations = 0
  const session = createMaterialSession(async (request) => {
    evaluations++
    return materialTool(request)
  }, 4)
  await session.open(wall, 'concrete')
  session.choose('paint')
  const original = session.read().current!
  assert.ok(original?.renderDocument)
  assert.equal(evaluations, 1)
  assert.notDeepEqual(materialChannel(original, 'normal').rgba, materialChannel(original, 'color').rgba)
  assert.deepEqual(session.selection(), {
    document: 'study',
    sourceDigest: original.digest,
    callPath: ['paint'],
    finish: 'concrete',
    port: null,
    argumentPath: [],
  })
  session.focus('gain')
  assert.deepEqual((session.selection() as { argumentPath: string[] }).argumentPath, ['gain'])
  await session.edit('gain', '1.2')
  assert.equal(session.read().error?.code, 'feature.expand')
  assert.equal(session.read().current, original)
  await session.edit('gain', '0.2')
  const next = session.read().current!
  assert.notEqual(next.digest, original.digest)
  assert.notDeepEqual(next.preview.rgba, original.preview.rgba)
  session.compare()
  assert.ok(session.read().compare)
  assert.equal(session.read().previous, original)
  const beforeUndo = evaluations
  await session.undo()
  assert.equal(evaluations, beforeUndo)
  assert.equal(session.read().current?.digest, original.digest)
  assert.equal(session.read().compare, false)
  session.dispose()
})

test('A later malformed draft revokes unfinished work even if the host ignores cancellation', async () => {
  let release: () => void = () => {}
  const wait = new Promise<void>((resolve) => (release = resolve))
  const session = createMaterialSession(async (request) => {
    if (request.action === 'edit') await wait
    return materialTool({ ...request, signal: undefined })
  }, 2)
  await session.open(wall, 'concrete')
  session.choose('paint')
  const base = session.read().current
  const older = session.edit('gain', '0.5')
  await session.edit('gain', 'not JSON')
  const error = session.read().error
  assert.ok(error)
  release()
  await older
  assert.equal(session.read().current, base)
  assert.equal(session.read().error, error)
  session.dispose()
})

test('The studio uses the baked source document and only updates lighting when changing presets', async () => {
  const session = createMaterialSession(materialTool, 8)
  const device = createRecordingDevice({ compute: false, language: 'glsl' })
  const renderer = createRenderer({ device })
  try {
    await session.open(wall, 'concrete')
    const document = session.read().current!.renderDocument!
    const { world, camera } = createMaterialScene()
    const initial = world({ finish: 'concrete', light: 'studio' })
    const view = await renderer.view({
      id: 'material-stage',
      document,
      world: initial,
      camera,
      size: [384, 384],
    })
    view.render({ time: 0, delta: 0 })
    assert.ok(device.commands.some((cmd) => cmd.kind === 'present'))
    device.clear()
    const next = world({ finish: 'concrete', light: 'side' })
    assert.equal(initial.meshes, next.meshes)
    await view.update({ world: next })
    view.render({ time: 0, delta: 0 })
    assert.ok(device.commands.some((cmd) => cmd.kind === 'present'))
    assert.ok(
      !device.commands.some(
        (cmd) =>
          cmd.kind === 'createPipeline' ||
          (cmd.kind === 'writeBuffer' && /scene\.(vertices|indices)/.test(cmd.buffer)),
      ),
    )
  } finally {
    renderer.dispose()
    assert.deepEqual(device.live, [])
    device.dispose()
    session.dispose()
  }
})

test('An edited document can switch finishes without leaking values between homonymous calls', async () => {
  const { default: pair } = await import('../../../examples/rendering/materials/peeling.source.json', {
    with: { type: 'json' },
  })
  let requests = 0
  const session = createMaterialSession(async (request) => {
    requests++
    return materialTool(request)
  }, 16)
  const current = () => session.read().current!
  const amount = () => current().calls.find((c) => c.as === 'damage')!.options.amount
  try {
    await session.importFile({ name: 'sample.json', text: async () => JSON.stringify(pair) })
    assert.deepEqual(current().finishes, ['concrete', 'steel'])
    const requestsBeforeSelection = requests
    session.choose('damage')
    session.focus('amount')
    assert.equal(requests, requestsBeforeSelection)
    await session.edit('amount', '0')
    const wall = current()
    assert.equal(amount(), 0)
    await session.open(wall.source, 'steel')
    assert.equal(session.read().selected, 'damage')
    assert.equal(current().digest, wall.digest)
    assert.equal(amount(), 1)
    assert.notDeepEqual(current().preview.rgba, wall.preview.rgba)
    await session.open(current().source, 'concrete')
    assert.equal(amount(), 0)
    assert.deepEqual(current().tile, wall.tile)
  } finally {
    session.dispose()
  }
})
