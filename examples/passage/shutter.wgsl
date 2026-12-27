// The mounted camera sees a stationary rider and a moving landscape. Project
// the ground at the other end of a short exposure. Reject taps on the bike.
// This depends on the route, not the previous rendered frame or the refresh rate.
fn kernel(id:vec3u)->Out {
  let uv=(vec2f(id.xy)+.5)/view.outputSize;
  let focused=textureSampleLevel(negative,lens,uv,0.0);
  if(focused.a<=.001){return Out(vec4f(focused.rgb,1.0));}
  let here=view.inverseViewProjection*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,1.0,1.0);
  let offset=normalize(here.xyz)+u.travel*(focused.a/2.4);
  let there=view.viewProjection*vec4f(offset,0.0);
  let motion=(there.xy/max(.01,there.w))*vec2f(.5,-.5)+.5-uv;
  let sweep=motion*min(1.0,.042/max(.00001,length(motion)));
  var rgb=focused.rgb;
  var weight=1.0;
  for(var i=0;i<8;i++){
    let a=(f32(i)-3.5)*.125;
    let tap=textureSampleLevel(negative,lens,uv+sweep*a,0.0);
    let w=smoothstep(.55,.94,tap.a/max(.001,focused.a));
    rgb+=tap.rgb*w;
    weight+=w;
  }
  return Out(vec4f(rgb/weight,1.0));
}
