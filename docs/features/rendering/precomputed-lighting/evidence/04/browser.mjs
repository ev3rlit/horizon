// All 04 diagnostic jobs use the product device guard. The lock wait is outside the job.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {preview} from 'vite'
import {chromium} from 'playwright'
import {within} from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import {whenAvailable} from '../../../../../../packages/rendering/tools/offline/trace-lock.mjs'

export function browserJob(source,manifest,journal,work){
  const root=resolve(source)
  const [width,height]=journal.size
  return whenAvailable(async()=>{
    let server,browser
    try{
      await within(manifest,90000,async()=>{
        server=await preview({configFile:false,root,build:{outDir:root},preview:{host:'127.0.0.1',port:5194,strictPort:true,headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}}})
        browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--enable-unsafe-swiftshader'],timeout:15000})
        const {gpu}=await(await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
        journal.adapter=gpu.auxAttributes.glRenderer
        journal.chrome=browser.version()
        journal.admittedAt=new Date().toISOString()
        assert(journal.adapter&&!/software|swiftshader|llvmpipe/i.test(journal.adapter))
        const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
        page.on('pageerror',e=>journal.errors.push(e.message.slice(-1000)))
        page.on('console',m=>{if(m.type()==='error'&&journal.errors.length<4)journal.errors.push(m.text().slice(0,1200))})
        await work(page,server.resolvedUrls.local[0])
        assert.deepEqual(journal.errors,[])
      })
    }finally{
      await browser?.close()
      if(server)await server.close()
    }
  })
}
