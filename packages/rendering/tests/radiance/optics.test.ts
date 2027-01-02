import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import * as r from '@everlight/rendering/radiance'

const panel:r.Emitter={id:'hall',position:[0,0,4],direction:[0,0,-1],right:[1,0,0],width:2,height:4,range:30,luminance:[10,10,10]}
const wall={position:[0,0,0],normal:[0,0,1]} as const
const bus={minimum:[-2,-2,1],maximum:[2,2,2]} as const
const near=(a:number,b:number)=>assert(Math.abs(a-b)<1e-9,[a,b].join(' != '))

test('T01 two triangles and a rectangular panel in a daytime gallery have matching photometry',()=>{
  const a=[-1,-2,4] as const,b=[-1,2,4] as const,c=[1,2,4] as const,d=[1,-2,4] as const
  const faces=[{vertices:[a,b,c],luminance:panel.luminance},{vertices:[c,d,a],luminance:panel.luminance}] as const
  assert.equal(r.panel(panel).light.candela,80)
  for(const x of [-2,0,3])for(const boxes of [[],[bus],[{...bus,minimum:[0,-2,1] as const}]]){
    const surface={...wall,position:[x,0,0] as const}
    near(r.triangles(surface,faces,boxes)[0],r.illuminance(surface,[panel],boxes).rgb[0])
  }
  assert.throws(()=>r.triangles(wall,[{vertices:[a,b,b],luminance:panel.luminance}]))
})
test('T02/T07 off-screen reflection uses the first visible world hit, including a dark pane, moving bus and fog',()=>{
  const source={...panel,position:[-1,0,4] as const}
  const mirror:r.Reflection={eye:[1,0,4],point:wall.position,normal:wall.normal,emitters:[source]}
  assert.equal(r.reflect(mirror).rgb[0],10)
  assert.equal(r.reflect({...mirror,emitters:[{...source,luminance:r.black}]}).rgb[0],0)
  assert.equal(r.reflect({...mirror,blockers:[bus]}).rgb[0],0)
  assert.equal(r.reflect({...mirror,blockers:[{minimum:[2,-2,1],maximum:[4,2,2]}]}).rgb[0],10)
  const rough=r.reflect({...mirror,roughness:1,samples:256})
  assert(rough.rgb[0]>0&&rough.rgb[0]<10)
  const air={extinction:Math.log(2),source:[2,2,2]} as const
  near(r.incident(wall.position,wall.normal,[panel],[bus],air).rgb[0],1)
  near(r.incident(wall.position,wall.normal,[panel],[],air).rgb[0],2.5)
  assert.equal(r.visible(wall.position,panel.position,[bus]),false)
  assert.equal(r.visible(wall.position,[0,0,.5],[bus]),true)
})
test('T08 ordered emission and extinction, overlapping volumes, background and quarter-pixel mass',()=>{
  const a={extinction:Math.log(2),source:[4,4,4]} as const,b={extinction:Math.log(4),source:[16/3,0,0]} as const
  const start={from:0,to:1},end={from:1,to:2}
  const front=r.transfer([{...end,...b},{...a,...start}])
  near(front.rgb[0],4);near(front.transmission,.125)
  near(r.transfer([{...end,...a},{...b,...start}]).rgb[0],4.5)
  const both=r.transfer([{...start,...a},{...start,...b}],[8,8,8])
  near(both.rgb[0],(4+2*16/3)/3*.875+1)
  assert.equal(both.segments,1)
  assert.deepEqual(r.transfer([],panel.luminance).rgb,panel.luminance)
  for(let i=0;i<=24;i++)near(r.footprint(i/8,i/8+.25,4).reduce((s,v)=>s+v.coverage,0),.25)
})

const sample=['IESNA:LM-63-2002','[TEST] Synthetic','TILT=NONE','1 -1 2 3 3 1 1 1 2 3','1 1 40',
'0 45 90','0 90 180','10 30 0','10 50 0','10 70 0'].join('\n')
test('Type C direction, plane symmetry, feet, file multiplier, tilt, falloff and blackout',()=>{
  const p=r.ies(sample)
  near(p.metadata.dimensions[0],.3048)
  near(p.candela(22.5,45),50);near(p.candela(45,-90),100)
  near(p.candela(91,90),0);near(r.lux(p,panel,wall),20/16)
  near(r.lux(p,panel,{...wall,position:[4,0,0]}),60/32/Math.SQRT2)
  near(r.lux(p,{...panel,right:[-1,0,0]},{...wall,position:[4,0,0]}),140/32/Math.SQRT2)
  near(r.lux(p,panel,wall,2,[bus]),0);near(r.lux(p,panel,wall,0),0)
  for(const f of [sample+' 2',sample.replace('NONE','INCLUDE'),sample.replace('0 45','0 0'),sample.replace('3 3 1 1','3 3 2 1')])
    assert.throws(()=>r.ies(f))
})
test('BEGA 84659K4 preliminary profile matches tabulated C90 and C270 sections',{skip:!process.env.EVERLIGHT_RADIANCE_IES},()=>{
  const p=r.ies(readFileSync(process.env.EVERLIGHT_RADIANCE_IES!,'utf8'))
  near(p.candela(45,90),2336.5);near(p.candela(45,270),105.5)
  near(p.candela(0,0),1739.8);near(p.candela(45,0),2566)
  near(r.lux(p,panel,{...wall,position:[0,-4,0]}),2336.5/32/Math.SQRT2)
})
