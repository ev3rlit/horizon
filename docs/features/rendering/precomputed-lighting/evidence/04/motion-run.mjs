// One real 256-SPP seed in one guarded job. All pixels, never a reduced ROI.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {mountTraceStore} from '../../../../../../packages/rendering/tools/offline/trace-store.mjs'
import {browserJob} from './browser.mjs'
import {view,playback,seeds} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import {layout} from '../../../../../../packages/rendering/src/tracing/checkpoint.ts'
import {verifySamples} from '../../../../../../packages/rendering/src/lighting/metrics.ts'
const [root,dir,id,phase='cold',list='0,1,2,119,359,719']=process.argv.slice(2)
assert(['cold','edit'].includes(phase))
const target=view(id)
const play=playback(target)
const [w,h]=target.size
const hash=data=>createHash('sha256').update(data).digest('hex')
const build=hash(readFileSync(join(root,'replay.js')))
const read=path=>JSON.parse(readFileSync(path))
for(const index of list.split(',').map(Number)){
  const frame=play(phase,index)
  const folder=join(dir,id,phase,String(index))
  mkdirSync(folder,{recursive:true})
  const records=[]
  for(const seed of seeds){
    const meta=join(folder,seed+'.json')
    const out=join(folder,seed+'.f32')
    const surface=join(folder,seed+'.u8')
    if(!existsSync(meta)){
      const prefix=[]
      while(!existsSync(meta)){
        const journal={id,seed,phase,index,size:[w,h],build,errors:[],prefix}
        const cols={packed:Buffer.alloc(w*h*8),mask:Buffer.alloc(w*h)}
        const offset={packed:0,mask:0}
        await browserJob(root,meta,journal,async(page,url)=>{
          const storage=await mountTraceStore(page,folder)
          try{
            await page.exposeFunction('channel',(k,at,chunk)=>{
              assert(Object.hasOwn(cols,k))
              assert.equal(at,offset[k])
              offset[k]+=cols[k].write(chunk,at,'base64')
            })
            await page.goto(url)
            const shot=await page.evaluate(options=>window.reference(options),{id,segment:phase,index,seed})
            const {checkpoint:part}=shot
            const last=prefix.at(-1)
            if(last)assert.equal(last.committedPaths,part.reusedPaths)
            prefix.push(part)
            console.log(new Date().toISOString(),id,phase,index,seed,part.committedTiles,part.totalTiles,part.committedPaths)
            if(part.paused){
              assert(part.committedPaths>part.reusedPaths)
              return
            }
            assert.equal(part.committedPaths,w*h*256)
            assert.equal(shot.newPaths+shot.reusedPaths,part.committedPaths)
            for(const key of ['packed','mask']){
              assert.equal(cols[key].length,offset[key])
              assert.equal(hash(cols[key]),shot.sha256[key])
            }
            assert.deepEqual(journal.errors,[])
            assert.deepEqual(shot.frame,frame)
            journal.measurement=shot
            writeFileSync(out,cols.packed,{flag:'wx'})
            writeFileSync(surface,cols.mask,{flag:'wx'})
            writeFileSync(meta,JSON.stringify(journal)+'\n',{flag:'wx'})
            storage.complete(shot.key,shot.spp)
          }finally{storage.dispose()}
        })
      }
    }
    const row=read(meta)
    assert.deepEqual([row.build,row.id,row.phase,row.index,row.seed,row.errors],[build,id,phase,index,seed,[]])
    const r=row.measurement
    assert.deepEqual([r.frame,r.spp,r.paths,r.sha256.packed,r.sha256.mask],[frame,256,w*h*256,hash(readFileSync(out)),hash(readFileSync(surface))])
    assert.deepEqual(r.tiles,layout(w,h).map((_,i)=>i))
    assert(r.hits>0 && r.hits<=w*h)
    records.push(r)
    console.log(new Date().toISOString(),id,phase,index,seed,r.ms,r.paths)
  }
  verifySamples(records,seeds)
  assert.notEqual(records[0].key,records[1].key)
  assert.equal(records[0].sha256.instance,records[1].sha256.instance)
  assert.equal(records[0].sha256.mask,records[1].sha256.mask)
}
