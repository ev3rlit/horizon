// Physical device loss is deliberately triggered only on the private test context.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {browserJob} from './browser.mjs'
const [root,out,apis='webgpu,webgl2',kinds='moments,distance,reset']=process.argv.slice(2)
mkdirSync(out,{recursive:true})
const build=createHash('sha256').update(readFileSync(join(root,'replay.js'))).digest('hex')
for(const api of apis.split(','))for(const kind of kinds.split(',')){
  const file=join(out,api+'-'+kind+'.json')
  const reset=kind==='reset'
  const mode=reset?'moments':kind
  assert(['webgpu','webgl2'].includes(api)&&['moments','distance'].includes(mode))
  if(!existsSync(file)){
    const journal={api,mode,reset,size:[1920,1080],build,errors:[]}
    try{
      await browserJob(root,file,journal,async(page,url)=>{
        await page.goto(url)
        journal.result=await page.evaluate(([api,mode,reset])=>window.chamber(api,mode,reset),[api,mode,reset])
      })
    }catch(err){
      journal.errors.push(String(err).slice(-1200))
      writeFileSync(file+'.failed-'+Date.now(),JSON.stringify(journal)+'\n')
      throw err
    }
    writeFileSync(file,JSON.stringify(journal,null,2)+'\n',{flag:'wx'})
  }
  const row=JSON.parse(readFileSync(file))
  assert.deepEqual([row.api,row.mode,row.reset,row.size,row.build,row.errors],[api,mode,reset,[1920,1080],build,[]])
  const r=row.result
  assert.equal(r.changes,Number(reset))
  assert.equal(r.log.length,reset?2:5)
  const passed=reset?r.reset.before>0&&r.reset.after>0&&r.reset.difference<=.001*r.reset.before:r.ratio!==null&&r.ratio<=.05
  console.log(api,kind,passed,r.reset??[r.light,r.blocked,r.noise,r.ratio],r.log.map(x=>x.frame))
}
