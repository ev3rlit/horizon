import { z } from 'zod'
import * as representation from '../representation'
import {fail} from '../ir/fault'
import {air,aperture,box,emit,illuminance,observe,receiver,vector,type Emitter} from './field'
import {reflect} from './optics'
import {freeze} from '../ir/data'

/** Source contracts for the standard surface lighting graph. */
export const inputs=freeze({
  facade:{provides:['face.cd-m2','sourceId']},
  activity:{provides:['gain']},
  geometry:{provides:['opaqueBoxes.m']},
  air:{provides:['medium.m-1']},
  eye:{provides:['aperture']},
  wall:{provides:['receiver.m']},
  mirror:{provides:['reflection.m']},
})

const data=z.record(z.string(),z.number().nonnegative())
function expect(inputs:readonly representation.Supply[],...names:string[]){
  if(inputs.length!==names.length)fail('radiance.arity',['from'],'Wrong number of inputs')
  names.forEach((name,i)=>{
    if(!inputs[i].provides.includes(name))fail('radiance.channel',['from',i],'Required channel missing',{name})
  })
}

/** Pure, versioned conversions registered as ordinary representation providers. */
export const providers=Object.freeze({
  'radiance.emit@1':representation.provider(
    z.strictObject({unit:z.literal('cd/m2'),side:z.literal('front')}),
    (_,sources)=>{
      expect(sources,'face.cd-m2','gain')
      if(!sources[0].provides.includes('sourceId'))fail('radiance.identity',['facade'],'Missing stable source IDs')
      return {provides:['emission.cd-m2','sourceId']}
    },
    (_,[faces,activity])=>emit(faces as readonly Emitter[],data.parse(activity))
  ),
  'radiance.reflect@1':representation.provider(
    z.strictObject({roughness:z.number().min(0).max(1),samples:z.int().min(1).max(4096)}),
    (_,sources)=>{
      expect(sources,'emission.cd-m2','opaqueBoxes.m','medium.m-1','reflection.m')
      return {provides:['luminance.cd-m2'],conditions:{measure:'reflection',basis:'linear-sRGB-D65'},lost:['sourceId']}
    },
    (options,[faces,geometry,atmosphere,query])=>{
      const directions=z.strictObject({eye:vector,point:vector,normal:vector}).parse(query)
      const value=reflect({...directions,...options,emitters:faces as readonly Emitter[],
        blockers:z.array(box).parse(geometry),atmosphere:air.parse(atmosphere)})
      return freeze({...value,unit:'cd/m2'})
    }
  ),
  'radiance.integrate@1':representation.provider(
    z.strictObject({measure:z.enum(['pixelMean','normalCosine'])}),
    ({measure},sources)=>{
      const pixel=measure==='pixelMean'
      expect(sources,'emission.cd-m2','opaqueBoxes.m','medium.m-1',pixel?'aperture':'receiver.m')
      return {provides:[pixel?'luminance.cd-m2':'illuminance.lx'],conditions:{measure,basis:'linear-sRGB-D65'},lost:['sourceId']}
    },
    ({measure},[faces,geometry,atmosphere,q])=>{
      const panels=faces as readonly Emitter[],blocks=z.array(box).parse(geometry),fog=air.parse(atmosphere)
      if(measure==='pixelMean')return freeze(observe(aperture.parse(q),panels,blocks,fog))
      if(fog.extinction!==0)fail('radiance.medium',['wall'],'Analytic panel integration requires a clear segment.',{},'runtime')
      return freeze(illuminance(receiver.parse(q),panels,blocks))
    }
  )
})

/** Build independent pixel and lux demands over one shared, serializable emission declaration. */
export function define(subject:string):representation.Declaration{
  return {
    version:1,subject,
    offers:[
      {id:'emission',from:['facade','activity'],use:'radiance.emit@1',options:{unit:'cd/m2',side:'front'}},
      {id:'facadeView',from:['emission','geometry','air','eye'],use:'radiance.integrate@1',options:{measure:'pixelMean'}},
      {id:'wallLight',from:['emission','geometry','air','wall'],use:'radiance.integrate@1',options:{measure:'normalCosine'}},
    ],
    demands:[
      {id:'view',requires:['luminance.cd-m2'],maxLagTicks:0},
      {id:'meter',requires:['illuminance.lx'],maxLagTicks:0},
    ]
  }
}

/** Link a light field with standard providers and any caller-defined alternatives. */
export function compile(document:representation.Declaration|string,extra:Readonly<Record<string,representation.Provider>>={}){
  return representation.compile(document,inputs,{...representation.standard,...providers,...extra})
}
