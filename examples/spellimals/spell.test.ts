import assert from 'node:assert/strict'
import test from 'node:test'
import { cards } from './cards'
import { advance, collide, contact, crossing, launch, nearest, place, wall } from './flight'
import {
  compatible,
  compose,
  define,
  elements,
  flying,
  forms,
  motions,
  nodeCount,
  prepare,
  stream,
  type Edit,
  type Spell,
} from './spell'

function edit(id: string): Edit {
  const action = cards.get(id)?.action
  assert.ok(action?.kind === 'edit', id)
  return action.change
}
function weave(spell: Spell, id: string, seed = 1) {
  return compose(spell, edit(id), { card: id, round: 11 }, stream(seed))
}

test('the public move set covers all five forms, seven elements, eight paths and four edits', () => {
  assert.equal(forms.length, 5)
  assert.equal(elements.length, 7)
  assert.equal(motions.length, 8)
  const edits = [...cards.values()].map((c) => c.action).filter((a) => a.kind === 'edit')
  assert.equal(edits.length, 30)
  assert.deepEqual(
    new Set(edits.map((e) => e.change.op)),
    new Set(['append', 'insert', 'wrap', 'branch']),
  )
  assert.deepEqual(
    new Set([...cards.values()].map((c) => c.family)),
    new Set(['합류', '형태', '원소', '궤적', '발동', '시전', '효과', '능력', '규칙', '습성', '스킬', '패시브']),
  )
  for (const form of forms)
    for (const element of elements) {
      const root = define(form, element)
      for (const c of cards.values()) {
        if (c.action.kind !== 'edit' || !compatible(root, c.action.change).length) continue
        const next = weave(root, c.id)
        assert.equal(nodeCount(next), 2)
        assert.equal(nodeCount(root), 1)
        assert.deepEqual(prepare(next, 13), prepare(JSON.parse(JSON.stringify(next)), 13))
      }
    }
})
test('insert changes the position of the operation while append evaluates at the end', () => {
  const base = define('projectile', 'fire')
  const amplified = weave(base, 'amplify')
  const powers = new Set<number>()
  for (let seed = 0; seed < 32; seed++) powers.add(prepare(weave(amplified, 'power', seed), 10)[0].power)
  assert.deepEqual(powers, new Set([10 * 1.6 + 8, (10 + 8) * 1.6]))
  assert.deepEqual(base, define('projectile', 'fire'))
  assert.equal(amplified[0].parts.length, 1)
})
test('composition can branch on a previous branch, preserving lineage without aliasing edits', () => {
  const root = define('beam', 'light')
  const split = weave(root, 'split')
  const curved = weave(split, 'curve')
  assert.equal(curved[0], root[0])
  assert.notEqual(curved[1], split[1])
  assert.equal(curved[1].via?.parent, 0)
  assert.notEqual(curved[1].element, 'light')
  assert.equal(curved[1].parts[0].round, 11)
  assert.equal(split[1].parts.length, 0)
  const parents = new Set<number>()
  for (let seed = 0; seed < 32; seed++) parents.add(weave(curved, 'nova', seed)[2].via!.parent)
  assert.deepEqual(parents, new Set([0, 1]))
  const plan = prepare(curved, 10)
  assert.deepEqual(plan[0].children.hit, [1])
  assert.deepEqual(plan[1].paths, ['curve'])
  assert.equal(plan[1].volleys.length, 3)
  assert.throws(() => prepare([curved[1]], 10), /ancestry/)
})
test('wrap repeats a compiled invocation including its children and preserves their relative power', () => {
  const base = weave(weave(define('projectile', 'fire'), 'echo'), 'twin')
  const pattern = prepare(weave(base, 'split'), 20)
  assert.deepEqual(
    pattern[0].volleys.map((v) => v.delay),
    [0, 18, 0, 18],
  )
  assert.equal(pattern[0].volleys[3].ratio, 0.65 * 0.75)
  assert.equal(pattern[1].volleys[1].ratio, 0.37)
  assert.deepEqual(pattern[0].children.hit, [1])
  assert.deepEqual(compatible(base, edit('echo')), [])
  assert.deepEqual(compatible(base, edit('twin')), [])
  assert.deepEqual(compatible(base, edit('fire')), [])
  assert.throws(() => weave(base, 'echo'), /Empty/)
})
test('compatibility and schema reject effects that could not execute', () => {
  for (const form of forms) {
    const root = define(form, 'wind')
    for (const id of ['curve', 'pierce', 'seek', 'return'])
      assert.equal(compatible(root, edit(id)).length, Number(flying(form)))
    assert.deepEqual(compatible(weave(root, 'drain'), edit('drain')), [])
  }
  assert.throws(() =>
    compose(
      define('orb', 'wind'),
      { ...edit('split'), count: 4 } as Edit,
      { card: 'bad', round: 1 },
      stream(1),
    ),
  )
})
test('all trajectories diverge, stay finite, and terminate inside a bounded lifetime', () => {
  const paths = new Set<string>()
  for (const motion of motions) {
    const base = define('projectile', 'light')
    const node = prepare(motion === 'line' ? base : weave(base, motion), 15)[0]
    const from = place({ x: -195, z: 0 })
    const goal = { x: 195, z: 0 }
    const shot = launch(node, from, goal, 0)
    const samples = []
    while (advance(shot, node, from, { x: 100, z: 90 })) {
      assert.ok(Number.isFinite(shot.x + shot.y + shot.z))
      assert.ok(Math.abs(shot.x) <= wall.x && Math.abs(shot.z) <= wall.z)
      if (shot.age % 5 === 0) samples.push([shot.x, shot.y, shot.z])
      assert.ok(shot.age < 180)
    }
    paths.add(JSON.stringify(samples))
    if (motion === 'return') assert.ok(shot.returning)
    if (motion === 'bounce') assert.ok(shot.bounces < 2)
  }
  assert.equal(paths.size, 8)
})
test('swept contact accounts for height, stable nearest target, and elemental collision pairs', () => {
  const middle = { x: 0, z: 0 },
    a = place({ x: -100, z: 0 }),
    b = place({ x: 100, z: 0 })
  assert.equal(contact(a, b, middle, 4, 75), 0.5)
  assert.equal(contact({ ...a, y: 100 }, { ...b, y: 100 }, middle, 4, 75), Infinity)
  assert.equal(contact({ ...a, y: 101 }, { ...b, y: 51 }, middle, 5, 75), 0.52)
  assert.equal(contact(a, b, { x: 0, z: 4.1 }, 4, 75), Infinity)
  assert.equal(
    nearest(middle, [a, b], () => true),
    a,
  )
  assert.equal(
    nearest(middle, [a, b], (u) => u === b),
    b,
  )
  assert.equal(
    nearest(middle, [a, b], () => false),
    undefined,
  )
  for (const l of elements)
    for (const r of elements) assert.equal(collide(l, r), [l, r].sort().join('-') === 'fire-ice')
})
test('an accelerated pair can clash between samples while a higher shot clears the lower one', () => {
  const start = place({ x: -23, z: 0 }),
    end = place({ x: 23, z: 0 })
  const [pattern] = prepare(define('projectile', 'ice'), 10)
  const a = launch(pattern, start, end, 0),
    b = launch(pattern, end, start, 0)
  Object.assign(a, end)
  Object.assign(b, start)
  assert.deepEqual(crossing(a, b), place({ x: 0, z: 0 }))
  b.y = b.previous.y = 60
  assert.equal(crossing(a, b), undefined)
})
