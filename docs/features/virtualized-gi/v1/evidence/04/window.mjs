// One normal Chrome window, no viewport emulation, scaling, compositor flags,
// changes to display settings or input hooks outside this test's own page.
// A window or a browser frame event cannot on its own identify a physical scanout.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { within } from '../../../../../../packages/rendering/tools/gpu-guard.ts'
import { whenAvailable } from '../../../../../../packages/rendering/tools/offline/trace-lock.mjs'
import { fingerprint } from './build.mjs'
import { fixture } from '../03/collect.mjs'

const [label, id='basin-fhd', api='webgpu', suffix=''] = process.argv.slice(2)
const spec = fixture.views.find((s)=>s.id===id)
const [w,h] = spec.size
const root = resolve('artifacts/virtualized-gi', label==='V0' ? '03/20261231-v0' : '04/'+label, 'standalone')
const dest = join(import.meta.dirname,'window')
mkdirSync(dest,{recursive:true})
const path = join(dest,[label,id,api,suffix].filter(Boolean).join('-')+'.json')
assert(!existsSync(path))
const log = {label,id,api,size:spec.size,build:fingerprint(root),at:new Date().toISOString(),
  errors:[], actualDisplay:null, display:'unknown', preflight:[]}
let admitted = false
const run = async () => {
  let server, browser
  admitted=true
  try {
    await within(path,90000,async()=>{
      server=await preview({configFile:false,root,build:{outDir:root},preview:{host:'127.0.0.1',
        port:5194,strictPort:true,headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}}})
      browser=await chromium.launch({channel:'chrome',headless:false,chromiumSandbox:true,
        ignoreDefaultArgs:['--enable-unsafe-swiftshader'],args:['--window-size='+(w+334)+','+(h+136)],timeout:15000})
      const {gpu}=await(await browser.newBrowserCDPSession()).send('SystemInfo.getInfo')
      log.adapter=gpu.auxAttributes.glRenderer
      log.chrome=browser.version()
      log.admittedAt=new Date().toISOString()
      assert(log.adapter && !/software|swiftshader|llvmpipe/i.test(log.adapter))
      const page = await browser.newPage({viewport:null})
      page.on('pageerror',(e)=>log.errors.push(e.message.slice(-500)))
      const probe = async () => page.evaluate(()=>({
        nativeScale:devicePixelRatio, screen:[screen.width,screen.height],
        available:[screen.availWidth,screen.availHeight], outer:[outerWidth,outerHeight],
        viewport:[innerWidth,innerHeight], visibility:document.visibilityState, focus:document.hasFocus(),
        entries:PerformanceObserver.supportedEntryTypes,
      }))
      const env = await probe()
      log.preflight.push(env)
      log.fits = fixture.views.map((v)=>({id:v.id,native:v.size,
        fitsViewport:Math.min((env.viewport[0]-334)*env.nativeScale/v.size[0],
          env.viewport[1]*env.nativeScale/v.size[1])>=1}))
      if (!log.fits.find((r)=>r.id===id).fitsViewport || env.visibility!=='visible') {
        log.reason='native viewport unavailable'
        return
      }
      await page.goto(server.resolvedUrls.local[0]+'?'+new URLSearchParams({
        sample:'spatial-scan',quality:'path',observation:id,renderer:'virtual',api,
        view:String(spec.shot+1),detail:spec.detail?'1':'0'}))
      await page.waitForFunction(({key})=>window.__lightingFrame?.virtual?.selection &&
        document.querySelector('canvas[data-lighting]')?.dataset.rendered===key,
        {key:spec.stillView[0]},{timeout:40000})
      log.preflight.push(await probe())
      log.live = await page.evaluate(async ()=>{
        const c=document.querySelector('canvas[data-lighting]')
        const entries=[], t=performance.now()
        const size=[c.width,c.height], css=[c.clientWidth,c.clientHeight]
        const ratio=Math.min(css[0]/size[0],css[1]/size[1])*devicePixelRatio
        if (ratio>=1) do {
          await new Promise((resolve)=>requestAnimationFrame(resolve))
          const s=window.__lightingFrame
          entries.push([performance.now(),s.submitted,s.epoch,s.support,s.published,
            document.visibilityState,document.hasFocus()])
        } while(performance.now()-t<2100)
        return {size,css,ratio,entries,key:c.dataset.rendered,source:c.dataset.source,
          api:c.dataset.api,policy:c.dataset.policy}
      })
      assert.deepEqual([log.live.size,log.live.key,log.live.source,log.live.api,log.live.policy],
        [spec.size,spec.stillView[0],spec.source[0],api,'virtual'])
      log.reason=log.live.ratio<1 ? 'viewport changed' : 'no display ID keyed to device submission'
    })
  } finally {
    await browser?.close()
    if(server) await server.close()
  }
}
for (;;) {
  try { await whenAvailable(run); break } catch(e) {
    if (!admitted && /^GPU lock is held|^A GPU test or headless browser/.test(e.message)) continue
    log.errors.push(String(e).slice(-640));process.exitCode=1;break
  }
}
log.end=new Date().toISOString()
writeFileSync(path,JSON.stringify(log,null,2)+'\n',{flag:'wx'})
console.log(path,log.fits,log.reason,log.live?.entries.length,log.errors)
