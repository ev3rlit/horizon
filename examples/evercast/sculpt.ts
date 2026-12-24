import * as T from 'three'
import { bakeModel, compileModel, model, type ModelNode, type Shape } from 'everlight-engine/modeling'

export type V = [number,number,number]
export const tau=Math.PI*2
export const zero:V=[0,0,0]
const one:V=[1,1,1]
export const gold='#ffc25b', brass='#aa6631', ivory='#fff0c6'
export type Shade = string|T.Color
export function matrix(p:V, r:V=zero, s:V=one) {
  return new T.Matrix4().compose(new T.Vector3(...p),new T.Quaternion().setFromEuler(new T.Euler(...r)),new T.Vector3(...s))
}
export function buffer(position:number[], index:number[], uv?:number[]) {
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(position,3))
  geo.setIndex(index)
  if(uv) geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.computeVertexNormals()
  return geo
}

// Closed rings with independently authored cross sections. The crown can
// bend away from the hat brim, or the silhouette of a coat can gather in folds.
export function lathe(rows:number,sides:number,point:(row:number,a:number)=>V) {
  const pos:number[]=[],index:number[]=[]
  for(let i=0;i<rows;i++) for(let j=0;j<sides;j++) {
    pos.push(...point(i,tau*j/sides))
    if(!i) continue
    const a=(i-1)*sides+j,b=(i-1)*sides+(j+1)%sides
    index.push(a,b,a+sides,b,b+sides,a+sides)
  }
  return buffer(pos,index)
}
export function arcTube(path:V[],radii:number[],sides=7) {
  const curve=new T.CatmullRomCurve3(path.map(p=>new T.Vector3(...p)))
  const n=(path.length-1)*2
  const {normals,binormals}=curve.computeFrenetFrames(n,false)
  const centers=curve.getSpacedPoints(n)
  return lathe(n+1,sides,(i,a)=>{
    const radius=(radii[Math.floor(i/2)]+radii[Math.ceil(i/2)])/2
    return centers[i].clone().addScaledVector(normals[i],radius*Math.cos(a))
      .addScaledVector(binormals[i],radius*Math.sin(a)).toArray()
  })
}

function surface(shape:Shape) {
  function form() {
    switch(shape.kind) {
      case 'box':return new T.BoxGeometry(...shape.size)
      case 'sphere':return new T.IcosahedronGeometry(shape.radius,shape.detail)
      case 'cylinder':return new T.CylinderGeometry(shape.topRadius,shape.radius,shape.height,shape.segments)
      case 'polyhedron':return new ({octahedron:T.OctahedronGeometry,dodecahedron:T.DodecahedronGeometry,icosahedron:T.IcosahedronGeometry}[shape.solid])(shape.radius)
      case 'disc':return new T.RingGeometry(shape.innerRadius,shape.radius,shape.segments)
      case 'plane':return new T.PlaneGeometry(shape.width,shape.height)
    }
  }
  const g=form()
  return {position:g.attributes.position.array,normal:g.attributes.normal.array,uv:g.attributes.uv?.array,index:g.index?.array}
}
export function sculpt(parts:ModelNode[]) {
  const data=bakeModel(compileModel(model(parts)),surface)
  const g=new T.BufferGeometry()
  for(const name of ['position','normal','color'] as const) g.setAttribute(name,new T.BufferAttribute(data[name],3))
  g.setAttribute('uv',new T.BufferAttribute(data.uv,2))
  return g
}

// Bake rigid pieces into one indexed draw per moving joint or scenery layer.
// finish.x is a metal mask and finish.y is linear self-illumination.
export function workshop() {
  const pos:number[]=[],normal:number[]=[],color:number[]=[],finish:number[]=[],uv:number[]=[],index:number[]=[]
  const v=new T.Vector3(),n=new T.Vector3(),tint=new T.Color()
  function add(geo:T.BufferGeometry,shade:Shade,at:V=zero,size:V=one,rotation:V=zero,metal=0,glow=0) {
    const m=matrix(at,rotation,size), nm=new T.Matrix3().getNormalMatrix(m)
    const {position,normal:ns,color:cs,uv:tex,finish:fx}=geo.attributes
    const start=pos.length/3
    tint.set(shade)
    for(let i=0;i<position.count;i++) {
      v.fromBufferAttribute(position,i).applyMatrix4(m)
      n.fromBufferAttribute(ns,i).applyNormalMatrix(nm)
      pos.push(v.x,v.y,v.z)
      normal.push(n.x,n.y,n.z)
      color.push(tint.r*(cs?cs.getX(i):1),tint.g*(cs?cs.getY(i):1),tint.b*(cs?cs.getZ(i):1))
      uv.push(tex?tex.getX(i):v.x/5,tex?tex.getY(i):v.z/5)
      finish.push(fx?fx.getX(i):metal,fx?fx.getY(i):glow)
    }
    const ix=geo.index
    for(let i=0;i<(ix?.count??position.count);i++) index.push(start+(ix?ix.getX(i):i))
  }
  const orb=(p:V,r:V,c:Shade,rot:V=zero,metal=0,glow=0)=>add(ball,c,p,r,rot,metal,glow)
  const gem=(p:V,r:V,c:Shade,glow=0,rot:V=zero)=>add(cut,c,p,r,rot,0.38,glow)
  const ring=(p:V,r:number,thickness:number,c:Shade,rot:V=[Math.PI/2,0,0],metal=0.6,glow=0,seg=24)=>
    add(new T.TorusGeometry(r,thickness,5,seg),c,p,one,rot,metal,glow)
  const tube=(p:V[],r:number[],c:Shade,metal=0,glow=0,sides=7)=>add(arcTube(p,r,sides),c,zero,one,zero,metal,glow)
  const pole=(p:V,low:number,top:number,h:number,c:Shade,metal=0,sides=16,rot:V=zero,glow=0)=>
    add(new T.CylinderGeometry(top,low,h,sides),c,p,one,rot,metal,glow)
  const block=(p:V,size:V,c:Shade,rot:V=zero,metal=0)=>add(box,c,p,size,rot,metal)
  function bake() {
    const g=new T.BufferGeometry()
    for(const [key,array,size] of [['position',pos,3],['normal',normal,3],['color',color,3],['uv',uv,2],['finish',finish,2]] as const)
      g.setAttribute(key,new T.Float32BufferAttribute(array,size))
    g.setIndex(index)
    return g
  }
  return {add,orb,gem,ring,pole,block,tube,bake}
}
export type Workshop=ReturnType<typeof workshop>
const ball=new T.SphereGeometry(1,10,7),cut=new T.OctahedronGeometry(),box=new T.BoxGeometry()

export function enamel(rim:number,map:T.Texture|null=null) {
  const surface=new T.MeshStandardMaterial({vertexColors:true,roughness:0.8,side:T.DoubleSide,map})
  surface.customProgramCacheKey=()=> 'evercast-inlay-'+rim
  surface.onBeforeCompile=(program)=>{
    program.vertexShader='attribute vec2 finish; varying vec2 vFinish;\n'+program.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n vFinish=finish;')
    program.fragmentShader='varying vec2 vFinish;\n'+program.fragmentShader
      .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n metalnessFactor=vFinish.x; roughnessFactor=mix(roughnessFactor,.26,vFinish.x);')
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        float rim=pow(1.-saturate(dot(normalize(normal),normalize(vViewPosition))),3.);
        totalEmissiveRadiance+=diffuseColor.rgb*vFinish.y+vec3(.44,.72,1.)*rim*${rim.toFixed(3)};`)
  }
  return surface
}
