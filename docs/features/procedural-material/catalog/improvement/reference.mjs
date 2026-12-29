// This loader is deliberately outside the library and browser build.
import {readFileSync} from 'node:fs'
import {PNG} from 'pngjs'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {extentOf} from './extent.mjs'
import {fixed,distribution} from './structure.mjs'

export const read=file=>JSON.parse(readFileSync(file,'utf8'))
export const hash=b=>createHash('sha256').update(b).digest('hex')
export const lines=name=>readFileSync(new URL(name,import.meta.url),'utf8').trim().split('\n').map(x=>JSON.parse(x))
const sRGB=Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)
const N=128*128
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length
function inspect(r){
  const nodes=r.nodes.filter(n=>n.material===r.id)
  const find=t=>nodes.find(n=>n.type===t)
  const d=find('DISPLACEMENT'),n=find('NORMAL_MAP'),b=find('BSDF_PRINCIPLED')
  const plane=r.objects.find(o=>o.name==='Plane')
  const connected=find('OUTPUT_MATERIAL')?.Displacement?.node==='DISPLACEMENT'
  const unit=(plane?.normalScale??(plane?.scale.every(x=>Math.abs(x-1)<1e-6)?1:0))*r.meters
  const height=connected&&d?.Height?.image&&['Non-Color','sRGB'].includes(d.Height.space)&&d.space==='OBJECT'&&unit&&Number.isFinite(d.Midlevel)&&d.Scale>0?
    {scaleM:d.Scale*unit,zero:d.Midlevel,file:basename(d.Height.image),encoding:d.Height.space}:null
  return {height,normal:n?.Color?.image&&n.space==='TANGENT'?n.Strength:null,
    color:b?.['Base Color']?.space==='sRGB'?basename(b['Base Color'].image):null,
    metal:typeof b?.Metallic==='number'?b.Metallic:b?.Metallic?.image?basename(b.Metallic.image):null,
    mask:b?.Alpha?.image?basename(b.Alpha.image):null}
}
function match(index,path){
  if(!path)return null
  return Object.keys(index).find(k=>Object.values(index[k]?.['1k']??{}).some(f=>f.url&&basename(f.url)===path))??null
}
export function readReference(root,row){
  const id=row.asset_id, dir=join(root,'reference',id),grid=join(root,'grid',id)
  const record=read(join(dir,'record.json')),index=read(join(dir,'files.json'))
  const r=read(join(root,'authoring',id+'.json'))
  assert.equal(record.revision,row.files_hash)
  assert.equal(r.sha256,record.files.blend.sha256)
  const binding=inspect(r)
  const gltf=read(join(dir,'gltf.gltf'))
  const material=gltf.materials[0], texture=t=>t?.index!==undefined?basename(gltf.images[gltf.textures[t.index].source].uri):null
  const glColor=match(index,texture(material.pbrMetallicRoughness?.baseColorTexture))
  const blendColor=match(index,binding.color)
  const colorKey=blendColor??glColor??(index.Diffuse?'Diffuse':null)
  assert.ok(colorKey&&record.files[colorKey],id+' color')
  const rgb=k=>{
    const file=join(grid,k+'.rgb'),meta=read(file+'.json'),bytes=readFileSync(file)
    assert.equal(meta.input,record.files[k].sha256,id+'/'+k)
    assert.equal(hash(bytes),meta.output,id+'/'+k)
    assert.equal(bytes.length,3*N)
    return bytes
  }
  const scalar=k=>{
    const a=rgb(k)
    return Float32Array.from({length:N},(_,i)=>(a[3*i]+a[3*i+1]+a[3*i+2])/765)
  }
  const color=Float32Array.from(rgb(colorKey),x=>sRGB[x]),roughness=scalar('Rough')
  const normal=new Float32Array(3*N),bytes=rgb('nor_gl')
  let negative=0
  for(let i=0;i<3*N;i+=3){
    const x=bytes[i]/127.5-1,y=bytes[i+1]/127.5-1,z=bytes[i+2]/127.5-1
    const length=Math.hypot(x,y,z)
    if(z<0)negative++
    normal[i]=x/length;normal[i+1]=y/length;normal[i+2]=z/length
  }
  const jpegNegative=negative
  let pngNormal
  if(negative){
    // A JPEG can push a grazing normal below the tangent plane. Consult the entire
    // lossless band; no per-pixel repair or sign clamping is permitted.
    const raw=readFileSync(join(dir,'normal.png'))
    const info=index.nor_gl['1k'].png
    assert.equal(createHash('md5').update(raw).digest('hex'),info.md5)
    const p=PNG.sync.read(raw,{skipRescale:true})
    assert.equal(p.width,1024);assert.equal(p.height,1024)
    pngNormal=[hash(raw),raw.length,info.url.split('/'+id+'/').at(-1)]
    negative=0
    for(let j=0;j<128;j++)for(let i=0;i<128;i++){
      const v=[0,0,0]
      for(let y=0;y<8;y++)for(let k=0;k<8;k++)for(let c=0;c<3;c++)v[c]+=p.data[((j*8+y)*1024+i*8+k)*4+c]
      const vector=v.map(x=>x/(32*(2**p.depth-1))-1)
      const len=Math.hypot(...vector)
      if(vector[2]<0)negative++
      for(let c=0;c<3;c++)normal[(j*128+i)*3+c]=vector[c]/len
    }
  }
  const metallic=record.files.Metal?scalar('Metal'):typeof binding.metal==='number'?new Float32Array(N).fill(binding.metal):undefined
  const alpha=binding.mask&&record.files.Mask&&match(index,binding.mask)==='Mask'?scalar('Mask'):undefined
  const ao=record.files.AO?scalar('AO'):undefined
  const arm=rgb(record.files.arm?'arm':'me_arm')
  const packed=[ao,roughness,metallic].map((signal,c)=>{
    const values=Float32Array.from({length:N},(_,i)=>arm[3*i+c]/255)
    return {range:distribution(values,[0,.5,1]),mae:signal?fixed(avg(values.map((v,i)=>Math.abs(v-signal[i])))):null}
  })
  const heightFile=join(grid,'height.f32')
  const png=index.Displacement?.['1k']?.png?read(heightFile+'.json'):null
  let heightM,resolutionM,unitHeight
  if(png){
    const raw=readFileSync(heightFile)
    assert.equal(png.output,hash(raw))
    assert.equal(png.revision,row.files_hash)
    assert.equal(png.url,index.Displacement['1k'].png.url)
    unitHeight=new Float32Array(raw.buffer,raw.byteOffset,N)
    if(binding.height&&basename(png.url)===binding.height.file){
      const {scaleM,zero}=binding.height
      heightM=Float32Array.from(unitHeight,x=>(x-zero)*scaleM)
      if(binding.height.encoding==='sRGB')assert.equal(png.encoding,'sRGB')
      resolutionM=scaleM*(binding.height.encoding==='sRGB'?2.4/1.055:1)/(2**png.depth-1)
    }
  }
  const extentM=/** @type {[number,number] | null} */(extentOf(row))
  assert.ok(extentM)
  const pins=Object.fromEntries(Object.entries(record.files).filter(([key])=>!['Bump'].includes(key)).map(([k,v])=>[k,[v.sha256,v.bytes,v.url.split('/'+id+'/').at(-1)]]))
  if(pngNormal)pins.normalPng=pngNormal
  if(png)pins.heightPng=[png.sha256,png.bytes,png.url.split('/'+id+'/').at(-1)]
  const evidence={id,revision:row.files_hash,extentM,glColor,blendColor,colorKey,glAO:match(index,texture(material.occlusionTexture)),binding,
    pngDepth:png?.depth??null,physical:!!resolutionM,ao:ao?distribution(ao,[0,.5,1]):null,metal:metallic?distribution(metallic,[0,.5,1]):null,jpegNegative,negative,packed,pins}
  const set={width:128,height:128,extentM,color,roughness,normal:negative?undefined:normal,heightM,resolutionM,metallic}
  return {set,ao,alpha,unitHeight,evidence}
}

export function readCandidate(root,name,id){
  const prefix=join(root,name,id),bytes=readFileSync(prefix+'.bin'),meta=read(prefix+'.json')
  assert.equal(hash(bytes),meta.sha256)
  assert.equal(bytes.length,(128**2+24**2)*64)
  function tile(n){
    let offset=bytes.byteOffset+(n===128?0:128**2*64)
    const planes=Array.from({length:4},(_,k)=>new Float32Array(bytes.buffer,offset+k*n*n*16,4*n*n))
    return {x:0,y:0,width:n,height:n,planes}
  }
  return {meta,tile:tile(128),small:tile(24)}
}
