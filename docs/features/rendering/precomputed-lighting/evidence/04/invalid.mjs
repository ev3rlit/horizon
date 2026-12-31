// Record incomplete experiments without admitting them to the validated final table.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const [folder,base]=process.argv.slice(2)
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const report=[]
let attempts=0
for(const name of readdirSync(folder).filter(n=>n.endsWith('-layers.json.gz'))){
  const raw=readFileSync(join(folder,name))
  const {errors,build,policy,api,observation,capture}=JSON.parse(gunzipSync(raw))
  attempts++
  const stem=name.slice(0,-8)
  if(policy==='A'){
    const fixed=JSON.parse(readFileSync(join(base,stem+'.json')))
    const current=JSON.parse(readFileSync(join(folder,stem+'.json')))
    assert.deepEqual(fixed.files,current.files)
    assert.deepEqual(fixed.frame,current.frame)
  }
  if(!errors.length)continue
  const checked={}
  for(const field of ['surface.u8','emission.f32']){
    const file=stem+'-'+field
    checked[field]=hash(readFileSync(join(folder,file)))
    assert.equal(checked[field],hash(readFileSync(join(base,file))))
  }
  report.push({name,build,policy,api,observation,errors,frame:capture.frame,checked,sha256:hash(raw)})
}
assert.equal(attempts,20)
console.log(JSON.stringify({attempts,failed:report.length,errors:report},null,2))
