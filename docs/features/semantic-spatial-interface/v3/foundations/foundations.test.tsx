import * as React from 'react'
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'esbuild'
import { flow, replacePart, screen } from 'everlight-engine/ui'
import { difference, full } from './recording'
import { session, Workspace } from './workspace'
import { everlight } from './everlight'
import { replay } from './replay'
import { combined, explainSelection } from './compose'

const middle = { from: 1, to: 3 }
const draw = (active: ReturnType<typeof session>) =>
  renderToStaticMarkup(React.createElement(Workspace, { active }))

test('each workflow bundles with the host and public dependencies alone', async () => {
  for (const [name, other] of [
    ['everlight', 'replay'],
    ['replay', 'everlight'],
  ]) {
    const { metafile } = await build({
      absWorkingDir: import.meta.dirname,
      stdin: {
        contents: `import { session } from './workspace'; import { ${name} } from './${name}'; session(${name})`,
        resolveDir: import.meta.dirname,
      },
      bundle: true,
      write: false,
      metafile: true,
      packages: 'external',
      jsx: 'automatic',
    })
    const files = Object.keys(metafile.inputs)
    assert.ok(files.includes(name + '.tsx'))
    assert.ok(!files.includes(other + '.tsx'))
    assert.ok(!files.includes('compose.tsx'))
    assert.ok(!files.some((file) => file.includes('packages/')))
    if (name === 'replay') assert.ok(!files.some((file) => file.includes('VehicleStatus')))
  }
})

test('Everlight explains the selected samples without issuing a command', () => {
  const active = session(everlight)
  const { run, selected } = active
  assert.match(draw(active), /40%/)
  assert.equal(run.send('edit', full).ok, false)
  const opened = run.send('inspect', selected.read())
  assert.ok(opened.ok)
  assert.deepEqual(opened.value.commands, [])
  assert.equal(run.top().screen, 'Source')
  const html = draw(active)
  assert.match(html, /samples\[0\].current/)
  assert.match(html, /samples\[4\].current/)
  assert.ok(run.back())
  assert.deepEqual(selected.read(), full)
})

test('Replay applies an interval exactly once and works independently of the inspector', () => {
  const active = session(replay)
  const { run, selected } = active
  assert.equal(difference(selected.read()), -35)
  let updates = 0
  const off = selected.subscribe(() => updates++)
  assert.equal(run.send('inspect', full).ok, false)
  assert.ok(run.send('edit', full).ok)
  const key = run.top().key
  assert.match(draw(active), /type="range"/)
  const result = run.confirm(key, middle)
  assert.ok(result.ok)
  assert.deepEqual(result.value.commands, [{ id: 'choose', accepted: true }])
  assert.equal(run.top().screen, 'Dashboard')
  assert.equal(run.confirm(key, full).ok, false)
  assert.equal(updates, 1)
  assert.equal(difference(selected.read()), -16)
  assert.match(draw(active), /-16점/)
  off()
  assert.equal(selected.subscribers, 0)
})

test('cancel, invalid ranges, blocked input and a late confirmation leave the selection intact', () => {
  const { run, selected } = session(combined)
  assert.ok(run.send('edit', full).ok)
  const key = run.top().key
  assert.equal(run.send('inspect', full).ok, false)
  for (const invalid of [
    { from: 3, to: 1 },
    { from: 1, to: 1 },
    { from: -1, to: 4 },
    { from: 0, to: 5 },
    { from: 0, to: 2.5 },
    { ...middle, extra: 1 },
  ]) {
    assert.equal(run.confirm(key, invalid).ok, false)
    assert.equal(run.top().key, key)
  }
  assert.ok(run.back())
  assert.ok(run.send('edit', full).ok)
  assert.equal(run.confirm(key, middle).ok, false)
  assert.notEqual(run.top().key, key)
  assert.deepEqual(selected.read(), full)
})

test('a JSON round trip preserves the composed behavior and leaves both inputs and sessions separate', () => {
  const before = JSON.stringify([everlight.plan, replay.plan])
  const plan = explainSelection(flow(everlight.plan, replay.plan))
  assert.equal(JSON.stringify([everlight.plan, replay.plan]), before)
  assert.deepEqual(plan, combined.plan)
  assert.deepEqual(flow(plan), flow(JSON.parse(JSON.stringify(plan))))
  const restored = { ...combined, plan: flow(JSON.parse(JSON.stringify(plan))) }
  const active = session(restored)
  const other = session(restored)
  assert.ok(active.run.send('edit', full).ok)
  const result = active.run.confirm(active.run.top().key, middle)
  assert.ok(result.ok)
  assert.deepEqual(result.value.commands, [{ id: 'choose', accepted: true }])
  assert.equal(active.run.top().screen, 'Source')
  assert.deepEqual(active.run.top().params, middle)
  assert.deepEqual(active.selected.read(), middle)
  const html = draw(active)
  assert.match(html, /52%/)
  assert.match(html, /-16점/)
  assert.match(html, /samples\[3\].current/)
  assert.equal(other.run.top().screen, 'Dashboard')
  assert.deepEqual(other.selected.read(), full)
  assert.ok(active.run.back())
  assert.equal(active.run.top().screen, 'Dashboard')
})

test('duplicate rules, missing views and missing payload types fail before use', () => {
  assert.throws(() => flow(replay.plan, replay.plan), /ui.flow.duplicate/)
  assert.throws(() => session({ ...combined, tools: replay.tools }), /Missing view: Source/)
  const plan = replacePart(
    combined.plan,
    'screens',
    'Source',
    screen('Source', { layer: 'tools', params: 'Other' }),
  )
  assert.throws(() => session({ ...combined, plan }), /ui.flow.reference/)
})
