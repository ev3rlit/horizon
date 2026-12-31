// An isolated diagnostic bundle using the same projector, renderer, layers and observations.
import { build } from 'vite'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import { fileURLToPath } from 'node:url'
const outDir=resolve(process.argv[2])
const entry=process.argv[3]??'replay'
if(!['replay','motion-reference','chamber','sweep','calibration'].includes(entry))throw Error('Unknown diagnostic entry')
const extra=fileURLToPath(new URL('check-pixels.mjs',import.meta.url))
const sampler={
  name:'frame-checks-only',enforce:'pre',
  transform(src,id){
    const inject=(source,tag,add)=>{
      if(source.split(tag).length!==2)throw Error('Instrumentation target '+tag)
      return source.replace(tag,tag+add)
    }
    if(id.endsWith('/lighting/host.ts'))return inject(src,'ticket: v.ticket,',' current: v.revision===state.stamp,')
    if(!id.endsWith('/spatial-scan/hybrid-renderer.ts'))return
    let s=src.replace(/lighting\.layers\(\{\s*hybrid\s*\}\)/,'$&, checkPixels(hybrid)')
    if(s===src)throw Error('Missing layers')
    s=inject(s,'submitted: report.submission,',`
       stale: cells.filter(cell=>!cell.current).length,
       ages:cells.map(cell=>performance.now()-cell.observedAtMs),
       controlled:[world.environment['survey.gain'],world.environment['survey.seam'],world.lights[0]?.direction],
    `)
    s=inject(s,'    async confidence() {','')
    s=s.replace('    async confidence() {', "    readFlags: ()=>view!.capture('inspection.tiles'), async confidence() {")
    return 'import {checkPixels} from '+JSON.stringify(extra)+';\n'+s
  }
}
const {compilerOptions:{paths}}=JSON.parse(readFileSync('tsconfig.json'))
await build({
  plugins:[...(entry==='sweep'?[sampler]:[]),{name:'lighting-diagnostic-entry',resolveId(id,from){
    if((from?.endsWith('/motion-reference.mjs')||from?.endsWith('/chamber.mjs')||from?.endsWith('/calibration.mjs'))&&paths[id])return resolve(paths[id][0])
  }}],
  configFile:resolve('examples/rendering/spatial-scan/vite.config.ts'),
  build:{outDir,emptyOutDir:false,rollupOptions:{input:fileURLToPath(new URL(entry+'.mjs',import.meta.url)),output:{entryFileNames:'replay.js'}}}
})
writeFileSync(join(outDir,'index.html'),'<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><script type=module src="./replay.js"></script>',{flag:'wx'})
