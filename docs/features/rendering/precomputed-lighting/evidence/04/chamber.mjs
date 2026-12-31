// An unlit receiver and a lit diffuse return plane. A black separator can cut the only return path.
// The demand solver places the cells. Neither a manual placement nor a synchronously populated cache.
import {render} from '@everlight/rendering'
import {boxMesh} from '../../../../../../packages/rendering/src/scene/index.ts'
import * as lighting from '@everlight/rendering/lighting'
import {freezeFrame} from '@everlight/rendering/offline'
import {createRenderer} from '@everlight/rendering/host'
import {createWebGPUDevice} from '@everlight/rendering/webgpu'
import {createWebGL2Device} from '@everlight/rendering/webgl2'
import {lit} from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
const size=[1920,1080]
const region={x:928,y:508,width:64,height:64}
const black=[0,0,0]
const plate=(id,z,surface='white')=>({id,mesh:'plate',surface,position:[1,1,z],scale:[40,40,.02]})
const scene=(closed,power)=>freezeFrame({
  size,
  document:lit('chamber'),
  camera:{position:[1,1,.5],rotation:[0,0,0,1],fov:.85,near:.012},
  world:{id:'chamber',revision:1,
    meshes:[boxMesh('plate',1)],textures:[],environment:{},
    surfaces:[
      {id:'white',program:'standard',baseColor:[.68,.68,.68,1],metallic:0,roughness:.9},
      {id:'black',program:'standard',baseColor:[0,0,0,1],metallic:1,roughness:1}
    ],
    instances:[plate('receiver',-.01),plate('return',3.01),...(closed?[plate('screen',.69,'black')]:[])],
    lights:[{id:'lamp',kind:'point',position:[1,1,2.2],color:[1,1,1],range:1.6,candela:power}]
  }
},{time:0,sky:{horizon:black,zenith:black}})
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length
const y=a=>Array.from({length:a.length/3},(_,i)=>a[3*i]*.2126+a[3*i+1]*.7152+a[3*i+2]*.0722)
const energy=(a,b)=>mean(a.map((x,i)=>Math.abs(x-b[i])))
const policy=mode=>render.define('room.light',lighting.progressive(),
  render.override(lighting.volume({levels:1})),render.override(lighting.visibility({mode})),
  lighting.layers({hybrid:true}))
function requireValue(condition,reason){if(!condition)throw Error(reason)}
window.chamber=async(api,mode,recover)=>{
  let changes=0
  const devices=[]
  async function create(){
    const canvas=document.createElement('canvas')
    canvas.width=size[0];canvas.height=size[1]
    const device=await (api==='webgpu'?createWebGPUDevice:createWebGL2Device)({canvas})
    requireValue(device.capabilities.backend===api,'Backend substitution')
    devices.push(device)
    return device
  }
  const start=performance.now()
  const rig=lighting.projector()
  const device=await create()
  const renderer=createRenderer({device,modules:rig.modules,recover:async()=>{
    changes++
    rig.controller.dispose()
    return create()
  }})
  const log=[]
  const take=async(closed,power,index)=>{
    const frame=scene(closed,power)
    const {scene:source}=rig.project(frame,policy(mode))
    const view=await renderer.view({id:'room'+index,...source})
    const settle=async()=>{
      let first
      for(let i=0;i<240;i++){
        view.render({time:0,delta:1/60})
        const report=view.inspect()
        rig.controller.observe(report)
        await rig.controller.done()
        const sample=rig.controller.inspect()
        requireValue(sample,'Missing lighting state')
        if(!i)first={published:sample.published,cells:sample.cells.length}
        // The publication must be visible to the receiver. Do not inspect the spare row.
        if(sample.cells.length>0){
          const {indirect,direct}=await lighting.readLayers(view,region)
          const {confidence,surface}=await lighting.readConfidence(view,region)
          requireValue(surface.every(Boolean),'Receiver missing')
          const pixel=y(indirect)
          log.push({closed,power,index,sourceKey:frame.sourceKey,viewKey:frame.viewKey,first,
            frame:i,cell:sample.cells[0].cell,rows:sample.cells.length,epoch:changes,
            meanIndirect:mean(pixel),meanDirect:mean(y(direct)),confidence:mean(confidence)})
          return pixel
        }
      }
      throw Error('Cell did not publish in the isolated chamber '+JSON.stringify(rig.controller.inspect()))
    }
    try{
      const before=await settle()
      if(recover){
        requireValue(changes===0,'Unexpected recovery')
        if(api==='webgpu')device.gpu.destroy()
        else{
          const ext=device.gpu.getExtension('WEBGL_lose_context')
          requireValue(ext,'Missing WEBGL_lose_context')
          ext.loseContext()
        }
        await device.lost
        await view.update({document:source.document})
        requireValue(changes===1&&renderer.device!==device,'Renderer did not replace the device')
        const after=await settle()
        requireValue(log.at(-1).first.cells===0,'Old generation leaked into new receiver')
        return {difference:energy(before,after),before:mean(before),after:mean(after)}
      }
      return before
    }finally{view.dispose()}
  }
  try{
    const open=await take(false,160,0)
    if(recover)return {size,region,mode,log,changes,reset:open,ms:performance.now()-start}
    const dark=await take(false,0,1)
    const back=await take(true,160,2)
    const off=await take(true,0,3)
    const repeat=await take(false,160,4)
    const light=energy(open,dark),blocked=energy(back,off),noise=energy(open,repeat)
    requireValue(log.every(r=>r.rows===1&&r.cell===log[0].cell&&r.first.cells===0),'Different demand or reused receiver')
    return {size,region,mode,log,changes,light,blocked,noise,ratio:light>noise?blocked/light:null,ms:performance.now()-start}
  }finally{
    rig.dispose()
    renderer.dispose()
    for(const gpu of devices)gpu.dispose()
  }
}
