import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {gzipSync,gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {browserJob} from './browser.mjs'
import {view,views,segments,playback} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [root,out,keys='all',apis='webgl2,webgpu',roles='AB',parts='start,end',count='720']=process.argv.slice(2)
const length=Number(count)
assert(Number.isInteger(length)&&length>0&&length<=720)
const build=createHash('sha256').update(readFileSync(join(root,'replay.js'))).digest('hex')
mkdirSync(out,{recursive:true})
for(const id of keys==='all'?views.map(v=>v.id):keys.split(',')){
  const target=view(id)
  const play=playback(target)
  for(const api of apis.split(','))for(const role of roles)for(const part of parts.split(',')){
    const selected=part==='start'?segments.slice(0,2):part==='end'?segments.slice(2):[part]
    const base={id,api,role,part,build,length,size:target.size}
    const file=join(out,[id,api,role,part,count].join('-')+'.json.gz')
    const fresh=!existsSync(file)
    if(fresh){
      const start=Date.now()
      const journal={...base,errors:[],at:new Date().toISOString()}
      try{
        await browserJob(root,file,journal,async(page,url)=>{
          await page.goto(url+'?layers=1')
          journal.rows=await page.evaluate(args=>window.sweep(...args),[id,api,role,part,length])
        })
        journal.ms=Date.now()-start
        writeFileSync(file,gzipSync(JSON.stringify(journal)),{flag:'wx'})
      }catch(e){
        journal.errors.push(String(e).slice(-1100))
        writeFileSync(file+'.failed-'+Date.now(),JSON.stringify(journal)+'\n')
        console.error(journal.errors)
        throw e
      }
    }
    const doc=JSON.parse(gunzipSync(readFileSync(file)))
    for(const [k,v] of Object.entries(base))assert.deepEqual(doc[k],v)
    assert.deepEqual(doc.errors,[])
    if(part==='still')assert(doc.rows.length&&doc.rows.at(-1).completed>=2500)
    else assert.equal(doc.rows.length,length*selected.length)
    const still=part==='still'?play('cold'):undefined
    let invalid=0,stale=0
    for(const [j,r] of doc.rows.entries()){
      const name=selected[Math.floor(j/length)],i=j%length
      const frame=still??play(name,i)
      assert.deepEqual([r.name,r.i,r.sourceKey,r.viewKey],[name,i,frame.sourceKey,frame.viewKey])
      assert.match(r.mask,/^[a-f0-9]{64}$/)
      assert.match(r.emit,/^[a-f0-9]{64}$/)
      invalid+=r.invalid
      stale+=r.stale
    }
    if(fresh)console.log(new Date().toISOString(),id,api,role,part,doc.rows.length,doc.ms,{invalid,stale})
  }
}
