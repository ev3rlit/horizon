import { restoreGame } from '../../src/engine/composition/index.js'
import type { Result } from '../../src/engine/gameplay/index.js'
import { arena, cast, module, options, Silence } from './arena.js'
import { AncientFireRitual, FireRitual } from './ritual.js'

const ok = <T>(result: Result<T>) => {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw new Error(JSON.stringify(result))
  return result.value
}
const rows = []
for (const ritual of [FireRitual, AncientFireRitual]) {
  const ancient = ritual === AncientFireRitual
  const plan = ancient ? arena(60, 300) : arena()
  const run = plan.create(),
    actors = run.processor(module)
  ok(cast(actors.actor('Mage'), actors.actor('Ogre'), ritual))
  run.advanceTo(1)
  run.advanceTo(1.65)
  const save = JSON.stringify(run.snapshot())
  run.dispose()

  for (const ending of ['피격', '침묵', '완주']) {
    const sim = restoreGame(JSON.parse(save), {}, options),
      api = sim.processor(module)
    const mage = api.actor('Mage')
    if (ending === '피격') ok(mage.send({ tag: 'Hit.Physical' }))
    if (ending === '침묵') ok(mage.apply(Silence.id))
    const end = ancient ? 5 : 3
    for (let t = 2; t <= end + 5; t++) sim.advanceTo(t)
    rows.push({
      능력: ritual.name,
      분기: ending,
      마나: mage.read('Mana'),
      주대상: api.actor('Ogre').read('Health'),
      근처적: api.actor('Scout').read('Health'),
      아군: api.actor('Ally').read('Health'),
      재사용대기: mage.readTagCount('Cooldown'),
    })
    sim.advanceTo(end + 8)
    if (mage.readTagCount('Cooldown') || mage.resourcesInUse().scheduled)
      throw new Error('Unreleased timer')
    sim.dispose()
  }
}
console.table(rows)
