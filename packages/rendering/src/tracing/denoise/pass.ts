import { render } from '../../render'
import type { Capabilities } from '../../ir/types'
import { linkProgram, type Target } from '../../shader'
import { factors } from './spatial'
import { spatial } from '../policy'

const sources = ['lightD', 'lightI', 'normalZ', 'colorRough', 'identity']
const targets = ['nextD', 'nextI']
const path = (id: string) => 'trace.' + id

// Render documents, including parameters, remain inspectable with the regular
// linker. Only the producer (host upload or previous pass) changes per level.
const images = render.defineFeature({
  id: 'trace.denoise',
  category: 'output',
  description: 'Variance-guided linear direct and indirect light.',
  parameters: spatial.parameters,
  build: ({ iterations }) => {
    const levelName = (id: string, level: number) => path(id + (level ? level : ''))
    return [
      ...sources.map((id) => render.texture(path(id), { format: 'rgba32float' })),
      render.pass.host('trace.begin', {
        operation: 'trace.film',
        writes: sources.map((id) => render.write(path(id))),
      }),
      ...Array.from({ length: iterations }, (_, level) => {
        const output = targets.map((id) => levelName(id, level + 1))
        return [
          ...output.map((id) => render.texture(id, { format: 'rgba32float' })),
          render.pass.image('trace.atrous' + level, {
            effect: true,
            reads: sources.map((id, index) =>
              render.read(level && index < 2 ? levelName(targets[index], level) : path(id), { as: id }),
            ),
            writes: output.map((id, index) => render.write(id, { as: targets[index] })),
            uniforms: { spacing: render.uniform('i32', 1 << level) },
            program: { code: filter },
          }),
        ]
      }).flat(),
    ]
  },
})

/** Inspect the image passes, sampled guides and output dependencies for a spatial filter. */
export function reconstruction(iterations: number) {
  return render.define('trace.reconstruct', images({ iterations }))
}
export function linkFilter(capabilities: Capabilities, target: Target) {
  const plan = render.compile(reconstruction(1), capabilities)
  const pass = plan.passes.find((item) => item.pass.id === 'trace.atrous0')!
  return linkProgram(pass, 0, plan, target)
}

const filter = render.wgsl`
fn coefficient(i: i32) -> f32 {
  return select(select(1.0, 4.0, abs(i)==1), 6.0, i==0);
}
fn weight(a:vec4f,b:vec4f) -> f32 {
  let delta=dot(a.rgb-b.rgb, vec3f(0.2126,0.7152,0.0722));
  return exp(-delta*delta/(1e-12+${factors.luminance}.0*(a.a+b.a)));
}
fn kernel(id:vec3u) -> Out {
  let p=vec2i(id.xy);
  let tag=textureLoad(identity,p,0);
  let d=textureLoad(lightD,p,0);
  let b=textureLoad(lightI,p,0);
  if(tag.x<0.0){return Out(d,b);}
  let limit=vec2i(textureDimensions(lightD));
  let n=textureLoad(normalZ,p,0);
  let a=textureLoad(colorRough,p,0);
  var sumD=vec4f(0.0);
  var sumI=vec4f(0.0);
  var total=vec2f(0.0);
  for(var y=-2;y<=2;y=y+1){
    for(var x=-2;x<=2;x=x+1){
      let q=p+vec2i(x,y)*u.spacing;
      if(any(q<vec2i(0))||any(q>=limit)){continue;}
      if(any(textureLoad(identity,q,0).xy!=tag.xy)){continue;}
      let m=textureLoad(normalZ,q,0);
      let diff=a-textureLoad(colorRough,q,0);
      let z=(n.w-m.w)*${factors.depth}.0/(f32(u.spacing)*max(n.w,0.1));
      let cost=z*z+${factors.normal}.0*max(0.0,1.0-dot(n.xyz,m.xyz))+${factors.albedo}.0*dot(diff.xyz,diff.xyz)+${factors.roughness}.0*diff.w*diff.w;
      let g=coefficient(x)*coefficient(y)*exp(-cost);
      let sd=textureLoad(lightD,q,0);
      let si=textureLoad(lightI,q,0);
      let wd=weight(sd,d)*g;
      let wi=weight(si,b)*g;
      sumD+=sd*vec4f(vec3f(wd),wd*wd);
      sumI+=si*vec4f(vec3f(wi),wi*wi);
      total+=vec2f(wd,wi);
    }
  }
  var outD=d;
  var outI=b;
  if(total.x>0.0){outD=sumD/vec4f(vec3f(total.x),total.x*total.x);}
  if(total.y>0.0){outI=sumI/vec4f(vec3f(total.y),total.y*total.y);}
  return Out(outD,outI);
}
`
