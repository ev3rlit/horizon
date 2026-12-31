// Reopen the motion reference without launching a renderer. One solver per view and one program per input revision.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {view,playback,seeds} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import {verifySamples} from '../../../../../../packages/rendering/src/lighting/metrics.ts'
const [root,pick]=process.argv.slice(2)
const pins=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const hash=v=>createHash('sha256').update(v).digest('hex')
const all=[]
for(const {id,size} of pins.views){
  if(pick&&!pick.split(',').includes(id))continue
  const [w,h]=size
  const play=playback(view(id))
  const solver=['basin-fhd','detail'].includes(id)?'native':'reference'
  const folder=join(root,'motion-'+solver,id)
  const builds={}
  const observations=[]
  for(const phase of ['cold','edit'])for(const index of [0,1,2,119,359,719]){
    const frame=play(phase,index)
    const records=seeds.map(seed=>{
      const path=join(folder,phase,String(index),String(seed))
      const bytes=readFileSync(path+'.json')
      const data=JSON.parse(bytes)
      const r=data.measurement
      // A native emissive literal changes generated program code when the seam is edited.
      const build=(builds[phase]??=data.build)
      assert.deepEqual([data.build,data.errors,data.id,data.size,data.phase,data.index,data.seed,r.frame,r.paths],
        [build,[],id,size,phase,index,seed,frame,w*h*256])
      for(const [ext,name,bpp] of [['.f32','packed',8],['.u8','mask',1]]){
        const raw=readFileSync(path+ext)
        assert.equal(raw.byteLength,w*h*bpp)
        assert.equal(hash(raw),r.sha256[name])
      }
      const tally=[]
      if(solver==='native'){
        assert.equal(data.engine,'native')
        assert.deepEqual(r.prefixes,Array.from({length:64},(_,i)=>(i+1)*4))
      }else{
        let prior=0,tiles=0
        for(const p of data.prefix){
          assert.equal(p.key,r.key)
          assert.equal(p.spp,256)
          // The final tile may seal at the deadline. The next job then only restores the output.
          const restore=!p.paused&&p.reusedPaths===r.paths
          if(tally.length)assert.equal(p.reusedPaths,prior)
          assert(p.committedPaths<=r.paths&&p.committedTiles<=p.totalTiles)
          if(restore)assert.deepEqual([p.committedPaths,p.committedTiles],[r.paths,p.totalTiles])
          else assert(p.committedPaths>p.reusedPaths&&p.committedTiles>tiles)
          if(!p.paused)assert.equal(p.committedPaths,r.paths)
          tally.push([p.reusedPaths,p.committedPaths,p.committedTiles])
          prior=p.committedPaths
          tiles=p.committedTiles
        }
        assert.equal(prior,r.paths)
        assert.deepEqual(data.prefix.at(-1),r.checkpoint)
        assert.deepEqual(r.tiles,Array.from({length:r.checkpoint.totalTiles},(_,i)=>i))
      }
      const {key,deliveryKey,sha256,paths,hits,maxClosure}=r
      observations.push({phase,index,seed,frame,record:hash(bytes),key,deliveryKey,paths,hits,maxClosure,sha256,tally})
      return r
    })
    verifySamples(records,seeds)
    assert.notEqual(records[0].key,records[1].key)
    assert.equal(records[0].sha256.mask,records[1].sha256.mask)
    assert.equal(records[0].sha256.instance,records[1].sha256.instance)
  }
  assert.equal(observations.length,24)
  all.push({id,size,solver,builds,seeds,spp:256,observations})
}
if(!pick)assert.equal(all.length,5)
console.log(JSON.stringify({paths:all.flatMap(v=>v.observations).reduce((s,r)=>s+r.paths,0),views:all}))
