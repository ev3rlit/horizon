import { add, scaleVector, type Vec3, observation } from '../engine'
import {freeze,same} from '../ir/data'
import {black,rgb} from './field'
import * as representation from '../representation'

type Estimate=Readonly<{rgb:Vec3, error:number, proof:'bound'|'estimate'}>
export type Contribution=Estimate & Readonly<{
  /** Disjoint elementary path IDs including source, interaction chain, shutter and direction. */
  portions:readonly number[]
  id:string
  support:string
  version:representation.Version
  unit:'lx'|'cd/m2'
}>

export type Transition=Readonly<{remove:readonly string[],add:readonly Contribution[],ready:boolean}>
const nonnegative=(x:number)=>Number.isFinite(x)&&x>=0
const unit=(x:number)=>nonnegative(x)&&x<=1
function validate(row:Estimate){
  rgb.parse(row.rgb)
  if(!nonnegative(row.error)||!['bound','estimate'].includes(row.proof))throw RangeError('Invalid light estimate')
}

/** Combine competing estimates of the same path. Weights apply to unpremultiplied measurements. */
export function mix(paths:readonly {weight:number,term:Contribution}[]):Contribution{
  let weight=0,sum=black,error=0
  const first=paths[0]?.term
  if(!first)throw RangeError('Missing light path')
  let proof:Estimate['proof']='bound'
  for(const {weight:w,term:t} of paths){
    validate(t)
    if(!unit(w)||!same(t.version,first.version)||t.unit!==first.unit||t.support!==first.support||
       !same(t.portions,first.portions))throw RangeError('Incompatible light paths')
    weight+=w
    sum=add(sum,scaleVector(t.rgb,w))
    error+=t.error*w
    if(w>0&&t.proof==='estimate')proof='estimate'
  }
  if(Math.abs(weight-1)>1e-12)throw RangeError('Path weights must partition unity')
  return {...first,rgb:rgb.parse(sum),error,proof}
}

/** Atomically replace source portions, then validate the final error budget on a single pinned read. */
export function resolve(read:observation.Observation,request:{
  portions:readonly number[],support:string,unit:Contribution['unit'],tolerance:number,estimated?:boolean
},roots:readonly Contribution[],steps:readonly Transition[]=[]){
  if(!observation.valid(read)||read.quality!=='exact')throw RangeError('An exact committed read is required')
  const portion=(c:Contribution)=>{
    validate(c)
    if(!same(c.version,representation.version(read))||c.support!==request.support||c.unit!==request.unit)
      throw RangeError('Mismatched light path')
    return {id:c.id,parts:c.portions,value:c}
  }
  const {parts,deferred}=representation.replace(request.portions,roots.map(portion),steps.map(s=>({
    remove:s.remove,add:s.add.map(portion),ready:s.ready,materials:true,boundaries:true,
  })))
  const key='radiance.maxChannelAbs.'+(request.unit==='lx'?'lx':'cd-m2')
  const error=parts.reduce((s,p)=>s+p.value.error,0)
  const proof=parts.some(p=>p.value.proof==='estimate')?'estimate':'bound'
  const match=observation.match({requires:[request.unit],max:{[key]:request.tolerance},estimated:request.estimated},
    {provides:[request.unit],bounds:{[key]:{value:error,proof}}})
  if(!match.ok)return {status:'unresolved' as const,reasons:match.reasons}
  const value=parts.reduce((s,p)=>add(s,p.value.rgb),black)
  return freeze({status:'ready' as const,rgb:rgb.parse(value),error,proof,unit:request.unit,
    selected:parts.map(p=>p.id),deferred,version:representation.version(read)})
}

/** Reconstruct diffuse environment illuminance. A null corner is unknown, a black corner is a valid measurement. */
export function blend(corners:readonly {share:number,lux:Vec3|null}[],sky:Vec3,screen?:{weight:number,lux:Vec3}){
  let c=0,total=0,sum=black
  const h=screen?.weight??0
  for(const corner of corners){
    const {share,lux}=corner
    if(!unit(share))throw RangeError('Invalid receiver area')
    total+=share
    if(lux!==null){
      c+=share
      sum=add(sum,scaleVector(rgb.parse(lux),share))
    }
  }
  if(!unit(h)||Math.abs(total-1)>1e-12)throw RangeError('Invalid environment partition')
  const local=c>0?scaleVector(sum,1/c):null
  const outside=scaleVector(rgb.parse(sky),Math.max(0,1-c))
  const value=add(scaleVector(rgb.parse(screen?.lux??black),h),scaleVector(add(sum,outside),1-h))
  return freeze({local,support:Math.min(1,c),lux:rgb.parse(value)})
}
