// Read-only capture verification. Display RGB statistics do not enter the linear lighting gate.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {PNG} from 'pngjs'
const [dir,one]=process.argv.slice(2)
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const digest=raw=>createHash('sha256').update(raw).digest('hex')
const rows=[]
import {distribution} from './picture.mjs'
const builds={}
for(const host of ['standalone','editor'])for(const pin of matrix.views)for(const api of ['webgl2','webgpu']){
  const stem=[host,api,pin.id,'review'].join('-')
  if(one&&stem!==one)continue
  const file=join(dir,stem)
  const raw=readFileSync(file+'.json')
  const doc=JSON.parse(raw)
  const {open,reopen,errors,images,direct,hybrid,build,adapter,chrome}=doc
  builds[host]??=build
  assert.deepEqual([doc.api,doc.host,doc.id,errors,build],[api,host,pin.id,[],builds[host]])
  assert(!/software|llvmpipe|swiftshader/i.test(adapter))
  assert.deepEqual(images.map(v=>v.label),['still','edit','undo'])
  const [still,edit,undo]=images
  assert.notEqual(undo.key,still.key)
  assert.notEqual(undo.key,edit.key)
  assert.deepEqual([open.key,still.key,reopen.key,direct.key,hybrid.key],[pin.stillView[0],pin.stillView[0],pin.stillView[0],undo.key,undo.key])
  for(const shot of [open,...images,direct,hybrid,reopen]){
    assert.deepEqual([shot.css,shot.size,shot.api,shot.policy,shot.source],
      [pin.size,pin.size,api,shot===direct?'direct':'hybrid',pin.source[shot===edit?1:0]])
  }
  const pictures=images.map(({label,sha256})=>{
    const bytes=readFileSync(file+'-'+label+'.png')
    assert.equal(digest(bytes),sha256)
    const result=PNG.sync.read(bytes)
    assert.deepEqual([result.width,result.height],pin.size)
    return result
  })
  const [base,after,before]=pictures
  let changed=0,absolute=0,max=0
  for(let i=0;i<after.data.length;i+=4){
    const d=[0,1,2].map(c=>Math.abs(after.data[i+c]-before.data[i+c]))
    const delta=Math.max(...d)
    if(delta>0)changed++
    absolute+=d[0]+d[1]+d[2]
    max=Math.max(max,delta)
  }
  const stats={full:distribution(base)}
  for(const [name,rect] of Object.entries(pin.roi??{}))stats[name]=distribution(base,rect)
  rows.push({host,api,id:pin.id,size:pin.size,build,adapter,chrome,sha256:digest(raw),pictures:images.map(r=>r.sha256),
    keys:images.map(r=>r.key),editUndo:{changed,max,mean:absolute/(3*base.width*base.height)},stats})
}
assert.equal(rows.length,one?1:20)
console.log(JSON.stringify(rows,(_,x)=>typeof x==='number'&&!Number.isInteger(x)?Number(x.toFixed(6)):x))
