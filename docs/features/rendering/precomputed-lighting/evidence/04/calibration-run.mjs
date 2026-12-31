import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {browserJob} from './browser.mjs'
const [root,out]=process.argv.slice(2)
if(root==='--record'){
  const {measureBasis}=await import('./calibration.mjs')
  const {createRecordingDevice}=await import('@everlight/rendering/device')
  for(const compute of [false,true])await measureBasis(createRecordingDevice({compute}),true)
}else{
  mkdirSync(out,{recursive:true})
  const build=createHash('sha256').update(readFileSync(join(root,'replay.js'))).digest('hex')
  for(const api of ['webgpu','webgl2']){
    const file=join(out,api+'-basis.json')
    if(!existsSync(file)){
      const r={api,size:[1920,1080],build,errors:[]}
      await browserJob(root,file,r,async(page,url)=>{
        await page.goto(url)
        r.value=await page.evaluate(api=>window.basis(api),api)
      })
      writeFileSync(file,JSON.stringify(r)+'\n',{flag:'wx'})
    }
    const row=JSON.parse(readFileSync(file))
    assert.deepEqual([row.errors,row.api,row.build,row.value.size,row.value.results.length],[[],api,build,[1920,1080],7])
    const errors=row.value.results.map(r=>r.max)
    console.log(api,errors)
    assert(errors.every(v=>Number.isFinite(v)&&v>=0&&v<=.02))
  }
}
