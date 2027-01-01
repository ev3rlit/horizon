import {add,subtract,dot,cross,normalize,scaleVector,type Vec3} from '../engine'
import type {Blocker} from './field'

type Plane={axis: Vec3, offset:number}
function clip(poly:Vec3[],{axis,offset}:Plane,inside:boolean){
  const out:Vec3[]=[]
  let a=poly[poly.length-1]
  if(!a)return out
  let da=dot(axis,a)-offset
  for(const b of poly){
    const db=dot(axis,b)-offset
    if((da<0)!==(db<0)){
      out.push(add(a,scaleVector(subtract(b,a), da/(da-db))))
    }
    if((db>=0)===inside)out.push(b)
    a=b;da=db
  }
  return out
}
const basis:Vec3[]=[[1,0,0],[0,1,0],[0,0,1]]

// A panel point p (relative to the receiver) is behind a box iff there is
// k >= 1 with k*min <= p <= k*max. Eliminate k by pairing all lower and
// upper bounds. This also handles boxes straddling a coordinate plane.
export function shadow(origin:Vec3,b:Blocker):Plane[]{
  const lower:Vec3[]=[],upper:Vec3[]=[],planes:Plane[]=[]
  for(const [i,d] of basis.entries()){
    const lo=b.minimum[i]-origin[i],hi=b.maximum[i]-origin[i]
    if(lo===0)planes.push({axis:d,offset:0})
    else (lo>0?upper:lower).push(scaleVector(d,1/lo))
    if(hi===0)planes.push({axis:scaleVector(d,-1),offset:0})
    else (hi>0?lower:upper).push(scaleVector(d,1/hi))
  }
  for(const axis of upper){
    planes.push({axis,offset:1})
    for(const l of lower)planes.push({axis:subtract(axis,l),offset:0})
  }
  return planes
}

function cosineIntegral(polygon:Vec3[],n:Vec3){
  let sum=0
  let a=normalize(polygon[polygon.length-1])
  for(const point of polygon){
    const b=normalize(point),edge=cross(a,b),s=Math.hypot(...edge)
    if(s>0)sum+=dot(n,edge)*Math.atan2(s,dot(a,b))/s
    a=b
  }
  return Math.abs(sum)*0.5
}

export type Rectangle = Readonly<{
  id:string, center:Vec3, n:Vec3, u:Vec3, v:Vec3, width:number, height:number
}>

/** All positions are relative to the receiver. A point p is shadowed when
 * the ray crosses the rectangle at t = depth / dot(n,p) in (0,1].
 * Multiplying the two local interval tests by dot(n,p) gives four planes. */
function panelShadow(face:Rectangle,target:Rectangle,corners:Vec3[]):Plane[]|undefined {
  const {center,u,v,width,height}=face
  const distance=dot(center,face.n)
  if(distance===0)return // edge on
  const n=distance<0?scaleVector(face.n,-1):face.n
  const depth=Math.abs(distance)
  const depths=corners.map(p=>dot(n,p)-depth)
  if(depths.every(d=>d<0))return
  // Match the stable first-hit tie break for coincident faces.
  if(face.id>target.id && depths.every(d=>d<=0))return
  const planes:Plane[]=[{axis:n,offset:depth}]
  for(const [axis,half] of [[u,width/2],[v,height/2]] as const){
    const shift=dot(center,axis)
    for(const sign of [-1,1]){
      const edge=add(scaleVector(axis,sign*depth),scaleVector(n,half-sign*shift))
      if(corners.every(p=>dot(edge,p)<=0))return
      planes.push({axis:edge,offset:0})
    }
  }
  return planes
}

export function panelAngle(target:Rectangle,panels:readonly Rectangle[],normal:Vec3,origin:Vec3,boxes:readonly Blocker[]){
  const {center:c,n,u,v,width,height}=target
  if(dot(c,n)>=0)return 0
  const x=scaleVector(u,width/2),y=scaleVector(v,height/2)
  const corners=[subtract(subtract(c,x),y),subtract(add(c,x),y),add(add(c,x),y),add(subtract(c,x),y)]
  const occluders:Plane[][]=[]
  for(const other of panels){
    if(other===target)continue
    const planes=panelShadow(other,target,corners)
    if(planes)occluders.push(planes)
  }
  return projectedAngle(corners,normal,origin,boxes,occluders)
}

/** Subtract the union of opaque box and panel shadows before integrating. */
export function projectedAngle(panel:Vec3[],normal:Vec3,origin:Vec3,blockers:readonly Blocker[],occluders:Plane[][]=[]){
  let polygons=[clip(panel,{axis:normal,offset:0},true)]
  for(const planes of [...blockers.map(b=>shadow(origin,b)),...occluders]){
    const pieces:Vec3[][]=[]
    for(let poly of polygons){
      for(const plane of planes){
        if(poly.length<3)break
        const outside=clip(poly,plane,false)
        if(outside.length>=3)pieces.push(outside)
        poly=clip(poly,plane,true)
      }
    }
    polygons=pieces
    if(!polygons.length)return 0
  }
  return polygons.reduce((sum,p)=>sum+(p.length<3?0:cosineIntegral(p,normal)),0)
}
