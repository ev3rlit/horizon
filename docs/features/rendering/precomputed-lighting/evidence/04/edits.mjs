// Observed completion of an edited state. Neither the callback nor a CSS capture is a display id.
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
const [dir,scope='both']=process.argv.slice(2)
assert(['both','standalone'].includes(scope))
const hosts=scope==='both'?['standalone','editor']:['standalone']
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const rows=[]
const runs=new Map()
const builds=new Map()
for(const file of readdirSync(dir).filter(name=>name.endsWith('-edits.json')).sort()){
  const raw=readFileSync(join(dir,file))
  const {id,host,api,size,build,action,events,errors,open,display,adapter,chrome}=JSON.parse(raw)
  assert.deepEqual(errors,[])
  const view=matrix.views.find(v=>v.id===id)
  const key=[host,api,id].join('/')
  assert(hosts.includes(host))
  assert.equal(action,'edits')
  assert(!runs.has(key))
  runs.set(key,true)
  assert.equal(file,[host,api,id,'edits.json'].join('-'))
  if(!builds.has(host))builds.set(host,build)
  assert.equal(builds.get(host),build)
  assert.deepEqual([size,open.css,open.size,open.key,open.api,open.first,open.policy],[view.size,view.size,view.size,view.stillView[0],api,'direct','hybrid'])
  assert(!/swiftshader|software|llvmpipe/i.test(adapter))
  assert.equal(events.length,40)
  events.forEach(({name,key,policy,ms},i)=>{
    assert.deepEqual([name,key,policy],[i%2?'undo':'edit',view.stillView[1-i%2],'hybrid'])
    assert(ms>0&&Number.isFinite(ms))
  })
  const cost=(name)=>{
    const all=events.filter(e=>e.name===name).map(e=>e.ms)
    const sorted=all.slice().sort((a,b)=>a-b)
    return {first:all[0],median:sorted[9],p95:sorted[18],max:sorted[19],observed:all}
  }
  rows.push({id,host,api,size,build,chrome,adapter,display,sha256:createHash('sha256').update(raw).digest('hex'),edit:cost('edit'),undo:cost('undo')})
}
assert.equal(rows.length,6*hosts.length)
for(const host of hosts)for(const api of ['webgpu','webgl2'])for(const id of ['tower','basin','detail'])assert(runs.has([host,api,id].join('/')))
console.log(JSON.stringify(rows))
