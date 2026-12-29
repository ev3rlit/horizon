import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const resolveDir = fileURLToPath(new URL('../../../../../packages/rendering/', import.meta.url))
const contents = `
import scene from './tests/gpu/procedural-runtime.scene'
import {createRenderer} from './src/host'
import {createWebGPUDevice} from './src/device/webgpu'
import {createWebGL2Device} from './src/device/webgl2'
const yieldFrame=()=>new Promise(r=>requestAnimationFrame(r))
globalThis.check=async backend=>{
 let canvas
 async function create(){
   canvas=document.createElement('canvas')
   document.body.replaceChildren(canvas)
   return backend==='webgpu'?createWebGPUDevice({canvas,debug:true}):createWebGL2Device({canvas,debug:true})
 }
 const log=[]
 const renderer=createRenderer({device:await create(),modules:scene.modules,recover:async reason=>{log.push(reason);return create()}})
 try{
  const {document:material,world,camera,size}=scene
  const view=await renderer.view({id:'pages',document:material,world,camera,size,retain:true})
  let step=0
  const read=async()=>{
    for(let i=0;i<240;i++){
      try{
        view.render({time:step++/60,delta:1/60})
        const pixels=await view.capture('coupon.frame')
        if(pixels.data.length===16*16*4&&pixels.data.some(Number)){
          if(!pixels.data.every(Number.isFinite))throw Error('nonfinite')
          return new Uint8Array(pixels.data.buffer,pixels.data.byteOffset,pixels.data.byteLength).slice()
        }
      }catch(error){if(i===239)throw error}
      await yieldFrame()
    }
    throw Error('No complete page table after recovery')
  }
  const first=await read()
  const original=renderer.device
  if(backend==='webgpu')original.gpu.destroy()
  else canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
  await original.lost
  for(let i=0;i<240&&renderer.device===original;i++)await yieldFrame()
  if(renderer.device===original)throw Error('Device was not replaced')
  const recovered=await read()
  return {backend,losses:log.length,bytes:first.length,restored:first.length===recovered.length&&first.every((x,i)=>x===recovered[i])}
 }finally{renderer.dispose();renderer.device.dispose()}
}
`
await withGpuPage(
  { resolveDir, contents },
  async (page) => {
    for (const backend of ['webgpu', 'webgl2']) {
      const r = await page.evaluate((b) => (globalThis as any).check(b), backend)
      console.log(JSON.stringify(r))
      assert.equal(r.losses, 1)
      assert.equal(r.restored, true)
    }
  },
  { gpu: 'profile', allow: /CONTEXT_LOST_WEBGL|context lost/i },
)
