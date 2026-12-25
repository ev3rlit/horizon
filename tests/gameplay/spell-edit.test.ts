import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileGame } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  inspectAbility,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'

const mark = s.effect('Brand', s.duration(s.seconds(3)), s.every(s.seconds(1), s.damage(2)))
const base = s.ability(
  'Branding',
  s.name('낙인'),
  s.named('Warmup', s.cue('Fire.Raise')),
  s.repeat(3, s.sequence(s.after(s.seconds(1)), s.named('Pulse', s.damage(s.target(), 12)))),
  s.apply(s.target(), mark),
)
const replacements = [
  s.name('큰 낙인'),
  s.replace(s.repeatCount(3), s.repeatCount(5)),
  s.modify(s.damage, s.multiply(1.5)),
  s.append(s.onComplete(s.explosion(s.radius(5), s.damage(100)))),
] as const
const other = s.compose(base, 'Greater', ...replacements)
const third = s.compose(
  other,
  'Quiet',
  s.remove(s.byLabel('Warmup')),
  s.modify(s.byLabel('Pulse'), s.multiply(2)),
  s.replace(s.byStep('apply'), s.cue('Bell')),
)
const magnitudes = (ability: s.Ability) =>
  s.inspect(ability).effects.map((e) => e.data.modifiers?.[0].magnitude)
const scalar = (value: number) => ({ kind: 'Scalar', value })
test('semantic edits affect one authored node before expansion and never mutate a shared effect', () => {
  assert.deepEqual(magnitudes(base), [scalar(-12), scalar(-2)])
  assert.deepEqual(magnitudes(other), [scalar(-18), scalar(-2), scalar(-100)])
  assert.deepEqual(magnitudes(third), [scalar(-36), scalar(-100)])
  assert.equal(s.inspect(base).instructions.filter((i) => i.step.op === 'wait').length, 3)
  assert.equal(s.inspect(other).instructions.filter((i) => i.step.op === 'wait').length, 5)
  assert.deepEqual(other.origin?.paths, [
    ['name'],
    ['steps', 1, 'count'],
    ['steps', 1, 'steps', 0, 'steps', 1, 'step', 'amount'],
    ['onComplete', 0],
  ])
  assert.equal(other.name, '큰 낙인')
  assert.equal(third.name, other.name)
  assert.equal(base.name, '낙인')
  assert.ok(Object.isFrozen(base.steps[1]) && Object.isFrozen(other.origin?.paths[2]))
  assert.equal(s.inspect(third).instructions.filter((i) => i.step.op === 'cue').length, 1)
  assert.deepEqual(s.inspect(other).instructions.at(-1)?.path, ['onComplete', 0])
  const applied = s.inspect(other).instructions.at(-1)?.step
  assert.ok(applied?.op === 'apply')
  assert.deepEqual(applied.area, { radius: 5, relation: 'enemy' })
})
test('the original, a derivative and its derivative link as independent definitions with ancestry', () => {
  const mod = AbilityRuntime.processor()
  const content = s.install(
    { definitions: [attributeSet('Stats', { id: 'Health', base: 300 })] },
    third,
    base,
    other,
  )
  const plan = compileGame(gameplay(content), { processors: [mod] })
  const inspected = inspectAbility(plan.ir, { kind: 'Ability', id: 'Quiet' })
  assert.equal(inspected.root, base.id)
  assert.deepEqual(
    inspected.ancestors.map((a) => a.from),
    ['Greater', 'Branding'],
  )
  assert.deepEqual(inspected.ancestors[1].paths, other.origin?.paths)
  assert.equal(content.definitions.filter((e) => (e as { id: string }).id === 'Brand').length, 1)
  const standalone = s.library(third)
  assert.deepEqual(standalone.origins, [])
  assert.equal(s.inspect(third).recipe.origin?.from, 'Greater')
})
test('serialized edits replay without callable selectors or positional paths', () => {
  for (const values of [JSON.parse(JSON.stringify(replacements)), parse(stringify(replacements))]) {
    const [head, ...rest] = values.map(s.readEdit)
    assert.deepEqual(s.compose(base, 'Greater', head, ...rest), other)
    assert.deepEqual(values[2].match, { kind: 'step', step: 'damage' })
  }
  const ore = s.ability('Mine', s.change(s.self(), 'Ore', 4))
  const rich = s.compose(ore, 'Rich', s.modify(s.change, s.multiply(3)), s.append(s.cue('Rock')))
  assert.deepEqual(magnitudes(rich), [scalar(12)])
  assert.deepEqual(magnitudes(ore), [scalar(4)])
  assert.deepEqual(s.inspect(rich).instructions.at(-1)?.step, { op: 'cue', tag: 'Rock' })
})
test('ambiguous, stale and ill-typed edits fail atomically and identify the failing selector', () => {
  const before = JSON.stringify(other)
  const fail = (code: string, first: s.Edit, ...rest: s.Edit[]) => {
    const result = s.composeResult(other, 'Broken', first, ...rest)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code)
    return result.error.path
  }
  assert.deepEqual(
    fail('spells.AmbiguousSelection', s.name('변경'), s.modify(s.damage, s.multiply(2))),
    ['edits', 1, 'match'],
  )
  assert.deepEqual(fail('spells.UnknownSelection', s.replace(s.repeatCount(3), s.repeatCount(7))), [
    'edits',
    0,
    'match',
  ])
  fail('spells.InvalidSelection', s.modify(s.byLabel('Warmup'), s.multiply(1.5)))
  fail('schema.invalid', s.remove(s.byStep('wait')), s.remove(s.byLabel('Pulse')))
  assert.equal(JSON.stringify(other), before)
  assert.equal(s.composeResult(base, base.id, s.name('복사')).ok, false)
  assert.throws(
    () => s.readEdit({ kind: 'modify', match: () => true, operation: s.multiply(2) }),
    TypeError,
  )
})

test('the short form supports anonymous inline effects and derivatives with deterministic, portable IDs', () => {
  function declare() {
    const burning = s.effect(
      s.duration(s.seconds(5)),
      s.every(s.seconds(1), s.damage(3)),
      s.stack({ by: s.source, maximum: 3 }),
      s.grantTag('State.Burning'),
      s.cue('Fire.Flame'),
    )
    const ritual = s.ability(
      s.name('불사조의 심판'),
      s.whileCasting(s.grantTag('State.Channeling')),
      s.sequence(
        s.cue('Fire.Raise'),
        s.repeat(
          3,
          s.transaction(
            s.pay(s.mana(10)),
            s.race(
              s.after(s.seconds(1)),
              s.interrupt(s.onEvent('Hit')),
              s.interrupt(s.onTag('State.Silenced')),
            ),
            s.onInterrupt(s.refund(s.currentPayment())),
            s.damage(s.target(), 12),
          ),
        ),
        s.cooldown(s.seconds(8)),
        s.apply(s.target(), burning, { stacks: 3 }),
      ),
    )
    const ancient = s.compose(
      ritual,
      s.replace(s.repeatCount(3), s.repeatCount(5)),
      s.modify(s.damage, s.multiply(1.5)),
      s.append(s.onComplete(s.explosion(s.radius(5), s.damage(100)))),
    )
    return { burning, ritual, ancient }
  }
  const { burning, ritual, ancient } = declare()
  s.ability(s.name('Created elsewhere'), s.cue('Tick'))
  assert.deepEqual(declare(), { burning, ritual, ancient })
  assert.notEqual(ritual.id, ancient.id)
  assert.equal(ancient.origin?.from, ritual.id)
  const body = (side: string) => ({ center: [0, 0, 0] as const, radius: 1, side })
  const data = s.install(
    {
      definitions: [
        attributeSet('Stock', { id: 'Mana', base: 60, min: 0 }, { id: 'Health', base: 300, min: 0 }),
      ],
      actors: [
        { id: 'Caster', attributes: ['Stock'], grants: [ancient.id], body: body('A') },
        { id: 'Aim', attributes: ['Stock'], body: body('B') },
      ],
    },
    ritual,
    ancient,
  )
  assert.equal(data.definitions.filter((d) => (d as { id: string }).id === burning.id).length, 1)
  const mod = AbilityRuntime.processor()
  const sim = compileGame(gameplay(parse(stringify(data))), { processors: [mod] }).create()
  const actor = sim.processor(mod).actor('Caster'),
    target = sim.processor(mod).actor('Aim')
  assert.equal(actor.tryActivate(actor.readGrants()[0], target).status, 'Succeeded')
  for (let i = 1; i <= 10; i++) sim.advanceTo(i)
  assert.equal(target.read('Health'), 65)
  assert.equal(actor.read('Mana'), 10)
  sim.dispose()
})

test('adding variants in separate installation steps reuses definitions, retains ancestry and rejects conflicts', () => {
  const initial = s.install({ definitions: [attributeSet('Stats', { id: 'Health', base: 300 })] }, base)
  const next = s.install(JSON.parse(JSON.stringify(initial)), other)
  const content = s.install(next, third)
  assert.deepEqual(s.install(content, other, third), content)
  assert.equal(initial.origins?.length, 0)
  assert.equal(next.origins?.length, 1)
  assert.equal(content.origins?.length, 2)
  const plan = compileGame(gameplay(content), { processors: [AbilityRuntime.processor()] })
  assert.equal(inspectAbility(plan.ir, { kind: 'Ability', id: third.id }).root, base.id)
  assert.equal(content.definitions.filter((d) => (d as { id: string }).id === mark.id).length, 1)
  assert.throws(() => s.install(content, s.effect(mark.id, s.damage(42))), /Conflicting definitions/)
  assert.throws(() => s.install(content, s.ability(base.id, s.cue('Other'))), /Conflicting definitions/)
  assert.deepEqual(s.install(initial, other), next)
})

test('effect derivatives select attributes, including caller and periodic contributions, in edit order', () => {
  const weak = s.compose(s.contactDamage, 'Dull', s.damage(2))
  const training = s.compose(weak, 'Train', s.change('Health', 0))
  const tip = s.compose(
    s.impact,
    'Blunt',
    s.replace(s.byLabel('Contact'), s.apply(s.target(), training)),
  )
  const slow = s.effect(
    'Chill',
    s.duration(s.seconds(3)),
    s.every(s.seconds(1), s.damage(2), s.change('Pace', -1)),
  )
  const blizzard = s.compose(slow, 'Winter', s.change('Pace', -4), s.damage(7))
  assert.deepEqual(blizzard.origin?.paths, [
    ['parts', 1, 'changes', 1],
    ['parts', 1, 'changes', 0],
  ])
  assert.deepEqual(blizzard.parts[1], s.every(s.seconds(1), s.damage(7), s.change('Pace', -4)))
  assert.deepEqual(slow.parts[1], s.every(s.seconds(1), s.damage(2), s.change('Pace', -1)))
  assert.deepEqual(s.readEffect(parse(stringify(blizzard))), blizzard)
  assert.deepEqual(s.library(blizzard).origins, [])
  const parent = s.install({ definitions: [attributeSet('Life', { id: 'Health', base: 12 })] }, s.impact)
  const variants = s.install(parent, weak, tip)
  const plan = compileGame(gameplay(variants), { processors: [AbilityRuntime.processor()] })
  const line = inspectAbility(plan.ir, { kind: 'Effect', id: training.id })
  assert.equal(line.root, s.contactDamage.id)
  assert.deepEqual(
    line.ancestors.map((entry) => entry.from),
    [weak.id, s.contactDamage.id],
  )
  assert.deepEqual(s.inspect(tip).effects[0].data.modifiers?.[0].magnitude, scalar(0))
  assert.equal(s.inspect(s.impact).effects[0].data.modifiers?.[0].magnitude.kind, 'SetByCaller')
  assert.deepEqual(s.install(variants, weak, tip), variants)
})
test('an effect edit must resolve to exactly one contribution of the requested attribute', () => {
  const mixed = s.effect('Two', s.damage(2), s.callerChange('Health', 'Bonus'))
  for (const [change, code] of [
    [s.damage(3), 'AmbiguousSelection'],
    [s.change('Mana', 3), 'UnknownSelection'],
  ] as const) {
    const result = s.composeResult(mixed, 'Other', change)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'spells.' + code)
    assert.deepEqual(result.error.path, ['edits', 0])
  }
  assert.throws(() => s.compose(mixed, mixed.id, s.damage(3)))
  assert.throws(() => s.library({ ...mixed, origin: { from: mixed.id, paths: [['parts', 1]] } }))
  if (false) {
    // @ts-expect-error an effect has no destination of its own
    s.compose(mixed, s.damage(s.target(), 4))
    // @ts-expect-error a modifier is not an ability edit
    s.compose(s.impact, s.damage(4))
  }
})
test('schema extensions retain previously serialized identities for local abilities and variants', () => {
  const original = s.ability(s.cue('X'))
  assert.equal(original.id, 'Local.ability.1bj4wid0d3loc')
  assert.equal(s.compose(original, s.append(s.cue('Y'))).id, 'Local.ability.3vf0dyzf5anm5')
})
