import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as radiance from '@everlight/rendering/radiance'
import * as representation from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'
import { z } from 'zod'

const panel:radiance.Emitter={id:'office',position:[0,0,4],direction:[0,0,-1],right:[1,0,0],width:2,height:4,range:50,luminance:[10,10,10]}
const windows=[-1,1].map((x,i)=>({...panel,id:'w'+i,position:[x,0,4] as const,signal:'on'+i}))
const wall={position:[0,0,0],normal:[0,0,1]} as const
const eye:radiance.Aperture={position:wall.position,samples:windows.map(w=>({direction:w.position,weight:1}))}
const bus={minimum:[0,-2,2],maximum:[2,2,3]} as const
const at=(which:number,geometry:readonly radiance.Blocker[]=[])=>({
  activity:{on0:1-which,on1:which},facade:windows,eye,wall,geometry,air:radiance.vacuum
})
const scope='office',generation=1
function read(values:ReturnType<typeof at>,revision=1){
  const grant=observation.authorize({id:'office.read',scope,generation,span:[0,4],fields:Object.keys(values)})
  const pin=observation.pin({scope,generation,revision,values,source:'live',at:revision,committedThrough:revision},grant)
  assert(pin.ok)
  return {grant,world:pin.value}
}
function close(a:number,b:number,epsilon=1e-9){assert(Math.abs(a-b)<=epsilon,[a,b].join(' != '))}

test('T01 published field declaration round trips, supports external providers and selective invalidation',()=>{
  const d=radiance.define(scope)
  const doc=readFileSync(new URL('../../../../docs/features/virtualized-radiance/contract.ko.md',import.meta.url),'utf8')
  const fence=String.fromCharCode(96).repeat(3)
  assert.deepEqual(JSON.parse(doc.split(fence+'json')[1].split(fence)[0]),d)
  const p=radiance.compile(JSON.stringify(d))
  assert.equal(radiance.compile(p.source).hash,p.hash)
  assert.deepEqual(p.affected(['eye']),['facadeView'])
  assert.deepEqual(p.affected(['activity']),['emission','facadeView','wallLight'])
  let calls=0
  const emit=radiance.providers['radiance.emit@1']
  const custom=representation.provider(z.strictObject({unit:z.literal('cd/m2'),side:z.literal('front')}),
    emit.describe,(o,i,c)=>{calls++;return emit.evaluate(o,i,c)})
  const q=radiance.compile(d,{'radiance.emit@1':custom})
  const {world,grant}=read(at(0))
  const batch=representation.query(q,world,[
    {id:'camera',demand:'view',routes:[{offer:'facadeView'}]},
    {id:'meter',demand:'meter',routes:[{offer:'wallLight'}]}
  ],{deviceBytes:0})
  assert.equal(calls,1)
  assert.deepEqual(batch.value('camera'),{rgb:[5,5,5],sources:['w0','w1'],unit:'cd/m2'})
  assert.equal((batch.value('meter') as {unit:string}).unit,'lx')
  grant.revoke()
  assert.throws(()=>batch.value('camera'))
  assert.throws(()=>p.evaluate(world,['wallLight']))
})

test('T01 invalid graph, unit, duplicate ID, nonfinite input, unavailable signal and unsupported media fail explicitly',()=>{
  const d=radiance.define(scope)
  for(const patch of [{options:{side:'front',unit:'lx'}},{from:'facadeView'},{from:['wall','activity']}]){
    assert.throws(()=>radiance.compile({...d,offers:[{...d.offers[0],...patch},...d.offers.slice(1)]}))
  }
  assert.throws(()=>radiance.emit(windows))
  assert.throws(()=>radiance.emit([panel,panel]))
  assert.throws(()=>radiance.emit([{...panel,width:Infinity}]))
  assert.throws(()=>radiance.emit([{...panel,right:panel.direction}]))
  const {world}=read({...at(0),air:{...radiance.vacuum,extinction:0.2}})
  assert.throws(()=>radiance.compile(d).evaluate(world,['wallLight']))
})

test('T02/T04 equal distant mean, shifted occlusion, fixed wall under camera movement and actual power loss',()=>{
  const p=radiance.compile(radiance.define(scope))
  function sample(values:ReturnType<typeof at>){
    return p.evaluate(read(values).world,['facadeView','wallLight']).map(v=>(v as {rgb:number[]}).rgb[0])
  }
  const [l,a]=sample(at(0)),[r,b]=sample(at(1))
  assert.deepEqual([l,r,sample(at(0,[bus]))[0],sample(at(1,[bus]))[0]],[5,5,5,0])
  close(a,b);assert(a>0)
  const [dark,same]=sample({...at(0),eye:{...eye,samples:[{direction:[0,0,-1],weight:1}]}})
  assert.equal(dark,0);close(same,a)
  assert.deepEqual(sample({...at(0),activity:{on0:0,on1:0}}),[0,0])
})

test('T03 analytic projected angle agrees with rectangular solid-angle integral and independent 2D quadrature',()=>{
  const expected=radiance.illuminance(wall,[panel]).rgb[0]
  const u=1/4,v=2/4,s=Math.sqrt(1+u*u),t=Math.sqrt(1+v*v)
  close(expected,20*(u/s*Math.atan(v/s)+v/t*Math.atan(u/t)))
  let total=0
  for(let i=0;i<200;i++)for(let j=0;j<400;j++){
    const x=-1+(i+.5)/100,y=-2+(j+.5)/100
    total+=10*16e-4/(16+x*x+y*y)**2
  }
  close(expected,total,0.00001)
  close(radiance.illuminance(wall,[panel],[bus,bus]).rgb[0],expected/2)
  close(radiance.illuminance(wall,[panel],[{minimum:[-8,-8,5],maximum:[8,8,6]}]).rgb[0],expected)
})
test('T03 1/4/64-way partitions and input order preserve energy, a dark panel still blocks the back',()=>{
  const whole={minimum:[-3,-3,2],maximum:[3,3,3]} as const
  for(const blockers of [[],[whole],[bus]])for(const n of [1,2,8]){
    const group=Array.from({length:n*n},(_,i)=>({...panel,id:String(i),width:2/n,height:4/n,
      position:[-1+(i%n+0.5)*2/n,-2+(Math.floor(i/n)+0.5)*4/n,4] as const}))
    const f=(ps:radiance.Emitter[])=>radiance.illuminance(wall,ps,blockers).rgb[0]
    close(f(group),f([panel])); close(f(group.reverse()),f([panel]))
    if(blockers[0]===whole)assert.equal(f(group),0)
  }
  const front={...panel,id:'front',position:[0,0,2] as const,luminance:radiance.black}
  assert.deepEqual(radiance.incident(wall.position,wall.normal,[panel,front]).rgb,radiance.black)
})
test('T06 pulse integrates complete cycles, negative phases and half-open boundaries',()=>{
  assert.equal(radiance.pulse(0,1,.25,1)*12,3)
  assert.equal(radiance.pulse(0,1,.25),1)
  assert.equal(radiance.pulse(.25,1,.25),0)
  close(radiance.pulse(-.2,1,.25,.4),.5)
  assert.throws(()=>radiance.pulse(0,0,.1))
})

test('F02 opaque emitter silhouettes clip wall light even when dark, reversed or tilted',()=>{
  const far={...panel,id:'far',height:2,position:[0,0,2] as const}
  const near={...far,id:'near',position:[0,0,1] as const,luminance:radiance.black}
  const value=(...rows:radiance.Emitter[])=>radiance.illuminance(wall,rows).rgb[0]
  const full=value(far)
  close(full,7.522746884541075)
  for(const screen of [near,{...near,direction:[0,0,1] as const},{...near,direction:[1,0,-3] as const}]){
    close(value(far,screen),0)
    close(value(screen,far),0)
  }
  close(value(far,{...near,position:[1,0,1]}),full/2)
  close(value(far,{...near,position:[0,0,3]}),full)
  close(value(far,{...near,position:far.position,id:'a'}),0)
  close(value(far,{...near,position:far.position,id:'z'}),full)
  // An oblique opaque panel cuts through the emitter exactly at its midline.
  close(value(far,{...near,direction:[1,0,-1],position:far.position,width:4,height:4}),full/2)
})
