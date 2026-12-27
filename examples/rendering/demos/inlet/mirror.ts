import { feature, module, read, wgsl } from '@everlight/rendering'

// The opposite shore is hundreds of metres from the eye. At this scale a hard
// thickness rejection oscillates between sky and stone on neighbouring pixels.
// Track the first crossing in metric distance and soften confidence near gaps.
export const basinMirror = feature(
  'inlet.reflections',
  {
    category: 'water',
    description: 'Distance-aware reflection of steep glacial banks.',
  },
  module('inlet.reflectedBank', {
    description: 'March a reflected ray in world distances and fade at screen borders.',
    fills: 'water.mirror',
    uses: ['atmosphere.aerial', 'volume.integrated'],
    reads: [read('scene.depth', { as: 'basin_depth' }), read('water.bed', { as: 'basin_scene' })],
    code: wgsl`
 fn water_mirror(p:vec3f,dir:vec3f,rough:f32)->vec4f {
   let size=vec2f(textureDimensions(basin_depth,0))*scale_basin_depth;
   let a=view.viewProjection*vec4f(p,1.0);
   let b=view.viewProjection*vec4f(dir,0.0);
   if (a.w<=view.near || b.w<=0.0) {return vec4f(0.0);}
   var step=max(0.18,a.w*0.009);
   var before=0.0;
   var at=step;
   for(var i=0;i<34;i++){
     let q=a+b*at;
     let uv=q.xy/q.w*vec2f(0.5,-0.5)+0.5;
     if(any(uv<=vec2f(0.0))||any(uv>=vec2f(1.0))||at>4600.0){break;}
     let d=textureLoad(basin_depth,vec2i(uv*size),0);
     if (d*q.w>view.near*1.002) {
       var lo=before;
       var hi=at;
       for(var j=0;j<6;j++){
         let mid=(lo+hi)*0.5;
         let r=a+b*mid;
         let x=r.xy/r.w*vec2f(0.5,-0.5)+0.5;
         if(textureLoad(basin_depth,vec2i(x*size),0)*r.w>view.near*1.002){hi=mid;}else{lo=mid;}
       }
       let hit=a+b*hi;
       let loc=hit.xy/hit.w*vec2f(0.5,-0.5)+0.5;
       let texel=vec2i(loc*size);
       let dist=view.near/max(1e-9,textureLoad(basin_depth,texel,0));
       let confidence=1.0-smoothstep(0.13,0.62,1.0-dist/hit.w);
       let edge=min(min(loc.x,loc.y),min(1.0-loc.x,1.0-loc.y));
       let facing=1.0-smoothstep(0.29,0.62,rough);
       let w=confidence*smoothstep(0.0,0.065,edge)*facing*0.61;
       let light=textureLoad(basin_scene,texel,0).rgb;
       let air=atmosphere_aerial(loc,dist);
       let fog=volume_integrated(loc,dist);
       return vec4f(((light*air.a+air.rgb)*fog.a+fog.rgb)*w,w);
     }
     before=at;
     step*=1.34;
     at+=step;
   }
   return vec4f(0.0);
 }
 `,
  }),
)
