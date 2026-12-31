// Compare native diagnostic replays. Never imply that the maximum of these samples is the maximum of a movie.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {view,playback,seeds,segments} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import {verifySamples} from '../../../../../../packages/rendering/src/lighting/metrics.ts'
const [reference,raster,candidate,id,api,mode='all',selection]=process.argv.slice(2)
const target=view(id)
const [w,h]=target.size
const play=playback(target)
const pins=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url)))
const pin=pins.views.find(entry=>entry.id===id)
assert.deepEqual(pin.size,target.size)
assert.equal(Object.keys(pin.roi??{}).length,id.endsWith('-fhd')?0:3)
const json=path=>JSON.parse(readFileSync(path))
function image(path,sha256){
  const b=readFileSync(path)
  assert.equal(b.length,w*h*8)
  assert.equal(createHash('sha256').update(b).digest('hex'),sha256)
  return new Float32Array(b.buffer,b.byteOffset,w*h*2)
}
function render(doc,policy,name,i,frame){
  const kind=mode==='all'?'all':mode==='each'?name:segments.indexOf(name)<2?'start':'end'
  const folder=join(doc,id,api,policy,kind)
  const index=json(join(folder,'index.json'))
  assert.deepEqual([index.id,index.policy,index.api,index.errors],[id,policy,api,[]])
  const row=index.records.find(e=>e.phase===name&&e.i===i)
  assert.deepEqual(row.frame,frame)
  return {values:image(join(folder,name+'-'+i+'.f32'),row.sha256),row,build:index.build}
}
const samples=[]
const pick=selection?json(selection):undefined
for(const name of segments){
  for(const i of (pick ? pick[name]??[] : [0,1,2,119,359,719])){
    const frame=play(name,i)
    const a=render(raster,'A',name,i,frame)
    const b=render(candidate,'B',name,i,frame)
    // Revisit and undo use the original inputs. Never reuse a reference without matching its full frozen key.
    const folder=join(reference,id,name==='edit'?'edit':'cold',String(i))
    const pair=seeds.map(seed=>json(join(folder,seed+'.json')))
    const records=pair.map(r=>r.measurement)
    verifySamples(records,seeds)
    assert.equal(pair[0].build,pair[1].build)
    assert.notEqual(records[0].key,records[1].key)
    const [left,right]=pair.map(({errors,measurement:r})=>{
      assert.deepEqual([errors,r.frame,r.paths],[[],frame,w*h*256])
      return image(join(folder,r.seed+'.f32'),r.sha256.packed)
    })
    const regions={}
    for(const [label,[x,y,width,height]] of Object.entries({full:[0,0,w,h],...pin.roi})){
      const result={}
      for(const [k,c] of [['total',0],['indirect',1]]){
        let av=0,bv=0,dv=0,ref=0
        for(let j=y;j<y+height;j++)for(let l=x;l<x+width;l++){
          const at=2*(j*w+l)+c
          const r=(left[at]+right[at])*.5
          av+=Math.abs(a.values[at]-r)
          bv+=Math.abs(b.values[at]-r)
          dv+=Math.abs(left[at]-right[at])
          ref+=Math.abs(r)
        }
        const den=Math.max(ref,.01*width*height)
        assert(Number.isFinite((av+bv+dv)/den))
        result[k]={a:av/den,b:bv/den,noise:dv/den,pass:bv<=Math.max(av,dv)}
      }
      regions[label]=result
    }
    samples.push({name,i,frame,builds:[a.build,b.build,pair[0].build],sha256:[a.row.sha256,b.row.sha256,...records.map(r=>r.sha256.packed)],covered:b.row.covered,visible:b.row.visible,regions})
  }
}
const worst={}
for(const name of segments){
  const part=samples.filter(r=>r.name===name)
  if(!part.length)continue
  worst[name]={}
  for(const channel of ['indirect','total']){
    const score=i=>i.regions.full[channel].b
    const row=part.reduce((a,b)=>score(b)>score(a)?b:a)
    worst[name][channel]={i:row.i,...row.regions.full[channel]}
  }
}
console.log(JSON.stringify({id,api,mode,size:[w,h],worst,samples}))
