import {cross,dot,normalize,scaleVector,subtract,type Vec3} from '../engine'
import {freeze} from '../ir/data'
import {axes,receiver,vector,rgb,box,intersects,type Blocker,type Emitter} from './field'
import {projectedAngle} from './solid-angle'

function interval(axis:readonly number[],x:number){
  let lo=0,hi=axis.length-1
  while(lo+1<hi){
    const mid=Math.floor((lo+hi)/2)
    if(axis[mid]<=x)lo=mid
    else hi=mid
  }
  return {lo,hi,t:lo===hi?0:(x-axis[lo])/(axis[hi]-axis[lo])}
}

const increasing=(a:number[])=>a.every((v,i)=>i===0||a[i-1]<v)

/** Read un-tilted LM-63 Type C photometry. Values are absolute cd after the file multiplier.
 * Degrees from the downward axis, then degrees around that axis from the C0 plane. */
export function ies(file:string){
  const [header,values,...extra]=file.trim().split(/^\s*TILT\s*=\s*NONE\s*$/im)
  if(!values||extra.length||!/^IES(NA)?:LM-63-(1995|2002|2019)\s*$/im.test(header)||/TILT\s*=/i.test(header))
    throw RangeError('Expected LM-63 with TILT=NONE')
  const data=values.trim().split(/[\s,]+/).map(Number)
  const [lamps,lumens,multiplier,n,m,type,units,width,length,height,ballast,factor,watts]=data
  if(!data.every(Number.isFinite)||!Number.isSafeInteger(n)||!Number.isSafeInteger(m)||n<2||m<1||
     type!==1||!(units===1||units===2)||multiplier<=0||data.length!==13+n+m+n*m||
     ballast!==1||factor!==1||lamps<1||!Number.isInteger(lamps)||!(lumens===-1||lumens>0)||watts<0)
    throw RangeError('Unsupported photometry or invalid sample count')
  const vertical=data.slice(13,13+n),horizontal=data.slice(13+n,13+n+m)
  const cd=data.slice(13+n+m).map(x=>x*multiplier)
  const v0=vertical[0],v1=vertical[n-1],h0=horizontal[0],h1=horizontal[m-1]
  if(!increasing(vertical)||!increasing(horizontal)||cd.some(x=>!Number.isFinite(x)||x<0)||
     ![0,90].includes(v0)||![90,180].includes(v1)||
     !((h0===0&&[0,90,180,360].includes(h1))||(h0===90&&h1===270)))
    throw RangeError('Invalid angular coverage')
  const metadata={lamps,lumens,multiplier,watts,dimensions:scaleVector([width,length,height],units===1?.3048:1),horizontal,vertical}
  function candela(polar:number,azimuth:number){
    if(!Number.isFinite(polar)||!Number.isFinite(azimuth)||polar<0||polar>180)throw RangeError('Invalid angle')
    if(polar<v0||polar>v1)return 0
    let a=((azimuth%360)+360)%360
    if(h0===90){ if(a<90)a=180-a;else if(a>270)a=540-a }
    else if(h1<360){
      a=Math.min(a,360-a)
      if(h1===90)a=Math.min(a,180-a)
    }
    const v=interval(vertical,polar),h=interval(horizontal,a)
    const plane=(j:number)=>cd[n*j+v.lo]*(1-v.t)+cd[n*j+v.hi]*v.t
    return plane(h.lo)*(1-h.t)+plane(h.hi)*h.t
  }
  return freeze({metadata,candela})
}

/** Point photometry on a planar receiver. The photometric axis is the local downward direction. */
export function lux(profile:ReturnType<typeof ies>,lamp:Pick<Emitter,'position'|'direction'|'right'>,
  surface:{position:Vec3,normal:Vec3},gain=1,blockers:readonly Blocker[]=[]){
  receiver.parse(surface)
  const delta=subtract(surface.position,vector.parse(lamp.position)),d=Math.hypot(...delta)
  if(!d||!Number.isFinite(gain)||gain<0||!Math.hypot(...cross(vector.parse(lamp.direction),vector.parse(lamp.right))))
    throw RangeError('Invalid photometric frame')
  if(blockers.some(b=>intersects(box.parse(b),lamp.position,delta,1)))return 0
  const {n,u,v}=axes(lamp),dir=normalize(delta),r=180/Math.PI
  const intensity=profile.candela(Math.acos(Math.min(1,Math.max(-1,dot(dir,n))))*r,Math.atan2(dot(dir,v),dot(dir,u))*r)
  return intensity*gain*Math.max(0,-dot(normalize(surface.normal),dir))/(d*d)
}

/** Integrate front-facing triangular mesh emission in lux, with winding defining the normal. */
export function triangles(surface:{position:Vec3,normal:Vec3},faces:readonly {
  vertices:readonly [Vec3,Vec3,Vec3],luminance:Vec3
}[],blockers:readonly Blocker[]=[]):Vec3{
  const {position,normal}=receiver.parse(surface)
  const sum:[number,number,number]=[0,0,0]
  const boxes=blockers.map(b=>box.parse(b))
  for(const {vertices,luminance} of faces){
    const [a,b,c]=vertices.map(v=>subtract(vector.parse(v),position))
    const n=cross(subtract(b,a),subtract(c,a))
    rgb.parse(luminance)
    if(!Math.hypot(...n))throw RangeError('Degenerate triangle')
    if(dot(n,a)>=0)continue
    const w=projectedAngle([a,b,c],normalize(normal),position,boxes)
    for(let k=0;k<3;k++)sum[k]+=w*luminance[k]
  }
  return rgb.parse(sum)
}
