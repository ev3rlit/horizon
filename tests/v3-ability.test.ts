import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { compileGame, game, records, rows as r } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  gameplayPorts,
  spells as s,
  type Result,
} from 'everlight-engine/gameplay'
import { ui, navigation, type Route } from 'everlight-engine/ui'
import { EngineFault, type Result as Outcome } from 'everlight-engine/result'
import { layoutFrame } from '@everlight/game-ui/portable'
import { connectPages } from '@everlight/game-ui/dom'

function ok<T>(out: Outcome<T>) {
  if (!out.ok) throw new EngineFault(out.error)
  return out.value
}
function paid<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    assert.fail(JSON.stringify(result))
  return result.value
}

const gas = AbilityRuntime.processor()
const rules = r.rules(records('ActionBar', 1, z.strictObject({ slot: z.int() })), gameplayPorts(gas))
const wait = s.effect('Recovery', s.duration(s.seconds(2)), s.grantTag('Cooldown.Recovery'))
const potion = s.ability(
  'Drink',
  s.commit('Drink', s.pay(s.cost('Potions', 1))),
  s.change(s.self(), 'Health', 30),
)
const spell = (name: string, amount: number) =>
  s.ability(
    name,
    s.commit('Cast', s.pay(s.cost('Mana', amount)), { cooldown: wait.id }),
    s.change(s.self(), 'Health', 40),
  )
const content = gameplay(
  s.install(
    {
      definitions: [
        attributeSet(
          'Vitals',
          { id: 'Health', base: 40, min: 0, max: 100 },
          { id: 'Mana', base: 5, min: 0 },
          { id: 'Potions', base: 1, min: 0 },
        ),
      ],
      actors: [{ id: 'Scout', attributes: ['Vitals'], grants: [potion.id] }],
    },
    potion,
    wait,
    spell('Mend', 2),
    spell('GreaterMend', 3),
  ),
)
const actionBar = rules.declare(
  { slot: 0 },
  {
    data: {},
    views: {
      health: r.op('attribute', 'Scout', 'Health'),
      mana: r.op('attribute', 'Scout', 'Mana'),
      potions: r.op('attribute', 'Scout', 'Potions'),
      quote: r.op('activation', 'Scout', 0, null),
      lock: r.op('cooldown', 'Scout', 0),
    },
    guards: { use: r.get(r.view('quote'), 'allowed') },
    commands: { use: [r.invoke('activate', 'Scout', 0, null, null)] },
  },
)
const gamePlan = compileGame(game(content, actionBar), { processors: [gas, rules] })
const action = ui.ref('battle', 'activate', 1)
const numeric = ['health', 'mana', 'potions', 'cost', 'remaining', 'progress']
const display = ok(
  ui.compile(
    ui.define({
      kind: 'widget',
      id: 'ability',
      version: 1,
      inputs: {
        ...Object.fromEntries(numeric.map((k) => [k, { type: 'number' }])),
        resource: { type: 'string' },
        reason: { type: 'string' },
        disabled: { type: 'boolean' },
        grant: { type: 'number' },
      },
      effects: { activate: action },
      body: ui.group(
        'bar',
        [
          ...[...numeric, 'resource', 'reason'].map((k) => ui.text(k, ui.input(k))),
          ui.control('slot', {
            role: 'button',
            name: '회복',
            disabled: ui.input('disabled'),
            outputs: { activate: ui.request('activate', { grant: ui.input('grant') }) },
          }),
        ],
        { layout: ui.distribute('block') },
      ),
    }),
    {},
    { providers: [action] },
  ),
)

// The UI takes the record query path. Its independent oracle reads the actual GAS owner.
function attach(run: ReturnType<typeof gamePlan.create>) {
  const system = run.processor(gas).actor('Scout')
  const bar = run.processor(rules)
  function sample() {
    const quote = bar.read('quote') as ReturnType<typeof system.readActivation>
    const lock = (bar.read('lock') as ReturnType<typeof system.readCooldown>)[0]
    const [resource, cost] = Object.entries(quote.payment!.base)[0]
    return {
      health: bar.read('health'),
      mana: bar.read('mana'),
      potions: bar.read('potions'),
      cost,
      resource,
      remaining: lock?.remaining ?? 0,
      progress: lock?.progress ?? 1,
      reason: quote.failures.map((f) => f.code).join(','),
      disabled: !quote.allowed,
      grant: system.readGrants()[0].id,
    }
  }
  const session = ok(
    ok(
      display.prepare(
        {
          id: 'battle',
          inputs: sample(),
          allowed: (ref, args) =>
            ref.id === action.id &&
            args.grant === system.readGrants()[0].id &&
            system.readActivation(system.readGrants()[0]).allowed,
          request: () => bar.command('use'),
        },
        { mode: 'live' },
      ),
    ).commit(),
  )
  function inspect() {
    const frame = layoutFrame(session.read(), 240, 360)
    const shown = Object.fromEntries(
      frame.items.map((item) => [
        item.key.split('/').at(-1)!,
        item.role === 'button' ? item.disabled : item.text,
      ]),
    )
    const [grant] = system.readGrants()
    const quote = system.readActivation(grant)
    const cooldown = system.readCooldown(grant)[0]
    const [resource, cost] = Object.entries(quote.payment!.base)[0]
    assert.deepEqual(shown, {
      health: String(system.read('Health')),
      mana: String(system.read('Mana')),
      potions: String(system.read('Potions')),
      resource,
      cost: String(cost),
      remaining: String(cooldown?.remaining ?? 0),
      progress: String(cooldown?.progress ?? 1),
      slot: !quote.allowed,
      reason: quote.failures.map((f) => f.code).join(','),
    })
    return shown
  }
  function refresh() {
    ok(session.update(sample()))
    return inspect()
  }
  const slot = session.read()!.children.at(-1)!.key
  return {
    system,
    session,
    slot,
    sample,
    refresh,
    inspect,
    equip(name: string) {
      paid(system.revoke(system.readGrants()[0]))
      paid(system.grant(name))
      return refresh()
    },
    use() {
      const key = session.begin(slot)!
      assert.ok(session.release(key))
      assert.equal(session.release(key), false)
      return refresh()
    },
    close() {
      session.dispose()
      run.dispose()
    },
  }
}
test('W08 one slot follows the grant, price, rejection and exact debit instead of a cached quote', (t) => {
  const run = gamePlan.create()
  const hud = attach(run)
  t.after(hud.close)
  const fresh = run.snapshot()
  const before = hud.inspect()
  assert.deepEqual([before.resource, before.cost, before.health], ['Potions', '1', '40'])
  assert.deepEqual(run.snapshot(), fresh)
  const drank = hud.use()
  assert.deepEqual(
    [drank.health, drank.potions, drank.mana, drank.reason],
    ['70', '0', '5', 'InsufficientResource'],
  )
  assert.equal(hud.session.begin(hud.slot), undefined)
  assert.equal(run.processor(rules).command('use'), false)
  assert.equal(hud.equip('Mend').cost, '2')
  const held = hud.session.begin(hud.slot)!
  const changed = hud.equip('GreaterMend')
  assert.deepEqual([changed.resource, changed.cost], ['Mana', '3'])
  assert.equal(hud.session.release(held), false)
  const cast = hud.use()
  assert.deepEqual(
    [cast.health, cast.mana, cast.remaining, cast.reason],
    ['100', '2', '2', 'InsufficientResource,Cooldown'],
  )
  assert.equal(hud.session.inspect().requests, 2)
  run.advanceTo(2)
  assert.equal(hud.refresh().reason, 'InsufficientResource')
})
test('W08 a paused modal owns input, GAS time survives save and resumes at the exact expiry tick', (t) => {
  const run = gamePlan.create()
  const hud = attach(run)
  t.after(hud.close)
  hud.equip('Mend')
  const cast = hud.use()
  assert.deepEqual([cast.health, cast.mana, cast.remaining, cast.progress], ['80', '3', '2', '0'])
  run.advanceToTick(1)
  assert.equal(hud.refresh().remaining, '1.999999')
  run.advanceToTick(500000)
  assert.equal(hud.refresh().progress, '0.25')
  const nav = navigation<Route>([
    { id: 'game', order: 0, input: 'normal' },
    { id: 'help', order: 1, input: 'exclusive', hold: true },
  ])
  const pages = connectPages(
    nav,
    { id: 'hud', layer: 'game' },
    {
      source: () => ({
        read: () => layoutFrame(hud.session.read(), 240, 360),
        subscribe: hud.session.subscribe,
      }),
      hold: (paused) => hud.system.setPaused(paused).status === 'Succeeded',
      paint() {},
    },
  )
  assert.ok(pages.push({ id: 'help', layer: 'help' }, 'open'))
  assert.equal(pages.inspect().input?.route.id, 'help')
  assert.ok(pages.push({ id: 'details', layer: 'help' }, 'open'))
  assert.ok(pages.back())
  assert.equal(run.tick, 500000)
  assert.equal(hud.refresh().remaining, '1.5')
  // A separately advancing host clock must not consume the held actor's cooldown.
  run.advanceToTick(1500000)
  assert.equal(hud.refresh().remaining, '1.5')
  assert.ok(pages.back())
  assert.equal(pages.inspect().held, false)
  pages.dispose()
  assert.equal(hud.session.inspect().subscriptions, 0)
  const restored = gamePlan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  const copy = attach(restored)
  t.after(copy.close)
  assert.deepEqual(copy.inspect(), hud.inspect())
  for (const [sim, panel] of [
    [run, hud],
    [restored, copy],
  ] as const) {
    sim.advanceToTick(2999999)
    assert.equal(panel.refresh().reason, 'Cooldown')
    assert.equal(panel.session.begin(panel.slot), undefined)
    sim.advanceToTick(3000000)
    assert.equal(panel.refresh().reason, '')
    const next = panel.use()
    assert.deepEqual([next.health, next.mana, next.remaining], ['100', '1', '2'])
  }
})
test('W08 a malformed quote never publishes a partially refreshed set of readings', (t) => {
  const run = gamePlan.create()
  const hud = attach(run)
  t.after(hud.close)
  const before = hud.session.read()
  let updates = 0
  hud.session.subscribe(() => updates++)
  assert.ok(run.processor(rules).command('use'))
  const after = hud.sample()
  assert.equal(hud.session.update({ ...after, remaining: 'unavailable' }).ok, false)
  assert.equal(hud.session.read(), before)
  assert.equal(updates, 0)
  assert.equal(hud.session.dispatch(hud.slot, 'activate').ok, false)
  assert.equal(hud.session.inspect().requests, 0)
  assert.equal(hud.refresh().health, '70')
  assert.equal(updates, 1)
})

test('W08 a missing grant cannot tear the view or redirect input, and headless commands leave the same checkpoint', (t) => {
  const run = gamePlan.create()
  const direct = gamePlan.create()
  const hud = attach(run)
  t.after(hud.close)
  t.after(() => direct.dispose())
  const held = hud.session.begin(hud.slot)!
  const previous = hud.session.read()
  const other = direct.processor(gas).actor('Scout')
  for (const actor of [hud.system, other]) paid(actor.revoke(actor.readGrants()[0]))
  assert.throws(() => hud.refresh(), /Missing ability/)
  assert.equal(hud.session.read(), previous)
  for (const actor of [hud.system, other]) paid(actor.grant('Mend'))
  assert.equal(hud.session.release(held), false)
  assert.equal(hud.session.inspect().requests, 0)
  hud.refresh()
  hud.use()
  assert.ok(direct.processor(rules).command('use'))
  for (const tick of [1, 750000, 2000000]) {
    run.advanceToTick(tick)
    direct.advanceToTick(tick)
    hud.refresh()
    assert.deepEqual(run.snapshot(), direct.snapshot())
  }
})
