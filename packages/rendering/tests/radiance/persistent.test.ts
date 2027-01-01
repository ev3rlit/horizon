import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { archive, checkGroup } from '../../tools/radiance-04/archive'
import { median, repetitions, shift } from '../../tools/radiance-04/measure'
import { command, courses } from '../../tools/radiance-04/foreground'
import { element, stable, count } from '../../tools/radiance-04/movement'

test('04 ledger verifies raw bytes, missing runs, duplicate entries and accidental replacement', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'radiance-04-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'samples.json.gz')
  const names = ['a', 'b', 'c']
  const record = archive(root, names, (name, i) => JSON.stringify({ name, i }))
  record.save(path)
  assert.throws(() => record.save(path))
  assert.throws(() => archive(path, ['a', 'b']))
  assert.throws(() => archive(path, ['a', 'b', 'c', 'd']))
  const log = archive(path, names)
  for (const name of names) assert.equal(log.get(name), record.get(name))
  assert.throws(() => log.get('d'))
  const rows = JSON.parse(gunzipSync(readFileSync(path)).toString())
  const copy = join(root, 'copy.json.gz')
  writeFileSync(copy, gzipSync(JSON.stringify([...rows, rows[0]])))
  assert.throws(() => archive(copy, names))
  rows[2].text = rows[0].text
  writeFileSync(copy, gzipSync(JSON.stringify(rows)))
  assert.throws(() => archive(copy, names))
})
test('04 sessions cannot substitute a replay of a prior session for a new trial', () => {
  const group = [1, 2, 3].map((trial) => ({ trial, session: 'fresh' + trial }))
  checkGroup(group.toReversed())
  assert.throws(() => checkGroup(group.slice(1)))
  assert.throws(() => checkGroup([group[0], group[1], { ...group[2], trial: 1 }]))
  assert.throws(() => checkGroup([group[0], group[1], { ...group[2], session: group[0].session }]))
  assert.throws(() => checkGroup([group[0], group[1], { ...group[2], session: '' }]))
})
test('04 median keeps independent trials equally weighted and uses prior calibration for block length', () => {
  const sample = [44, 0, 2, 1]
  assert.equal(median(sample), 1.5)
  assert.equal(median([0.1, 1, 100]), 1)
  assert.deepEqual(shift(sample, 2), [2, 1, 44, 0])
  assert.deepEqual(sample, [44, 0, 2, 1])
  assert.throws(() => median([]))
  assert.throws(() => median([1, Infinity, 3]))
  assert.equal(repetitions(0), 101)
  assert.equal(repetitions(0.5), 80)
  assert.equal(repetitions(50), 9)
  assert.equal(repetitions(500), 3)
  assert.equal(repetitions(2000), 1)
  assert.throws(() => repetitions(-1))
})

test('04 foreground exercises twenty paired district and full transitions, descent and a right angle turn', () => {
  for (const course of courses) {
    const inputs = Array.from({ length: 720 }, (_, i) => command(course, i))
    const changes = inputs.filter((x, i) => i > 0 && x.frame.off !== inputs[i - 1].frame.off)
    assert.deepEqual(
      inputs.filter((x) => x.changed),
      changes,
    )
    if (course === 'district' || course === 'blackout') {
      assert.equal(changes.length, 40)
      for (const [i, c] of changes.entries()) {
        assert.equal(c.frame.off, i % 2 === 0)
        const end: number = course === 'district' ? 1000 : stable
        assert.equal(c.changed, end)
        for (const id of [0, 999, 1000, stable - 1, stable, count - 1])
          assert.equal(element(id, c.frame).radiance === 0, c.frame.off && (id < end || end === stable))
      }
    } else assert.equal(changes.length, 0)
    if (course === 'descent') {
      assert.deepEqual(inputs[0].eye, [20, 25, 512])
      assert.deepEqual(inputs.at(-1)!.eye, [20, 25, 10])
    }
    if (course === 'turn') {
      const a = inputs[179],
        b = inputs[180]
      assert.deepEqual(a.eye, inputs[360].eye)
      assert.notDeepEqual(a.eye, b.eye)
      assert.equal(
        a.direction.reduce<number>((sum, v, i) => sum + v * b.direction[i], 0),
        0,
      )
    }
  }
})
