// Diagnostic reduction only. Every source pixel is read once, including the last irregular 8x8 group.
// Output is a bit set and counts, never a displayed image or an input to lighting.
import { feature, extent, lifetime, pass, texture, read, write } from '../../../../../../packages/rendering/src/index.ts'
export function checkPixels(hybrid) {
  const output='inspection.tiles'
  return feature('inspection.flags',{description:'Count visible, supported and invalid pixels after lighting.',category:'lighting'},
    texture(output,{format:'rgba32uint',size:extent.render(1,8),lifetime:lifetime.frame()}),
    pass.image(output,{
      effect:true,
      reads:[
        read('lighting.layerEmission',{as:'evidence_e'}),
        read('lighting.layerTotal',{as:'evidence_t'}),
        ...(hybrid?[read('lighting.layerIndirect',{as:'evidence_i'}),read('lighting.layerSource',{as:'evidence_s'})]:[])
      ],
      writes:[write(output,{as:'mask_counts'})],
      program:{uses:hybrid?['lighting.cells']:[],code:`
        fn kernel(id: vec3u) -> Out {
          let extent_px=textureDimensions(evidence_e,0);
          var mask=vec2u(0u);
          var votes=0u;
          var fingerprint=2166136261u;
          var available=0u;
          ${hybrid?`
          for(var j=0u;j<u.cell_count;j++){
            available=available | (1u << u32(u.cell_rows[j].x));
          }
          `:''}
          for(var n=0u;n<64u;n++){
            let at=id.xy*8u+vec2u(n%8u,n/8u);
            if(any(at>=extent_px)){continue;}
            let coord=vec2i(at);
            let e=textureLoad(evidence_e,coord,0);
            let t=textureLoad(evidence_t,coord,0);
            let active_pixel=t.a==1.0;
            if(active_pixel){
              if(n<32u){mask.x=mask.x|(1u<<n);}
              else{mask.y=mask.y|(1u<<(n-32u));}
              fingerprint=(fingerprint ^ bitcast<u32>(e.x))*16777619u;
              fingerprint=(fingerprint ^ bitcast<u32>(e.y))*16777619u;
              fingerprint=(fingerprint ^ bitcast<u32>(e.z))*16777619u;
              votes+=1u;
            }
            var invalid=e.a!=t.a||(!active_pixel&&t.a!=0.0)||!all(t.rgb>=vec3f(0.0))||!all(t.rgb<=vec3f(65504.0));
            ${hybrid?`
            let support=textureLoad(evidence_i,coord,0).a;
            let source=textureLoad(evidence_s,coord,0).x;
            if(support>0.0){
              votes+=128u;
              let row_bit=1u<<u32(clamp(source-1.0,0.0,31.0));
              invalid=invalid||!active_pixel||source<1.0||source>32.0||(available&row_bit)==0u;
            }
            if(support>=0.8){votes+=16384u;}
            invalid=invalid||!(support>=0.0&&support<=1.0);
            `:''}
            if(invalid){votes+=2097152u;}
          }
          return Out(vec4u(mask,votes,fingerprint));
        }
      `}
    }))
}
