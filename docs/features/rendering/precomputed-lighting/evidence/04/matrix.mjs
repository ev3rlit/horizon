// Run from the repository root. Each child runs one fresh guarded Chrome job.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, appendFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const [root, dir, roles='AB', runs='123', pick='all', backends='webgl2,webgpu', task='720', host='standalone'] = process.argv.slice(2)
assert(root && dir && /^[AB]{1,2}$/.test(roles) && /^[1-9]+$/.test(runs))
const fixture=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const script=fileURLToPath(new URL('../03/run.mjs',import.meta.url))
const views=pick==='all'?fixture.views.map(v=>v.id):pick.split(',')
const apis=backends.split(',')
const options=task==='ui'?['--ui','--pixel']:task==='layers'?['--layers']:['--frames',task]
mkdirSync(dir,{recursive:true})
let failed=0
for(const run of runs) for(const view of views) for(const api of apis) for(const policy of roles) {
  const id=[host,api,view,policy,run,task].join('-')
  const receipt=join(dir,id+'.json.gz')
  if(existsSync(receipt)){
    const prior=JSON.parse(gunzipSync(readFileSync(receipt)))
    if(prior.errors.length) failed++
    continue
  }
  const start=Date.now()
  const result=spawnSync(process.execPath,['--import','tsx',script,'--root',resolve(root),'--host',host,'--api',api,'--observation',view,'--policy',policy,'--run',run,...options,'--out',dir],{encoding:'utf8'})
  const row={start,id,ms:Date.now()-start,status:result.status,signal:result.signal,errors:result.stderr?.slice(-1500)}
  appendFileSync(join(dir,'journal.jsonl'),JSON.stringify(row)+'\n')
  console.log(new Date().toISOString(),id,row.ms,result.status)
  if(result.status!==0){
    failed++
    console.error(row.errors)
    if(!existsSync(receipt)|| /GPU lock|already in use|ENOSPC/i.test(row.errors)) process.exit(2)
  }
}
process.exitCode=failed?1:0
