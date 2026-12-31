// UI evidence. Read a real, unmodified product canvas at exactly one CSS pixel per active pixel.
// Waiting for an issued input to reach dataset.rendered observes its GPU callback, not scan-out.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { preview } from 'vite'
import { chromium } from 'playwright'
import { within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import { whenAvailable } from '../../../../../../packages/rendering/tools/offline/trace-lock.mjs'

const [source,dir,api,id,host='standalone',action='review']=process.argv.slice(2)
const root=resolve(source)
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const pin=matrix.views.find(v=>v.id===id)
assert(pin && ['webgpu','webgl2'].includes(api))
assert(['standalone','editor'].includes(host))
assert(['review','edits','still'].includes(action))
const [width,height]=pin.size
const stem=join(dir,[host,api,id,action].join('-'))
assert(!existsSync(stem+'.json'))
mkdirSync(dir,{recursive:true})
const hash=createHash('sha256')
for(const f of readdirSync(root,{recursive:true}).filter(f=>/\.(?:css|html|js|wasm)$/.test(f)).sort())
  hash.update(f).update('\0').update(readFileSync(join(root,f)))
const report={id,api,host,action,build:hash.digest('hex'),size:pin.size,at:new Date().toISOString(),images:[],errors:[],display:'unknown'}
const params=new URLSearchParams({sample:'spatial-scan',quality:'path',renderer:'hybrid',api,view:String(pin.shot+1),detail:pin.detail?'1':'0',observation:id})

await whenAvailable(async()=>{
  let browser,server
  try {
    await within(stem,90000,async()=>{
      server=await preview({configFile:false,root,build:{outDir:root},preview:{host:'127.0.0.1',port:5194,strictPort:true,headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}}})
      browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--enable-unsafe-swiftshader'],timeout:15000})
      const {gpu}=await(await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      report.adapter=gpu.auxAttributes.glRenderer
      report.chrome=browser.version()
      assert(report.adapter&&!/software|swiftshader|llvmpipe/i.test(report.adapter))
      const page=await browser.newPage({viewport:{width:width+334,height},deviceScaleFactor:1})
      page.on('pageerror',e=>report.errors.push(e.message))
      page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('favicon.ico')&&report.errors.length<5)report.errors.push(m.text().slice(0,1200))})
      const url=server.resolvedUrls.local[0]+'?'+params
      const canvas=page.locator('canvas[data-lighting]').first()
      const button=name=>page.locator('[data-action="'+name+'"]').first().click({timeout:5000})
      async function wait(policy,expected,prev){
        const result=await page.waitForFunction(({policy,expected,prev})=>{
          const status=document.querySelector('output[data-status]')
          if(['error','unsupported'].includes(status?.dataset.status))throw Error(status.innerText)
          const c=document.querySelector('canvas[data-lighting]')
          if(!c||c.dataset.policy!==policy||status?.dataset.status!=='ready'||!c.dataset.rendered)return
          if(expected&&c.dataset.rendered!==expected||prev&&prev===c.dataset.rendered)return
          return {policy,key:c.dataset.rendered,api:c.dataset.api,first:c.dataset.firstPolicy,source:c.dataset.source,
            size:[c.width,c.height],css:[c.clientWidth,c.clientHeight],ready:performance.now()}
        },{policy,expected,prev},{timeout:30000})
        const row=await result.jsonValue()
        assert.deepEqual(row.size,pin.size)
        assert.deepEqual(row.css,pin.size)
        assert.equal(row.api,api)
        assert.equal(row.first,'direct')
        return row
      }
      async function photo(label,row){
        const bytes=await canvas.screenshot({timeout:5000})
        assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],pin.size)
        const path=stem+'-'+label+'.png'
        writeFileSync(path,bytes,{flag:'wx'})
        const stats=await page.locator('.scan-tools details small').allTextContents()
        report.images.push({...row,label,sha256:createHash('sha256').update(bytes).digest('hex'),stats:stats.find(t=>t.startsWith('{'))})
      }
      await page.goto(url)
      const initial=await wait('hybrid',pin.stillView[0])
      assert.equal(initial.source,pin.source[0])
      report.open=initial
      if(action==='edits'){
        report.events=await page.evaluate(async keys=>{
          const rows=[]
          const c=document.querySelector('canvas[data-lighting]')
          for(let i=0;i<40;i++){
            const slot=1-i%2
            const name=slot?'edit':'undo'
            const control=document.querySelector('[data-action="'+name+'"]')
            const receipt=await new Promise((resolve,reject)=>{
              const before=performance.now()
              const timer=setTimeout(()=>{observer.disconnect(); reject(Error('No corresponding receipt for '+name))},5000)
              const observer=new MutationObserver(()=>{
                if(c.dataset.rendered!==keys[slot])return
                observer.disconnect()
                clearTimeout(timer)
                resolve({name,key:c.dataset.rendered,policy:c.dataset.policy,ms:performance.now()-before})
              })
              observer.observe(c,{attributes:true,attributeFilter:['data-rendered']})
              control.click()
            })
            rows.push(receipt)
          }
          return rows
        },pin.stillView)
        assert(report.events.every(e=>e.policy==='hybrid'))
        for(const k of ['edit','undo']){
          const times=report.events.filter(e=>e.name===k).map(e=>e.ms).sort((a,b)=>a-b)
          assert.equal(times.length,20)
          report[k+'ToCompletionP95']=times[18]
        }
      }else{
        // Only the review waits here to inspect a settled surface. Throughput & opening are measured separately.
        await page.waitForTimeout(2000)
        await photo('still',initial)
        if(action==='review'){
          await button('move')
          const moved=await wait('hybrid',null,initial.key)
          await button('edit')
          const edit=await wait('hybrid',null,moved.key)
          assert.equal(edit.source,pin.source[1])
          await photo('edit',edit)
          await button('undo')
          const undo=await wait('hybrid',moved.key)
          assert.equal(undo.source,pin.source[0])
          await photo('undo',undo)
          await button('direct')
          report.direct=await wait('direct',moved.key)
          await button('hybrid')
          report.hybrid=await wait('hybrid',moved.key)
          await button('close')
          await page.locator('.print-view:not([data-hybrid-view])').first().waitFor({state:'visible',timeout:10000})
          await page.goto(url)
          report.reopen=await wait('hybrid',pin.stillView[0])
        }
      }
      assert.deepEqual(report.errors,[])
    })
  }catch(error){
    report.errors.push(String(error))
    throw error
  }finally{
    await browser?.close()
    if(server)await server.close()
    writeFileSync(stem+'.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'})
    console.log(stem,report.errors)
  }
})
