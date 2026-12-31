// Execute one kind of serial verification at a time. A resume only skips a complete receipt of this build.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const [dir,n,task,subjects='all',roles='AB',dest]=process.argv.slice(2)
assert(['edits','review','still','motion'].includes(task))
const fixture=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const ids=subjects==='all'?fixture.views.map(v=>v.id):subjects.split(',')
const out=join(dir,dest??(task==='motion'?'motion':'native')+n)
const read=p=>JSON.parse(readFileSync(p))
function fingerprint(root){
  const sha=createHash('sha256')
  if(task==='motion')return sha.update(readFileSync(join(root,'replay.js'))).digest('hex')
  for(const f of readdirSync(root,{recursive:true}).filter(f=>/\.(?:css|html|js|wasm)$/.test(f)).sort())
    sha.update(f).update('\0').update(readFileSync(join(root,f)))
  return sha.digest('hex')
}
function execute(script,args){
  const file=fileURLToPath(new URL(script,import.meta.url))
  const result=spawnSync(process.execPath,['--import','tsx',file,...args],{stdio:'inherit'})
  assert.equal(result.status,0,script+' '+args.join(' '))
}
for(const host of task==='motion'?['replay']:['standalone','editor']){
  const source=join(dir,(host==='standalone'?'scan':host)+n)
  const build=fingerprint(source)
  for(const id of ids)for(const api of ['webgl2','webgpu']){
    if(task==='motion'){
      for(const role of roles){
        const file=join(out,id,api,role,'all','index.json')
        if(!existsSync(file))execute('replay-run.mjs',[source,out,id,api,role])
        const p=read(file)
        assert.deepEqual([p.build,p.errors,p.records.length],[build,[],24])
      }
    }else{
      const stem=join(out,[host,api,id,task].join('-'))
      const file=stem+'.json'
      if(!existsSync(file))execute('native.mjs',[source,out,api,id,host,task])
      const p=read(file)
      assert.deepEqual([p.build,p.id,p.host,p.api,p.action,p.errors],[build,id,host,api,task,[]])
      for(const shot of p.images){
        const data=readFileSync(stem+'-'+shot.label+'.png')
        assert.equal(createHash('sha256').update(data).digest('hex'),shot.sha256)
        assert.deepEqual([data.readUInt32BE(16),data.readUInt32BE(20)],p.size)
      }
      if(task==='review'){
        assert.deepEqual(p.images.map(r=>r.label),['still','edit','undo'])
        assert.equal(p.direct.policy,'direct')
        assert.equal(p.hybrid.policy,'hybrid')
        assert.equal(p.hybrid.key,p.direct.key)
        assert.equal(p.reopen.key,p.open.key)
      }
    }
    console.log(new Date().toISOString(),host,id,api,task,'verified')
  }
}
