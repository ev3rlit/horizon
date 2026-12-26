import { z } from 'zod'

export const elements = ['fire', 'ice', 'bolt', 'venom', 'gravity', 'light', 'wind'] as const
export const forms = ['projectile', 'beam', 'orb', 'field', 'shield'] as const
export const motions = ['line', 'curve', 'seek', 'bounce', 'spiral', 'wave', 'rush', 'return'] as const
export type Element = typeof elements[number]
export type Form = typeof forms[number]
export type Motion = typeof motions[number]
export const elementName = {fire:'화염', ice:'얼음', bolt:'전격', venom:'맹독', gravity:'중력', light:'빛', wind:'바람'}
export const formName = {projectile:'탄', beam:'레이저', orb:'구체', field:'에너지장', shield:'보호막'}
export const motionName = {line:'직선', curve:'곡선', seek:'추적', bounce:'반사', spiral:'나선', wave:'파동', rush:'가속', return:'귀환'}
export const timings = ['cast','hit','kill','expire'] as const
export const triggerName = {cast:'시전 시', hit:'적중 시', kill:'처치 시',expire:'만료 시'}
export type Timing = typeof timings[number]
export const flying = (form:Form) => form === 'projectile' || form === 'orb' || form === 'shield'

// Keyed streams keep one enlist's extra rolls independent of formation, loot and opponents.
export function stream(seed:number, ...keys:(string|number)[]) {
  let state = seed >>> 0
  for (const key of keys.join('/')) state = Math.imul(state ^ key.charCodeAt(0), 16777619)
  function integer(size:number) {
    if (!Number.isSafeInteger(size) || size <= 0) throw RangeError('Empty random choice')
    state = (state + 0x6d2b79f5) | 0
    let n = Math.imul(state ^ state >>> 15, state | 1)
    n ^= n + Math.imul(n ^ n >>> 7, n | 61)
    return Math.floor(((n ^ n >>> 14) >>> 0) / 4294967296 * size)
  }
  const pick = <T>(items:readonly T[]) => items[integer(items.length)]
  function shuffle<T>(items:readonly T[]) {
    const out = [...items]
    for (let i=out.length-1;i>0;i--) {
      const j=integer(i+1)
      ;[out[i],out[j]]=[out[j],out[i]]
    }
    return out
  }
  return {integer, pick, shuffle}
}
export type Dice = ReturnType<typeof stream>

const modifier = z.discriminatedUnion('kind', [
  z.strictObject({kind:z.literal('motion'), motion:z.enum(motions)}),
  z.strictObject({kind:z.literal('element'), element:z.enum(elements)}),
  z.strictObject({kind:z.enum(['add','scale','pierce','drain','blast','chain']), value:z.number().positive()}),
])
const edit = z.discriminatedUnion('op', [
  z.strictObject({op:z.enum(['insert','append']), part:modifier}),
  z.strictObject({op:z.literal('wrap'), delay:z.int().nonnegative(), spread:z.number(), ratio:z.number().positive()}),
  z.strictObject({op:z.literal('branch'), when:z.enum(timings), form:z.enum(forms), count:z.int().min(1).max(3), ratio:z.number().positive()}),
])
export type Edit = z.infer<typeof edit>
type Part = z.infer<typeof modifier>
export type Origin = { card:string; round:number }
type Invocation = Extract<Edit,{op:'wrap'}> & Origin
type Link = Extract<Edit,{op:'branch'}> & Origin & {parent:number}
export type Glyph = {
  form:Form
  element:Element
  via?:Link
  parts:(Part & Origin)[]
  wraps:Invocation[]
}
// Node ids are stable array indices. Every edge points from an older node to a
// newer one, so a trigger can never (even indirectly) invoke itself.
export type Spell = readonly Glyph[]
export const define = (form:Form,element:Element):Spell => [{form,element,parts:[],wraps:[]}]
export const spellName = (glyph:Glyph) => elementName[glyph.element]+' '+formName[glyph.form]
export const nodeCount = (spell:Spell) => spell.reduce((n,g) => n+1+g.parts.length+g.wraps.length,0)

export function compatible(spell:Spell, change:Edit) {
  const ids:number[]=[]
  spell.forEach((g,i) => {
    if(change.op==='wrap' && g.wraps.some(w=>w.delay===change.delay && w.spread===change.spread)) return
    if(change.op==='insert' || change.op==='append') {
      const p=change.part
      if(p.kind==='motion' && (!flying(g.form) || g.parts.some(q=>q.kind==='motion' && q.motion===p.motion))) return
      if(p.kind==='element' && (g.element===p.element || g.parts.some(q=>q.kind==='element' && q.element===p.element))) return
      if(p.kind==='pierce' && !flying(g.form)) return
      if(['drain','blast','chain','pierce'].includes(p.kind) && g.parts.some(q=>q.kind===p.kind)) return
    }
    ids.push(i)
  })
  return ids
}

export function compose(spell:Spell,raw:Edit,origin:Origin,dice:Dice):Spell {
  const change=edit.parse(raw)
  const id=dice.pick(compatible(spell,change))
  const parent=spell[id]
  const element=change.op==='branch'?dice.pick(elements.filter(e=>e!==parent.element)):parent.element
  const at=change.op==='insert'?dice.integer(parent.parts.length+1):parent.parts.length
  return placeEdit(spell, change, origin, id, element, at)
}

// Both editors apply the same transformation. Only demo drafts draw a location and element.
export function placeEdit(spell:Spell,change:Edit,origin:Origin,id:number,element:Element,at:number):Spell {
  const parent=spell[id]
  if(!compatible(spell,change).includes(id) || !Number.isInteger(at) || at<0 || at>parent.parts.length)
    throw Error('edit.incompatible')
  if(change.op==='branch') {
    return [...spell,{...define(change.form,element)[0],via:{...change,...origin,parent:id}}]
  }
  const result=spell.slice()
  if(change.op==='wrap') result[id]={...parent,wraps:[...parent.wraps,{...change,...origin}]}
  else {
    const parts=parent.parts.slice()
    parts.splice(at,0,{...change.part,...origin})
    result[id]={...parent,parts}
  }
  return result
}

export type Volley = {delay:number; angle:number; ratio:number}
export type Pattern = {
  id:number; form:Form; elements:Element[]; paths:Motion[]; power:number
  pierce:number; drain:number; blast:number; chain:number
  volleys:Volley[]; children:Record<Timing,number[]>
}

// Fold ordered transformations once, outside the fixed-step loop. A wrapper
// repeats the entire enclosed invocation, including its outgoing triggers.
export function prepare(spell:Spell,base:number):Pattern[] {
  const plan:Pattern[]=[]
  for(const [id,glyph] of spell.entries()) {
    const node:Pattern={id,form:glyph.form,elements:[glyph.element],paths:[],power:base,
      pierce:0,drain:0,blast:0,chain:0,volleys:[{delay:0,angle:0,ratio:1}],
      children:{cast:[],hit:[],kill:[],expire:[]}}
    if(glyph.via) {
      const {parent,when,count,ratio}=glyph.via
      if(!plan[parent]) throw Error('Invalid spell ancestry')
      plan[parent].children[when].push(id)
      node.volleys=Array.from({length:count},(_,i)=>({delay:0,angle:(i-(count-1)/2)*0.32,ratio}))
    }
    for(const part of glyph.parts) {
      switch(part.kind) {
        case 'motion':node.paths.push(part.motion);break
        case 'element':node.elements.push(part.element);break
        case 'add':node.power+=part.value;break
        case 'scale':node.power*=part.value;break
        default: node[part.kind]+=part.value
      }
    }
    if(!node.paths.length) node.paths.push('line')
    for(const wrap of glyph.wraps) {
      const extra=node.volleys.map(v=>({delay:v.delay+wrap.delay,angle:v.angle+wrap.spread,ratio:v.ratio*wrap.ratio}))
      node.volleys.push(...extra)
    }
    plan.push(node)
  }
  return plan
}
