// From root: node --import tsx .../replay-run.mjs /path/to/replay-build /path/to/out tower webgpu B
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {browserJob} from './browser.mjs'
import {view,playback,segments} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [source,dir,id,api,policy,mode='all',extra,only]=process.argv.slice(2)
assert(['webgl2','webgpu'].includes(api)&&['A','B'].includes(policy))
const phases=mode==='all'?segments:mode==='start'?segments.slice(0,2):mode==='end'?segments.slice(1):[mode]
assert(phases.every(name=>segments.includes(name)))
const more=extra?JSON.parse(readFileSync(extra)):{}
const fixed=only==='--only'?[]:[0,1,2,119,359,719]
const selected=Object.fromEntries(phases.filter(v=>mode!=='end'||v!=='revisit').map(name=>[name,[...new Set([...fixed,...more[name]??[]])].sort((a,b)=>a-b)]))
for(const indices of Object.values(selected))assert(indices.every(i=>Number.isInteger(i)&&i>=0&&i<720))
const root=resolve(source)
const target=view(id)
const [w,h]=target.size
const play=playback(target)
const folder=join(dir,id,api,policy,mode)
mkdirSync(folder,{recursive:true})
const manifest=join(folder,'index.json')
assert(!existsSync(manifest))
const hash=x=>createHash('sha256').update(x).digest('hex')
const journal={id,api,policy,size:[w,h],mode,phases,selected,at:new Date().toISOString(),build:hash(readFileSync(join(root,'replay.js'))),records:[],errors:[]}
const order=Object.entries(selected).flatMap(([s,ids])=>ids.map(i=>s+'-'+i))
const buffer=Buffer.alloc(w*h*8)
let used=0
try{
  await browserJob(root,manifest,journal,async(page,url)=>{
      await page.exposeFunction('chunk',(key,at,data)=>{
        assert.equal(key,order[journal.records.length])
        assert.equal(at,used)
        used+=buffer.write(data,at,'base64')
      })
      await page.exposeFunction('record',(key,entry)=>{
        assert.equal(used,buffer.length)
        assert.equal(key,order[journal.records.length])
        assert.equal(key,entry.phase+'-'+entry.i)
        const frame=play(entry.phase,entry.i)
        assert.deepEqual(entry.frame,frame)
        assert.equal(entry.stats.policy,policy==='A'?'direct':'hybrid')
        assert(entry.visible>0 && entry.covered<=entry.nonzero && entry.nonzero<=entry.visible)
        writeFileSync(join(folder,key+'.f32'),buffer,{flag:'wx'})
        const stamp={...entry,sha256:hash(buffer)}
        writeFileSync(join(folder,key+'.json'),JSON.stringify(stamp)+'\n',{flag:'wx'})
        journal.records.push(stamp)
        used=0
      })
      await page.goto(url+'?'+new URLSearchParams({observation:id,api,policy,layers:'1'}))
      await page.evaluate(async ([phases,indices])=>window.replay(phases,indices),[phases,selected])
      assert.equal(journal.records.length,order.length)

  })
}catch(e){
  journal.errors.push(String(e).slice(-1300))
  throw e
}finally{
  writeFileSync(manifest,JSON.stringify(journal)+'\n',{flag:'wx'})
  console.log(new Date().toISOString(),id,api,policy,mode,journal.records.length,journal.errors.length)
}
