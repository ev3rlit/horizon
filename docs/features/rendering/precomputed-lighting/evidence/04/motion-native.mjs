// Native transport for whole observations. Never change the solver between frames of a shot.
// Retain complete sample-count and channel hashes alongside the two luminances used by motion-score.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {nativeExecutor} from '@everlight/rendering/offline/node'
import {view,playback,seeds} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import {scanPolicy} from '../../../../../../examples/rendering/spatial-scan/sampling.ts'
import {verifySamples} from '../../../../../../packages/rendering/src/lighting/metrics.ts'
const [dir,id,phase='cold',list='0,1,2,119,359,719']=process.argv.slice(2)
const observation=view(id)
const [w,h]=observation.size
const play=playback(observation)
assert(['cold','edit'].includes(phase))
const hash=data=>createHash('sha256').update(data).digest('hex')
const y=(v,j)=>.2126*v[j]+.7152*v[j+1]+.0722*v[j+2]
const executor=nativeExecutor({workers:8})
try{
  for(const index of list.split(',').map(Number)){
    const frame=play(phase,index)
    const folder=join(dir,id,phase,String(index))
    mkdirSync(folder,{recursive:true})
    const pair=[]
    for(const seed of seeds){
      const file=join(folder,seed+'.json'),out=join(folder,seed+'.f32'),surface=join(folder,seed+'.u8')
      const paths=w*h*256
      if(!existsSync(file)){
        const start=performance.now(),prefixes=[]
        const prepared=executor.prepare(frame,scanPolicy(256,seed))
        try{
          const {film,sourceKey,viewKey,deliveryKey,rgb}=await prepared.render({onPrefix(n){
            assert.equal(n,(prefixes.length+1)*4)
            prefixes.push(n)
            if(n%128===0)console.log(new Date().toISOString(),id,phase,index,seed,n,Math.round(performance.now()-start))
          }})
          assert.deepEqual([film.width,film.height,film.key,sourceKey,viewKey,film.paths,prefixes.at(-1)],
            [w,h,prepared.key,frame.sourceKey,frame.viewKey,paths,256])
          const {emission,direct,indirect,radiance,instance,counts}=film
          assert.equal(counts.length,w*h)
          assert(counts.every(n=>n===256))
          const packed=new Float32Array(w*h*2),mask=new Uint8Array(w*h)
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
            packed[2*i]=y(radiance,j)
            packed[2*i+1]=y(indirect,j)
          }
          const sha256={}
          for(const [name,data] of Object.entries({emission,direct,indirect,radiance,instance,counts,mask,packed,rgb}))sha256[name]=hash(data)
          const measurement={frame,seed,spp:256,paths,ranges:[[0,256]],raw:true,resume:false,newPaths:paths,reusedPaths:0,
            key:film.key,deliveryKey,sha256,hits,maxClosure,ms:performance.now()-start,prefixes}
          const receipt={id,phase,index,seed,size:[w,h],build:prepared.report.build,engine:'native',measurement,errors:[]}
          writeFileSync(out,packed,{flag:'wx'})
          writeFileSync(surface,mask,{flag:'wx'})
          writeFileSync(file,JSON.stringify(receipt)+'\n',{flag:'wx'})
        }finally{prepared.release()}
      }
      const row=JSON.parse(readFileSync(file)),r=row.measurement
      assert.deepEqual([row.id,row.phase,row.index,row.seed,row.engine,row.errors],[id,phase,index,seed,'native',[]])
      assert.deepEqual([r.frame,r.paths,r.seed,r.spp,r.sha256.packed,r.sha256.mask],[frame,paths,seed,256,hash(readFileSync(out)),hash(readFileSync(surface))])
      pair.push(r)
    }
    verifySamples(pair,seeds)
    assert.notEqual(pair[0].key,pair[1].key)
    assert.equal(pair[0].sha256.mask,pair[1].sha256.mask)
    assert.equal(pair[0].sha256.instance,pair[1].sha256.instance)
  }
}finally{executor.close()}
