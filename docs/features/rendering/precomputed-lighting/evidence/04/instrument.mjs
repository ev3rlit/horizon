// Separate attribution build only. Copy the delayed pass timings before they leave the existing report.
// Do not include any data obtained with this build in the completion matrix.
import assert from 'node:assert/strict'
import { build } from 'vite'
import { resolve } from 'node:path'

const root='examples/rendering/spatial-scan'
const outDir=resolve(process.argv[2])
const tap='submitted: report.submission,'
let found=0
await build({
  configFile:resolve(root,'vite.config.ts'),
  build:{outDir,emptyOutDir:false},
  plugins:[{
    name:'inspect-lighting-costs',
    enforce:'pre',
    transform(source,id){
      if (!id.endsWith('/spatial-scan/hybrid-renderer.ts')) return
      assert.equal(source.split(tap).length,2)
      found++
      return source.replace(tap,tap+`
        delayed: report.timing?.passes,
        measuredSubmission: report.timing?.submission,
        metrics: report.metrics,
        costs: report.passes.filter(p=>p.state==='ran').map(p=>[p.pass,p.cpu]),
      `)
    }
  }]
})
assert.equal(found,1)
