import * as T from 'three'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { enamel, gold, ivory, brass, lathe, matrix, tau, workshop, zero, type V, type Workshop } from './sculpt'
import type { Battle, Fighter } from './battle'
import { clamp } from './flight'
import type { Element } from './spell'
import { chargeRatio } from './battle'

export const scale=1/40
export const palette={
  fire:   ['#ff6125','#d42c25','#651630','#ff8a2e','#731d20'],
  ice:    ['#60eaff','#328aff','#233983','#f4feff','#9bd6ff'],
  bolt:   ['#ffde3b','#ffb724','#884624','#ffffb0','#49224e'],
  venom:  ['#9df23c','#70af24','#14473c','#ccf573','#ace4b4'],
  gravity:['#c77bff','#873de3','#331465','#ddafff','#ff9af3'],
  light:  ['#fff3b0','#ffefba','#ad612d','#ffda5c','#ffb76b'],
  wind:   ['#37ffd2','#1fba94','#105965','#c9ffef','#ddfff5'],
}
export const colors=(element:Element)=>palette[element][0]
type Dress={tone:string; main:string; deep:string; lining:string; hair:string; gem:string; rival:boolean; element:Element; elite:boolean}

function hat(w:Workshop,d:Dress) {
  const {main,deep,lining,tone,element,rival}=d
  const ice=element==='ice', leaves=element==='venom', holy=element==='light'
  const tilt=element==='fire'||element==='gravity'?-1:1
  const brim=(r:number,h:number,a:number):V=>[Math.sin(a)*r,
    h+0.14*r*Math.cos(a)+r*r*(0.125*Math.sin(2*a+0.2)+0.066*Math.sin(3*a+2)),Math.cos(a)*r*0.94]
  if(!d.elite) {
    const radii=holy?[0.47,0.62,0.655,0.675,0.64,0.48]:[0.45,0.72,0.872,0.885,0.85,0.47]
    const heights=[0.18,0.18,0.2,0.244,0.26,0.26]
    for(const [i,j,c] of [[0,2,deep],[2,3,gold],[3,5,main]] as const)
      w.add(lathe(j-i+1,32,(k,a)=>brim(radii[i+k],heights[i+k],a)),c,zero,undefined,zero,c===gold?0.66:0)
    const crown:V[]=holy?[[0.54,0.25,0],[0.53,0.48,0],[0.44,0.7,0],[0.3,0.85,0],[0.02,1,0]]:
      [[0.56,0.22,0],[0.49,0.43,0],[0.385,0.71,0.015],[0.28,0.91,0.08],[0.19,1.03,0.195],[0.113,1.075,0.335],[0.059,1.02,0.48],[0.008,0.925,0.58]]
    w.add(lathe(crown.length,24,(i,a)=>{
      const [r,y,b]=crown[i]
      return [Math.sin(a)*r+tilt*b*0.56,y+Math.cos(a)*r*(0.14+b*1.5),Math.cos(a)*r*0.96-b*1.12]
    }),main)
    for(const [y,r,width,c] of [[0.29,0.557,0.15,deep],[0.235,0.574,0.028,gold],[0.37,0.514,0.026,gold]] as const) {
      w.add(lathe(2,24,(i,a)=>brim(r-i*width*0.42,y+width*i,a)),c,zero,undefined,zero,c===gold?0.65:0)
    }
    if(!holy) {
      w.tube([[tilt*0.31,0.96,-0.61],[tilt*0.34,0.875,-0.66],[tilt*0.35,0.765,-0.65]],[0.014,0.01,0.01],gold)
      w.gem([tilt*0.35,0.725,-0.65],[0.065,0.115,0.065],tone,0.7)
    }
    for(let i=0;i<10;i++) {
      const a=i*tau/10
      const r=i%2?0.577:0.44
      w.gem([r*Math.sin(a),i%2?0.335+Math.cos(a)*0.08:0.57+Math.cos(a)*0.05,r*Math.cos(a)*0.95],
        i%2?[0.034,0.055,0.034]:[0.048,0.105,0.048],gold,0.19)
    }
    w.gem([0,0.42,0.545],[0.153,0.181,0.053],gold)
    w.gem([0,0.42,0.575],[0.105,0.135,0.066],tone,0.75)
    if(ice||leaves||holy||element==='wind') {
      for(const sign of [-1,1]) for(let i=0;i<3;i++) {
        const p:V=[sign*(0.53+i*0.08),0.575-i*0.085,0.12-i*0.1]
        const rot:V=[-0.28,0,-sign*(0.28+i*0.36)]
        if(ice) w.gem(p,[0.083,0.295-i*0.03,0.09],lining,0.38,rot)
        else w.orb(p,[0.086,0.28-i*0.02,0.078],lining,rot)
      }
    }
    if(element==='gravity'||element==='bolt'||element==='fire') {
      const a=element==='gravity'?0.3:0.18
      w.ring([-0.43,0.57,0.27],0.138,0.027,gold,[0,-0.55,a],0.85,0.2,14)
      w.gem([-0.44,0.574,0.3],[0.067,0.103,0.06],lining,0.5)
    }
  }
  if(rival) {
    for(const i of [-1,1]) {
      w.tube([[i*0.33,0.2,0.08],[i*0.55,0.43,0.06],[i*0.67,0.68,-0.04],[i*0.64,0.86,-0.195]],
        [0.145,0.123,0.076,0.003],d.elite?gold:deep,0.38)
      w.ring([i*0.59,0.5,0.021],0.111,0.021,gold,[1.12,0,-i*0.46])
    }
    if(d.elite) {
      w.pole([0,0.29,0],0.565,0.58,0.19,brass,0.75)
      for(let i=0;i<12;i++) {
        const a=i*tau/12
        w.gem([Math.sin(a)*0.535,0.48,Math.cos(a)*0.535],[0.115,i%2?0.26:0.43,0.115],gold,0.12)
      }
      w.gem([0,0.49,0.62],[0.12,0.23,0.086],'#ff102a',1.1)
    }
  }
}

function head(d:Dress) {
  const w=workshop(),skin='#ffd2a6'
  const shadow=d.rival?'#161023':d.hair
  w.orb([0,-0.012,-0.06],[0.51,0.506,0.49],shadow)
  w.orb([0,-0.075,0.066],[0.458,0.416,0.442],d.rival?'#0c0920':skin)
  for(const i of [-1,1]) {
    const x=i*0.18
    if(d.rival) {
      w.orb([x,-0.107,0.485],[0.064,0.115,0.043],d.elite?'#ff3333':d.tone,[0,i*0.29,-i*0.36],0,2.25)
    } else {
      w.orb([x,-0.072,0.474],[0.077,0.116,0.041],'#30172d',[0,0,i*-0.09])
      w.orb([x,-0.097,0.502],[0.052,0.074,0.022],d.deep)
      w.orb([x+0.013,-0.044,0.526],[0.022,0.025,0.012],ivory,zero,0,0.4)
      w.orb([i*0.31,-0.17,0.382],[0.074,0.034,0.032],'#ff947e',[0,i*0.8,0])
      w.orb([i*0.414,-0.09,0.035],[0.106,0.145,0.106],skin)
      w.gem([i*0.475,-0.233,0.094],[0.044,0.09,0.044],gold)
      w.tube([[i*0.08,0.33,0.31],[i*0.325,0.147,0.349],[i*0.435,-0.15,0.26],[i*0.419,-0.47,0.22]],
        [0.145,0.146,0.102,0.008],d.hair)
      w.tube([[i*0.37,0,0],[i*0.45,-0.32,-0.16],[i*0.51,-0.6,-0.285],[i*0.4,-0.73,-0.41]],
        [0.158,0.121,0.084,0.013],d.hair)
      w.orb([i*0.464,-0.472,-0.215],[0.13,0.059,0.12],gold,zero,0.62)
    }
  }
  if(!d.rival) {
    for(const i of [-1,0,1]) w.tube([[i*0.12,0.35,0.23],[i*0.157-0.035,0.247,0.413],[i*0.196+0.014,i===0?-0.052:0.066,0.51]],[0.132,0.128,0.005],d.hair)
    w.tube([[-0.046,-0.228,0.477],[0,-0.241,0.48],[0.046,-0.228,0.477]],[0.005,0.01,0.005],'#8e4333',0,0,4)
  }
  hat(w,d)
  return w.bake()
}

function tunic(d:Dress) {
  const w=workshop()
  const skirt=(r:number,h:number,a:number):V=>{
    const s=r*(1+0.038*Math.cos(a*9))
    return [Math.sin(a)*s,h+0.035*Math.cos(a*4),Math.cos(a)*s*0.92]
  }
  const profile=[[0.28,0.22],[0.524,0.25],[0.52,0.293],[0.421,0.513],[0.316,0.74],[0.39,0.99],[0.255,1.15]]
  w.add(lathe(profile.length,32,(i,a)=>skirt(profile[i][0],profile[i][1],a)),d.main)
  for(const [r,h,c] of [[0.532,0.27,gold],[0.52,0.321,d.deep],[0.495,0.365,gold]] as const)
    w.add(lathe(2,32,(i,a)=>skirt(r-0.01*i,h+i*0.028,a)),c,zero,undefined,zero,0.56)
  w.pole([0,0.742,0],0.358,0.36,0.101,'#533337',0.15)
  w.block([0,0.733,0.34],[0.146,0.13,0.04],gold,zero,0.65)
  w.orb([0,1.026,0],[0.48,0.217,0.443],d.rival?'#b11e40':d.deep)
  w.orb([0,1.126,-0.03],[0.488,0.122,0.46],d.rival?'#ef3a51':d.lining)
  for(const i of [-1,1]) {
    w.tube([[i*0.285,1.1,0.345],[i*0.172,0.95,0.402],[0,0.87,0.345]],[0.028,0.02,0.02],gold,0.58)
    w.gem([i*0.132,0.488,0.39],[0.042,0.096,0.04],ivory,0.18)
  }
  w.gem([0,0.974,0.442],[0.135,0.154,0.063],gold,0)
  w.gem([0,0.974,0.48],[0.09,0.104,0.053],d.gem,1.25)
  w.orb([0.312,0.639,0.15],[0.134,0.19,0.116],'#8d4834',[0,0,-0.44])
  w.orb([0.36,0.67,0.244],[0.033,0.033,0.025],gold)
  return w.bake()
}

function cloak(d:Dress) {
  const w=workshop()
  const point=(v:number,t:number):V=>{
    const width=0.378+0.21*v
    return [width*t,-v*(0.85+0.08*Math.cos(t*8)),-0.16-v*0.68+0.185*t*t+Math.sin(t*10)*v*0.055]
  }
  for(const [a,b,c] of [[0,0.9,d.deep],[0.9,0.94,gold],[0.94,1,d.rival?'#ef2a44':d.lining]] as const) {
    const pos:number[]=[],ix:number[]=[]
    for(let i=0;i<3;i++) for(let j=0;j<=20;j++) {
      pos.push(...point(a+(b-a)*i/2,j/10-1))
      const k=i*21+j
      if(i&&j) ix.push(k-22,k-21,k-1,k-21,k,k-1)
    }
    const g=new T.BufferGeometry().setIndex(ix)
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.computeVertexNormals()
    w.add(g,c)
  }
  w.gem([0,-0.417,-0.524],[0.128,0.242,0.035],gold,0.1,[-0.66,0,0])
  return w.bake()
}

function sleeve(d:Dress,staff:boolean) {
  const w=workshop()
  w.tube([[0,0,0],[0,-0.23,0.076],[0,-0.31,0.322]],[0.157,0.173,0.168],d.main)
  w.orb([0,0,0],[0.187,0.153,0.205],d.deep)
  w.ring([0,-0.299,0.309],0.151,0.027,gold,[0.23,0,0])
  w.orb([0,-0.298,0.379],[0.114,0.115,0.122],d.rival?'#1d142c':'#ffca9c')
  if(staff) {
    const x=0,z=0.462
    w.pole([x,-0.113,z],0.041,0.053,1.64,'#653226',0.15,9)
    for(const h of [-0.89,-0.53,-0.14,0.37,0.484,0.635]) w.pole([x,h,z],0.07,0.066,0.051,gold,0.81,10)
    w.gem([x,-0.958,z],[0.067,0.117,0.067],gold)
    for(const i of [-1,1]) w.tube([[x,0.45,z],[x+i*0.108,0.64,z],[x+i*0.191,0.749,z],[x+i*0.186,0.97,z]],
      [0.047,0.045,0.031,0.003],gold,0.76)
    w.gem([x,0.86,z],[0.155,0.252,0.155],d.tone,1.23)
    w.gem([x-0.038,0.878,z+0.091],[0.045,0.116,0.036],ivory,1.3)
    if(d.element==='light'||d.element==='gravity') w.ring([x,0.852,z],0.256,0.027,gold,zero)
    if(d.element==='ice'||d.element==='bolt') for(const i of [-1,1])w.gem([x+i*0.184,0.77,z],[0.065,0.149,0.055],d.tone,0.66,[0,0,-i*0.42])
  }
  return w.bake()
}
function shoe() {
  const w=workshop()
  w.orb([0,0.122,0.03],[0.154,0.13,0.21],'#4c2a32')
  w.orb([0,0.056,0.03],[0.159,0.051,0.215],'#21192c')
  w.pole([0,0.239,0],0.131,0.166,0.19,'#6e3432')
  w.ring([0,0.264,0],0.148,0.023,gold)
  return w.bake()
}
export function attire(element:Element,rival:boolean,elite=false) {
  const [tone,main,deep,lining,hair]=palette[element]
  const dress:Dress={tone:elite?'#ff364d':tone,main:elite?'#942543':rival?deep:main,
    deep:rival?'#241033':deep,lining:rival?main:lining,hair,gem:rival?'#ff2642':'#5dfffe',rival,element,elite}
  return {head:head(dress),robe:tunic(dress),cape:cloak(dress),staff:sleeve(dress,true),free:sleeve(dress,false),foot:shoe()}
}

export const sizeFor=(u:Fighter)=>u.radius/27*1.025
export const position=(p:{x:number;z:number},height=0)=>new T.Vector3(p.x*scale,height,p.z*scale)
// Retain the same rig, colors and articulation at every scale. Only the
// index buffer changes. Geometry is shared across all mages of a costume.
const levels=new WeakMap<T.BufferGeometry,Map<number,T.BufferAttribute>>()
function detail(g:T.BufferGeometry,ratio:number) {
  if(!MeshoptSimplifier.supported)return
  let variants=levels.get(g)
  if(!variants){
    variants=new Map([[1,g.index!]])
    levels.set(g,variants)
  }
  let index=variants.get(ratio)
  if(!index){
    const original=variants.get(1)!
    const [reduced]=MeshoptSimplifier.simplifyWithAttributes(
      Uint32Array.from(original.array),g.attributes.position.array as Float32Array,3,
      g.attributes.color.array as Float32Array,3,[0.075,0.075,0.075],null,
      Math.floor(original.count*ratio/3)*3,0.075,['Prune','Permissive'])
    index=new T.BufferAttribute(reduced,1)
    variants.set(ratio,index)
  }
  if(g.index!==index)g.setIndex(index)
}

export function troupe(parent:T.Scene) {
  type Part=keyof ReturnType<typeof attire>
  type Rig=Record<Part,T.InstancedMesh>
  const paint=enamel(0.106)
  const cache=new Map<string,Rig>()
  const arm=new T.Matrix4()
  function pose(fight:Battle,seconds:number,calm:boolean,compact:boolean,after:number) {
    const count=fight.fighters.length
    const ratio=compact?(count>40?0.11:count>16?0.2:count>6?0.43:0.68):(count>50?0.3:count>20?0.54:1)
    for(const rig of cache.values()) for(const batch of Object.values(rig)) batch.count=0
    for(const u of fight.fighters) {
      const death=u.fallen===-1?0:(fight.frame+after-u.fallen)/30
      if(death>=1) continue
      const element=u.mage.spell[0].element,foe=u.side==='dusk',id=u.side+(u.elite?'elite':element)
      let rig=cache.get(id)
      if(!rig) {
        const parts=attire(element,foe,u.elite)
        rig={} as Rig
        for(const key of Object.keys(parts) as Part[]) {
          const batch=new T.InstancedMesh(parts[key],paint,key==='foot'?100:50)
          batch.name=id+' '+key
          batch.castShadow=batch.receiveShadow=true
          batch.frustumCulled=false
          batch.count=0
          batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
          parent.add(batch)
          rig[key]=batch
        }
        cache.set(id,rig)
      }
      const s=sizeFor(u)*(1-death**3)*(u.morphed>fight.frame?1.23:1)
      const stride=Math.sin(u.steps*0.17),idle=calm?0:Math.sin(seconds*3.3+u.wave)
      const cast=clamp(1-(fight.frame+after-u.lastCast)/18,0,1)
      const windup=chargeRatio(u,fight.frame)
      const hurt=clamp(1-(fight.frame+after-u.lastHit)/14,0,1)
      const dir=foe?-1:1
      const yaw=dir*1.00-0.46*Math.sin(u.heading)
      const root=matrix([u.x*scale,death*0.67,u.z*scale],[0,yaw+death*3,0],[s,s,s])
      const bob=0.026*idle+Math.abs(stride)*0.046+windup*0.06
      const torso=root.clone().multiply(matrix([0,bob,-hurt*0.11],[cast*0.2-windup*0.14-hurt*0.15,dir*(cast*0.14-windup*0.12),stride*0.046]))
      const flash=hurt*(count>12?0.44:1)
      const tint=new T.Color(1+flash*2.7,1+flash*0.9,1+flash*0.85)
      function put(part:Part,m:T.Matrix4) {
        const batch=rig![part]
        batch.setMatrixAt(batch.count,m)
        batch.setColorAt(batch.count++,tint)
      }
      put('robe',torso)
      put('head',torso.clone().multiply(matrix([0,1.47,0],[-0.14+0.04*idle+0.08*cast,dir*(-0.12+0.04*idle),-dir*0.055+stride*0.031])))
      put('cape',torso.clone().multiply(matrix([0,1.115,-0.068],[0.1+0.09*idle+0.26*cast,stride*0.11,0])))
      for(const i of [-1,1]) put('foot',root.clone().multiply(matrix([i*0.194,Math.max(0,i*stride)*0.114,i*0.154*Math.cos(u.steps*0.17)],[0,i*0.13,0])))
      put('free',torso.clone().multiply(matrix([-dir*0.37,0.97,0],[stride*0.24-0.26*cast,-dir*0.27,-dir*0.236])))
      arm.copy(torso).multiply(matrix([dir*0.4,1.021,0.09],[0.08+0.69*cast-0.48*windup+idle*0.055,dir*0.36,-dir*0.024]))
      put('staff',arm)
    }
    for(const rig of cache.values()) for(const batch of Object.values(rig)) {
      batch.visible=batch.count>0
      if(!batch.visible)continue
      detail(batch.geometry,ratio)
      batch.castShadow=compact?count<=6:count<=28
      batch.instanceMatrix.needsUpdate=true
      if(batch.instanceColor) batch.instanceColor.needsUpdate=true
    }
  }
  return pose
}
