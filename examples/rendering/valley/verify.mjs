// One browser and one device at a time. Functional readback, not a timing run.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'esbuild'
const args = process.argv.slice(2).filter((x) => x !== '--original')
const [backend, height, route] = args
const step = Number(args[3] ?? 0)
const localUnits = process.argv.includes('--original') ? 1 : 2 ** -17
if (backend && !['webgpu', 'webgl2'].includes(backend)) throw Error('unknown backend')
if (height && !['1080', '2160'].includes(height)) throw Error('only native FHD and UHD are supported')
if (route && !['A', 'B', 'C', 'D'].includes(route)) throw Error('unknown route')
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
 import {replay,routeCamera} from './examples/rendering/valley/replay'
 import {valleyFrustum} from './examples/rendering/valley/directory'
 import {routeAt} from './examples/rendering/valley/input'
 import {openValley,camera} from './examples/rendering/valley/frame'
 import {comparison} from './examples/rendering/valley/comparison'
 import {farSpace} from '@everlight/rendering/host'
 import {createWebGPUDevice} from '@everlight/rendering/webgpu'
 import {createWebGL2Device} from '@everlight/rendering/webgl2'
 globalThis.check=async (api,size,route,step)=>{
  const canvas=document.createElement('canvas')
  canvas.width=size[0]; canvas.height=size[1]; document.body.append(canvas)
  const device=await (api==='webgpu'?createWebGPUDevice({canvas}):createWebGL2Device({canvas,debug:true}))
  if(route){
    const run=replay(device,size,route)
    try{
     const scene=await run.step(step)
     await device.idle()
     const report=scene.view.inspect()
     const summary=report.far
     const pixels=await scene.view.capture('far.owner')
     const depth=await scene.view.capture('scene.depth')
     const ids=new Set(),direct=new Set(),byForm={}
     let unknown=0,background=0,owned=0,invalid=0
     const rgba=pixels.data
     for(let i=0;i<rgba.length;i+=4){
       const token=(Math.round(255*rgba[i])|(Math.round(255*rgba[i+1])<<8)|(Math.round(255*rgba[i+2])<<16)|(Math.round(255*rgba[i+3])<<24))>>>0
       if(!token){background++;continue}
       owned++
       if(!(depth.data[i/4]>0))invalid++
       if(ids.has(token))continue
       ids.add(token)
       const ref=scene.table().get(token)
       const form=ref?.form
       if(!form){unknown++;continue}
       if(form==='original'||form==='trianglePage')direct.add(ref.key)
       byForm[form]=(byForm[form]??0)+1
     }
     return {api,size,actual:report.renderSize,route,step,owned,unknown,invalid,background,unique:ids.size,direct:direct.size,byForm,
       originals:valleyFrustum(routeCamera(route,step),size,routeAt(route,step).removed),
       overLimit:summary.selection.draws.filter(d=>d.status==='overLimit').length,
       selected:summary.selection.draws.length,
       metrics:Object.fromEntries(Object.entries(report.metrics).filter(([k])=>k.startsWith('render.far')))}
    }finally{run.dispose();device.dispose()}
  }
  // Same world and projected sizes. Ledge 2 uses tiny local triangles to
  // expose absolute-area tolerances in both GPU ray intersection stages.
  function fixture(){
    const input=comparison(camera,'standard',0,true)
    let tiny
    const unit=${localUnits}
    if(unit===1)return input
    return {...input,payload(draw,ctx,lookup){
      const rows=input.payload(draw,ctx,lookup)
      if(draw.form!=='voxel')return rows
      const mesh=rows[0].asset.mesh
      tiny??=farSpace.bakeBrick({...mesh,positions:mesh.positions.map(x=>x*unit)})
      return rows.map(row=>({...row,asset:tiny,scale:row.scale/unit}))
    }}
  }
  const scene=await openValley(device,size,fixture(),undefined,true)
  try {
    await scene.frame(0)
    await scene.frame(1/60)
    await device.idle()
    const report=scene.view.inspect()
    const pixels=await scene.view.capture('far.owner')
    const depth=await scene.view.capture('scene.depth')
    const ids=new Set(),seen={},samples=[]
    let unknown=0,background=0,owned=0,invalid=0
    for(let i=0;i<pixels.data.length;i+=4){
      const rgba=pixels.data
      const token=(Math.round(255*rgba[i])|(Math.round(255*rgba[i+1])<<8)|(Math.round(255*rgba[i+2])<<16)|(Math.round(255*rgba[i+3])<<24))>>>0
      if(!token){background++;continue}
      owned++
      if(!(depth.data[i/4]>0))invalid++
      const ref=scene.table().get(token)
      if(!ref){unknown++;continue}
      if(!ids.has(token)){ids.add(token);samples.push(i)}
      seen[ref.node]=(seen[ref.node]??0)+1
    }
    for(const resource of ['gbuffer.albedo','gbuffer.normal','gbuffer.material','gbuffer.motion','display.color']){
      const frame=await scene.view.capture(resource)
      if(frame.width!==size[0]||frame.height!==size[1])throw Error(resource+' is scaled')
      if(samples.some(i=>!frame.data.subarray(i,i+4).every(Number.isFinite)))throw Error(resource+' invalid texels')
    }
    let difference
    if(api==='webgpu'){
      const input=fixture()
      const execution={resolution:'native',trace:'counters',mode:'forced',
         force:{work:JSON.stringify(['far.frame','compact','far.surface','gbuffer.albedo']),route:'hardware'}}
      const other=await openValley(device,size,{...input,execution},camera,true)
      try{
        await other.frame(0)
        await other.frame(1/60)
        await device.idle()
        if(other.view.plan.passes.some(row=>row.pass.id==='far.traceBricks'))throw Error('forced route ignored')
        const check=await other.view.capture('far.owner')
        const base=await other.view.capture('scene.depth')
        let owners=0,depths=0,worst=0
        const mismatch={}
        for(let j=0;j<depth.data.length;j++){
          const i=4*j,a=pixels.data,b=check.data
          if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3])owners++
          if(depth.data[j]!==base.data[j]){
            const token=(Math.round(255*a[i])|(Math.round(255*a[i+1])<<8)|(Math.round(255*a[i+2])<<16)|(Math.round(255*a[i+3])<<24))>>>0
            const name=scene.table().get(token)?.node??'other'
            mismatch[name]=(mismatch[name]??0)+1
            depths++
            worst=Math.max(worst,Math.abs(depth.data[j]-base.data[j]))
          }
        }
        difference={owners,depths,worst,mismatch}
      }finally{other.dispose()}
    }
    return {api,size,actual:report.renderSize,owned,background,unknown,invalid,unique:ids.size,seen,difference,voxelLocalScale:${localUnits},metrics:Object.fromEntries(Object.entries(report.metrics).filter(([k])=>k.startsWith('render.far')))}
  } finally{scene.dispose();device.dispose()}
 }`,
  },
  format: 'iife',
  bundle: true,
  target: 'es2023',
  write: false,
  tsconfig: 'examples/rendering/tsconfig.json',
})
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
})
try {
  for (const api of backend ? [backend] : ['webgpu', 'webgl2'])
    for (const h of height ? [Number(height)] : [1080, 2160]) {
      const page = await browser.newPage()
      try {
        await page.route('http://localhost/**', (route) =>
          route.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><title>Far fixture</title><body></body>',
          }),
        )
        await page.goto('http://localhost/')
        page.on('console', (m) => {
          if (m.type() === 'error' || m.type() === 'warning') console.error(m.text().slice(0, 1100))
        })
        await page.addScriptTag({ content: outputFiles[0].text })
        const result = await page.evaluate(
          async ([api, size, route, step]) => {
            const gl = document.createElement('canvas').getContext('webgl2')
            const renderer = gl?.getExtension('WEBGL_debug_renderer_info')
            const model = renderer ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : null
            const adapter = api === 'webgpu' && (await navigator.gpu?.requestAdapter())
            try {
              return {
                model,
                adapter: adapter
                  ? [adapter.info.vendor, adapter.info.architecture, adapter.info.isFallbackAdapter]
                  : null,
                ...(await window.check(api, size, route, step)),
              }
            } catch (e) {
              throw Error(e.stack + ' ' + JSON.stringify(e.data ?? e.message).slice(0, 2400))
            }
          },
          [api, [(h * 16) / 9, h], route, step],
        )
        console.log(JSON.stringify({ browser: browser.version(), ...result }))
        assert.deepEqual(result.actual, result.size)
        assert.equal(result.unknown, 0)
        if (route) {
          assert(result.owned > 0)
          assert.equal(result.invalid, 0)
          assert.equal(result.direct, (result.byForm.original ?? 0) + (result.byForm.trianglePage ?? 0))
          continue
        }
        assert.equal(result.invalid, 0)
        assert.equal(result.metrics['render.far.rayFallbacks'], 0)
        if (api === 'webgpu') {
          assert.equal(result.metrics['render.far.brickTiles'], 96)
          assert.deepEqual(result.difference, { owners: 0, depths: 0, worst: 0, mismatch: {} })
        }
        assert(result.background > 0 && result.owned > 0)
        for (const node of ['ground', 'ledge0', 'ledge1', 'ledge2', 'ledge3'])
          assert(result.seen[node] > 0, node + ' missing')
      } finally {
        await page.close()
      }
    }
} finally {
  await browser.close()
}
