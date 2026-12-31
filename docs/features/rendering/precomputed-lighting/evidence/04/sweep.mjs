import {open} from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import {view,segments,playback} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const digest=async input=>new Uint8Array(await crypto.subtle.digest('SHA-256',input)).toHex()
window.sweep=async(id,api,role,part,length)=>{
  const v=view(id)
  const play=playback(v)
  const size=v.size
  const canvas=document.createElement('canvas')
  canvas.width=size[0];canvas.height=size[1]
  document.body.append(canvas)
  const session=await open(canvas,api)
  const policy=role==='A'?'direct':'hybrid'
  const groups=part==='start'?segments.slice(0,2):part==='end'?segments.slice(2):[part]
  const rows=[]
  let surface,emission
  try{
    for (const name of groups){
      // Preserve a transition into the second pair. This is not used to measure throughput or opening.
      if(!rows.length&&segments.indexOf(name)>0){
        const before=segments[segments.indexOf(name)-1]
        const recorded=await session.draw(play(before,719),policy)
        await recorded.done
      }
      const still=name==='still'?play('cold'):undefined
      let started
      for(let i=0;i<length;i++){
        const frame=still??play(name,i)
        const {grids,stats,done}=await session.draw(frame,policy)
        if(stats.policy!==policy||stats.unsupported||stats.preparing||Object.values(grids).some(([x,y])=>x!==size[0]||y!==size[1]))throw Error('Unexpected output')
        started??=performance.now()
        await done
        const completed=performance.now()-started
        const {data,width,height}=await session.readFlags()
        if(width!==Math.ceil(size[0]/8)||height!==Math.ceil(size[1]/8)||!(data instanceof Uint32Array)||data.length!==width*height*4)throw Error('Invalid evidence')
        surface??=new Uint32Array(width*height*2)
        emission??=new Uint32Array(width*height)
        let visible=0,nonzero=0,covered=0,invalid=0
        for(let j=0;j<data.length;j+=4){
          surface[j/2]=data[j]
          surface[j/2+1]=data[j+1]
          const votes=data[j+2]
          emission[j/4]=data[j+3]
          visible+=votes&127
          nonzero+=votes>>>7&127
          covered+=votes>>>14&127
          invalid+=votes>>>21
        }
        if(!visible||visible>size[0]*size[1]||nonzero>visible||covered>nonzero)throw Error('Invalid reduction')
        const [mask,emit]=await Promise.all([digest(surface),digest(emission)])
        const {stale,controlled}=stats
        rows.push({name,i,completed,ages:stats.ages,viewKey:frame.viewKey,sourceKey:frame.sourceKey,controlled,mask,emit,invalid,visible,nonzero,covered,stale,
          support:stats.support,published:stats.published??0,reused:stats.reused??0,oldest:stats.oldestMs??0})
        if(still&&completed>=2500)break
      }
    }
    return rows
  }finally{session.dispose()}
}
