import assert from 'node:assert/strict'
import test from 'node:test'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import * as radiance from '@everlight/rendering/radiance'
const rgb=(n:number)=>[n,n,n] as const
function fixture(scope='office'){
  const grant=observation.authorize({id:'field',scope,generation:1,span:[0,4],fields:['floor']})
  const pin=observation.pin({scope,generation:1,source:'live',at:1,committedThrough:1,revision:1,values:{floor:1}},grant)
  assert(pin.ok)
  const read=pin.value
  const request={portions:[0,1],support:'mirror',unit:'cd/m2' as const,tolerance:.1}
  const term=(id:string,portions:number[],n:number,error=0):radiance.Contribution=>({
    id,portions,rgb:rgb(n),proof:'bound',version:representation.version(read),support:request.support,unit:request.unit,error})
  return {read,grant,request,term}
}
test('T05 exchange a complete partition or retain its parent and enforce a shared bound',()=>{
  const {read,request,term}=fixture()
  const roots=[term('floor',[0,1],10)]
  const add=[term('left',[0],7,.08),term('right',[1],3,.08)]
  const result=(ready:boolean,tolerance:number)=>radiance.resolve(read,{...request,tolerance},roots,[{ready,remove:['floor'],add}])
  const waiting=result(false,.1)
  assert(waiting.status==='ready')
  assert.deepEqual(waiting.selected,['floor'])
  assert.deepEqual(waiting.rgb,rgb(10))
  const q=result(true,.1)
  assert(q.status==='unresolved');assert.equal(q.reasons[0].kind,'limit')
  const ok=result(true,.16)
  assert(ok.status==='ready');assert.deepEqual(ok.rgb,rgb(10));assert.equal(ok.error,.16)
  assert.throws(()=>radiance.resolve(read,request,[add[0],add[0]]))
})
test('T07/T09 overlapping estimates are normalized, unsupported proofs and foreign publications are rejected',()=>{
  const {read,grant,request,term}=fixture()
  const hero=term('face',[0,1],10),trace={...hero,id:'trace',proof:'estimate' as const}
  const joint=radiance.mix([{weight:.25,term:hero},{weight:.75,term:trace}])
  assert.deepEqual(joint.rgb,rgb(10))
  assert.equal(radiance.resolve(read,request,[joint]).status,'unresolved')
  assert.equal(radiance.resolve(read,{...request,estimated:true},[joint]).status,'ready')
  assert.throws(()=>radiance.resolve(fixture('different').read,request,[hero]))
  assert.throws(()=>radiance.mix([{weight:1,term:hero},{weight:1,term:trace}]))
  grant.revoke();assert.throws(()=>radiance.resolve(read,request,[hero]))
})
test('G01 unobserved, partial, parent, dark and on-screen GI contributions remain distinct',()=>{
  function env(a:(number|null)[],h=0){
    return radiance.blend(a.map(v=>({share:.25,lux:v===null?null:rgb(v)})),rgb(2),{weight:h,lux:rgb(20)})
  }
  const p=[4,8,12,null]
  const cases=[env([null,null,null,null]),env([4,8,null,null]),env(p),env([0,0,0,0]),env(p,.25)]
  assert.deepEqual(cases.map(x=>x.support),[0,.5,.75,1,.75])
  assert.deepEqual(cases.map(x=>x.lux[0]),[2,4,6.5,0,9.875])
  assert.equal(cases[0].local,null)
  assert.deepEqual(cases[3].local,rgb(0))
  assert.throws(()=>env([4,8]))
})
