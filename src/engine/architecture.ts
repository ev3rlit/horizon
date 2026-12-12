import type {Feature,Vec3} from './world.js'
import {mix,rad} from './time.js'
import {hash} from './terrain.js'

type Finish='alloy'|'trim'|'signal'
// Each rectangular section stores its center and three orthogonal full extents.
export type Section={center:Vec3,x:Vec3,y:Vec3,z:Vec3,finish:Finish}
const mul=(v:Vec3,a:number):Vec3=>[v[0]*a,v[1]*a,v[2]*a]
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
const up:Vec3=[0,1,0]
function basis(out:Section[],origin:Vec3,x:Vec3,y:Vec3,z:Vec3){
 return (dx:number,dy:number,dz:number,w:number,h:number,d:number,finish:Finish='alloy')=>{
  if(out.length>=60000)throw new Error("World exceeds 60,000 architectural sections")
  const center=add(add(origin,mul(x,dx)),add(mul(y,dy),mul(z,dz)))
  out.push({center,x:mul(x,w),y:mul(y,h),z:mul(z,d),finish})
 }
}
function point(path:Vec3[],u:number):Vec3{
 const s=u*(path.length-1),i=Math.min(path.length-2,Math.floor(s)),t=s-i
 const [a,b,c,d]=[-1,0,1,2].map(n=>path[Math.max(0,Math.min(path.length-1,i+n))])
 return b.map((v,k)=>mix(v,c[k],t*t*(3-2*t))+.5*t*(1-t)*((1-t)*(c[k]-a[k])-t*(d[k]-v))) as Vec3
}

export function generate(features:Feature[],seed:number){
 const out:Section[]=[]
 for(const f of features){
  if(f.kind==='viaduct'){
   const w=f.width
   for(let i=0;i<f.spans;i++){
    const a=point(f.path,i/f.spans),b=point(f.path,(i+1)/f.spans)
    const delta=add(b,mul(a,-1)),l=Math.hypot(...delta)
    if(l<.01)throw new Error("Zero length viaduct span")
    const angle=Math.atan2(delta[0],delta[2])
    const x:Vec3=[Math.cos(angle),0,-Math.sin(angle)],z:Vec3=[Math.sin(angle),0,Math.cos(angle)]
    const pier=basis(out,a,x,up,z)
    for(const side of [-1,1]){
     const p=w*.32*side
     pier(p,-1600,0,w*.26,3200,w*.58)
     pier(p,-w*.47,0,w*.41,w*.68,w*.75,'trim')
     if(i%3===0){
      pier(p,f.pylon*.43,0,w*.19,f.pylon,w*.39)
      pier(p,f.pylon*.83,0,w*.13,f.pylon*.41,w*.24,'trim')
      pier(p,f.pylon*1.04,0,w*.085,1,w*.08,'signal')
      pier(p+.082*w*side,f.pylon*.45,0,w*.047,f.pylon*1.01,w*.18,'trim')
      pier(p,f.pylon*.52,w*.2,w*.026,f.pylon*.76,w*.048,'trim')
      pier(p,f.pylon*.65,w*.228,w*.01,f.pylon*.32,w*.009,'signal')
      for(const offset of [.22,.72,.87]){
       pier(p,f.pylon*offset,0,w*.237,1.6,w*.427,'trim')
      }
      pier(p-w*.063*side,f.pylon*.97,w*.025,w*.012,f.pylon*.31,w*.012)
     }else{
      pier(p*1.48,w*.19,0,w*.093,w*.25,w*.21)
      pier(p*1.48,w*.32,0,w*.046,1,w*.12,'signal')
     }
    }
    const slope=Math.atan2(delta[1],Math.hypot(delta[0],delta[2]))
    const deck=basis(out,mul(add(a,b),.5),x,add(mul(up,Math.cos(slope)),mul(z,-Math.sin(slope))),add(mul(z,Math.cos(slope)),mul(up,Math.sin(slope))))
    deck(0,0,0,w,.27*w,l*1.025)
    deck(0,-w*.19,0,w*.69,w*.13,l*1.02,'trim')
    for(const side of [-1,1]){
     deck(w*.49*side,w*.13,0,w*.1,w*.1,l*1.04,'trim')
     deck(w*.505*side,0,0,w*.016,w*.024,l*.98,'signal')
     deck(w*.31*side,w*.14,0,w*.014,w*.012,l*.97,'signal')
     deck(w*.19*side,w*.14,0,w*.09,w*.019,l*1.02,'trim')
     deck(w*.514*side,-.094*w,0,w*.078,w*.062,l*1.03,'trim')
     for(let k=0;k<4;k++){
      const z=(k-1.5)*l*.25
      deck(w*.52*side,w*.172,z,w*.087,w*.094,l*.176)
      deck(w*.54*side,w*.218,z,w*.024,w*.019,l*.071,'trim')
     }
    }
   }
  }else if(f.kind==='halo'){
   const a=rad(f.yaw),b=rad(f.tilt),w=f.width
   const right:Vec3=[Math.cos(a),0,-Math.sin(a)]
   const top:Vec3=[Math.sin(a)*Math.sin(b),Math.cos(b),Math.cos(a)*Math.sin(b)]
   const face:Vec3=[Math.sin(a)*Math.cos(b),-Math.sin(b),Math.cos(a)*Math.cos(b)]
   const length=2*f.radius*Math.tan(Math.PI/f.segments)
   for(let i=0;i<f.segments;i++){
    const t=2*Math.PI*i/f.segments
    const r=add(mul(right,Math.sin(t)),mul(top,Math.cos(t)))
    const tangent=add(mul(right,Math.cos(t)),mul(top,-Math.sin(t)))
    const box=basis(out,add(f.center,mul(r,f.radius)),tangent,r,face)
    box(0,0,0,length*1.02,w*.72,w*.82)
    box(0,.27*w,.04*w,length*.96,w*.36,w*.94,'trim')
    box(0,-.37*w,.02*w,length*.99,w*.085,w*.96,'trim')
    box(0,-.255*w,w*.42,length*.94,w*.018,w*.03,'signal')
    box(0,-.72*w,0,length*.98,w*.048,w*.23,'trim')
    box(0,.69*w,-.15*w,length*1.12,w*.044,w*.19)
    if(i%6<4)box(0,.58*w,-.15*w,length*1.09,w*.05,w*.13,'trim')
    if(i%6===0){
     box(0,.43*w,-.15*w,length*.36,w*.57,w*.34)
     box(0,.61*w,.078*w,length*.11,w*.4,w*.13,'trim')
     box(0,.85*w,.07*w,length*.052,w*.25,w*.067)
    }
    if(i%4===0)box(0,-.11*w,0,length*.16,w*1.32,w*1.09)
    for(let k=0;k<4;k++){
     const scale=hash(i,k,seed)
     box((k-1.5)*length*.245,w*.02,w*.42,length*.21,w*(.09+.3*scale),w*.13,scale>.6?'trim':'alloy')
    }
   }
  }else{
   const a=rad(f.yaw),w=f.width,h=f.height
   const box=basis(out,f.base,[Math.cos(a),0,-Math.sin(a)],up,[Math.sin(a),0,Math.cos(a)])
   box(0,.46*h,0,w,h*1.08,w*.62)
   box(0,.47*h,0,w*1.09,h*.86,w*.46,'trim')
   box(w*.24,h*.93,0,w*.53,h*.23,w*.54,'trim')
   box(-.22*w,h*.55,.32*w,.014*w,h*.86,w*.025,'signal')
   for(let k=0;k<14;k++){
    const q=hash(k,h,seed),x=(k-6.5)*w*.071
    const depth=w*(.02+.058*q),height=h*(.46+q*.55)
    if(k!==3)box(x,height*.51,w*.306,.059*w,height,depth,k%3?'alloy':'trim')
    if(k%3===1){
     box(x,h*.966,0,w*.032,h*(.115+q*.15),w*.044)
     box(x,h*(.997+q*.11),0,w*.006,h*.176,w*.008,'trim')
    }
   }
   for(const side of [-1,1]){
    for(let k=0;k<6;k++){
     const height=h*(.47+.48*hash(k+3,h,seed))
     box(side*w*.56,height*.5,(k-2.5)*w*.084,w*.074,height,w*.068,k%2?'trim':'alloy')
    }
   }
   for(let j=0;j<12;j++){
    box(0,h*(.1+j*.069),0,w*1.23,h*.005,w*.74,'trim')
    if(j%4===0)box(w*.618,h*(.1+j*.069),0,.02*w,h*.004,w*.47,'signal')
   }
  }
 }
 return out
}
