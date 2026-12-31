// Upper bound for the B0 lattice at independently measured centre rays. No shadow rejection,
// no missing faces, V=1 everywhere. This is NOT a convergence measurement.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scanPolicy } from '../../../../../../examples/rendering/spatial-scan/sampling.ts'
import { nativeExecutor, verifyFilm } from '@everlight/rendering/offline/node'
import { dataOf } from '../../../../../../packages/rendering/src/offline/frame.ts'
import { rotate } from '../../../../../../packages/rendering/src/scene/math.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [dir,id]=process.argv.slice(2)
const view=observations.view(id)
const frame=observations.playback(view)('cold')
async function centers(){
  if(dir==='--primary'){
    const native=nativeExecutor({workers:1})
    try {
      const p=native.prepare(frame,scanPolicy(256,observations.seeds[0]))
      try {
        return {...await p.center(),receipt:p.key}
      }finally{p.release()}
    }finally{native.close()}
  }
  const path=join(dir,id,'cold','still')
  const pair=JSON.parse(readFileSync(join(path,'pair.json')))
  assert.deepEqual(pair.frame,frame)
  const root=join(path,'1306')
  const manifest=verifyFilm(root)
  assert.equal(manifest.publication,pair.records[0].publication)
  function channel(name,Type){
    const file=manifest.files.find(f=>f.name===name)
    const bytes=readFileSync(join(root,file.digest+'.bin'))
    return new Type(bytes.buffer,bytes.byteOffset,bytes.byteLength/Type.BYTES_PER_ELEMENT)
  }
  return {normal:channel('normal',Float64Array),depth:channel('depth',Float64Array),instance:channel('instance',Int32Array),receipt:manifest.publication}
}
const {normal,depth,instance,receipt}=await centers()
const {scene:{camera}}=dataOf(frame)
assert.notEqual(camera.projection,'orthographic')
const [w,h]=view.size
const pitch=2*Math.tan(camera.fov/2)/h
const forward=rotate(camera.rotation,[0,0,-1])
const right=rotate(camera.rotation,[pitch,0,0])
const down=rotate(camera.rotation,[0,-pitch,0])
const [sx,sy,sz]=camera.position
function side(x,y,z,nx,ny,nz,step){
  // Lattice vertices are the centres (k+0.5)*step. Follow projection.ts' 2 cm tolerance.
  const x0=x/step-.5, y0=y/step-.5, z0=z/step-.5
  const fx=x0-Math.floor(x0),fy=y0-Math.floor(y0),fz=z0-Math.floor(z0)
  let total=0
  for(let i=0;i<8;i++){
    const a=i&1,b=(i>>1)&1,c=(i>>2)&1
    if(((fx-a)*nx+(fy-b)*ny+(fz-c)*nz)*step>0.02)continue
    total+=(a?fx:1-fx)*(b?fy:1-fy)*(c?fz:1-fz)
  }
  return total
}
let hits=0,threshold=0,average=0
const hist=Array(11).fill(0)
for(let j=0,i=0;j<h;j++)for(let k=0;k<w;k++,i++){
  if(instance[i]<0)continue
  hits++
  const u=k+.5-w/2,v=j+.5-h/2
  const dx=forward[0]+right[0]*u+down[0]*v,dy=forward[1]+right[1]*u+down[1]*v,dz=forward[2]+right[2]*u+down[2]*v
  const m=depth[i]/Math.sqrt(dx*dx+dy*dy+dz*dz)
  const x=sx+m*dx,y=sy+m*dy,z=sz+m*dz
  const nx=normal[i*3],ny=normal[i*3+1],nz=normal[i*3+2]
  let best=0
  for(let level=0;level<3;level++)best=Math.max(best,side(x,y,z,nx,ny,nz,2<<level))
  assert(best>=0&&best<=1+1e-10)
  average+=best
  if(best>=.8)threshold++
  hist[Math.floor(Math.min(1,best)*10)]++
}
console.log(JSON.stringify({id,frame,kind:dir==='--primary'?'primary':'film',receipt,hits,threshold,upperBound:threshold/hits,mean:average/hits,hist}))
