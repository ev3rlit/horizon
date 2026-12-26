import {
  component,
  entity,
  event,
  increment,
  payload,
  ref,
  when,
} from '../../packages/engine/src/composition'
import { command, domainResult, integerInput } from '../../packages/engine/src/domains'
import { combatant, simultaneousStrikes } from '../../packages/engine/src/gameplay'
import { grant, network, replicate, serverOnly, type Network } from '../../packages/engine/src/network'

export function duel(shielded = false, health = [4, 4]): Network {
  const shared = { cost: 3, damage: 6, cooldown: '250ms' }
  const game = domainResult(
    combatant({ id: 'Ada', health: health[0], energy: 7 }),
    combatant({ id: 'Bo', health: health[1], energy: 7, shielded }),
    simultaneousStrikes({
      id: 'duelHit',
      strikes: [
        { id: 'arrowAda', actor: 'Ada', target: 'Bo', ...shared },
        { id: 'arrowBo', actor: 'Bo', target: 'Ada', ...shared },
      ],
    }),
    entity('Walker', component('x', 0), when(event('walk'), increment('x', payload()))),
    command('move', 'walk', 'Walker', 0, integerInput(-1, 1)),
    command('fireAda', 'arrowAda', 'Bo'),
    command('fireBo', 'arrowBo', 'Ada'),
  )
  if (!game.ok) throw new Error(JSON.stringify(game.error))
  return network(
    game.value,
    grant('Ada', 'move'),
    grant('Ada', 'fireAda', 'ability.cooldown', 'target.shielded'),
    grant('Bo', 'fireBo', 'ability.cooldown'),
    replicate(ref('Walker', 'x'), serverOnly()),
    ...['Ada', 'Bo'].flatMap((actor) =>
      ['health', 'energy', 'readyAt'].map((key) => replicate(ref(actor, key), serverOnly())),
    ),
  )
}
