// Evaluation only. Same transport as ../03/reference.mjs, private in-memory sample sums.
// One committed film per seed avoids writing 64 intermediate copies of a full native image.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { nativeExecutor, publishFilm, verifyFilm } from '@everlight/rendering/offline/node'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { scanPolicy } from '../../../../../../examples/rendering/spatial-scan/sampling.ts'
import { verifySamples } from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import { readPolicy } from '@everlight/rendering/tracing'

const [dir,id,segment='cold',at] = process.argv.slice(2)
assert(dir && id)
const target = observations.view(id)
const index = at === undefined ? undefined : Number(at)
const pair = observations.reference(target,segment,index)
const {frame} = pair[0]
const fixed=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const pin=fixed.views.find(row => row.id === id)
const edit=segment==='edit'?1:0
assert.equal(frame.sourceKey,pin.source[edit])
assert.deepEqual(frame.size,pin.size)
if(index===undefined) {
  assert.equal(frame.viewKey,pin.stillView[edit])
  assert.equal(frame.time,7.68)
}
const [w,h]=frame.size
const folder=resolve(dir,id,segment,at??'still')
mkdirSync(folder,{recursive:true})
const inputs=pair.map(({document,seed,spp})=>{
  const p=readPolicy(document)
  assert.deepEqual([p.seed,p.spp],[seed,256])
  return {seed,spp,paths:w*h*spp}
})
const output=join(folder,'pair.json')
const executor=nativeExecutor({workers:8})
const records=[]
try {
  for(const {seed,spp,paths} of inputs) {
    const root=join(folder,String(seed))
    const record=join(root,'sample.json')
    if(existsSync(record)) {
      const prior=JSON.parse(readFileSync(record))
      assert.deepEqual(prior.frame,frame)
      assert.equal(prior.result.publication,verifyFilm(root).publication)
      records.push(prior.result)
      continue
    }
    const start=performance.now()
    const prepared=executor.prepare(frame,scanPolicy(spp,seed))
    try {
      const prefixes=[]
      const {film,sourceKey,viewKey,deliveryKey,rgb}=await prepared.render({
        onPrefix(count){
          assert.equal(count,(prefixes.length+1)*4)
          prefixes.push(count)
          if(count%16===0) console.log(new Date().toISOString(),id,segment,at??'still',seed,count,Math.round(performance.now()-start))
        }
      })
      assert.deepEqual([sourceKey,viewKey,film.width,film.height],[frame.sourceKey,frame.viewKey,w,h])
      assert.equal(film.key,prepared.key)
      assert.equal(film.paths,paths)
      assert.equal(prefixes.at(-1),spp)
      assert.equal(film.counts.length,w*h)
      assert(film.counts.every(count=>count===spp))
      const publication=publishFilm(root,film,{delivery:deliveryKey,rgb})
      assert.equal(verifyFilm(root).publication,publication.publication)
      const result={seed,build:prepared.report.build,key:prepared.key,delivery:deliveryKey,raw:true,
        ranges:[[0,spp]],publication:publication.publication,resume:false,newPaths:paths,reusedPaths:0,paths,
        milliseconds:performance.now()-start,prefixes}
      writeFileSync(record,JSON.stringify({frame,result},null,2)+'\n',{flag:'wx'})
      records.push(result)
    } finally {
      prepared.release()
    }
  }
}finally{
  executor.close()
}
verifySamples(records,observations.seeds)
assert.notEqual(records[0].key,records[1].key)
assert.equal(records[0].build,records[1].build)
const report={schema:'lighting.reference.1',frame,inputs,records}
if(existsSync(output))assert.deepEqual(JSON.parse(readFileSync(output)),report)
else writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(output)
