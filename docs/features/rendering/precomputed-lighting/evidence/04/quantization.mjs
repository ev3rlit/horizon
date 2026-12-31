// Diagnose rejected readbacks without repairing a single sample or changing the gate.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { browserJob } from './browser.mjs'

const [root,dir]=process.argv.slice(2)
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const hash=createHash('sha256')
for (const f of readdirSync(root,{recursive:true}).filter(f=>/\.(?:css|html|js|wasm)$/.test(f)).sort())
  hash.update(f).update('\0').update(readFileSync(join(root,f)))
const build=hash.digest('hex')
for(const obs of matrix.views.filter(v=>v.field==='gain'))for(const api of ['webgl2','webgpu']){
  const id=obs.id
  const record={id,api,build,size:obs.size,errors:[]}
  const path=join(dir,api+'-'+id+'-precision')
  await browserJob(root,path,record,async(page,url)=>{
    await page.goto(url+'?'+new URLSearchParams({sample:'spatial-scan',quality:'path',renderer:'hybrid',api,view:String(obs.shot+1),detail:'0',observation:id,layers:'1'}))
    const handle=await page.waitForFunction(()=>{
      const error=document.querySelector('output[data-status=error],.spatial-scan [role=alert]')
      if(error)throw Error(error.innerText)
      const c=document.querySelector('canvas[data-lighting]')
      const data=window.__lightingLayers
      if(!data||!c?.dataset.rendered)return
      const {raw:{total,emission,indirect,direct},frame,stats}=data
      let negative=0,rounding=0,nonFinite=0,maxNegative=0,example
      for(let i=0;i<total.length;i++){
        const t=total[i],e=emission[i],d=direct[i],b=indirect[i]
        if(!Number.isFinite(t+e+d+b))nonFinite++
        if(d>=0)continue
        negative++
        const rest=Math.max(0,t-e)
        if(b===Math.fround(rest)&&d===Math.fround(rest-b))rounding++
        if(-d>maxNegative){
          example={channel:i,t,e,rest,b,d}
          maxNegative=-d
        }
      }
      return {frame,api:c.dataset.api,policy:stats.policy,channels:total.length,negative,rounding,nonFinite,maxNegative,example}
    },undefined,{timeout:60000})
    const r=record.raw=await handle.jsonValue()
    assert.deepEqual([r.api,r.policy,r.frame.viewKey,r.frame.sourceKey,r.frame.size,r.frame.time],[api,'hybrid',obs.stillView[0],obs.source[0],obs.size,7.68])
    assert.equal(r.channels,obs.size[0]*obs.size[1]*3)
  })
  writeFileSync(path+'.json',JSON.stringify(record,null,2)+'\n',{flag:'wx'})
  console.log(api,id,record.raw.negative,record.raw.rounding,record.raw.nonFinite,record.raw.maxNegative)
}
