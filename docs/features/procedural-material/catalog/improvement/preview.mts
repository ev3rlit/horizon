import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
const resolveDir = fileURLToPath(
  new URL('../../../../../examples/rendering/materials/sphere/', import.meta.url),
)
const contents = `
import {bakeOnDevice} from './device'
import {specimen} from './specimen'
import {bakeMaterial} from '@everlight/rendering/material'
import {mapsFromTile} from './bake'
globalThis.compare=async ({id,size,both,detail})=>{
 const {original:source,span,plan}=specimen(id)
 const input={source,size,spanM:[span,span],detail}
 const cpu=both?mapsFromTile(bakeMaterial(plan.surface,{width:detail?.resolution??size,height:detail?.resolution??size,region:detail?.region,extentM:input.spanM,samples:detail||size===2048?4:1}),input.spanM):null
 const timed=async device=>{
   const now=performance.now(),m=await bakeOnDevice({...input,device})
   return {m,ms:performance.now()-now}
 }
 const a=await timed('webgpu'),b=await timed('webgl2')
 const delta=(x,y)=>{
   if(!x)return null
   const reports={}
   for(const k of ['color','normal','orm','height']){
    let d=0,peak=0,n=0
    for(let i=0;i<x[k].length;i++){
      const v=Math.abs(x[k][i]-y[k][i])
      peak=Math.max(peak,v);d+=v;n+=Number(v>2)
    }
    reports[k]=[d/x[k].length,peak,n/x[k].length]
   }
   return reports
 }
 return {id,size,detail,probe:[a.m,b.m].map(m=>[...m.normal.slice(0,4)]),ranges:[a.m.rangeM,b.m.rangeM],times:[a.ms,b.ms],gpu:delta(cpu,a.m),gl:delta(cpu,b.m),cross:delta(a.m,b.m)}
}`
const quick = process.argv.includes('--quick')
type ChannelDelta = Record<string, readonly [number, number, number]> | null
const observations: {
  id: string
  size: number
  cross: ChannelDelta
  gl: ChannelDelta
  gpu: ChannelDelta
}[] = []
await withGpuPage(
  { resolveDir, contents },
  async (page) => {
    for (const id of quick
      ? ['concrete_wall_005', 'concrete_debris']
      : [
          'moon_track_02',
          'bark_willow_02',
          'aerial_rocks_02',
          'byzantine_stone_wall',
          'hessian_230',
          'brass',
          'concrete_wall_005',
          'concrete_debris',
        ]) {
      for (const size of id.startsWith('concrete') ? [64, 2048] : [64]) {
        const r = await page.evaluate((args) => (globalThis as any).compare(args), {
          id,
          size,
          both: size < 100,
        })
        observations.push(r)
        console.log(JSON.stringify(r))
        if (size === 64) {
          const patch = await page.evaluate((args) => (globalThis as any).compare(args), {
            id,
            size,
            both: true,
            detail: { resolution: 8192, region: { x: 3776, y: 1977, width: 64, height: 64 } },
          })
          observations.push(patch)
          console.log(JSON.stringify(patch))
        }
      }
    }
  },
  { gpu: 'profile' },
)
for (const r of observations)
  for (const pair of [r.cross, r.gl, r.gpu])
    if (pair) {
      for (const [k, [average]] of Object.entries(pair))
        assert.ok(average <= 1.5, r.id + '/' + r.size + '/' + k + ': ' + average)
    }
