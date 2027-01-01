import {add,cross,dot,normalize,scaleVector,subtract,type Vec3} from '../engine'
import * as representation from '../representation'
import {intersects,air,black,box,incident,medium,receiver,rgb,vacuum,vector,type Emitter,type Blocker,type Air} from './field'

export type Reflection=Readonly<{
  eye:Vec3
  point:Vec3
  normal:Vec3
  emitters:readonly Emitter[]
  blockers?:readonly Blocker[]
  roughness?:number
  samples?:number
  atmosphere?:Air
}>

/** Incident direction corresponding to a perfect reflection at the receiver. */
export function mirrorDirection(eye:Vec3,point:Vec3,normal:Vec3){
  receiver.parse({position:point,normal})
  const v=normalize(subtract(vector.parse(eye),point),black),n=normalize(normal)
  if(dot(v,n)<=0)throw RangeError('Invalid mirror direction or filter')
  return subtract(scaleVector(n,2*dot(v,n)),v)
}

/** Query the world from a specular hit. Rough mirrors use a deterministic normalized angular filter. */
export function reflect({eye,point,normal,emitters,blockers=[],roughness=0,samples=32,atmosphere=vacuum}:Reflection){
  const r=mirrorDirection(eye,point,normal),n=normalize(normal)
  if(!(roughness>=0&&roughness<=1)||!Number.isSafeInteger(samples)||samples<=0||samples>4096)
    throw RangeError('Invalid mirror direction or filter')
  const u=normalize(cross(r,Math.abs(r[1])>.95?[1,0,0]:[0,1,0])),w=cross(r,u)
  let rgbSum=black,source:string|undefined,best=-1
  const count=roughness===0?1:samples
  const origin=point
  const weight=1/count
  for(let j=0;j<count;j++){
    const a=j*2.399963229728653,rad=roughness**2*Math.sqrt((j+.5)/count)
    const d=add(r,add(scaleVector(u,rad*Math.cos(a)),scaleVector(w,rad*Math.sin(a))))
    if(dot(n,d)<=0)continue
    const hit=incident(origin,d,emitters,blockers,atmosphere)
    const intensity=dot(hit.rgb,[.2126,.7152,.0722])
    if(hit.source&&intensity>best){source=hit.source;best=intensity}
    rgbSum=add(rgbSum,scaleVector(hit.rgb,weight))
  }
  return {rgb:rgb.parse(rgbSum),source,samples:count}
}

export type Layer=Air & {from:number,to:number}
/** Order disjoint intervals and integrate overlapping homogeneous media once, in distance order. */
export function transfer(layers:readonly Layer[],background:Vec3=black){
  const ends=new Set<number>()
  for(const {from,to,...m} of layers){
    if(!(from>=0&&to>from&&Number.isFinite(to)))throw RangeError('Invalid depth interval')
    air.parse(m)
    ends.add(from);ends.add(to)
  }
  const edges=[...ends].sort((a,b)=>a-b)
  const steps:ReturnType<typeof medium>[]=[]
  for(let i=1;i<edges.length;i++){
    const a=edges[i-1],b=edges[i]
    let sigma=0,source=black
    for(const l of layers){
      if(l.from>a||l.to<b)continue
      sigma+=l.extinction
      source=add(source,scaleVector(l.source,l.extinction))
    }
    if(sigma>0)steps.push(medium(b-a,sigma,scaleVector(source,1/sigma)))
  }
  let transmission=1
  const out=[0,1,2].map(k=>{
    const layer=representation.statistics.over(steps.map((s,i)=>({id:String(i),light:s.light[k],transmission:s.transmission})))
    transmission=layer.transmission
    return layer.light+transmission*rgb.parse(background)[k]
  })
  return {rgb:rgb.parse(out),transmission,segments:steps.length}
}

/** Exact box filter over a uniformly bright projected strip. Pixel centres are at i+½. */
export function footprint(left:number,right:number,width:number){
  if(!Number.isFinite(left)||!Number.isFinite(right)||right<=left||!Number.isSafeInteger(width)||width<1)
    throw RangeError('Invalid pixel footprint')
  const covered:{index:number,coverage:number}[]=[]
  for(let i=Math.max(0,Math.floor(left));i<Math.min(width,Math.ceil(right));i++)
    covered.push({index:i,coverage:Math.min(i+1,right)-Math.max(i,left)})
  return covered
}

/** Certify an unoccluded segment against opaque world boxes. */
export function visible(point:Vec3,target:Vec3,blockers:readonly Blocker[]){
  const d=subtract(vector.parse(target),vector.parse(point))
  if(!Math.hypot(...d))throw RangeError('Zero segment')
  return !blockers.some(b=>intersects(box.parse(b),point,d,1))
}
