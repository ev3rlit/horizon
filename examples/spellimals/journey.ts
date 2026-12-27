import { z } from 'zod'
import { applyDraft, autoDraft, company, decision, seedType, type Decision, type Party } from './cards'
import { battle, combatRules, type Report } from './battle'

// The replay contains inputs and a compact verdict per round. Spell trees,
// proposals, enemy choices and the entire spatial simulation are regenerated.
const turn=z.strictObject({
  choice:decision,
  outcome:z.enum(['dawn','dusk','draw']),
  frame:z.int().min(1).max(combatRules.frames),
  damage:z.tuple([z.int().nonnegative(),z.int().nonnegative()]),
})
export const journal=z.strictObject({version:z.literal(2),seed:seedType,turns:z.array(turn)})
export type Journal=z.infer<typeof journal>
export type Turn=z.infer<typeof turn>
export type Journey={log:Journal;party:Party;round:number}

export function start(seed:number):Journey {
  seedType.parse(seed)
  return {round:1,log:{version:2,seed,turns:[]},party:{dawn:company(seed,'dawn'),dusk:company(seed,'dusk')}}
}
export function rally(log:{readonly turns:readonly Pick<Turn,'outcome'>[]}) {
  const winner=log.turns.at(-1)?.outcome
  if(!winner||winner==='draw')return
  let streak=0
  for(const turn of log.turns.slice(-4).reverse()){
    if(turn.outcome!==winner)break
    streak++
  }
  if(streak>=2)return {side:winner==='dawn'?'dusk' as const:'dawn' as const,barrier:(streak-1)*15}
}
export const open=(j:Journey)=>battle(j.log.seed,j.round,j.party,rally(j.log))
export function verdict(result:Report) {
  const damage:[number,number]=[0,0]
  for(const u of result.units) damage[Number(u.side==='dusk')]+=u.damage
  return {outcome:result.outcome, frame:result.frame, damage}
}
export function matches(result:Report, expected:Turn) {
  const actual=verdict(result)
  return actual.frame===expected.frame && actual.outcome===expected.outcome &&
    actual.damage.every((amount,i)=>amount===expected.damage[i])
}
function advance(party:Party,seed:number,round:number,choice:Decision):Party {
  const enemy=autoDraft(seed,round,'dusk',party.dusk)
  return {dawn:applyDraft(seed,round,'dawn',party.dawn,choice),dusk:applyDraft(seed,round,'dusk',party.dusk,enemy)}
}
export function next(j:Journey,result:Report,choice:Decision):Journey {
  if(result.round!==j.round||result.seed!==j.log.seed) throw Error('Stale reward')
  const entry=turn.parse({choice,...verdict(result)})
  const party=advance(j.party,j.log.seed,j.round,entry.choice)
  return {party,round:j.round+1,log:{...j.log,turns:[...j.log.turns,entry]}}
}

// Rebuild just the roster to resume a game. Watching the replay instead also
// simulates and checks every recorded battle, including the last time step.
export function resume(raw:unknown):Journey {
  const log=journal.parse(raw)
  let {party}=start(log.seed)
  for(const [i,entry] of log.turns.entries()) party=advance(party,log.seed,i+1,entry.choice)
  return {party,log,round:log.turns.length+1}
}
export function simulate(j:Journey, onTick?:(fight:ReturnType<typeof open>)=>void) {
  const fight=open(j)
  try {
    while(fight.tick()) onTick?.(fight)
    return fight.result()
  } finally {fight.dispose()}
}
export function replay(raw:unknown) {
  const log=journal.parse(raw)
  let j=start(log.seed)
  for(const entry of log.turns) {
    const report=simulate(j)
    if(!matches(report,entry)) throw Error('Replay diverged at round '+j.round)
    j=next(j,report,entry.choice)
  }
  return j
}
