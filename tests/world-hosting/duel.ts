import { hosting } from '../../packages/engine/src/public'
import { take } from './h2-fixed'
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

export function arena(source: 'manual' | 'virtual', shielded = false, health?: number[]) {
  return arenaWithPolicy(source, duel(shielded, health))
}
export function arenaWithPolicy(source: 'manual' | 'virtual', policy: Network) {
  const rooms = hosting.roomFragment('duel', {
    version: 1,
    rooms: [
      {
        id: 'match',
        world: 'Duel',
        owner: 'worldRuntime',
        driver: { kind: source, source },
        publish: { replication: 'policy', after: 'step' },
        recovery: 'volatile',
        commands: { version: 2, boundary: 'beforeStep', history: 8 },
        timing: {
          seats: ['left', 'right'],
          decisionSteps: 12,
          levels: [{ action: 'move', neutral: 0, holdSteps: 2 }],
          simultaneous: [{ actions: ['fireAda', 'fireBo'], resolve: 'duelHit' }],
        },
      },
    ],
  })
  const project = {
    version: 1,
    definitions: [{ id: 'Duel', game: policy.game, clock: { source, hz: 120 } }],
  }
  return take(hosting.compileHosting(rooms, project, { policy }))
}

export function submit(
  player: hosting.CommandConnection,
  sequence: number,
  id: string,
  value?: number,
): hosting.CommandRequest {
  return {
    version: 2,
    scope: player.scope,
    epoch: player.epoch,
    kind: 'submit',
    sequence,
    id,
    ...(value !== undefined && { value }),
  }
}
