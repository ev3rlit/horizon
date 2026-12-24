import { hz } from './gas'
import type { Element, Pattern } from './spell'

export type Point = {x:number;z:number}
export type Position = Point & {y:number}
export const wall = {x:430,z:222}
export const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
export const distance2=(a:Point,b:Point)=>(a.x-b.x)**2+(a.z-b.z)**2
export const angleTo=(a:Point,b:Point)=>Math.atan2(b.z-a.z,b.x-a.x)
export const place=({x,z}:Point,y=40):Position=>({x,y,z})

export function nearest<T extends Point>(from:Point,targets:readonly T[],eligible:(u:T)=>boolean) {
  let best:T|undefined, min=Infinity
  for(const u of targets) {
    if(!eligible(u)) continue
    const d=distance2(u,from)
    if(d<min) {min=d;best=u}
  }
  return best
}

// Closest approach to a standing cylinder during this step, including
// high-speed shots that would pass through the body between samples.
export function contact(a:Position,b:Position,body:Point,radius:number,height:number) {
  const dx=b.x-a.x,dz=b.z-a.z
  if(a.y>height&&b.y>height)return Infinity
  const low=a.y>height?(height-a.y)/(b.y-a.y):0
  const high=b.y>height?(height-a.y)/(b.y-a.y):1
  const t=clamp(((body.x-a.x)*dx+(body.z-a.z)*dz)/(dx*dx+dz*dz||1),low,high)
  return (body.x-a.x-t*dx)**2+(body.z-a.z-t*dz)**2<=radius**2 ? t : Infinity
}
export function collide(a:Element,b:Element) {
  return (a==='fire'&&b==='ice')||(b==='fire'&&a==='ice')
}

export function launch(pattern:Pattern,start:Position,goal:Point,spread:number) {
  const {paths,form,elements}=pattern
  const orb=form==='orb'
  const speed=(orb?335:475)*(elements.includes('wind')?1.28:1)*(pattern.pierce?1.2:1)
  const distance=Math.sqrt(distance2(start,goal))
  const duration=Math.max(8,hz*distance/speed)
  const heading=angleTo(start,goal)+spread
  return {
    ...start, heading, speed, duration, age:0, originY:start.y,
    radius:(orb?17:9)+(paths.includes('spiral')?9:0),
    bounces:paths.includes('bounce')?2:0,
    pierce:pattern.pierce+(paths.includes('bounce')?1:0)+(paths.includes('wave')?2:0)+(paths.includes('return')?1:0),
    crossed:new Set<number>(),returning:false,
    power:(paths.includes('curve')?1.3:1)*(paths.includes('seek')?1.2:1)*(paths.includes('rush')?1.45:1)*(paths.includes('spiral')?1.25:1),
    previous:{...start},
  }
}
export type Flight = ReturnType<typeof launch>

// Compare both paths at the same fractional tick. A fast, accelerated pair
// can swap sides between two samples without ever overlapping at an endpoint.
export function crossing(a:Flight,b:Flight) {
  const x=a.previous.x-b.previous.x,y=a.previous.y-b.previous.y,z=a.previous.z-b.previous.z
  const dx=a.x-b.x-x,dy=a.y-b.y-y,dz=a.z-b.z-z
  const t=clamp(-(x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz||1),0,1)
  if((x+t*dx)**2+(y+t*dy)**2+(z+t*dz)**2>(a.radius+b.radius)**2)return
  const origin=a.previous
  return {x:origin.x+t*(a.x-origin.x),y:origin.y+t*(a.y-origin.y),z:origin.z+t*(a.z-origin.z)}
}

export function advance(shot:Flight,pattern:Pattern,home:Point,goal?:Point) {
  const {paths,form}=pattern
  const prev=shot.previous
  prev.x=shot.x; prev.z=shot.z; prev.y=shot.y
  shot.age++
  if(!shot.returning && paths.includes('return') && shot.age>shot.duration+7) {
    shot.returning=true
    shot.crossed.clear()
  }
  if(shot.returning) shot.heading=angleTo(shot,home)
  else if(goal && (paths.includes('seek')||form==='orb')) {
    const delta=angleTo(shot,goal)-shot.heading
    const limit=paths.includes('seek')?0.12:0.045
    shot.heading+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-limit,limit)
  }
  const stride=shot.speed/hz*(paths.includes('rush')?Math.min(2.8,0.9+shot.age/30):1)
  const t=shot.age, phase=Math.min(t/shot.duration,1)
  const arc=Math.sin(phase*Math.PI)
  let shift=0
  for(const path of paths) {
    if(path==='curve') shift+=175*Math.cos(phase*Math.PI)/shot.duration*(phase<1?1:0)
    if(path==='spiral') shift+=5.5*Math.cos(t*0.26)
    if(path==='wave') shift+=6*Math.cos(t*0.19)
  }
  const vx=Math.cos(shot.heading),vz=Math.sin(shot.heading)
  shot.x+=vx*stride-vz*shift
  shot.z+=vz*stride+vx*shift
  shot.y=Math.max(1,shot.originY*(1-phase)+36*phase+arc*(form==='orb'?48:12)+(paths.includes('spiral')?18*Math.sin(t*0.26):0))
  if(shot.returning && distance2(home,shot)<22**2) return false
  if(Math.abs(shot.x)>wall.x||Math.abs(shot.z)>wall.z) {
    if(shot.bounces<=0) return false
    if(Math.abs(shot.x)>wall.x) shot.heading=Math.PI-shot.heading
    if(Math.abs(shot.z)>wall.z) shot.heading*=-1
    shot.x=clamp(shot.x,-wall.x,wall.x)
    shot.z=clamp(shot.z,-wall.z,wall.z)
    shot.bounces--
    shot.crossed.clear()
  }
  return t<180
}
