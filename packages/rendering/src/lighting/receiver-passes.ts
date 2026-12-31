import { extent, input, pass, read, texture, u32, uniformArray, wgsl, write } from '../ir/build'
import { listOfSelection } from '../features/common/culling'
import { drawInstances } from '../features/geometry/draw'

// One work item per output word group. The same kernel runs as a fragment
// shader on devices without compute. Never copy the full G-buffer to the CPU.
export function receiverParts() {
  return [
    texture('lighting.receiver', { format: 'r32float' }),
    texture('lighting.receiverNormal', { format: 'rgba16float' }),
    drawInstances('lighting.observeSurface', {
      description: 'Match the visible hardware surface at the accepted sample position.',
      list: listOfSelection('geometry.seen'),
      set: 'opaque',
      depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
      writes: [
        write('lighting.receiver', { as: 'token', clear: [0, 0, 0, 0] }),
        write('lighting.receiverNormal', { as: 'face_normal', clear: [0, 0, 0, 0] }),
      ],
      cut: true,
      fades: true,
      shade: `let n = normalize(cross(dpdx(in.place),dpdy(in.place)));
        let oriented = select(n,-n,dot(n,in.place)>0.0);
        return Out(vec4f(f32(in.instance+1u)),vec4f(oriented,0.0));`,
    }),
    texture('lighting.receiverData', { format: 'rgba32uint', size: extent.fixed(64, 64) }),
    pass.image('lighting.collectReceivers', {
      when: input('lighting.collect'),
      reads: [
        read('scene.depth', { as: 'visible_depth', stage: 'opaque' }),
        read('lighting.receiver', { as: 'tokens' }),
        read('lighting.receiverNormal', { as: 'normals' }),
      ],
      writes: [write('lighting.receiverData', { as: 'records' })],
      uniforms: {
        receiver_phase: u32(input('lighting.phase')),
        receiver_cursor: uniformArray('vec4f', 64, input('lighting.cursor')),
      },
      program: {
        uses: ['frame.position'],
        code: wgsl`
          fn kernel(id:vec3u)->Out {
            let size=textureDimensions(visible_depth,0);
            let cols=(size.x+15u)/16u;
            let count=cols*((size.y+15u)/16u);
            let bucket=id.y*4u+id.x/16u;
            if(bucket>=count){return Out(vec4u(0u));}
            // The host rotates a local offset within each stripe. Only
            // this addressing changes, not the native mask or depth test.
            let stripe=((u.receiver_phase+bucket)%count)%256u;
            let first_tile=stripe*(count/256u)+min(stripe,count%256u);
            let visit=u32(u.receiver_cursor[bucket/4u][bucket%4u]);
            let tile=first_tile+(visit>>8u);
            let base=vec2u(tile%cols,tile/cols)*16u;
            let group=(id.x/4u)%4u;
            let lane=id.x%4u;
            var ids=vec4u(0u);
            var low=vec4f(0.0);
            var high=vec4f(0.0);
            var directions:array<vec3f,4>;
            var p=vec3f(0.0);
            var bits=vec4u(0u);
            var area=0u;
            var first=0u;
            var overflow=0u;
            var deferred=0u;
            let cursor=visit&255u;
            for(var local=cursor;local<256u;local++){
              let xy=base+vec2u(local%16u,local/16u);
              if(any(xy>=size)){continue;}
              let at=vec2i(xy);
              let token=u32(textureLoad(tokens,at,0).x);
              let d=textureLoad(visible_depth,at,0);
              if(token==0u || d<=0.0){continue;}
              let normal=normalize(textureLoad(normals,at,0).xyz);
              let pos=frame_position((vec2f(xy)+0.5)/vec2f(size),d);
              let dist=length(pos);
              var assigned=false;
              for(var i=0u;i<=group;i++){
                if(ids[i]==0u){
                  ids[i]=token;
                  low[i]=dist;
                  high[i]=dist;
                  directions[i]=normal;
                  if(i==group){p=pos;first=local;}
                }
                if(ids[i]!=token || max(dist,high[i])-min(dist,low[i])>0.04 ||
                  dot(directions[i],normal)<0.99904822){continue;}
                low[i]=min(low[i],dist);
                high[i]=max(high[i],dist);
                if(i==group){
                  area++;
                  if(local/128u==lane){bits[(local/32u)%4u]|=1u<<(local%32u);}
                }
                assigned=true;
                break;
              }
              // The last group has evaluated all four memberships.
              // Resume at the first omitted pixel on the tile's next turn.
              if(group==3u && !assigned){
                if(overflow==0u){overflow=local;}
                deferred++;
              }
            }
            if(lane<2u){return Out(bits);}
            if(lane==2u){return Out(vec4u(bitcast<vec3u>(p),ids[group]));}
            let n=directions[group];
            return Out(vec4u(pack2x16snorm(n.xy),bitcast<u32>(n.z),tile|(deferred<<24u),area*256u+first+(overflow<<17u)));
          }
        `,
      },
    }),
    pass.readback('lighting.readReceivers', {
      when: input('lighting.collect'),
      from: 'lighting.receiverData',
      to: 'lighting.receiverData',
    }),
  ]
}
