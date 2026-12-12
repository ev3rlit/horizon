import type {Feature,Vec3} from './world'
import {mix,rad} from './time'
import {hash} from './terrain'

type Finish='alloy'|'trim'|'signal'
// Each rectangular section stores its center and three orthogonal full extents.
export type Section={center:Vec3,x:Vec3,y:Vec3,z:Vec3,finish:Finish}
const mul=(v:Vec3,a:number):Vec3=>[v[0]*a,v[1]*a,v[2]*a]
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
const up:Vec3=[0,1,0]
function basis(out:Section[],origin:Vec3,x:Vec3,y:Vec3,z:Vec3){
 return (dx:number,dy:number,dz:number,w:number,h:number,d:number,finish:Finish='alloy')=>{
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
      pier(p,f.pylon*1.04,0,w*.09,2,w*.19,'signal')
     }
    }
    const slope=Math.atan2(delta[1],Math.hypot(delta[0],delta[2]))
    const deck=basis(out,mul(add(a,b),.5),x,add(mul(up,Math.cos(slope)),mul(z,-Math.sin(slope))),add(mul(z,Math.cos(slope)),mul(up,Math.sin(slope))))
    deck(0,0,0,w,.27*w,l*1.025)
    deck(0,-w*.19,0,w*.69,w*.13,l*1.02,'trim')
    for(const side of [-1,1]){
     deck(w*.49*side,w*.13,0,w*.1,w*.1,l*1.04,'trim')
     deck(w*.505*side,0,0,w*.016,w*.024,l*.98,'signal')
     deck(w*.31*side,w*.14,0,w*.021,w*.012,l*.97,'signal')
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
    box(0,-.62*w,0,length*1.02,w*.048,w*.23,'trim')
    if(i%4===0)box(0,-.11*w,0,length*.16,w*1.12,w*1.09)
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
   box(-.22*w,h*.55,.32*w,.025*w,h*.86,w*.025,'signal')
   for(let j=0;j<12;j++){
    box(0,h*(.1+j*.069),0,w*1.1,h*.006,w*.65,'trim')
    if(j%4===0)box(w*.55,h*(.1+j*.069),0,.02*w,h*.004,w*.47,'signal')
   }
  }
 }
 return out
}
