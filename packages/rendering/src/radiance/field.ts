import {z} from 'zod'
import {add,subtract,dot,cross,normalize,scaleVector,type Vec3} from '../engine'
import {freeze} from '../ir/data'
import {fail} from '../ir/fault'
import {panelAngle} from './solid-angle'

export const vector = z.tuple([z.number(),z.number(),z.number()]).readonly()
const axis = vector.refine(v=>Math.hypot(...v)>0,'Direction must be nonzero')
export const rgb = vector.refine(v=>v.every(x=>x>=0),'Negative linear light')
export const box = z.strictObject({minimum:vector,maximum:vector}).refine(
  b=>b.minimum.every((x,i)=>x<=b.maximum[i]),'Invalid bounds')
export const panelShape = z.strictObject({
  id:z.string().min(1), position:vector, direction:axis,right:axis,
  width:z.number().positive(),height:z.number().positive()
})
export const emitter = panelShape.extend({
  range:z.number().positive(),
  luminance:rgb,signal:z.string().min(1).optional()
}).refine(e=>Math.hypot(...cross(normalize(e.direction),normalize(e.right)))>1e-10,'Parallel emitter axes')
export type Emitter=Readonly<z.output<typeof emitter>>
export type PanelGeometry=Pick<Emitter,'id'|'position'|'direction'|'right'|'width'|'height'>
export type Blocker=Readonly<z.output<typeof box>>
export const air=z.strictObject({extinction:z.number().nonnegative(),source:rgb})
export type Air=Readonly<z.output<typeof air>>
export const black:Vec3=Object.freeze([0,0,0] as const)
export const vacuum:Air=Object.freeze({extinction:0,source:black})
export const receiver=z.strictObject({position:vector,normal:axis})
export const aperture=z.strictObject({position:vector,samples:z.array(z.strictObject({direction:axis,weight:z.number().positive()})).min(1)})
export type Aperture={position:Vec3,samples:readonly {direction:Vec3,weight:number}[]}
export const facade=z.array(emitter).superRefine((rows,ctx)=>{
  const seen=new Set<string>()
  rows.forEach(({id},i)=>{
    if(seen.has(id))ctx.addIssue({code:'custom',message:'Duplicate emitter',path:[i,'id']})
    seen.add(id)
  })
})

/** Resolve one committed set of signals into one-sided linear RGB luminances (cd/m²). Missing signals never mean darkness. */
export function emit(faces:readonly Emitter[],activity:Readonly<Record<string,number>>={}):readonly Emitter[]{
  return freeze(facade.parse(faces).map((e,i)=>{
    if(!e.signal)return e
    const gain=activity[e.signal]
    if(!Object.hasOwn(activity,e.signal)||!Number.isFinite(gain)||gain<0)
      fail('radiance.signal',['activity',e.signal],'Expected a nonnegative committed gain.',{emitter:i})
    return {...e,luminance:rgb.parse(scaleVector(e.luminance,gain))}
  }))
}

/** Integrate a recurring gate over [time,time+shutter), with all times in the same units. */
export function pulse(time:number,period:number,duty:number,shutter=0,phase=0){
  if(![time,period,duty,shutter,phase].every(Number.isFinite)||period<=0||duty<0||duty>1||shutter<0)
    throw new RangeError('Invalid shutter or gate')
  const x=(time-phase)/period
  const start=x-Math.floor(x)
  if(!shutter)return start<duty?1:0
  const duration=shutter/period,end=start+duration,n=Math.floor(end)
  return Math.min(1,Math.max(0,(n*duty+Math.min(end-n,duty)-Math.min(start,duty))/duration))
}

/** Integrate a homogeneous segment with a constant source function in linear cd/m². */
export function medium(distanceM:number,extinction:number,source:Vec3){
  if(!Number.isFinite(distanceM)||distanceM<0||!Number.isFinite(extinction)||extinction<0)
    throw new RangeError('Invalid optical interval')
  const depth=distanceM*extinction
  return {light:scaleVector(rgb.parse(source),-Math.expm1(-depth)),transmission:Math.exp(-depth)}
}

/** Return the orthonormal axes of a rectangular aperture. */
export function axes(e:Pick<Emitter,'direction'|'right'>){
  const n=normalize(e.direction),v=normalize(cross(n,e.right))
  return {n,u:cross(v,n),v}
}

function entry(b:Blocker,p:Vec3,d:Vec3,far:number){
  let near=0
  for(let i=0;i<3;++i){
    if(!d[i]){
      if(p[i]<b.minimum[i]||p[i]>b.maximum[i])return Infinity
      continue
    }
    const a=(b.minimum[i]-p[i])/d[i],c=(b.maximum[i]-p[i])/d[i]
    near=Math.max(near,Math.min(a,c))
    far=Math.min(far,Math.max(a,c))
    if(far<near)return Infinity
  }
  return far>0?near:Infinity
}

export function intersects(b:Blocker,p:Vec3,d:Vec3,far:number){
  return entry(b,p,d,far)<Infinity
}

/** First surface in a direction, independent of emission units. */
export function firstSurface<T extends PanelGeometry>(origin:Vec3,toward:Vec3,emitters:readonly T[],blockers:readonly Blocker[]=[]){
  const d=normalize(axis.parse(toward))
  let hit:T|undefined,dist=Infinity,front=false
  for(const e of emitters){
    const {n,u,v}=axes(e),a=dot(d,n)
    if(Math.abs(a)<1e-13)continue
    const delta=subtract(e.position,origin),t=dot(delta,n)/a
    if(t<=0||t>dist|| (t===dist&&hit&&hit.id<=e.id))continue
    const offset=subtract(scaleVector(d,t),delta)
    if(Math.abs(dot(offset,u))>e.width/2||Math.abs(dot(offset,v))>e.height/2)continue
    hit=e;dist=t;front=a<0
  }
  for(const b of blockers){
    const t=entry(b,origin,d,dist)
    if(t<Infinity){hit=undefined;dist=t}
  }
  return {hit,dist,front}
}

/** Evaluate first-hit incoming luminance from world geometry. A dark emitter still occludes its background. */
export function incident(origin:Vec3,toward:Vec3,emitters:readonly Emitter[],blockers:readonly Blocker[]=[],atmosphere:Air=vacuum){
  const {hit,dist,front}=firstSurface(origin,toward,emitters,blockers)
  if(dist===Infinity)return {rgb:atmosphere.extinction>0?atmosphere.source:black}
  const segment=medium(dist,atmosphere.extinction,atmosphere.source)
  if(!hit||!front)return {rgb:segment.light,distance:dist}
  return {rgb:add(segment.light,scaleVector(hit.luminance,segment.transmission)),source:hit.id,distance:dist}
}

/** Evaluate a finite pixel footprint. Coverage weights include occluded and unlit portions. */
export function observe(eye:Aperture,emitters:readonly Emitter[],blockers:readonly Blocker[]=[],atmosphere:Air=vacuum){
  const {position,samples}=aperture.parse(eye)
  let total=0,sum=black
  const sources=new Set<string>()
  for(const s of samples){
    const hit=incident(position,s.direction,emitters,blockers,atmosphere)
    if(hit.source)sources.add(hit.source)
    sum=add(sum,scaleVector(hit.rgb,s.weight))
    total+=s.weight
  }
  return {rgb:rgb.parse(scaleVector(sum,1/total)),sources:[...sources].sort(),unit:'cd/m2' as const}
}

/** Projected solid angle in steradians. Sampling a subset of lights must
 * still test against the full scene, including dark and back-facing panels. */
export function panelWeights(surface:{position:Vec3,normal:Vec3},emitters:readonly PanelGeometry[],blockers:readonly Blocker[]=[]){
  const {position,normal}=receiver.parse(surface)
  const n=normalize(normal)
  const frames=emitters.map(e=>({id:e.id,width:e.width,height:e.height,
    center:subtract(e.position,position),...axes(e)}))
  return (index:number)=>panelAngle(frames[index],frames,n,position,blockers)
}

/** Cosine-integrate visible, one-sided panels at a diffuse receiver. The finite range is a raster policy only. */
export function illuminance(surface:{position:Vec3,normal:Vec3},emitters:readonly Emitter[],blockers:readonly Blocker[]=[]){
  const weight=panelWeights(surface,emitters,blockers)
  let sum=black
  const sources:string[]=[]
  for(const [index,e] of emitters.entries()){
    const omega=weight(index)
    if(omega>0){
      sources.push(e.id)
      sum=add(sum,scaleVector(e.luminance,omega))
    }
  }
  return {rgb:rgb.parse(sum),sources:sources.sort(),unit:'lx' as const}
}
