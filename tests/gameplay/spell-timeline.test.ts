import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame, type ProcessorNotice } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'

const joins = ['sequence', 'parallel', 'race'] as const
type Join = (typeof joins)[number]
type Mark = { at: number; ink: number }
type Timeline = { step: s.Step; end: number; marks: Mark[] }

// Compute absolute impact times without consulting the compiled program, its
// cursors or its clock. Unique powers of two keep independent deadlines distinct.
function timeline(tree: Join[], node = 0): Timeline {
  if (node >= tree.length) {
    const leaf = node - tree.length
    const delay = 2 ** ((leaf * 5 + 2) % (tree.length + 1))
    const ink = 2 ** leaf
    return {
      step: s.sequence(s.after(s.microseconds(delay)), s.change(s.self(), 'Ink', ink)),
      end: delay,
      marks: [{ at: delay, ink }],
    }
  }
  const left = timeline(tree, node * 2 + 1),
    right = timeline(tree, node * 2 + 2)
  const kind = tree[node]
  if (kind === 'sequence')
    return {
      step: s.sequence(left.step, right.step),
      end: left.end + right.end,
      marks: [...left.marks, ...right.marks.map(({ at, ink }) => ({ at: at + left.end, ink }))],
    }
  const end = kind === 'parallel' ? Math.max(left.end, right.end) : Math.min(left.end, right.end)
  return {
    step: s[kind](left.step, right.step),
    end,
    marks: [...left.marks, ...right.marks].filter((mark) => mark.at <= end),
  }
}

const mod = AbilityRuntime.processor()
function verify(tree: Join[]) {
  const { step, end, marks } = timeline(tree)
  marks.sort((a, b) => a.at - b.at)
  const bonus = 2 ** (tree.length + 1)
  const recipe = s.ability('Engrave', step, s.onComplete(s.change(s.self(), 'Ink', bonus)))
  const source = s.install(
    {
      actors: [{ id: 'Scribe', attributes: ['Stock'], grants: [recipe.id] }],
      definitions: [attributeSet('Stock', { id: 'Ink', base: 0 })],
    },
    recipe,
  )
  const plan = compileGame(gameplay(source), { processors: [mod] })
  const ticks: number[] = []
  const onNotice = (n: ProcessorNotice) => {
    if (n.name === 'Executed') ticks.push(n.tick)
  }
  const whole = plan.create({ seed: 77, onNotice })
  const actor = whole.processor(mod).actor('Scribe')
  const start = actor.tryActivate(actor.readGrants()[0])
  assert.equal(start.status, 'Succeeded', tree.join('/'))
  const save = (run: typeof whole) => JSON.parse(JSON.stringify(run.snapshot()))
  let split = plan.restore(save(whole))
  whole.advanceToTick(end + 1)
  assert.deepEqual(ticks, [...marks.map((m) => m.at), end], tree.join('/'))
  let total = 0
  for (const { at, ink } of marks) {
    assert.equal(split.nextTick, at, tree.join('/'))
    split.advanceToTick(at)
    total += ink + (at === end ? bonus : 0)
    assert.equal(split.processor(mod).actor('Scribe').read('Ink'), total, tree.join('/'))
    const data = save(split)
    split.dispose()
    split = plan.restore(data)
  }
  split.advanceToTick(end + 1)
  assert.equal(actor.read('Ink'), total)
  assert.equal(split.nextTick, null)
  assert.deepEqual(actor.resourcesInUse(), { scheduled: 0, subscriptions: 0, cues: 0, active: 0 })
  assert.deepEqual(save(split), save(whole), tree.join('/'))
  whole.dispose()
  split.dispose()
}

test('all 27 two-level compositions agree with the timing model after every save and resume', () => {
  for (const root of joins)
    for (const left of joins) for (const right of joins) verify([root, left, right])
})
test('deep races retain earlier work and cancel only outstanding branches', () => {
  for (const count of [7, 15])
    for (const root of joins) {
      verify(Array.from({ length: count }, (_, i) => joins[(i + joins.indexOf(root)) % 3]))
    }
})
