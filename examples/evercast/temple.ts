import * as T from 'three'
import { cylinder, transform, type ModelNode } from 'everlight-engine/modeling'
import { brass, buffer, enamel, gold, ivory, lathe, matrix, sculpt, tau, workshop, zero, type V } from './sculpt'
import { stream } from './spell'
import marbleURL from './art/marble.webp'
import starURL from './art/disc.webp'
import skyURL from './art/sky.webp'

const dark='#273457', stone='#7286ad', trim='#b4c1db', goldStone='#dbb16d', ink='#182344'
export const sceneArt={marble:marbleURL,star:starURL,sky:skyURL}
export type TempleMaps=Record<keyof typeof sceneArt,T.Texture>
export async function loadArt() {
  const loader=new T.TextureLoader()
  const maps={} as TempleMaps
  await Promise.all((Object.keys(sceneArt) as (keyof TempleMaps)[]).map(async id=>{
    const t=await loader.loadAsync(sceneArt[id])
    t.colorSpace=T.SRGBColorSpace
    if(id==='marble') t.wrapS=t.wrapT=T.RepeatWrapping
    t.anisotropy=8
    maps[id]=t
  }))
  return maps
}
function piece(scene:T.Scene,name:string,geometry:T.BufferGeometry,surface:T.Material,cast=false,receive=true) {
  const mesh=new T.Mesh(geometry,surface)
  mesh.name=name;mesh.receiveShadow=receive;mesh.castShadow=cast
  scene.add(mesh)
  return mesh
}

// Each flagstone has a recessed seam and a narrow polished bevel. Mapping
// in world space keeps the marble grain independent of sector width.
function pavement() {
  const w=workshop()
  const dice=stream(31,'paving')
  const radii=[3.42,3.75,4.95,6.22,6.43,7.71,9,10.29,10.57,11.56,11.88]
  for(let k=1;k<radii.length;k++) {
    const inside=radii[k-1],outside=radii[k], thin=outside-inside<0.45
    const count=thin?24:Math.round(outside*3.1)
    for(let i=0;i<count;i++) {
      const step=tau/count,offset=(i+(k%2)*0.5)*step
      const path=[
        [outside-0.008,-0.129,0.008],[outside-0.008,-0.042,0.008],[outside-0.035,-0.002,0.029],
        [inside+0.035,-0.002,0.029],[inside+0.008,-0.042,0.008],[inside+0.008,-0.129,0.008],
      ]
      const p:number[]=[],ix:number[]=[],uv:number[]=[]
      const steps=thin?7:4
      for(let edge=0;edge<5;edge++) {
        const n=p.length/3
        for(const j of [edge,edge+1]) {
          const [r,h,margin]=path[j],a=margin/r
          for(let t=0;t<=steps;t++) {
            const theta=offset+a+t/steps*(step-2*a)
            const x=Math.sin(theta)*r,z=Math.cos(theta)*r
            p.push(x,h,z)
            uv.push(x/6.6+0.18*i,z/6.6+0.149*i)
          }
        }
        for(let t=0;t<steps;t++) {
          const a=n+t,b=n+t+steps+1
          ix.push(a,a+1,b,a+1,b+1,b)
        }
        if(edge>0&&edge<4) for(const t of [0,steps]) ix.push(n+t,n+steps+1+t,t===0?0:steps)
      }
      const tone=new T.Color(thin?'#61588c':'#909ec5').multiplyScalar(0.63+dice.integer(27)/100)
      w.add(buffer(p,ix,uv),tone)
    }
  }
  return w.bake()
}
function court(scene:T.Scene,maps:TempleMaps,paint:T.Material) {
  const base=workshop()
  base.pole([0,-0.38,0],11.94,11.94,0.58,ink,0,144)
  base.pole([0,-0.704,0],11.34,11.94,0.35,stone,0,128)
  for(const [radius,width] of [[3.42,0.055],[3.713,0.019],[6.28,0.026],[6.4,0.021],[10.42,0.03],[11.87,0.05]]) {
    base.ring([0,0.002,0],radius,width,goldStone,undefined,0.77,0.04,180)
  }
  for(let i=0;i<96;i++) {
    const a=i*tau/96
    const radial=(radius:number,y:number):V=>[Math.sin(a)*radius,y,Math.cos(a)*radius]
    base.gem(radial(3.58,0.008),[0.041,0.014,i%4?0.047:0.111],i%4?brass:ivory,0.19,[0,a,0])
    if(i%2) continue
    base.gem(radial(6.34,0.01),[0.078,0.024,i%6?0.105:0.22],i%6?goldStone:'#5be6fb',0.43,[0,a,0])
    if(i%6) continue
    const c=i%12?goldStone:'#6ae9ff'
    base.gem(radial(10.42,0.028),[0.245,0.055,0.415],brass,0,[0,a,0])
    base.gem(radial(10.42,0.052),[0.148,0.067,0.27],c,0.72,[0,a,0])
    for(const d of [-1,1]) base.block(radial(10.43+d*0.93,0),[0.036,0.015,1.12],goldStone,[0,a,0],0.6)
  }
  piece(scene,'Brass meridians',base.bake(),paint)
  const ground=enamel(0.02,maps.marble)
  ground.roughness=0.68
  piece(scene,'Cut slate',pavement(),ground)
  const star=new T.CircleGeometry(3.44,128).rotateX(-Math.PI/2)
  const medallion=new T.MeshStandardMaterial({map:maps.star,roughness:0.65,metalness:0.18,color:'#aab6df'})
  piece(scene,'Compass rose',star,medallion)
}

function pier() {
  const kit:ModelNode[]=[]
  function drum(y:number,low:number,top:number,h:number,color:string) {
    kit.push(transform({color,position:[0,y,0]},cylinder({radius:low,topRadius:top,height:h,segments:12})))
  }
  drum(0.14,0.86,0.86,0.28,dark)
  drum(0.34,0.84,0.64,0.16,trim)
  drum(0.47,0.67,0.64,0.14,brass)
  drum(0.6,0.61,0.51,0.22,stone)
  drum(0.78,0.56,0.56,0.15,trim)
  drum(2.48,0.509,0.427,3.34,stone)
  drum(4.18,0.5,0.56,0.23,trim)
  drum(4.36,0.55,0.75,0.14,stone)
  drum(4.525,0.77,0.77,0.204,dark)
  drum(4.681,0.79,0.79,0.11,trim)
  // Everlight resolves and bakes the serializable architectural kit once.
  const w=workshop()
  w.add(sculpt(kit),'#ffffff')
  for(const [r,y] of [[0.668,0.49],[0.514,0.94],[0.453,3.83],[0.542,4.244],[0.762,4.57]]) w.ring([0,y,0],r,0.039,gold)
  for(let i=0;i<12;i++) {
    const a=tau*i/12
    w.pole([0.45*Math.sin(a),2.39,0.45*Math.cos(a)],0.076,0.044,2.77,trim,0,6)
    w.gem([0.576*Math.sin(a),4.16,0.576*Math.cos(a)],[0.1,0.2,0.1],goldStone,0.1)
  }
  return w.bake()
}

type Landmark={x:number;y:number;z:number;visible:boolean}
function lantern() {
  const w=workshop()
  const tiers=[
    [0.12,0.536,0.46,0.24,stone],[0.28,0.413,0.375,0.077,gold],
    [0.677,0.36,0.28,0.764,dark],[1,0.352,0.401,0.112,brass],[1.155,0.31,0.56,0.26,stone],
    [1.296,0.56,0.556,0.08,gold],
  ] as const
  for(const [h,r,t,H,c] of tiers) w.pole([0,h,0],r,t,H,c,c===gold?0.76:0.16,8)
  for(let j=0;j<6;j++) {
    const a=tau*j/6
    w.gem([Math.sin(a)*0.334,0.663,Math.cos(a)*0.334],[0.058,0.18,0.058],'#ffad47',1.3)
    w.gem([Math.sin(a)*0.453,1.37,Math.cos(a)*0.453],[0.084,0.246,0.084],gold,0.16)
  }
  return w.bake()
}
function pennant(reverse:boolean) {
  const w=workshop()
  const color=reverse?'#ac2455':'#2368af'
  const u=(t:number,v:number):V=>[t, -v*(2.39-0.51*Math.abs(t))+0.04*Math.cos(t*5), 0.11*Math.cos(t*6+v*3)-v*0.114]
  const n=18
  for(let i=0;i<10;i++) {
    const p:number[]=[],ix:number[]=[]
    for(let j=0;j<=n;j++) {
      const x=1.56*(j/n-0.5)
      p.push(...u(x,i/10),...u(x,(i+1)/10))
      const k=j*2
      if(j)ix.push(k-2,k-1,k,k,k-1,k+1)
    }
    w.add(buffer(p,ix),i===9?gold:color)
  }
  for(const s of [-1,1]) w.tube([u(s*0.737,0),u(s*0.737,0.48),u(s*0.737,0.98)],[0.036,0.032,0.028],gold)
  w.ring([0,-1.09,0.104],0.386,0.023,gold,zero)
  for(let i=0;i<4;i++) w.gem([0,-1.09,0.12],[0.064,0.606-(i%2)*0.233,0.027],ivory,0.12,[0,0,i*Math.PI/4])
  w.pole([0,0.02,0],0.064,0.064,1.97,gold,0.74,8,[0,0,Math.PI/2])
  return w.bake()
}

// Keep solid scenery and its light source together as the camera orbits.
function furniture(scene:T.Scene,paint:T.Material,name:string,geometry:T.BufferGeometry) {
  const group=new T.InstancedMesh(geometry,paint,12)
  group.name=name
  group.castShadow=group.receiveShadow=true
  group.frustumCulled=false
  scene.add(group)
  const entries:{point:Landmark;matrix:T.Matrix4}[]=[]
  return {
    add(point:Landmark,transform:T.Matrix4){entries.push({point,matrix:transform})},
    update(){
      group.count=0
      for(const item of entries)if(item.point.visible)group.setMatrixAt(group.count++,item.matrix)
      group.instanceMatrix.needsUpdate=true
    }
  }
}

function colonnade(scene:T.Scene,paint:T.Material) {
  const w=workshop()
  const lights={fires:[] as Landmark[],crowns:[] as Landmark[],star:true}
  const columns=furniture(scene,paint,'Fluted columns',pier())
  const torches=furniture(scene,paint,'Fire bowls',lantern())
  const banners=[false,true].map(right=>{
    const crown=workshop()
    crown.add(pennant(right),'#ffffff',[0,4.85,0.697],[1.05,1.16,1],[0,right?-0.22:0.22,0])
    crown.gem([0,6.71,0],[0.255,0.69,0.255],'#7eeeff',1)
    return furniture(scene,paint,'Standards',crown.bake())
  })
  const landmarks:Landmark[]=[]
  for(const dir of [-1,1]) {
    for(const [x,z,h,r] of [[4.24,-11.9,1,0.858],[7.2,-10.41,1.33,1.04],[10.1,-7.93,0.73,0.97],[12.4,-4.1,1.33,1.16],[12.85,1.57,0.63,1.04],[10.07,7.1,0.58,0.95]]) {
      w.pole([x*dir,-1.17,z],r,r*1.17,2.48,dark,0,8)
      const point={x:x*dir,y:h*4.72+0.43,z,visible:true}
      landmarks.push(point)
      columns.add(point,matrix([point.x,0,z],zero,[r,h,r]))
      if(x===7.2 || x===12.4) {
        lights.crowns.push(point)
        banners[Number(dir>0)].add(point,matrix([point.x,0,z]))
      }
    }
    for(const [x,z] of [[3.57,-9.72],[8.96,-6.36],[10.84,-0.74],[8.75,6.412],[5.49,9.34]]) {
      const fire={x:x*dir,y:1.51,z,visible:true}
      lights.fires.push(fire)
      torches.add(fire,matrix([fire.x,0,z]))
    }
    for(let i=0;i<13;i++) {
      const a=(0.28+i*0.124)*dir,x=Math.sin(a)*11.64,z=-Math.cos(a)*11.64
      w.block([x,0.16,z],[1.436,0.36,0.46],stone,[0,-a,0])
      w.block([x,0.38,z],[1.41,0.104,0.55],trim,[0,-a,0])
      w.block([x,0.265,z],[1.42,0.042,0.51],brass,[0,-a,0],0.45)
    }
  }
  // Wide stairs to the armillary, visible through the gap in the parapet.
  for(let i=0;i<8;i++) {
    w.block([0,-0.3+i*0.094,-10.88-i*0.415],[6.65-i*0.233,0.76+0.188*i,0.43],stone)
    w.block([0,0.075+i*0.188,-10.676-i*0.415],[6.65-i*0.233,0.055,0.067],goldStone,zero,0.47)
  }
  for(const [y,r,t,h,c] of [[-0.06,2.86,3.01,2.94,dark],[1.42,3.05,2.91,0.206,trim],[1.61,2.33,2.23,0.21,stone],[1.82,1.83,1.79,0.23,brass],[2.04,1.76,1.36,0.38,dark]] as const)
    w.pole([0,y,-15.4],r,t,h,c,0.28,36)
  w.ring([0,2.14,-15.4],1.54,0.044,'#87efff',undefined,0.1,2.5,48)
  piece(scene,'Sanctuary',w.bake(),paint,true)

  const orbits:T.Mesh[]=[]
  for(let i=0;i<3;i++) {
    const d=workshop(), r=2.18-i*0.403
    d.ring(zero,r,i?0.052:0.102,gold,zero,0.72,0.14,64)
    d.ring(zero,r+0.126,0.018,i?goldStone:'#7cdcff',zero,0.61,0.6,64)
    for(let k=0;k<16;k++) {
      const a=tau*k/16
      d.gem([r*Math.sin(a),r*Math.cos(a),0],[k%4?0.055:0.128,k%4?0.135:0.394,0.089],k%4?gold:ivory,0.35,[0,0,-a])
    }
    const disk=piece(scene,'Orrery '+i,d.bake(),paint)
    disk.position.set(0,4.606,-15.4)
    orbits.push(disk)
  }
  const crystal=workshop()
  crystal.gem(zero,[0.529,1.15,0.529],'#48defd',1.6)
  crystal.gem([0,0,0.282],[0.163,0.66,0.163],'#fffbee',1.8)
  const star=piece(scene,'Pole star',crystal.bake(),paint)
  let oldYaw=NaN,oldTilt=NaN
  return {lights,turn:(t:number,yaw:number,tilt:number)=>{
    if(yaw!==oldYaw||tilt!==oldTilt){
      const depth=(p:Landmark)=>p.x*Math.sin(yaw)+p.z*Math.cos(yaw)
      for(const p of landmarks)p.visible=depth(p)<6.9
      for(const p of lights.fires)p.visible=tilt>=0.42||depth(p)<7.7
      lights.star=star.visible=Math.cos(yaw)>-0.51
      for(const ring of orbits)ring.visible=lights.star
      for(const group of [columns,torches,...banners])group.update()
      oldYaw=yaw;oldTilt=tilt
    }
    orbits[0].rotation.z=t*0.065
    orbits[1].rotation.set(0.26,0.89+Math.sin(t*0.19)*0.27,-t*0.092)
    orbits[2].rotation.set(1.07,-0.62,t*0.173)
    star.position.set(0,4.59+0.158*Math.sin(t*1.34),-15.4)
    star.rotation.y=t*0.76
  }}
}

function archipelago(scene:T.Scene,sky:T.Texture,paint:T.Material) {
  const vault=new T.CylinderGeometry(91,91,112,112,1,true)
  const tex=vault.attributes.uv
  for(let i=0;i<tex.count;i++) tex.setX(i,(tex.getX(i)-0.5)*2+0.5)
  sky.wrapS=T.MirroredRepeatWrapping
  const panorama=piece(scene,'Night beyond the peaks',vault,new T.MeshBasicMaterial({map:sky,color:'#746da8',side:T.BackSide,fog:false,toneMapped:false}),false,false)
  panorama.position.y=-29
  const islands=workshop(),dice=stream(717,'islands')
  for(let i=0;i<44;i++) {
    const a=i*tau/44,r=35+dice.integer(26),x=Math.sin(a)*r,z=Math.cos(a)*r
    const y=-16+dice.integer(14)-Number(Math.abs(x)<5)*7,R=0.78+dice.integer(40)*0.054
    const rock=lathe(4,9,(k,t)=>{
      const radius=R*[0.055,0.584,1,0.82][k]*(0.82+dice.integer(31)*0.01)
      return [Math.sin(t)*radius,[-R*2.731,-R,-0.572,0][k],Math.cos(t)*radius]
    })
    islands.add(rock,'#293b6a',[x,y,z])
    islands.pole([x,y,z],R*0.86,R*0.698,0.332,'#275872',0,9)
    if(i%4===2) for(let k=0;k<5;k++) {
      const h=(k===0?6:2+dice.integer(4))*R*0.32
      const X=x+Math.cos(k*1.67)*R*0.43,Z=z+Math.sin(k*1.67)*R*0.43
      islands.pole([X,y+h/2,Z],0.7,0.488,h,'#63729a',0,8)
      islands.pole([X,y+h+1.2,Z],0.735,0,2.47,'#253666',0,8)
      islands.pole([X,y+h-0.44,Z],0.57,0.56,0.182,goldStone,0,8,zero,0.85)
    }
    
  }
  piece(scene,'Drifting observatories',islands.bake(),paint,false,false)
  return {panorama,horizon:(panorama.material as T.MeshBasicMaterial).color}
}

export function temple(scene:T.Scene,maps:TempleMaps,paint:T.Material) {
  court(scene,maps,paint)
  const {lights,turn}=colonnade(scene,paint)
  const {panorama,horizon}=archipelago(scene,maps.sky,paint)
  return {lights,horizon,render:(seconds:number,eye:T.Vector3,yaw:number,tilt:number)=>{
    panorama.position.set(eye.x,eye.y-15,eye.z)
    turn(seconds,yaw,tilt)
  }}
}
export type Lights=ReturnType<typeof temple>['lights']
