import { readFileSync, writeFileSync } from 'node:fs'
import { names,load64,metrics,digest,reference } from '../metrics.mjs'
import { join } from 'node:path'
const [dir,raw]=process.argv.slice(2)
const results={}
for(const name of names){
  const [l,r]=reference.seeds.map(seed=>load64(join(dir,name+'.'+seed+'.f64')))
  const avg=l.map((x,i)=>(x+r[i])*.5)
  const zones=metrics(name,l,avg,r)
  for(const row of Object.values(zones)) row.stable=row.nrmse<=reference.maxSplitNRMSE&&Math.abs(row.bias)<=reference.maxSplitBias
  const input=JSON.parse(readFileSync(join(dir,name+'.input.json')))
  if(input.sha256!==digest(readFileSync(join(raw,name+'.input')))) throw Error('input changed')
  const id=digest(readFileSync(join(raw,name+'.center')))
  writeFileSync(join(dir,name+'.mean.f64'),avg)
  results[name]={input:input.sha256,center:id,halves:[digest(l),digest(r)],mean:digest(avg),zones}
}
const document={schema:'independent.reference.1',format:'pixel-major 9 x binary64le, emission direct indirect',
  implementation:digest(readFileSync(join(dir,'sources.sha256'))),reference,results}
writeFileSync(join(dir,'sealed.json'),JSON.stringify(document,null,2)+'\n')
for(const [shot,{zones}]of Object.entries(results))for(const [zone,v]of Object.entries(zones))
  console.log(shot,zone,v.stable?'pass':'unstable',v.nrmse.toFixed(5),v.bias.toFixed(5),v.Y.toFixed(4))
