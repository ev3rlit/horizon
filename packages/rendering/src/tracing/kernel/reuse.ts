import type { VisibilityOptions } from '../reservoir'
import { primaryLookup } from './primary'
import { reservoir } from './reservoir'

// Transport is shared with the offline and GL kernels. These optional WGSL
// fragments specialize visibility and candidate selection only.
export function reuse({ hybrid, reuseDirect: di, reuseIndirect: gi, measureRays }: VisibilityOptions) {
  const enabled = measureRays || hybrid || di || gi
  const channels = Number(!!di) + Number(!!gi)
  const configuration = enabled
    ? `
${
  measureRays
    ? `@group(0) @binding(7) var<storage,read_write> counters:array<atomic<u32>>;
var<workgroup> groupCount:array<atomic<u32>,16>;
fn tally(index:u32){atomicAdd(&groupCount[index],1u);}
fn mark(reason:u32){atomicOr(&groupCount[15],reason);}`
    : 'fn tally(index:u32){if(index==12u){fault=1.0;}} fn mark(reason:u32){}'
}
${hybrid ? primaryLookup : ''}
${channels ? reservoir : ''}
${
  gi
    ? `
var<private> firstHit:Hit;
var<private> connection:u32;
var<private> areaPdf:f32;`
    : ''
}
`
    : ''
  const ordinary = 'nearest(ray,depth==0u,false,selectAddress(address,primaryAddress,depth),depth,false)'
  const hit = enabled
    ? `
    var hit:Hit;
    if(depth==0u){
      ${gi ? 'if(replay){hit=firstHit;}else{' : ''}
      tally(${hybrid ? '3u' : '0u'});
      hit=${hybrid ? 'primaryAt(pixel,ray)' : ordinary};
      ${gi ? 'firstHit=hit;}' : ''}
    }else{
      tally(2u);
      hit=${ordinary};
    }`
    : 'var hit:Hit=' + ordinary + ';'
  const receiver = channels
    ? `
      if(depth==0u){receiver=ownerOf(h,m,hit,ray.dir,pixel);}
      ${
        gi
          ? `if(depth==1u){
        connection=u32(hit.row)+1u;
        areaPdf=prev*abs(dot(h.geometric,ray.dir))/sq(hit.t);
      }`
          : ''
      }`
    : ''
  // DI replaces only the light-sampled branch at the first surface. The BSDF
  // strategy's emitter, panel and sky hits keep their original MIS weights.
  const direct = di
    ? `
        let slot=pixel.x+pixel.y*u32(sceneAt(1).x);
        let old=previousAt(slot);
        var other:Candidate;
        if(matching(old,4u)){
          let priorKey=fmix(fmix(old.address));
          let priorGlossy= !diffuse && uniformAt(priorKey,8u)<0.5*(1.0+m.metal);
          let priorSpread=spreadAt(priorGlossy,m.rough,ray.spread);
          let value=illuminate(h.position,g,n,m,ray.dir,width,priorSpread,bias,beta,old.address,priorKey,depth);
          other=Candidate(value.xyz,value.w,old.address,0u);
        }
        layers.d+=combine(slot,4u,Candidate(lit.xyz,lit.w,address,0u),other,uniformAt(key,14u));
  `
    : 'layers.d+=lit.xyz;'
  const prepare = channels
    ? `
  let ordinal=pixel.x+pixel.y*u32(size.x);
  current[ordinal]=Reservoir();
  ${di && gi ? 'current[ordinal+u32(size.x*size.y)]=Reservoir();' : ''}
  `
    : ''
  // Reconnect by replaying the old BSDF decisions in primary sample space.
  // The current ray must reach the same secondary instance. Evaluate the
  // whole suffix at this connection, including every visibility query.
  const indirect = gi
    ? `
    if(receiver.depth>0.0 && batch.z>1u){
      let slot=ordinal${di ? '+u32(size.x*size.y)' : ''};
      let fresh=Candidate(layers.i,areaPdf,address,connection);
      let old=previousAt(slot);
      var other:Candidate;
      if(matching(old,8u)){
        connection=0u;
        areaPdf=0.0;
        let prior=path(pixel,old.address,primaryAddress,batch.z,true);
        other=Candidate(prior.i,areaPdf,old.address,connection);
      }
      layers.i=combine(slot,8u,fresh,other,uniformAt(address,15u));
    }
  `
    : ''
  return {
    configuration,
    hit,
    receiver,
    direct,
    prepare,
    indirect,
    shadow: enabled ? 'tally(1u);' : '',
    signature: gi ? ',replay:bool' : '',
    fresh: gi ? ',false' : '',
    illuminate: gi ? 'if(!replay || depth>0u)' : '',
    guard: enabled ? 'if(batch.y!=1u || batch.x!=0u){fault=1.0;}' : '',
  }
}
