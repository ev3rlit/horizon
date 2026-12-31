// Fingerprint ordered requests independently of asynchronous capture and publication.
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {render} from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import {demand} from '../../../../../../packages/rendering/src/lighting/cache-demand.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import {views, playback} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const policy = render.define('requests',lighting.progressive())
const results=[]
for(const observation of views){
  const projector=lighting.projector()
  const play=playback(observation)
  const hash=createHash('sha256')
  const visited=new Set()
  let previous,changes=0,rows=0
  const ms=[]
  try{
    for(const segment of ['cold','edit']){
      for(let i=-1;i<720;i++){
        const f=play(segment,i<0?undefined:i)
        const {scene:{world,camera,size}}=projector.project(f,policy,scan.rasterBindings(f))
        const t=performance.now()
        const requests=demand(camera,world,2,3,16,size[0]/size[1])
        ms.push(performance.now()-t)
        assert(requests.length<=16 && requests.length===new Set(requests).size)
        const key=JSON.stringify(requests)
        hash.update(JSON.stringify([f.sourceKey,f.viewKey,requests])+'\n')
        if(previous!==key)changes++
        previous=key
        for (const k of requests)visited.add(k)
        rows++
      }
    }
  }finally{projector.dispose()}
  ms.sort((a,b)=>a-b)
  results.push({id:observation.id,sha256:hash.digest('hex'),rows,changes,addresses:visited.size,ms:[ms[720],ms[1369]]})
}
console.log(JSON.stringify(results,null,2))
