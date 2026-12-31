// Reproduce the earliest maximum error in a real replay. The 24 regular samples stay separate.
import assert from 'node:assert/strict'
import {existsSync, readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const [work,number,target,action]=process.argv.slice(2)
assert(['list','device','native','reference','score'].includes(action))
const path=fileURLToPath(new URL('b'+number+'/',import.meta.url))
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const audit=read(join(path,'audit.json'))
const captures=new Map()
const fixed=[0,1,2,119,359,719]
for(const row of audit.rows){
  const {id,api,name}=row
  for(const index of [row.coverage.worst,...['maskMismatch','emissionMismatch','badInput','invalid','previous'].flatMap(k=>row[k].slice(0,1))]){
    if(fixed.includes(index))continue
    const label=id+'-'+api
    if(!captures.has(label))captures.set(label,{id,api,selected:{}})
    const found=captures.get(label).selected
    if(!(found[name]??=[]).includes(index))found[name].push(index)
  }
}
const exec=(script,args,capture=false)=>{
  const file=fileURLToPath(new URL(script,import.meta.url))
  const result=spawnSync(process.execPath,['--import','tsx',file,...args],{stdio:capture?['ignore','pipe','inherit']:'inherit',encoding:'utf8'})
  assert.equal(result.status,0,script)
  return result.stdout
}
const extra=join(work,'extremes'+number)
mkdirSync(extra,{recursive:true})
for(const [key,{id,api,selected}] of captures){
  const list=join(extra,key+'.json')
  if(!existsSync(list))writeFileSync(list,JSON.stringify(selected)+'\n',{flag:'wx'})
  assert.deepEqual(read(list),selected)
  console.log(key,selected)
  const native=['basin-fhd','detail'].includes(id)
  const root=join(target,native?'motion-native':'motion-reference')
  if(action==='device')for(const policy of ['A','B']){
    const index=join(extra,id,api,policy,'all/index.json')
    if(existsSync(index))assert.deepEqual(read(index).errors,[])
    else exec('./replay-run.mjs',[join(work,'replay'+(policy==='A'?'0':number)),extra,id,api,policy,'all',list,'--only'])
  }
  if(action==='native'&&native||action==='reference'&&!native){
    for(const phase of ['cold','edit']){
      const indices=[...new Set(Object.entries(selected).filter(([name])=>(name==='edit')===(phase==='edit')).flatMap(([,rows])=>rows))]
      if(!indices.length)continue
      const args=[root,id,phase,indices.join(',')]
      if(native)exec('./motion-native.mjs',args)
      else exec('./motion-run.mjs',[join(work,'trace04'),...args])
    }
  }
  if(action==='score'){
    const data=exec('./motion-score.mjs',[root,extra,extra,id,api,'all',list],true)
    const parsed=JSON.parse(data)
    assert(parsed.samples.length===Object.values(selected).flat().length)
    writeFileSync(join(path,api,id+'-extremes.json'),data)
  }
}
