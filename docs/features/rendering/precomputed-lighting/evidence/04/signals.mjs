// A and B layers at the *same* native pixel centres. This is not a transport oracle.
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
const [dir,base=dir]=process.argv.slice(2)
const matrix=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const take=(name,data,folder=dir)=>{
  const f=data.files[name]
  const b=readFileSync(join(folder,f.name))
  assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256)
  return name==='surface'?b:new Float32Array(b.buffer,b.byteOffset,b.length/4)
}
const y=(v,i)=>.2126*v[3*i]+.7152*v[3*i+1]+.0722*v[3*i+2]
const rows=[]
for(const v of matrix.views)for(const api of ['webgl2','webgpu']){
  const record=(folder,policy)=>join(folder,['standalone',api,v.id,policy,1,'layers'].join('-')+'.json')
  const a=JSON.parse(readFileSync(record(dir,'A')))
  const b=JSON.parse(readFileSync(record(dir,'B')))
  assert.deepEqual([a.frame,a.build],[b.frame,b.build])
  assert.equal(a.frame.viewKey,v.stillView[0])
  assert.equal(a.frame.sourceKey,v.source[0])
  const original=JSON.parse(readFileSync(record(base,'A')))
  const fixed=Object.keys(a.files).every(key=>original.files[key].sha256===a.files[key].sha256)
  const e=take('emission',b), i=take('indirect',b), ax=take('total',a), bx=take('total',b)
  const am=take('surface',a),bm=take('surface',b),c=take('confidence',b)
  const regions={}
  for(const [name,[x,y0,w,h]] of Object.entries({full:[0,0,...v.size],...v.roi})){
    let mismatch=0,visible=0,positive=0,covered=0,delta=0,s1=0,s2=0,ee=0,ii=0,peak=0
    for(let py=y0;py<y0+h;py++)for(let px=x;px<x+w;px++){
      const j=py*v.size[0]+px
      if(am[j]!==bm[j])mismatch++
      const left=y(ax,j),right=y(bx,j)
      delta+=Math.abs(right-left)
      s1+=left;s2+=right;ee+=y(e,j);ii+=y(i,j)
      if(bm[j]){
        visible++
        positive+=Number(c[j]>0)
        covered+=Number(c[j]>=.8)
        peak=Math.max(peak,c[j])
      }
    }
    const n=w*h
    regions[name]={pixels:n,mismatch,visible,positive,covered,peak,A:s1/n,B:s2/n,E:ee/n,I:ii/n,relativeDelta:delta/Math.max(s1,.01*n)}
  }
  rows.push({id:v.id,api,ms:b.completedMs,build:b.build,fixed,regions})
}
console.log(JSON.stringify(rows,null,2))
