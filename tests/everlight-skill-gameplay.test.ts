import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  effect,
  gameplay,
  type AbilitySystem,
  type Handle,
  type Result,
} from 'everlight-engine/gameplay'
import { battle } from '../examples/deskwar/battle'
import { distance, pads } from '../examples/deskwar/board'

function ok<T>(result: Result<T> | undefined) {
  assert.ok(result)
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    assert.fail(JSON.stringify(result))
  return result.value
}

function rejected(result: Result<unknown> | undefined, code: string) {
  assert.ok(result)
  assert.equal(result.status, 'Rejected')
  assert.equal(result.stateCommitted, false)
  assert.equal(result.failures[0].code, code)
}

test('Gather keeps a blocked grant across repeated orders and revokes it at the radius', (t) => {
  const game = battle()
  t.after(game.dispose)
  const clip = game.units.find((u) => u.side === 0 && u.kind === 'Clip')!
  const pad = pads[1]
  const grants = () => clip.actor.readGrants({ definition: 'Gather' })
  const stock = () => game.bases[0].read('Stock')
  const before = stock()
  Object.assign(clip, pad)
  ok(clip.actor.apply('Capture')) // Keeps the clip still and blocks activation for 1.6 seconds.
  game.command([clip], pad)
  game.step()
  const [first] = grants()
  assert.ok(first)
  game.command([clip], pad)
  game.step()
  assert.deepEqual(grants(), [first])
  assert.equal(stock(), before)

  clip.x = pad.x + 1.27
  assert.equal(distance(clip, pad), 1.27)
  game.step()
  assert.deepEqual(grants(), [])
  clip.x = pad.x + 1.26
  game.step()
  const [second] = grants()
  assert.ok(second)
  assert.notEqual(second, first)
  for (let tick = 5; tick < 32; tick++) {
    game.step()
    assert.deepEqual(grants(), [second])
    assert.equal(stock(), before)
  }
  game.step()
  assert.deepEqual(grants(), [second])
  assert.equal(stock(), before + 6)
})

const abilities = AbilityRuntime.processor()
const plan = compileGame(
  gameplay({
    definitions: [
      attributeSet('Battery', { id: 'Energy', base: 0 }),
      contribution('Cell', 'Energy', 1),
      effect('Recharge', { duration: 2, grantedTags: ['Busy.Recharge'] }),
      cast(
        'Charge',
        { cooldown: 'Recharge' },
        { op: 'commit', key: 'Pulse' },
        { op: 'apply', effect: 'Cell' },
      ),
    ],
    actors: ['Scout', 'Pilot'].map((id) => ({ id, attributes: ['Battery'] })),
  }),
  { processors: [abilities] },
)

// Another item may grant Charge to the same wearer. Keep the handle belonging to this slot.
function solarBelt(wearer: AbilitySystem) {
  let owned: Handle<'Ability'> | undefined
  return (equipped: boolean) => {
    if (!equipped) {
      if (owned) ok(wearer.revoke(owned))
      owned = undefined
      return
    }
    owned ??= ok(wearer.grant('Charge'))
    return wearer.tryActivate(owned)
  }
}

test('a solar belt charges once per cooldown and cannot pay after removal', (t) => {
  const run = plan.create()
  t.after(() => run.dispose())
  const scout = run.processor(abilities).actor('Scout')
  const belt = solarBelt(scout)
  ok(belt(true))
  const [first] = scout.readGrants()
  rejected(belt(true), 'Cooldown')
  assert.deepEqual(scout.readGrants(), [first])
  assert.equal(scout.read('Energy'), 1)
  run.advanceTo(2)
  ok(belt(true))
  assert.deepEqual(scout.readGrants(), [first])
  assert.equal(scout.read('Energy'), 2)
  run.advanceTo(4)
  belt(false)
  belt(false)
  assert.deepEqual(scout.readGrants(), [])
  rejected(scout.tryActivate(first), 'RemovedAbility')
  run.advanceTo(6)
  assert.equal(scout.read('Energy'), 2)
  ok(belt(true))
  const [second] = scout.readGrants()
  assert.ok(second)
  assert.notEqual(second, first)
  belt(false)
  rejected(belt(true), 'Cooldown')
  assert.equal(scout.read('Energy'), 3)
})

test('removing a belt preserves the same ability from another source and another wearer', (t) => {
  const run = plan.create()
  t.after(() => run.dispose())
  const scout = run.processor(abilities).actor('Scout')
  const pilot = run.processor(abilities).actor('Pilot')
  const spare = ok(scout.grant('Charge'))
  const belt = solarBelt(scout)
  ok(belt(true))
  const pilotBelt = solarBelt(pilot)
  ok(pilotBelt(true))
  assert.equal(scout.readGrants().length, 2)
  const [other] = pilot.readGrants()
  rejected(scout.revoke(other), 'ForeignHandle')
  belt(false)
  assert.deepEqual(scout.readGrants(), [spare])
  assert.deepEqual(pilot.readGrants(), [other])
  assert.equal(scout.read('Energy'), 1)
  assert.equal(pilot.read('Energy'), 1)
})
