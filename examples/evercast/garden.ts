import * as T from 'three'
import { buffer, tau, workshop, type V, type Workshop } from './sculpt'
import { stream } from './spell'

function branches(side:number) {
  const w=workshop(),leaves=workshop(),dice=stream(33,'wisteria',side)
  const rand=()=>dice.integer(10000)/10000
  const bark='#532e46',edge='#7f504f'
  const leaf=buffer([0,0,0, 0.62,0.28,0.015,1,0,0.2,0.41,-0.246,0.018],[0,1,2,2,3,0])
  const bloom=new T.IcosahedronGeometry()
  function branch(origin:V,angle:number,length:number,radius:number,level:number) {
    const [x,y,z]=origin
    const X=Math.cos(angle)*length,Z=Math.sin(angle)*length
    const h=length*(0.37+rand()*0.593)
    const tip:V=[x+X,y+h,z+Z]
    w.tube([origin,[x+0.42*X,y+h*0.21,z+Z*0.38],[x+X*0.83,y+h*0.52,z+Z*0.75],tip],
      [radius*1.12,radius,radius*0.673,radius*0.35],bark,0,0,6)
    if(level) {
      for(let i=0;i<3;i++) branch(tip,angle+(i-1)*1.17+rand()*0.5,length*(0.52+0.25*rand()),radius*0.54,level-1)
      return
    }
    const r=rand()+0.71
    const hues=['#4343a3','#7972e1','#a875f9','#bb87ff','#f7b2fc']
    for(let i=0;i<16;i++) {
      const a=rand()*tau,D=rand()**0.6*r
      const px=tip[0]+Math.cos(a)*D, py=tip[1]+(rand()-D*0.25)*0.54, pz=tip[2]+Math.sin(a)*D
      const color=hues[Math.floor(rand()*3)]
      leaves.add(bloom,color,[px,py,pz],[0.37+rand()*0.325,0.36,0.5],[0,a,rand()],0,0.035)
      for(let j=0;j<12;j++) {
        const yy=rand(),dir=rand()*tau
        const t=rand()*0.23+0.26
        leaves.add(leaf,hues[Math.floor(yy*4.6)],[px+Math.sin(dir)*0.43,py+yy*0.68-0.28,pz+Math.cos(dir)*0.43],
          [t*1.2,t,t],[rand()*6,dir,rand()*2],0,yy*0.15)
      }
      if(i%4===0) {
        const count=3+dice.integer(10)
        for(let j=0;j<count;j++) {
          const s=0.172-0.103*j/count
          leaves.add(bloom,hues[Math.floor((j/count)*4.5)],[px+Math.sin(j)*0.058,py-j*0.147,pz+Math.cos(j)*0.06],
            [s,0.165,s],[rand(),j,rand()],0,0.13)
        }
      }
    }
  }
  const trunk:V[]=[[0,-0.76,0],[0.35,0.8,0],[-0.32,1.85,-0.13],[-0.45,3.33,-0.19],[0.14,4.542,-0.45]]
  w.tube(trunk,[1,0.776,0.631,0.444,0.25],bark,0,0,10)
  for(let i=0;i<7;i++) {
    const a=i*tau/7,x=Math.cos(a),z=Math.sin(a)
    w.tube([[x*2,-0.21,z*2],[x*0.78+0.19,0.15,z*0.78],[x*0.602+0.27,0.747,z*0.56],[-0.35+x*0.48,1.876,z*0.5]],
      [0.05,0.286,0.206,0.058],i%2?bark:edge)
  }
  for(let i=0;i<6;i++) branch(trunk[i%3+2],i*1.51,1.92+rand()*0.77,0.264,1)
  return [w.bake(),leaves.bake()]
}

function beds(g:Workshop) {
  const dice=stream(137,'terrace'),rand=()=>dice.integer(10000)/10000
  const cut=new T.OctahedronGeometry(),stone=new T.IcosahedronGeometry()
  const blade=buffer([-0.5,0,0,0.5,0,0,0.31,0.59,0.248,-0.27,0.6,0.23,0,1,0.72],[0,1,2,2,3,0,3,2,4])
  const jade=['#073951','#126c7e','#11918b','#225884','#3cb6ae','#7dc7a4']
  const petals=['#ffbca1','#ffc272','#59f6fa','#ad71ff','#ff8eee']
  for(let i=0;i<145;i++) {
    const a=i*tau/145
    if(Math.cos(a)<-0.965) continue
    const r=10.75+rand()*1.133
    const x=r*Math.sin(a),z=r*Math.cos(a),h=0.067+rand()*0.42
    g.add(stone,dice.pick(['#292c59','#344067','#483f67']),[x,-0.041,z],[0.57,h,0.6],[0,-a,0.11])
    for(let j=0;j<26;j++) {
      const ang=rand()*tau
      const X=x+rand()*1.3-0.65,Z=z+rand()*1.3-0.65,S=0.178+rand()*0.64
      g.add(blade,dice.pick(jade),[X,h*rand()*0.68,Z],[S*0.283,S,S],[rand()*0.322,ang,rand()-0.51])
      if(j<3) {
        const t=dice.pick(petals)
        const y=h+S*0.63
        g.add(cut,t,[X,y,Z],[0.089,0.106,0.075],[0,ang,-0.266],0.2,0.6)
        g.add(blade,'#347778',[X,0,Z],[0.052,y,0.089],[0,ang,0])
      }
    }
    if(i%6===0) {
      for(let k=0;k<5;k++){
        const a=tau*k/5,H=0.89+rand()*1.42
        const X=x+Math.sin(a)*0.28,Z=z+Math.cos(a)*0.28
        const c=i%4?'#50cceb':'#997cfc'
        g.add(cut,c,[X,H*0.45,Z],[0.192,H*0.67,0.221],[0,a,k===0?0.066:0.347],0.32,0.37)
        g.add(cut,'#98f6ff',[X,H*0.52,Z],[0.061,H*0.586,0.067],[0,a,k===0?0.066:0.347],0.19,0.86)
      }
    }
  }
  for(const side of [-1,1]) for(let k=0;k<49;k++) {
    const a=(0.3+k*0.029)*side
    const length=3+dice.integer(13)
    for(let j=0;j<length;j++) {
      const r=11.986+Math.sin(j*0.722)*0.094
      const pos:V=[r*Math.sin(a),0.287-0.17*j,-r*Math.cos(a)]
      g.add(cut,dice.pick(jade),pos,[0.128,0.27,0.125],[0.51,a,Math.sin(j*2)*0.46])
    }
  }
}
export function garden(scene:T.Scene,paint:T.Material) {
  function mesh(name:string,g:T.BufferGeometry,position:V=[0,0,0]) {
    const m=new T.Mesh(g,paint)
    m.position.set(...position)
    m.name=name
    m.receiveShadow=true
    scene.add(m)
    return m
  }
  const terrace=workshop()
  beds(terrace)
  mesh('Moonflowers',terrace.bake())
  const groves:T.Mesh[]=[]
  for(const dir of [-1,1]) {
    const [trunk,blossom]=branches(dir)
    const p:V=[dir*10.53,-0.4,-9.93]
    const b=mesh('Wisteria',trunk,p)
    b.castShadow=true
    const flowers=mesh('Hanging blooms',blossom,p)
    groves.push(flowers)
    const q:V=[dir*13.9,-1.4,-2.78]
    mesh('Laurel',trunk,q).scale.setScalar(0.75)
    mesh('Laurel crown',blossom,q).scale.setScalar(0.75)
  }
  return (time:number,yaw:number)=>{
    groves.forEach((c,i)=>c.rotation.z=0.016*Math.sin(time*0.7+i))
    for(const m of scene.children) if(m.name==='Laurel'||m.name==='Laurel crown'||m.name==='Hanging blooms'||m.name==='Wisteria')
      m.visible=m.position.x*Math.sin(yaw)+m.position.z*Math.cos(yaw)<1.5
  }
}
