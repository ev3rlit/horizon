// Additional browser entry only for linear evidence. The application and its lighting policy are unchanged.
import { open } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { view, playback } from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const y=(v,j)=>v[j]*.2126+v[j+1]*.7152+v[j+2]*.0722
const p=new URL(location.href).searchParams
const v=view(p.get('observation'))
const play=playback(v)
const [w,h]=v.size
const surface=document.createElement('canvas')
surface.width=w
surface.height=h
document.body.append(surface)
const ready=open(surface,p.get('api'))
const policy=p.get('policy')==='B'?'hybrid':'direct'
// Each target is a real frame after all its predecessors. Readbacks affect wall time.
// No timings from this entry are used to score foreground throughput, edits or display.
window.replay=async (phases,indices)=>{
  const session=await ready
  const pending=[]
  let failure
  try{
    for(const phase of phases){
      for(let i=0;i<720;i++){
        if(pending.length===2)await pending.shift()
        if(failure)throw failure
        const frame=play(phase,i)
        const {stats,done,grids}=await session.draw(frame,policy)
        if(stats.policy!==policy||stats.unsupported||stats.preparing)throw Error('Different lighting role')
        if(surface.width!==w||surface.height!==h||Object.values(grids).some(([x,y])=>x!==w||y!==h))throw Error('Wrong grid')
        pending.push(done.catch(error=>{failure=error}))
        const key=phase+'-'+i
        if(!indices[phase]?.includes(i))continue
        await Promise.all(pending)
        if(failure)throw failure
        const layers=await session.layers()
        const support=await session.confidence()
        const n=w*h
        const values=new Float32Array(n*2)
        let visible=0,covered=0,nonzero=0,peak=0
        for(let j=0;j<n;j++){
          const total=y(layers.total,3*j),bounce=y(layers.indirect,3*j)
          const c=support.confidence[j]
          if(!(total>=0&&Number.isFinite(total)&&bounce>=0&&bounce<=total+1e-3&&c>=0&&c<=1))throw Error('Invalid light or confidence')
          values[2*j]=total
          values[2*j+1]=bounce
          if(support.surface[j]){
            visible++
            if(c>=.8)covered++
            if(c>0)nonzero++
            peak=Math.max(peak,c)
          }
        }
        const bytes=new Uint8Array(values.buffer)
        for(let j=0;j<bytes.length;j+=2**20)await window.chunk(key,j,bytes.subarray(j,j+2**20).toBase64())
        await window.record(key,{phase,i,frame,stats,visible,covered,nonzero,peak})
      }
    }
    await Promise.all(pending)
    if(failure)throw failure
  }finally{session.dispose()}
}
