// Reference renderer only. Withhold raw path-traced contributions from the application and its cache.
import {runCheckpointed} from '../../../../../../packages/rendering/tools/offline/trace-store-browser.mjs'
import { reference, view } from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as tracing from '@everlight/rendering/tracing'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
const bytes=a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength)
const hash=async a=>new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(a))).toHex()
const y=(a,j)=>.2126*a[j]+.7152*a[j+1]+.0722*a[j+2]
window.reference=async ({id,segment,index,seed})=>{
  const deadline=performance.now()+54000
  const observation=view(id)
  const {frame,spp,document}=reference(observation,segment,index).find(r=>r.seed===seed)
  const hardware=await createWebGPUDevice()
  const device=tracing.session(hardware.gpu)
  try{
    const plan=tracing.prepare(frame,document,{device})
    const progress=new Map()
    const start=performance.now()
    const {result,checkpoint}=await runCheckpointed(plan,work=>tracing.run(plan,{...work,onProgress({tile,count}){
      const prior=progress.get(tile)??0
      if(count<=prior||count>spp)throw Error('Invalid tile sample prefix')
      progress.set(tile,count)
    }}),deadline)
    if(!result)return {checkpoint}
    const {film,restored,rgb,deliveryKey,stats}=result
    const ms=performance.now()-start
    const {emission,direct,indirect,radiance,counts,instance,width:w,height:h}=film
    const paths=film.paths+checkpoint.reusedPaths
    if(w!==frame.size[0]||h!==frame.size[1]||counts.length!==w*h||paths!==w*h*spp||spp!==256||
       !counts.every(n=>n===spp)||![...progress.values()].every(n=>n===spp)||checkpoint.committedPaths!==paths||checkpoint.committedTiles!==checkpoint.totalTiles||!stats.triangles||(film.paths>0&&stats.submissions<2))
      throw Error('Incomplete native film')
    const packed=new Float32Array(w*h*2)
    const mask=new Uint8Array(w*h)
    let hits=0,maxClosure=0
    for(let i=0;i<w*h;i++){
      const j=i*3
      for(let k=j;k<j+3;k++){
        const err=Math.abs(emission[k]+direct[k]+indirect[k]-radiance[k])
        if(!(err<=Math.max(1e-4,Math.abs(radiance[k])*.001)&&Number.isFinite(radiance[k])))throw Error('Invalid E + D + I')
        maxClosure=Math.max(maxClosure,err)
      }
      mask[i]=Number(instance[i]>=0)
      hits+=mask[i]
      packed[i*2]=y(radiance,j)
      packed[i*2+1]=y(indirect,j)
    }
    const sha256={}
    for(const [key,values] of Object.entries({emission,direct,indirect,radiance,instance,counts,restored:restored.radiance,rgb,packed,mask}))
      sha256[key]=await hash(values)
    for(const [layer,values] of Object.entries({packed,mask})){
      const b=bytes(values)
      for(let j=0;j<b.length;j+=2**20)await window.channel(layer,j,b.subarray(j,j+2**20).toBase64())
    }
    return {frame,seed,ms,spp,paths,ranges:[[0,spp]],raw:true,checkpoint,resume:!!checkpoint.reusedPaths,newPaths:film.paths,reusedPaths:checkpoint.reusedPaths,tiles:Array.from({length:checkpoint.totalTiles},(_,i)=>i),
      key:film.key,deliveryKey,stats,sha256,hits,maxClosure}
  }finally{await device.dispose();hardware.dispose()}
}
