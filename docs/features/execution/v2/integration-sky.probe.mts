// Only the shared sky and view schedule are comparable to the existing valley example.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRecordingDevice } from '@everlight/rendering/device'
import { advance, battle, take } from '../../../../examples/rendering/execution/battle.ts'
import { valley } from '../../../../examples/rendering/execution/valley.ts'

const load = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const frames: [number, number][] = load('integration-input.json').frames
const expected: number[][] = load('integration-expected.json').display
for (const reverse of [false, true]) {
  const match = battle('east')
  const device = createRecordingDevice()
  const v = await valley(match, device, 2)
  const views = reverse ? [...v.list].reverse() : v.list
  const submits = () => device.commands.filter((c) => c.kind === 'submit').length
  let previous = 0
  try {
    for (const [seq, [tick, cycleBudget]] of frames.entries()) {
      const at = Math.round((tick * 1000000) / 120)
      if (seq) advance(match, seq - 1, previous, at)
      const pin = take(v.binding.pin())
      assert.equal(pin.stamp.at, at)
      const request = {
        seq,
        time: at / 1e6,
        delta: (at - previous) / 1e6,
        committedThrough: at,
        views,
        cycleBudget,
        world: v.base,
      }
      const before = submits()
      const shown = take(await v.display.render(request))
      const sky = shown.group.cycles.find((d) => d.id === 'sky.make')!
      assert.deepEqual(
        shown.group.views,
        views.map((view) => view.id),
      )
      const row = [
        seq,
        shown.inputTick,
        pin.stamp.revision,
        sky.parts,
        sky.charged,
        sky.part,
        sky.completed,
        submits() - before,
      ]
      // Column 7 (source tick of visible data) needs the separate capture trace in joint 03.
      assert.deepEqual(
        row,
        expected[seq].filter((_, i) => i !== 7),
      )
      const after = submits()
      assert.equal(take(await v.display.render(request)).execution.notices.length, 0)
      assert.equal(submits(), after)
      console.log(JSON.stringify([reverse ? 'BA' : 'AB', ...row]))
      previous = at
    }
    assert.deepEqual(v.failures, [])
  } finally {
    v.close()
    match.dispose()
    assert.deepEqual(device.live, [])
  }
}
