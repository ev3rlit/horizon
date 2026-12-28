import test from 'node:test'
import assert from 'node:assert/strict'
import { Edits, parse, serialize, save, reopen, type Request } from './edits'
import { defaults, presets } from './parameters'
import { truck } from './truck'
import { shots, center, lens } from './studio'
import { pickPart } from '../rally/picking'

test('a drag publishes while moving and commits exactly one undo, including reversals and duplicate release', () => {
  const log: Request[] = []
  const e = new Edits((r) => log.push(r))
  for (const n of [1800, 1650, 1920, 2110, 1740]) e.input('bedLength', n, 4)
  assert.equal(log.length, 5)
  assert.ok(log.every((r) => r.preview))
  assert.equal(e.can('undo'), false)
  assert.ok(e.finish(57))
  assert.equal(e.finish(66), false)
  assert.deepEqual(log.at(-1), { values: { ...defaults, bedLength: 1740 }, preview: false, at: 57 })
  e.travel('undo')
  assert.deepEqual(e.current, defaults)
  assert.equal(e.can('undo'), false)
  e.travel('redo')
  assert.equal(e.current.bedLength, 1740)
  assert.equal(e.can('redo'), false)
  e.input('bedLength', 1850)
  e.cancel()
  assert.equal(e.current.bedLength, 1740)
  e.travel('undo')
  assert.equal(e.can('undo'), false)
  e.input('bedLength', 1770)
  e.input('bedLength', 1580)
  e.finish()
  assert.ok(!e.can('undo') && e.can('redo'))
  e.number('tire', 742)
  assert.equal(e.current.tire, 740)
  e.number('rim', 22)
  assert.equal(e.current.rim, 20)
  assert.equal(e.can('redo'), false)
})
test('the same source transfers between hosts, invalid imports never replace a saved project', () => {
  const files = new Map<string, string>()
  const store = {
    getItem: (k: string) => files.get(k) ?? null,
    setItem: (k: string, v: string) => {
      files.set(k, v)
    },
  }
  const editor = new Edits(() => {})
  assert.equal(reopen(store), undefined)
  editor.apply(presets[2].values)
  save(store, editor.current)
  const standalone = new Edits(() => {}, reopen(store))
  assert.deepEqual(standalone.current, editor.current)
  standalone.apply(parse(serialize(presets[1].values)))
  const snapshot = standalone.current
  assert.throws(() => standalone.apply(parse('{"program":false}')))
  assert.throws(() => standalone.number('bedLength', NaN))
  assert.equal(standalone.current, snapshot)
  assert.throws(() => save(store, { ...defaults, tire: 740, rim: 22 }))
  assert.deepEqual(reopen(store), presets[2].values)
  standalone.apply(defaults)
  standalone.travel('undo')
  assert.deepEqual(standalone.current, snapshot)
})
test('camera picks a visible contributor to the declaration, even after preview and release', (t) => {
  const model = truck()
  t.after(model.dispose)
  const camera = lens(shots.tail.eye, center, 16 / 9)
  for (const preview of [false, true, false]) {
    const p = model.evaluate({ ...defaults, bedLength: 1970 }, preview)
    const id = pickPart(p.artifact, camera, 16 / 9, 0.5, 0.456)!
    const part = p.parts.get(id)!
    assert.equal(part.id, 'gate', String(id))
    assert.ok(part.inputs.includes('bedLength'))
    assert.equal(model.path('bedLength').at(-1), 'bedLength')
    assert.equal(pickPart(p.artifact, camera, 16 / 9, 0.04, 0.05), undefined)
  }
})
