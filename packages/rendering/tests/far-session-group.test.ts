import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sceneHost, type DisplayIdentity } from '../src/host'
import { createDisplayGroup, type SubmissionReceipt } from '../src/integration/group'
import { fault } from '../src/ir/fault'
import { codeOf, setup } from './host-kit'

test('display identity precedes inputs, probes lack it and retries reuse pinned values and receipts', async () => {
  const staged: DisplayIdentity[] = []
  const accepted: SubmissionReceipt[] = []
  const scene = sceneHost()
  const { renderer, view, device, all } = setup({
    modules: [
      {
        ...scene,
        inputs: {
          ...scene.inputs,
          'camera.exposure': (c) => {
            if (c.display) staged.push(c.display)
            return c.display?.view === 'east' ? 2 : 1
          },
        },
      },
    ],
  })
  const views = await Promise.all(['east', 'west'].map((id) => view({ id })))
  assert.deepEqual(staged, [])
  const input = { seq: 7, time: 2, delta: 0, lease: 34, views }
  assert.throws(() => createDisplayGroup().render(input), codeOf('render.frameIdentity'))
  assert.equal(all('submit').length, 0)
  const group = createDisplayGroup({
    onAccepted(id, r) {
      assert.equal(id, 34)
      accepted.push(r)
      if (r.view === 'west') throw Error('observer')
    },
  })
  const begin = device.begin.bind(device)
  let issued = 0
  device.begin = (n) => {
    const encoder = begin(n)
    return {
      ...encoder,
      submit() {
        if (++issued === 2) throw fault('frameDropped', [], 'retry west')
        encoder.submit()
      },
    }
  }
  assert.throws(() => group.render(input), codeOf('render.displayFrame'))
  assert.deepEqual(
    accepted.map((r) => r.view),
    ['east'],
  )
  assert.throws(() => group.render({ ...input, lease: 35 }), codeOf('render.frameIdentity'))
  const report = group.render(input)
  assert.deepEqual(
    staged,
    views.map(({ id: view }) => ({ sequence: 7, lease: 34, view })),
  )
  assert.equal(group.render(input), report)
  assert.deepEqual(accepted, report.submissions)
  assert.equal(accepted.length, 2)
  assert.equal(issued, 3)
  assert.match(views[1].inspect().execution.warnings.join(','), /observer/)
  group.dispose()
  renderer.dispose()
})
