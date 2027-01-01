import { z } from 'zod'
import {dot,observation,scaleVector} from '../engine'
import {same} from '../ir/data'
import { mergeDraws,type Selected } from '../tracing/reservoir'
import {air,black,box,emit,panelWeights,receiver,type Emitter} from './field'
import { version } from '../representation'

const channels=['facade','activity','wall','geometry','air']
const weights=[.2126,.7152,.0722] as const
function prepare(read:observation.Observation,importance:boolean){
  const {facade,activity,wall,geometry,air:medium}=read.values
  if(air.parse(medium).extinction!==0)throw RangeError('Expected a clear receiver path')
  const surface=receiver.parse(wall),boxes=z.array(box).parse(geometry)
  const panels=emit(facade as readonly Emitter[],z.record(z.string(),z.number()).parse(activity))
  if(!panels.length)throw RangeError('Empty emitter distribution')
  let sum=0
  const cdf=panels.map(e=>sum+=importance?e.width*e.height*dot(e.luminance,weights):1)
  if(!Number.isFinite(sum))throw RangeError('Invalid emitter distribution')
  // Mix a uniform proposal into the flux distribution so every emitter has support.
  for(let i=0;i<cdf.length;i++){
    const uniform=(i+1)/cdf.length
    cdf[i]=sum>0?.95*(cdf[i]/sum)+.05*uniform:uniform
  }
  const weight=panelWeights(surface,panels,boxes)
  const angles:number[]=[]
  function draw(address:number){
    const rgb=scaleVector(panels[address].luminance,angles[address]??=weight(address))
    const proposal=cdf[address]-(cdf[address-1]??0)
    return {address,proposal,estimate:dot(rgb,weights)/proposal,rgb}
  }
  function sample(u:number){
    let lo=0,hi=cdf.length-1
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(u<cdf[mid])hi=mid
      else lo=mid+1
    }
    return draw(lo)
  }
  return {draw,sample,panels}
}

/** Experimental one-receiver RIS. Supply two independent uniform variates per draw.
 * Replay a path address through the existing tracing reservoir only on an unchanged support.
 * A new sampler is required for each independent view. Never a certified error bound. */
export function sampler({importance=true,reuse=true}={}){
  let history:Selected|undefined,previous:observation.Observation|undefined
  let distribution:ReturnType<typeof prepare>|undefined
  function clear(){previous=undefined;history=undefined;distribution=undefined}
  function sample(read:observation.Observation,u:number,v:number){
    if(!observation.valid(read)||read.quality!=='exact'||channels.some(f=>!read.permittedFields.includes(f))){
      clear()
      throw RangeError('Unauthorized emitter observation')
    }
    if(!(u>=0&&u<1&&v>=0&&v<1))throw RangeError('Expected two unit random coordinates')
    if(read!==previous){
      const valid=previous&&observation.valid(previous)&&read.at>=previous.at&&read.revision>=previous.revision&&
        same({...version(previous),at:read.at,revision:read.revision},version(read))&&
        same(previous.dependencies,read.dependencies)&&channels.every(k=>same(previous!.values[k],read.values[k]))
      if(!valid)clear()
      distribution??=prepare(read,importance)
      previous=read
    }
    const {draw,sample:pick,panels}=distribution!
    const fresh=pick(u),replay=history&&history.sum>0?draw(history.address):undefined
    const result=mergeDraws(fresh,history,replay,v)
    if(!result||!result.record.count){clear();throw RangeError('Unsupported reservoir sample density')}
    const {record}=result
    const selected=record.address===fresh.address?fresh:replay
    const rgb=record.sum&&selected?scaleVector(selected.rgb,record.sum/(record.count*record.target)):black
    history=reuse?record:undefined
    return {proof:'estimate' as const,unit:'lx' as const,rgb,count:record.count,
      source:record.sum?panels[record.address].id:undefined,version:version(read)}
  }
  return {sample,clear}
}
