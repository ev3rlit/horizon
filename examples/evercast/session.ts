import {z} from 'zod'
import {accepts, autoDraft, cards, offer, requiresTarget, selection, type Decision, type PickCard} from './cards'
import {combatRules} from './battle'
import {journal, next, open, resume, start, type Journey} from './journey'

export const openingSeed=47341
const checkpoint=z.strictObject({
  log:journal, frame:z.int().min(0).max(combatRules.frames), started:z.boolean(),
  rerolls:z.int().min(0).max(3), picks:z.array(selection).max(4),
})
export type Phase='ready'|'battle'|'paused'|'result'|'draft'

// Input state stays outside the deterministic world. A replay can therefore
// borrow the screen while the original session (including its hand) is frozen.
export function session(journey:Journey,started=false) {
  const fight=open(journey)
  const {seed,round,party:{dawn}}=fight
  const limit=dawn.rules.cardPickCount
  let phase:Phase=started?'battle':'ready'
  let rerolls=0
  let hand=offer(seed,round,'dawn',dawn)
  let picks:PickCard[]=[]
  const pending=()=>picks.find(p=>requiresTarget(cards.get(p.card)!) && p.target===undefined)
  const complete=()=>picks.length===limit && !pending()

  function toggle() {
    if(phase==='battle') phase='paused'
    else if(phase==='paused'||phase==='ready') phase='battle'
  }
  function tick() {
    if(phase!=='battle'||!fight.tick()) return false
    if(fight.outcome) phase='result'
    return true
  }
  function choose(id:string) {
    if(phase!=='draft'||!hand.some(c=>c.id===id)) return false
    const index=picks.findIndex(p=>p.card===id)
    if(index>=0) picks.splice(index,1)
    else if(limit===1) picks=[{card:id}]
    else if(picks.length<limit) picks.push({card:id})
    else return false
    return true
  }
  function target(id:number) {
    const current=pending()
    if(!current || !dawn.units[id] || !accepts(dawn.units[id],cards.get(current.card)!))return false
    current.target=id
    return true
  }
  function reroll() {
    if(phase!=='draft'||rerolls>=dawn.rules.cardRerollCount)return false
    hand=offer(seed,round,'dawn',dawn,++rerolls)
    picks=[]
    return true
  }
  function draft() {if(phase==='result')phase='draft'}
  function auto() {return autoDraft(seed,round,'dawn',dawn)}
  function advance(choice:Decision={picks,rerolls}) {
    return next(journey,fight.result(),choice)
  }
  const save=()=>JSON.stringify({log:journey.log,frame:fight.frame,started:phase!=='ready',picks,rerolls})
  return {
    fight,journey,get phase(){return phase},get picks(){return picks},get hand(){return hand},
    get pending(){return pending()?.card},get rerolls(){return rerolls},
    toggle,tick,choose,target,reroll,complete,draft,auto,advance,save,
  }
}
export type Session=ReturnType<typeof session>

export function restore(data:string|null) {
  if(!data)return session(start(openingSeed))
  const saved=checkpoint.parse(JSON.parse(data))
  const run=session(resume(saved.log),saved.started)
  try {
    while(run.fight.frame<saved.frame)if(!run.tick())throw Error('Invalid frame')
    if(run.fight.outcome) run.draft()
    else if(saved.started)run.toggle()
    for(let i=0;i<saved.rerolls;i++) if(!run.reroll())throw Error('Invalid reroll')
    for(const p of saved.picks) {
      if(!run.choose(p.card) || p.target!==undefined && !run.target(p.target))throw Error('Invalid pick')
    }
    return run
  } catch(error) {
    run.fight.dispose()
    throw error
  }
}
