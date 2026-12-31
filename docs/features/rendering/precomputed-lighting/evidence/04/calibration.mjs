// Replace only the inputs to the production projection. Draw the normal native frame too.
// One source has constant RGB, six are unit impulses at the centres of the cube faces.
import {feature,module,extent,lifetime,input,u32,pass,texture,write} from '../../../../../../packages/rendering/src/index.ts'
import {projection,projectionLookup} from '../../../../../../packages/rendering/src/lighting/projection.ts'
import {lit,sphereCamera,sphereWorld} from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import {createRenderer,sceneHost} from '@everlight/rendering/host'
import {createWebGPUDevice} from '@everlight/rendering/webgpu'
import {createWebGL2Device} from '@everlight/rendering/webgl2'
const size=[1920,1080]
const axes=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]
const uniform=[.25,2,64]
// The middle four texels straddle the exact axis. Integrate their spherical rectangle
// analytically, independent of the midpoint quadrature in the implementation.
const unit=1/(4*Math.atan2(1/64,Math.sqrt(1+2/64)))
const probe=feature('test.basis',{category:'lighting',description:'Measure angular quadrature.'},
  texture('lighting.faces',{format:'rgba16float',shape:'2d-array',size:extent.fixed(16,16,6),lifetime:lifetime.persistent('world')}),
  ...axes.map((_,layer)=>pass.raster('test.face'+layer,{
    writes:[write('lighting.faces',{as:'incident',layer})],
    uniforms:{mode_id:u32(input('test.mode'))},
    program:`@fragment fn fragment(in: Screen) -> Out {
      let p=abs(in.position.xy-8.0);
      let bright=u.mode_id==${layer+1}u && max(p.x,p.y)<1.0;
      return Out(vec4f(vec3f(select(0.0,${unit},bright)), select(0.5,1.0,u.mode_id==0u)));
    }`
  })),
  module('test.constant',{description:'Constant sky.',fills:'sky.radiance',
    code:`fn sky_radiance(d:vec3f,r:f32)->vec3f {return vec3f(0.25,2.0,64.0);}`}),
  pass.raster('test.atlas',{when:input('test.clear'),
    writes:[write('lighting.atlas',{as:'initial',mode:'modify',stage:'published'})],
    program:'@fragment fn fragment(in: Screen) -> Out {return Out(vec4f(0.0));}\n'}),
  projectionLookup,
  texture('test.responses',{format:'rgba32float',size:extent.fixed(6,1)}),
  pass.image('test.read',{effect:true,writes:[write('test.responses',{as:'responses'})],
    program:{uses:['lighting.lookup'],code:`
      fn kernel(id:vec3u) -> Out {
        let axis=id.x/2u;
        let n=vec3f(select(0.0,1.0,axis==0u),select(0.0,1.0,axis==1u),select(0.0,1.0,axis==2u))*select(-1.0,1.0,id.x%2u==0u);
        return Out(vec4f(cell_irradiance(0,n),1.0));
      }
    `}
  })
)
export async function measureBasis(device,record=false){
  const mode={id:0}
  const controls={id:'test.lighting',inputs:{
    'test.mode':()=>mode.id,'test.clear':()=>0,
    'lighting.index':()=>0,'lighting.row':()=>[0,0,105,1],'lighting.project':()=>1
  }}
  const engine=createRenderer({device,modules:[sceneHost(),controls]})
  const document=lit('basis',projection(),probe)
  const results=[]
  try{
    const view=await engine.view({id:'quadrature',camera:sphereCamera,document,world:sphereWorld(),size,scale:[1,1]})
    for(mode.id=0;mode.id<=6;mode.id++){
      // A published row is consumed on the next submission. Never sample the write attachment.
      for(let frame=0;frame<2;frame++)view.render({time:0,delta:1/60})
      const report=view.inspect()
      if(report.renderSize.some((v,i)=>v!==size[i]))throw Error('Unexpected grid')
      for(const id of ['lighting.partial','lighting.reduce','lighting.publish','test.read'])
        if(!report.passes.some(p=>p.pass===id&&p.state==='ran'))throw Error('Missing '+id)
      if(record)continue
      const raw=(await view.capture('test.responses')).data
      const values=axes.map((_,i)=>Array.from(raw.slice(4*i,4*i+3)))
      const errors=values.map((v,i)=>v.map((value,k)=>{
        if(!mode.id)return Math.abs(value/(uniform[k]*Math.PI)-1)
        const expected=mode.id===i+1?1.0625:((mode.id-1)^1)===i?.0625:.09375
        return Math.abs(value-expected)
      }))
      results.push({source:mode.id?axes[mode.id-1]:'uniform',values,errors,max:Math.max(...errors.flat())})
    }
    return {size,axes,uniform,unit,results}
  }finally{engine.dispose();device.dispose()}
}
if(typeof window!=='undefined')window.basis=async api=>{
  const canvas=document.createElement('canvas')
  canvas.width=size[0];canvas.height=size[1]
  const device=await (api==='webgpu'?createWebGPUDevice:createWebGL2Device)({canvas})
  if(device.capabilities.backend!==api)throw Error('Backend substitution')
  return measureBasis(device)
}
