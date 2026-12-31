// CPU attribution only. Timing does not imply a browser frame, a graphics adapter, or display.
import { Session } from 'node:inspector/promises'
import { createRecordingDevice } from '@everlight/rendering/device'
import { createRenderer } from '@everlight/rendering/host'
import { render } from '@everlight/rendering'
import { colorGrading } from '@everlight/rendering/features'
import * as lighting from '@everlight/rendering/lighting'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import {playback,view} from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const id=process.argv[2]??'basin'
const inspector=new Session()
inspector.connect()
await inspector.post('Profiler.enable')
await inspector.post('Profiler.setSamplingInterval',{interval:350})
await inspector.post('Profiler.start')
const marks={}
let t=performance.now()
const mark=name=>{const n=performance.now();marks[name]=n-t;t=n}
const device=createRecordingDevice({compute:true})
const projection=lighting.projector()
const renderer=createRenderer({device,modules:projection.modules})
const doc=render.define('lighting.direct.proof',lighting.direct(),colorGrading({exposure:-3.75,contrast:1.24}))
mark('policy')
const frame=playback(view(id))('cold',0)
mark('observation')
const bindings=scan.rasterBindings(frame)
mark('bindings')
const {scene}=projection.project(frame,doc,bindings)
mark('project')
const live=await renderer.view({id:'survey',...scene,scale:[1,1]})
mark('view')
live.render({time:0,delta:1/60})
await device.idle()
mark('render')
const {profile}=await inspector.post('Profiler.stop')
inspector.disconnect()
const hot={}
for(const n of profile.nodes){
  const f=n.callFrame
  const key=f.url.replace(/^.*\/src\//,'')+'#'+f.functionName+':'+(f.lineNumber+1)
  hot[key]=(hot[key]??0)+n.hitCount
}
const counts=new Map(scene.world.meshes.map(m=>[m.id,m.indices.length/3]))
const total=scene.world.instances.reduce((s,m)=>s+counts.get(m.mesh),0)
console.log(JSON.stringify({id,marks,instances:scene.world.instances.length,total,meshes:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,8),hot:Object.entries(hot).sort((a,b)=>b[1]-a[1]).slice(0,18)},null,2))
live.dispose()
renderer.dispose()
projection.dispose()
device.dispose()
