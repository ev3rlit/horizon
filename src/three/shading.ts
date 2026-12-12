import * as T from 'three/webgpu'
import {
 cameraPosition, color, dot, exp, float, max, mix, normalWorld, normalize,
 positionWorld as p, pow, reflector, screenUV, shadow, smoothstep, texture, uniform, vec2, vec3, vec4
} from 'three/tsl'
import type {World} from '../engine/world'
import type {Frame} from '../engine/time'

type RGB=T.Node<'vec3'>
type Scalar=T.Node<'float'>

export function shading(world:World,noise:T.Texture,light:T.DirectionalLight){
 const sun=uniform(new T.Vector3()),drift=uniform(0),haze=uniform(1),clouds=uniform(.5)
 const env=world.environment
 const sky=color(env.zenith),horizon=color(env.horizon),solar=color(env.sun)
 const delta=p.sub(cameraPosition),distance=delta.length(),ray=normalize(delta)
 const mu=dot(ray,sun).saturate()
 const glow=solar.mul(pow(mu,9).mul(.35).add(pow(mu,70).mul(.95)))
 const scatter=horizon.mul(.76).add(glow.mul(.9))
 const wind=vec2(drift,drift.mul(.3))
 const shade=shadow(light)
 // The shadow output is scalar for opaque casters (Three r187).
 const visibility=shade as unknown as Scalar
 const field=(uv:T.Node<'vec2'>)=>texture(noise,uv)
 function atmospheric(base:RGB){
  const low=exp(max(p.y,0).mul(-.0037))
  const mist=field(p.xz.add(wind).mul(.00019)).r
  const optical=distance.mul(haze).mul(float(.000061).add(low.mul(mist).mul(.00031)))
  // Three midpoint samples approximate the density integral along a finite view ray.
  let bank:Scalar=float(0)
  for(const t of [1/6, .5, 5/6]){
   const q=mix(cameraPosition,p,t)
   const uv=q.xz.add(wind).mul(.00023)
   const f=field(uv).r.mul(.74).add(field(uv.mul(3.7)).r.mul(.26))
   const layer=exp(q.y.sub(140).add(f.sub(.5).mul(120)).abs().mul(-.011))
   bank=bank.add(layer.mul(smoothstep(.38,.73,f)))
  }
  const opticalBank=bank.mul(.27).mul(haze).mul(smoothstep(0,3200,distance))
  const transmittance=exp(optical.add(opticalBank).negate())
  return mix(scatter,base,transmittance)
 }
 function material(node:RGB){
  const mat=new T.MeshBasicNodeMaterial()
  // Shadow casters are opaque. Keeping this graph out of colorNode prevents
  // the depth-only pass from sampling its own depth texture for alpha.
  const edge=screenUV.sub(.5).length()
  const falloff=float(1).sub(smoothstep(.26,.82,edge).mul(.31))
  mat.fragmentNode=vec4(node.mul(falloff),1)
  return mat
 }
 function dome(){
  const elevation=ray.y.max(.005)
  const gradient=mix(horizon,sky,float(1).sub(exp(elevation.mul(-4))))
  const uv=ray.xz.div(elevation.add(.041)).mul(.105).add(wind.mul(.000035))
  const curl=field(uv.mul(.56)).rg.mul(.027)
  const density=field(uv.add(curl)).r.mul(.68).add(field(uv.mul(3.7)).r.mul(.22)).add(field(uv.mul(12)).r.mul(.1))
  const edge=float(.696).sub(clouds.mul(.49))
  const cover=smoothstep(edge,edge.add(.13),density).mul(smoothstep(.005,.13,elevation))
  const silver=float(1).sub(smoothstep(edge.add(.05),edge.add(.24),density))
  const cloudLight=mix(sky.mul(.8),horizon.mul(1.25),silver).add(glow.mul(1.54))
  const disc=solar.mul(smoothstep(.99991,.99996,mu).mul(17).add(pow(mu,700).mul(2.45)))
  const m=material(mix(gradient.add(glow).add(disc),cloudLight,cover))
  m.side=T.BackSide;m.depthWrite=false
  return m
 }
 const projected=p.xz.add(vec2(p.y.mul(.41),p.y.mul(.83)))
 const macro=field(projected.mul(.00052)).r
 const detail=field(projected.mul(.0043))
 const grain=field(projected.mul(.031))
 const breakup=macro.mul(.6).add(detail.r.mul(.27)).add(grain.r.mul(.13))
 const n=normalize(normalWorld.add(vec3(detail.g.sub(.5),grain.r.sub(.5),detail.b.sub(.5)).mul(.47)))
 function lighting(albedo:RGB,normal:RGB,shine:number){
  const diffuse=dot(normal,sun).saturate()
  const spec=pow(dot(normal,normalize(sun.sub(ray))).saturate(),32).mul(shine)
  const ambient=horizon.mul(normal.y.mul(.245).add(.25)).add(sky.mul(.35))
  const direct=solar.mul(visibility).mul(3.15)
  return atmospheric(albedo.mul(ambient.add(direct.mul(diffuse))).add(direct.mul(spec)))
 }
 function land(){
  const t=world.terrain
  const altitude=p.y.add(breakup.sub(.46).mul(970)).sub(t.snowLine)
  const snow=smoothstep(.58,.82,n.y.add(altitude.mul(.00055)).add(grain.g.sub(.5).mul(.23)))
  const strata=p.y.mul(.095).add(macro.mul(13)).sin().mul(.076).add(1)
  const factor=t.profile==='alpine'?snow:smoothstep(-200,850,altitude).mul(.56)
  const base=mix(color(t.rock),color(t.high),factor)
  const slope=smoothstep(.1,.85,normalWorld.y)
  const crevices=smoothstep(.19,.6,detail.r.add(grain.g.sub(.5).mul(.34)))
  const tint=crevices.mul(.57).add(.6).mul(slope.mul(.45).add(.65))
  const albedo=base.mul(strata).mul(breakup.mul(1.78).add(.07)).mul(tint)
  return material(lighting(albedo,n,.042))
 }
 function metal(hex:string){
  const plate=projected.mul(vec2(.12,.035)).fract()
  const seam=plate.x.min(plate.y).smoothstep(0,.065)
  const panel=detail.g.mul(.2).add(breakup).add(.25).mul(seam.mul(.38).add(.62))
  const base=color(hex).mul(panel).mul(1.6)
  return material(lighting(base,normalWorld,.36))
 }
 const mirror=world.water?reflector({resolutionScale:.5,bounces:false}):undefined
 function water(){
  if(!mirror||!world.water)return
  const chop=field(p.xz.add(wind.mul(.16)).mul(vec2(.00079,.0037))).gb.sub(.5)
  const wave=field(p.xz.sub(wind.mul(.06)).mul(vec2(.003,.009))).rg.sub(.5).add(chop)
  mirror.uvNode=screenUV.flipX().add(wave.mul(vec2(.009,.036)))
  const fresnel=pow(ray.y.negate().saturate().oneMinus(),4).mul(.55).add(.09)
  const glint=pow(dot(normalize(vec3(wave.x.mul(.17),1,wave.y.mul(.24))),normalize(sun.sub(ray))).saturate(),460)
  const base=color(world.water.color).mul(visibility.mul(.65).add(.44))
  return material(mix(atmospheric(base),mirror.rgb,fresnel).add(solar.mul(glint).mul(visibility).mul(3)))
 }
 return {dome,land,metal,water,mirror,
  signal:()=>material(atmospheric(color(world.architecture.signal).mul(3.2))),
  update(frame:Frame){
   sun.value.set(...frame.sun);drift.value=frame.drift;haze.value=frame.environment.haze;clouds.value=frame.environment.clouds
  },
  dispose(){mirror?.dispose();shade.dispose()}
 }
}
