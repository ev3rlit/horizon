// Publish the executor's display bytes verbatim. No tonemapping, resizing or exposure in the verifier.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {PNG} from 'pngjs'
import {verifyFilm} from '@everlight/rendering/offline/node'
const [root,id,out,seed='1306']=process.argv.slice(2)
const pin=JSON.parse(readFileSync(new URL('../../fixtures/02/observations.json',import.meta.url))).views.find(v=>v.id===id)
const dir=join(root,id,'cold','still',seed)
const info=verifyFilm(dir)
const {frame,result}=JSON.parse(readFileSync(join(dir,'sample.json')))
const {width,height}=info
assert.deepEqual([frame.sourceKey,frame.viewKey,frame.time,frame.size,info.publication,result.seed,result.paths],
[pin.source[0],pin.stillView[0],7.68,[width,height],result.publication,Number(seed),width*height*256])
const load=name=>readFileSync(join(dir,info.files.find(f=>f.name===name).digest+'.bin'))
const rgb=load('rgb')
const counts=load('counts')
assert(new Uint32Array(counts.buffer,counts.byteOffset,width*height).every(v=>v===256))
const png=PNG.sync.write({width,height,data:rgb},{colorType:2,inputColorType:2,inputHasAlpha:false})
const {data}=PNG.sync.read(png)
for(let i=0;i<width*height;i++){
  for(let c=0;c<3;c++)assert.equal(data[4*i+c],rgb[3*i+c])
}
writeFileSync(out,png,{flag:'wx'})
console.log(JSON.stringify({frame,publication:result.publication,seed:result.seed,paths:result.paths,sha256:createHash('sha256').update(png).digest('hex')}))
