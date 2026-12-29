// Targeted replay of preexisting 2K outputs. Select after observation, never for acceptance.
// Capture the same channel hashes again before asking which pixel had the largest discrepancy.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bakeMaterial, restoreMaterial } from '@everlight/rendering/material'
import { withGpuPage } from '../../../../../packages/rendering/tools/gpu-page'
import { specimen } from '../../../../../examples/rendering/materials/sphere/specimen'
import { mapsFromTile } from '../../../../../examples/rendering/materials/sphere/bake'
import { hash, lines, read } from './reference.mjs'
import { batchSize, checkBatch, roster } from './large-report.mjs'
const file = (name: string) => new URL(name, import.meta.url)
const probe = process.argv[3] === '--probe'
const base = process.argv[2]
assert.ok(base)
const published = read(join(base, 'index.json'))
const names = ['color', 'normal', 'orm', 'height'] as const
const scripts = readFileSync(file('large-client.mjs'), 'utf8')
const sheets = probe
  ? [read(fileURLToPath(file('../../../../../artifacts/catalog/04/large/probe.json')))]
  : lines('large-observations.jsonl')
const cases = roster()
assert.equal(sheets.length, probe ? 1 : 36)
assert.equal(cases[0].revision, published.revision)
for (const [i, batch] of sheets.entries()) {
  const list = probe
    ? cases.filter((r) => batch.jobs.some((j: any) => j.input.name === r.name))
    : cases.slice(i * batchSize, (i + 1) * batchSize)
  checkBatch(batch, list, i, hash(scripts))
}
const rows = sheets.flatMap((s) => s.jobs)
const selected = new Set([
  'concrete_wall_009',
  'bark_willow_02',
  'moon_track_02',
  'concrete_debris',
  'aerial_rocks_02',
])
for (const key of names)
  for (const metric of ['abs', 'max', 'severe']) {
    const top = rows.reduce((a, b) => (a.channels[key][metric] >= b.channels[key][metric] ? a : b))
    selected.add(top.input.name)
  }
const jobs = rows.filter((job) => selected.has(job.input.name))
const contents =
  scripts +
  '\n' +
  String.raw`
globalThis.locate=async({record,payload,glFirst})=>{
 const gpu=()=>globalThis.inspectLarge(record,'webgpu',payload)
 const gl=()=>other.inspectLarge(record,'webgl2',payload)
 let a,b
 if(glFirst){b=await gl();a=await gpu()}else{a=await gpu();b=await gl()}
 const pair=[a.maps,b.maps]
 const any=new Uint8Array(count)
 const maxima=[]
 const hashes=[]
 const angular={over1:0,over5:0,over30:0,max:0,visible:0}
 function add(label,offset,value){
  const start=offset-offset%4
  const extract=maps=>Object.fromEntries(names.map(k=>[k,Array.from(maps[k].subarray(start,start+4))]))
  maxima.push({label,x:(start/4)%size,y:Math.floor(start/4/size),value,
    component:offset%4,gpu:extract(pair[0]),gl:extract(pair[1])})
 }
 let worstAngle=0
 for(const key of names){
  const left=pair[0][key],right=pair[1][key]
  let maximum=0,index=0
  for(let i=0;i<left.length;i++){
   const delta=Math.abs(left[i]-right[i])
   if(delta>2)any[i>>2]=1
   if(delta>maximum){maximum=delta;index=i}
  }
  hashes.push([await fingerprint(left),await fingerprint(right)])
  if(maximum)add(key,index,maximum)
  if(key==='normal'){
   for(let i=0;i<left.length;i+=4){
    if(!pair[0].color[i+3]||!pair[1].color[i+3])continue
    angular.visible++
    if(left[i]===right[i]&&left[i+1]===right[i+1]&&left[i+2]===right[i+2])continue
    let ab=0,aa=0,bb=0
    for(let j=i;j<i+3;j++){
      const x=left[j]-127.5,y=right[j]-127.5
      ab+=x*y;aa+=x*x;bb+=y*y
    }
    const angle=Math.acos(Math.min(1,Math.max(-1,ab/Math.sqrt(aa*bb))))*180/Math.PI
    if(angle>1)angular.over1++
    if(angle>5)angular.over5++
    if(angle>30)angular.over30++
    if(angle>angular.max){angular.max=angle;worstAngle=i}
   }
  }
 }
 if(angular.max>0)add('angle',worstAngle,angular.max)
 return {hashes,angular,maxima,pixelsOver2:any.reduce((s,n)=>s+n,0)}
}`
const degrees = (a: number[], b: number[]) => {
  const v = (nums: number[]) => nums.slice(0, 3).map((x) => x - 127.5)
  const x = v(a),
    y = v(b)
  const d = x.reduce((sum, t, i) => sum + t * y[i], 0) / (Math.hypot(...x) * Math.hypot(...y))
  return (Math.acos(Math.min(1, Math.max(-1, d))) * 180) / Math.PI
}
const resolveDir = fileURLToPath(file('../../../../../examples/rendering/materials/sphere/'))
const result = await withGpuPage(
  { resolveDir, contents },
  async (page, { browser }) => {
    assert.equal(browser.version(), sheets[0].browser)
    await page.evaluate(() => (globalThis as any).openPair())
    const results = []
    for (const job of jobs) {
      const record = job.input
      const entry = published.contents
        .find((e: any) => e.id === record.id)
        .packages.find((p: any) => p.digest === record.bundle)
      const payload = readFileSync(join(base, entry.path), 'utf8')
      const located = await page.evaluate((args) => (globalThis as any).locate(args), {
        record,
        payload,
        glFirst: job.glFirst,
      })
      const identical = names.every((key, i) =>
        located.hashes[i].every((h: string, b: number) => h === job.channels[key].sha[b]),
      )
      const { original, span, plan } = specimen(record.id, record.variant)
      assert.ok(plan && hash(JSON.stringify(original)) === record.key && span === job.span)
      const extentM = [span, span] as const
      for (const peak of located.maxima) {
        assert.ok(peak.x >= 0 && peak.x < 2048 && peak.y >= 0 && peak.y < 2048)
        const tile = bakeMaterial(plan.surface, {
          width: 2048,
          height: 2048,
          samples: 4,
          extentM,
          region: { x: peak.x, y: peak.y, width: 1, height: 1 },
        })
        const maps = mapsFromTile(tile, extentM),
          h = restoreMaterial(tile, 0).heightM
        peak.cpu = {
          color: Array.from(maps.color),
          normal: Array.from(maps.normal),
          orm: Array.from(maps.orm),
          heightM: h,
        }
        const decode = (channel: number, k: number) => {
          const [lo, hi] = job.rangeM[k]
          return lo + (channel / 255) * (hi - lo)
        }
        peak.deltaM = [decode(peak.gpu.height[0], 0) - h, decode(peak.gl.height[0], 1) - h]
        peak.angle =
          peak.cpu.color[3] && peak.gpu.color[3] && peak.gl.color[3]
            ? [degrees(peak.cpu.normal, peak.gpu.normal), degrees(peak.cpu.normal, peak.gl.normal)]
            : null
        if (identical && peak.label !== 'angle') assert.equal(peak.value, job.channels[peak.label].max)
      }
      console.log(
        record.name,
        identical,
        located.pixelsOver2,
        located.angular.over30,
        located.angular.max,
      )
      results.push({ name: record.name, key: record.key, identical, ...located })
    }
    return {
      revision: published.revision,
      bytesPerPlane: 2048 * 2048 * 4,
      script: hash(scripts),
      observer: hash(contents),
      browser: browser.version(),
      results,
    }
  },
  { gpu: 'profile' },
)
const all = result.results.filter((r) => r.identical)
assert.equal(all.length, jobs.length, '2K output changed during replay')
if (!probe) writeFileSync(file('extremes.json'), JSON.stringify(result, null, 2) + '\n')
