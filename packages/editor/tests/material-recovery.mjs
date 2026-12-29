// End-to-end, production worker, no fake GPU or recovered image injection.
// Only add a test-side device observer to the locally served worker script.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { run, settle } from './launch.mjs'
import { download, button } from './actions.mjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'

const observer = String.raw`;(()=>{
 const report={devices:[],lost:0}
 const frames=[]
 let driver,canvas
 if(globalThis.GPUAdapter){
   const request=GPUAdapter.prototype.requestDevice
   GPUAdapter.prototype.requestDevice=async function(...args){
     const d=await request.apply(this,args)
     driver=d
     report.devices.push('webgpu')
     d.lost.then(()=>++report.lost)
     return d
   }
 }
 const get=OffscreenCanvas.prototype.getContext
 OffscreenCanvas.prototype.getContext=function(...args){
    const gl=get.apply(this,args)
    if(args[0]==='webgl2'&&gl&&canvas!==this){
      canvas=this
      report.devices.push('webgl2')
      this.addEventListener('webglcontextlost',()=>++report.lost)
    }
    return gl
 }
 const send=self.postMessage.bind(self)
 const digest=async m=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',m)),x=>x.toString(16).padStart(2,'0')).join('')
 self.postMessage=function(message,...args){
   const maps=message?.maps
   if (maps?.size===2048&&maps.backend){
     const pending=['color','normal','orm','height'].map(k=>digest(maps[k]))
     frames.push(Promise.all(pending).then(planes=>({backend:maps.backend,extent:maps.extentM,range:maps.rangeM,planes})))
   }
   return send(message,...args)
 }
 self.readRecovery=async()=>({...report,frames:await Promise.all(frames)})
 self.loseBaker=async kind=>{
   if(kind==='webgpu'){
     if(!driver)throw Error('Missing WebGPU device')
     driver.destroy()
     await driver.lost
   }else{
     if(!canvas)throw Error('Missing WebGL canvas')
     const gone=new Promise(resolve=>canvas.addEventListener('webglcontextlost',()=>resolve(true),{once:true}))
     canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
     await gone
   }
   await new Promise(resolve=>setTimeout(resolve,40))
   return report.lost
 }
})();`
const hash = (data) => createHash('sha256').update(data).digest('hex')
const backend = process.env.GL ? 'webgl2' : 'webgpu'
assert.equal(process.env.PRODUCTION, '1')
await withGpuLock(() =>
  run(async ({ open, dir, save, log }) => {
    const page = await open(1520, 960, '&sample=material-sphere&material=concrete_wall_009')
    const canvas = page.locator('.ms-stage canvas')
    const value = page.getByRole('slider', { name: '거칠기', exact: true })
    const shown = async (previous = null) => {
      await page.waitForFunction(
        ({ backend, previous }) => {
          const stage = document.querySelector('.ms-stage canvas')
          return (
            stage &&
            stage.dataset.size === '2048' &&
            stage.dataset.drawnSize === '2048' &&
            stage.dataset.presented &&
            stage.dataset.presented !== previous &&
            stage.dataset.bake === backend &&
            !document.querySelector('.ms-spin')
          )
        },
        { backend, previous },
        { timeout: 75000 },
      )
      await settle(page)
    }
    await shown()
    const workerUrls = [
      ...new Set(
        page
          .workers()
          .map((w) => w.url())
          .filter((u) => new URL(u).pathname.match(/^\/assets\/worker-[\w-]+\.js$/)),
      ),
    ]
    assert.equal(workerUrls.length, 1)
    const [url] = workerUrls
    assert.equal(new URL(url).origin, new URL(page.url()).origin)
    let workerBuild = null
    await page.route(url, async (route) => {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      const text = await response.text()
      workerBuild = hash(text)
      await route.fulfill({ response, body: observer + '\n' + text })
    })
    await page.reload()
    await shown()
    const active = page.workers().filter((w) => w.url() === url)
    const ready = []
    for (const worker of active) {
      const info = await worker.evaluate(() => self.readRecovery())
      if (info.frames.length) ready.push(worker)
    }
    assert.equal(ready.length, 1)
    const [worker] = ready
    const report = () => worker.evaluate(() => self.readRecovery())
    let lastInput = -Infinity
    const change = async (v) => {
      // The editor coalesces a continuous drag for 400 ms. These are separate
      // edits whose history must survive loss, including on a fast device.
      const interval = 410 - (performance.now() - lastInput)
      if (interval > 0) await new Promise((resolve) => setTimeout(resolve, interval))
      const old = await canvas.getAttribute('data-presented')
      await value.evaluate((el, n) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, n)
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, String(v))
      lastInput = performance.now()
      await shown(old)
      assert.equal(Number(await value.inputValue()), v)
    }
    const saveGraph = (label) =>
      download(page, dir, button(page, '그래프 저장'), label + '.material.json')
    const initial = await report()
    assert.equal(initial.frames.length, 1)
    const target = Number(await value.inputValue()) === 0.24 ? 0.36 : 0.24
    await change(target)
    const before = await report()
    assert.equal(before.frames.length, 2)
    const graph = await saveGraph('before')
    assert.deepEqual(before.devices, [backend])
    assert.notDeepEqual(before.frames[0].planes, before.frames[1].planes)
    assert.equal(await worker.evaluate((b) => self.loseBaker(b), backend), 1)
    assert.equal(Number(await value.inputValue()), target)
    // The previous 2K pair is cached. Two other selections force displacement
    // from the byte-bounded cache before undo returns to the target input.
    await change(0.61)
    await change(0.79)
    for (const v of [0.61, target]) {
      const old = await canvas.getAttribute('data-presented')
      await button(page, '실행 취소').click()
      await shown(old)
      assert.equal(Number(await value.inputValue()), v)
    }
    const after = await report()
    assert.equal(after.lost, 1)
    assert.deepEqual(after.devices, [backend, backend])
    assert.ok(after.frames.length >= 5, 'The inspected maps must be freshly generated')
    assert.ok(after.frames.every((x) => x.backend === backend))
    assert.notDeepEqual(before.frames.at(-1).planes, after.frames.at(-2).planes)
    assert.deepEqual(before.frames.at(-1), after.frames.at(-1))
    const final = await saveGraph('after')
    assert.deepEqual(final, graph)
    assert.ok(workerBuild)
    assert.ok(!log.some((row) => row[2]?.includes('시편 계산 장치 전환')))
    const proof = {
      backend,
      workerBuild,
      scope:
        'Idle 2048 baking worker. Active unsaved edit, device loss, two uncached changes, two undos. Viewport not destroyed.',
      material: graph.catalog?.use,
      coefficient: target,
      graph: hash(JSON.stringify(final)),
      ...after,
    }
    await save('recovery', proof)
    console.log(
      JSON.stringify({ backend, frames: after.frames.length, losses: after.lost, identical: true }),
    )
  }),
)
