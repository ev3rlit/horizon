// Distribution of sky openings and first-surface orientations in the frozen B0 observations.
// No diagnostic reads feed the renderer.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {verifyFilm} from '@everlight/rendering/offline/node'
import {rotate} from '../../../../../../packages/rendering/src/scene/math.ts'
import {dataOf} from '../../../../../../packages/rendering/src/offline/frame.ts'
import {playback,views} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [dir]=process.argv.slice(2)
const results=[]
for(const v of views){
  const [w,h]=v.size
  const frame=playback(v)('cold')
  const folder=join(dir,v.id,'cold','still')
  const pair=JSON.parse(readFileSync(join(folder,'pair.json')))
  assert.deepEqual(pair.frame,frame)
  const files=join(folder,'1306')
  const film=verifyFilm(files)
  assert.equal(film.publication,pair.records[0].publication)
  const hit=film.files.find(f=>f.name==='instance')
  const bytes=readFileSync(join(files,hit.digest+'.bin'))
  const indices=new Int32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
  assert.equal(indices.length,w*h)
  const {scene:{camera}}=dataOf(frame)
  const span=2*Math.tan(camera.fov/2)
  const above={directions:0,open:0},below={directions:0,open:0}
  const visited=new Set()
  for(let lane=0;lane<32;lane++)for(let i=0;i<32;i++){
    const x=Math.floor(w*(lane+((i*7+1)%32+.5)/32)/32)
    const y=Math.floor(h*(i+((lane*9+4)%32+.5)/32)/32)
    const d=rotate(camera.rotation,[(x+.5-w/2)*span/h,(h/2-y-.5)*span/h,-1])
    const side=d[1]>0?above:below
    side.directions++
    side.open+=Number(indices[y*w+x]<0)
    visited.add(y*w+x)
  }
  assert.equal(visited.size,1024)
  results.push({id:v.id,frame,publication:film.publication,maskSource:createHash('sha256').update(bytes).digest('hex'),above,below})
}
console.log(JSON.stringify(results,null,2))
