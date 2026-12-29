/** Sweep actual device paths. One page per batch releases the entire render session. */
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../../../packages/rendering/tools/gpu-page'
import { catalogEntries } from '../../../../examples/rendering/materials/catalog/entries'

const resolveDir = fileURLToPath(new URL('../../../../packages/rendering/', import.meta.url))
const contents = `
import {startSession} from './tools/session.page'
import {catalogScene,size} from './tests/gpu/catalog-material.scene'
import {restoreMaterial,bakeMaterial} from './src/features/material'
globalThis.measure=async({backend,keys,precision})=>{
const {cases,scene}=catalogScene(keys,precision)
const ask=await startSession(scene,{backend,frames:2,retain:true})
const capture=async id=>{
 const result=await ask({ask:'capture',id})
 return new Float32Array(Uint8Array.from(atob(result.base64),ch=>ch.charCodeAt(0)).buffer)
}
const results=[]
for(const {id,targets,base,wet,bake,grid} of cases){
 const a=bakeMaterial(base,grid),b=bakeMaterial(wet,grid)
 const frames=[]
 for(const target of targets)frames.push(await capture(target))
 const restored={...a,planes:[]}
 for(const channel of bake.planes)restored.planes.push(await capture(channel))
 const n=size*size,errors=[0,0,0,0];if(frames[3])errors.push(0)
 for(let i=0;i<n;i++){
 const dry=restoreMaterial(a,i),live=restoreMaterial(b,i)
 for(const [k,p] of [dry,dry,live].entries()){
 for(const [j,x] of [...p.color,p.roughness].entries())errors[k]+=Math.abs(x-frames[k][i*4+j])/(4*n)
 }
 if(frames[3])for(const [k,p] of [dry,dry,live].entries())errors[4]+=Math.abs(p.alpha-frames[3][i*4+k])/(3*n)
 errors[3]+=Math.abs(dry.heightM-restoreMaterial(restored,i).heightM)/n
 }
 if(!errors.every(Number.isFinite))throw Error('Non-finite readback '+id)
 results.push({backend,id,...(precision==='full'&&{precision}),errors:errors.map(e=>Number(e.toPrecision(6)))})
}
return results
}`
const precision = process.argv.includes('--full') ? 'full' : 'half'
const backendArg = process.argv.find((k) => k.startsWith('--backend='))?.slice(10)
const filter = process.argv.slice(2).filter((k) => k !== '--full' && !k.startsWith('--backend='))
const ids = catalogEntries
  .filter((e) => e.extentM && (!filter.length || filter.includes(e.id)))
  .map((e) => e.id)
if (filter.length && ids.length !== filter.length) throw Error('Unknown, duplicate or unscaled asset')
const batch = 16
await withGpuPage(
  { contents, resolveDir },
  async (page) => {
    for (const backend of ['webgpu', 'webgl2']) {
      if (backendArg && backendArg !== backend) continue
      for (let i = 0; i < ids.length; i += batch) {
        await page.reload()
        const keys = ids.slice(i, i + batch)
        try {
          const rows = await page.evaluate((input) => (globalThis as any).measure(input), {
            keys,
            backend,
            precision,
          })
          for (const row of rows) console.log(JSON.stringify(row))
        } catch (error) {
          console.error(backend, keys, error)
          throw error
        }
      }
    }
  },
  { gpu: 'profile' },
)
