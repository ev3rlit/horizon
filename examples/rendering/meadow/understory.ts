import { wgsl } from '@everlight/rendering'

// A shaded root that did not produce a flower can support an understory
// plant. Five shoots, each with two stem segments and eight independent
// leaves, reuse the fifty quads of the wildflower stage.
export const understory = wgsl`
  if(vitality>wet*.78+.006){
    let shelter=smoothstep(.095,.76,data.w);
    if(shelter<=.0){return absent();}
    let grove=noise(p*.84+vec2f(71.,37.));
    let young=fract(rand.x*21.157);
    if(young>.51*shelter*smoothstep(.22,.71,grove)){return absent();}
    let shoot=floor(f32(j)*.1);
    let rank=f32(j%10u);
    let stem=rank<2.;
    let k=max(.0,rank-2.);
    let gene=fract(13.179*variation+shoot*.618034);
    let angle=seed+shoot*2.39996+.83*gene;
    let az=vec2f(cos(angle),sin(angle));
    let size=scale*(.54+.65*variation)*(.65+.47*gene);
    let lift=size*(.43+.86*grove);
    let bend=az*(.11+.39*gene)*size+sway*lift*.43;
    let s=select(.23+.107*k,(rank+v0)*.5,stem);
    // Place every leaf on the piecewise-linear branch, including in wind.
    let arc=max(.0,s-.5);
    let tip=root+vec3f(bend.x*(s*.58+.84*arc),lift*s-.021,bend.y*(s*.58+.84*arc));
    let mint=mix(vec3f(.217,.306,.112),vec3f(.492,.517,.169),saturate(.65*dry+.49*rand.x));
    if(stem){
      let wide=u.facing.xy*w*(.006-.004*s)*size*reach;
      let rel=tip+vec3f(wide.x,.0,wide.y);
      let twig=vec3f(.31,.21,.095)*(.63+.65*s);
      return Cutting(project(rel),vec2f(u0,v0),vec4f(twig*ambient,0.),rel);
    }
    let form=fract(rand.y*13.731+rank*.381966);
    let phi=angle+rank*2.399963+.32*form;
    let dir=vec2f(cos(phi),sin(phi));
    let span=(.092+.156*form)*size*(1.28-.52*s);
    let flutter=sin(2.61*u.eye.w+17.*form+angle)*.09*u.facing.z;
    let across=vec2f(-dir.y,dir.x);
    let edge=dir*v0+across*(.38+.18*gene)*w*reach;
    let tilt=v0*(.12+.63*gene-.42*form+flutter)+w*(.41*gene-.17);
    let rel=tip+vec3f(edge.x,tilt,edge.y)*span;
    let tone=mint*(.54+.38*s+.37*v0)*(.74+.42*gene+.27*dir.x-.25*w);
    return Cutting(project(rel),vec2f(u0,v0),vec4f(ambient*tone,4.+form),rel);
  }
`
