// Distinguish authoring from projection and actual submission. Never added to device timing.
import assert from 'node:assert/strict'
import {render} from '@everlight/rendering'
import {colorGrading} from '@everlight/rendering/features'
import * as lighting from '@everlight/rendering/lighting'
import {playback,view} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import {rasterBindings} from '../../../../../../examples/rendering/spatial-scan/offline.ts'
const rows=[]
for(const id of ['tower','basin','detail']){
  const play=playback(view(id))
  const projection=lighting.projector()
  const roles=render.define('case',lighting.progressive(),lighting.horizon(),lighting.horizonExposure({stops:5.75}),colorGrading({exposure:-3.75,contrast:1.24}))
  const known=new Map()
  let document,cut
  try{
    for(const phase of ['cold','edit','undo','edit','undo','edit','undo']){
      const t=performance.now()
      const f=play(phase)
      const a=performance.now()
      const bindings=rasterBindings(f)
      const result=projection.project(f,roles,bindings)
      const b=performance.now()
      const {scene,stats}=result
      document??=scene.document
      cut??=scene.world.instances
      const key=phase==='undo'?'cold':phase
      if(!known.has(key))known.set(key,f.viewKey)
      assert.equal(f.viewKey,known.get(key))
      assert.equal(document,scene.document)
      assert.equal(cut,scene.world.instances)
      assert.equal(stats.rebuilds,1)
      assert.equal(stats.programs,1)
      rows.push({id,phase,author:a-t,project:b-a,...stats,view:f.viewKey})
    }
  }finally{projection.dispose()}
}
console.log(JSON.stringify(rows,null,2))
