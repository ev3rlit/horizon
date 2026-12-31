import { f32, input, module, read, uniformArray, wgsl } from '../ir/build'

/** Identity is recorded at native resolution. The sparse screen readback
 * drives demand only. A hit in a previous view never authorises a lookup. */
export function surfaceCells(maxErrorM: number) {
  return module('lighting.surfaceCells', {
    description: 'Match current receiver and distribute each bilinear share once across levels.',
    uses: ['frame.position', 'lighting.lookup', 'lighting.cells', 'lighting.support'],
    reads: [
      read('lighting.receiver', { as: 'receiver_token' }),
      read('lighting.receiverNormal', { as: 'receiver_normal' }),
      read('scene.depth', { as: 'receiver_depth', stage: 'opaque' }),
    ],
    uniforms: {
      receiver_error: f32(maxErrorM, 'm'),
      cell_normals: uniformArray('vec4f', 16, input('lighting.normals')),
      cell_tangents: uniformArray('vec4f', 16, input('lighting.tangents')),
      cell_charts: uniformArray('vec4f', 16, input('lighting.charts')),
    },
    code: wgsl`
      struct SurfaceShares {
        rows: vec4i,
        weights: vec4f,
      }
      // Weights refer to the finest partition, even when only a parent is available.
      fn surface_shares(p:vec3f,n:vec3f)->SurfaceShares {
        var shares=SurfaceShares(vec4i(-1),vec4f(0.0));
        if(u.cell_count==0u){return shares;}
        let clip=view.viewProjection*vec4f(p,1.0);
        if(clip.w<=0.0){return shares;}
        let uv=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
        if(any(uv<vec2f(0.0)) || any(uv>=vec2f(1.0))){return shares;}
        let size=vec2f(textureDimensions(receiver_token,0));
        let xy=vec2i(uv*size);
        let identifier=textureLoad(receiver_token,xy,0).x;
        let depth_here=textureLoad(receiver_depth,xy,0);
        if(identifier<=0.0 || depth_here<=0.0){return shares;}
        let point=frame_position((vec2f(xy)+0.5)/size,depth_here);
        let face=normalize(textureLoad(receiver_normal,xy,0).xyz);
        if(distance(point,p)>u.receiver_error || dot(face,n)<=0.0){return shares;}

        var widths=vec4f(1e20);
        var chart_id=-1.0;
        var base=vec2f(0.0);
        var weights=vec4f(0.0);
        for(var i=0u;i<u.cell_count;i++) {
          if(u.cell_rows[i].y!=identifier){continue;}
          let axis=u.cell_normals[i].xyz;
          let delta=cell_offset(i,p);
          let offset_m=u.cell_normals[i].w;
          let step_m=u.cell_center[i].w;
          let chart=u.cell_charts[i];
          let lateral=delta+offset_m*axis;
          if(dot(axis,face)<0.9961947 || dot(lateral,lateral)>2.0*step_m*step_m ||
             abs(dot(delta,axis)+offset_m)>u.receiver_error || chart.w<=0.0){continue;}
          let tangent=u.cell_tangents[i].xyz;
          let bitangent=cross(axis,tangent);
          let plane=p-chart.xyz;
          // Form one partition before consulting even the first distance bin.
          // Distinct plausible charts of the same instance are ambiguous.
          if(chart_id<0.0){
            chart_id=u.cell_rows[i].w;
            let a=vec2f(dot(plane,tangent),dot(plane,bitangent))/chart.w;
            base=floor(a);
            let t=a-base;
            weights=vec4f(1.0-t.x,t.x,1.0-t.x,t.x)*vec4f(1.0-t.y,1.0-t.y,t.y,t.y);
          }else if(chart_id!=u.cell_rows[i].w){
            return SurfaceShares(vec4i(-1),vec4f(0.0));
          }
          let row=i32(u.cell_rows[i].x);
          // 15/16 is strictly below the threshold even at unit visibility.
          if(lighting_support(row,delta,64.0*step_m)<0.95){continue;}
          let anchor_delta=plane-delta;
          let address=round(vec2f(dot(anchor_delta,tangent),dot(anchor_delta,bitangent))/step_m);
          for(var k=0u;k<4u;k++) {
            if(step_m>=widths[k] || weights[k]<=0.0){continue;}
            let corner=base+vec2f(f32(k%2u),f32(k/2u));
            // Nearest ancestor. A tie, including at a negative address, goes down.
            let ratio=step_m/chart.w;
            let ancestor=ceil(corner/ratio-0.5);
            if(any(address!=ancestor)){continue;}
            // The host proved that this exact finest corner belongs to the
            // chart and that the segment to the capture is clear.
            let sector=corner-address*ratio+floor((ratio-1.0)*0.5);
            let bit=u32(sector.x+ratio*sector.y);
            if((u32(u.cell_rows[i].z)&(1u<<bit))==0u){continue;}
            widths[k]=step_m;
            shares.rows[k]=row;
            shares.weights[k]=weights[k];
          }
        }
        return shares;
      }
    `,
  })
}

/** Both the displayed estimate and the surface-only measurement accumulate
 * the same validated rows. Missing corners keep their area. Zero lux is valid. */
export function surfaceIrradianceCode(hitsOnly = false) {
  return wgsl`
    ${hitsOnly ? 'struct HitBlend { value: vec4f, source: vec2f, }' : ''}
    fn ${hitsOnly ? 'hit_irradiance' : 'probe_irradiance'}(p:vec3f,n:vec3f)->${hitsOnly ? 'HitBlend' : 'vec4f'} {
      var shares=surface_shares(p,n);
      var rgb=vec3f(0.0);
      var support=0.0;
      ${hitsOnly ? 'var strongest=vec2f(0.0);' : ''}
      for(var k=0u;k<4u;k++){
        let row=shares.rows[k];
        var w=shares.weights[k];
        if(row<0 || w<=0.0){continue;}
        // Repeated parent rows are sampled once. Their disjoint areas add.
        for(var j=k+1u;j<4u;j++){
          if(shares.rows[j]==row){w+=shares.weights[j];shares.weights[j]=0.0;}
        }
        rgb+=${hitsOnly ? 'hit_cell' : 'cell_irradiance'}(row,n)*w;
        support+=w;
        ${hitsOnly ? 'if(w>strongest.y){strongest=vec2f(f32(row+1),w);}' : ''}
      }
      var estimate=vec4f(0.0);
      if(support>0.0){estimate=vec4f(rgb/support,min(1.0,support));}
      return ${hitsOnly ? 'HitBlend(estimate,strongest)' : 'estimate'};
    }
  `
}

export const surfaceDiffuse = module('lighting.surfaceDiffuse', {
  description: 'Conditional surface irradiance in lux and supported fraction in alpha.',
  fills: 'probe.irradiance',
  uses: ['lighting.surfaceCells'],
  code: surfaceIrradianceCode(),
})
