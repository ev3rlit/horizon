import assert from 'node:assert/strict'
import test from 'node:test'
import * as observation from 'everlight-engine/observation'
import * as r from '@everlight/rendering/radiance'
const gray=(x:number)=>[x,x,x] as const
const facade:r.Emitter[]=Array.from({length:32},(_,i)=>({
  position:[(i-15.5)*.12,0,4],direction:[0,0,-1],right:[1,0,0],id:'lamp'+i,signal:'power',
  width:.1,height:.2,range:10,luminance:gray(i===16?5000:1)
}))
const wall={position:gray(0),normal:[0,0,1]} as const
const mirror={eye:[-.06,0,4],point:wall.position,normal:wall.normal}
function fixture(tick=0,power=1,geometry:readonly r.Blocker[]=[],scope='road'){
  const values={wall,mirror,geometry,facade,activity:{power},air:r.vacuum}
  const grant=observation.authorize({id:'sample',scope,generation:1,span:[0,5],fields:Object.keys(values)})
  const pin=observation.pin({scope,generation:1,source:'live',revision:tick,at:tick,committedThrough:tick,values},grant)
  assert(pin.ok)
  return {read:pin.value,grant}
}

test('T07 compose a reflected view in the same field graph and invalidate only its own aperture',()=>{
  const d=r.define('road')
  const p=r.compile({...d,offers:[...d.offers,{id:'puddle',use:'radiance.reflect@1',
    from:['emission','geometry','air','mirror'],options:{roughness:0,samples:1}}]})
  assert.deepEqual(p.affected(['mirror']),['puddle'])
  const [value]=p.evaluate(fixture().read,['puddle'])
  assert.deepEqual(value,{rgb:gray(5000),source:'lamp16',samples:1,unit:'cd/m2'})
})

test('R01 intensity proposals and temporal reuse compared with the full integral, including a rare bright light',t=>{
  const {read}=fixture()
  const full=r.illuminance(wall,facade).rgb[0]
  const metrics=[]
  for(const [importance,reuse] of [[false,false],[true,false],[true,true]]){
    let state=1306
    const random=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/2**32)
    const s=r.sampler({importance,reuse})
    let sum=0,errors=0,misses=0
    const n=8192
    for(let i=0;i<n;i++){
      const q=s.sample(read,random(),random())
      const y=q.rgb[0]
      if(y<full*.1)misses++
      assert.equal(q.proof,'estimate')
      sum+=y;errors+=(y-full)**2
    }
    metrics.push({importance,reuse,mean:sum/n,rmse:Math.sqrt(errors/n),misses})
  }
  t.diagnostic(JSON.stringify({full,metrics}))
  assert(metrics[0].misses>7500)
  assert(metrics[1].rmse<metrics[0].rmse/5)
  assert(metrics[2].rmse<metrics[1].rmse)
  assert(Math.abs(metrics[2].mean-full)/full<.02)
})

test('T06/T09 old samples cannot re-light a bus shadow, a new world or a blackout',()=>{
  const s=r.sampler(),a=fixture(),b=fixture(1)
  assert.equal(s.sample(a.read,.5,.2).count,1)
  assert.equal(s.sample(b.read,.5,.2).count,2)
  const off=fixture(2,0)
  const dark=s.sample(off.read,.5,.1)
  assert.equal(dark.count,1);assert.deepEqual(dark.rgb,r.black)
  assert.equal(s.sample(fixture(3).read,.5,.1).count,1)
  const hidden=s.sample(fixture(4,1,[{minimum:[-3,-1,2],maximum:[3,1,3]}]).read,.5,.1)
  assert.deepEqual(hidden.rgb,r.black)
  assert.equal(s.sample(fixture(4,1,[],'copy').read,.5,.1).count,1)
  b.grant.revoke()
  assert.throws(()=>s.sample(b.read,.5,.2))
  assert.throws(()=>s.sample(a.read,1,0))
})

test('F02 a sampled light keeps the other panels as opaque geometry',()=>{
  const front={...facade[0],id:'shade',width:8,height:8,position:[0,0,2] as const,luminance:gray(0)}
  const values={wall,geometry:[],facade:[facade[16],front],activity:{power:1},air:r.vacuum}
  const grant=observation.authorize({id:'sample',scope:'test',generation:1,span:[0,5],fields:Object.keys(values)})
  const pin=observation.pin({scope:'test',generation:1,source:'live',revision:0,at:0,committedThrough:0,values},grant)
  assert(pin.ok)
  assert.deepEqual(r.sampler().sample(pin.value,.1,.1).rgb,r.black)
})
