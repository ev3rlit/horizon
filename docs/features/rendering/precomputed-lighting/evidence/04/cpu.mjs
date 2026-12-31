// CPU-only cost attribution. The recording device does not simulate timings, visibility or monitor delivery.
import { Session } from 'node:inspector/promises'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { render } from '@everlight/rendering'
import { colorGrading } from '@everlight/rendering/features'
import * as lighting from '@everlight/rendering/lighting'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [id = 'tower-fhd', backend = 'webgpu'] = process.argv.slice(2)
const device = createRecordingDevice({ compute: backend === 'webgpu' })
const projection = lighting.projector()
const renderer = createRenderer({ device, modules: projection.modules })
const doc = render.define('lighting.progressive.proof',lighting.progressive(),colorGrading({exposure:-3.75,contrast:1.24}))
const play=observations.playback(observations.view(id))
const project=i=>{
  const f=play('cold',i)
  return projection.project(f,doc,scan.rasterBindings(f)).scene
}
const start=performance.now()
const scene=project(0)
const {world}=scene
const prepared=performance.now()
const view=await renderer.view({id:'survey', ...scene,scale:[1,1]})
const ready=performance.now()
const inspector=new Session()
const rows=[], passes={}, counts={}
const profiled=30
for(let i=0;i<330;i++){
  device.clear()
  if(i===profiled){
    inspector.connect()
    await inspector.post('Profiler.enable')
    await inspector.post('Profiler.setSamplingInterval',{interval:240})
    await inspector.post('Profiler.start')
  }
  const t=performance.now()
  const {world,camera,size}=project(i)
  const a=performance.now()
  await view.update({world,camera,size})
  const b=performance.now()
  view.render({time:i/60,delta:1/60})
  const c=performance.now()
  const report=view.inspect()
  projection.controller.observe(report)
  await projection.controller.done()
  if(i>=profiled) {
    rows.push([a-t,b-a,c-b,performance.now()-c,performance.now()-t])
    for(const p of report.passes.filter(p=>p.state==='ran')){
      passes[p.pass]=(passes[p.pass]??0)+(p.cpu??0)
      counts[p.pass]=(counts[p.pass]??0)+1
    }
  }
}
const {profile}=await inspector.post('Profiler.stop')
inspector.disconnect()
const hot={}
for(const n of profile.nodes){
  const f=n.callFrame
  const key=f.url.replace(/^.*\/src\//,'')+'#'+f.functionName+':'+(f.lineNumber+1)
  hot[key]=(hot[key]??0)+n.hitCount
}
const top=(map,n)=>Object.entries(map).sort((a,b)=>b[1]-a[1]).slice(0,n)
const stats=rows[0].map((_,i)=>rows.map(r=>r[i]).sort((a,b)=>a-b)).map(a=>[a[149],a[284]])
console.log(JSON.stringify({id,backend,prepared:prepared-start,ready:ready-prepared,instances:world.instances.length,frozen:Object.isFrozen(world.instances),meshes:world.meshes.length,triangles:world.meshes.reduce((s,m)=>s+m.indices.length/3,0),samples:rows.length,stats,labels:['project','update','render','inspect','total'],cpuPerPass:top(passes,16).map(([k,v])=>[k,v/rows.length]),counts,hot:top(hot,30)},null,2))
view.dispose()
renderer.dispose()
projection.dispose()
device.dispose()
