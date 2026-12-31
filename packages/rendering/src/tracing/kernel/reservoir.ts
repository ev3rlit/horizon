import { issue, maxHistoryCandidates } from '../reservoir'

// Per-view ping-pong. The upper 24 bits of the population contain the
// connection row for GI. Rows are absolute addresses within the packed scene.
// The owner clears input on a cut, source/light/policy edit, or view mismatch.
export const reservoir = `
struct Reservoir {
  address:u32, proposal:f32, density:f32, sum:f32,
  population:u32, owner:u32, depth:f32, normal:u32,
}
struct Receiver { owner:u32, depth:f32, normal:u32, expected:f32, offset:i32 }
struct PreviousCamera {eye:vec4f, right:vec4f, up:vec4f, forward:vec4f}
@group(0) @binding(8) var<uniform> previousCamera:PreviousCamera;
struct Candidate { value:vec3f, proposal:f32, address:u32, connection:u32 }
@group(0) @binding(5) var<storage,read> previous:array<Reservoir>;
@group(0) @binding(6) var<storage,read_write> current:array<Reservoir>;
var<private> receiver:Receiver;
fn finiteScalar(x:f32)->bool { return (bitcast<u32>(x)&0x7f800000u)!=0x7f800000u; }
fn positive(x:f32)->bool { return x>0.0 && finiteScalar(x); }
fn validRGB(rgb:vec3f)->bool {
  return all(rgb>=vec3f(0.0)) && all((bitcast<vec3u>(rgb)&vec3u(0x7f800000u))!=vec3u(0x7f800000u));
}
fn issue(label:u32,reason:u32,fatal:bool){
  if(fatal){tally(12u);}
  tally(select(13u,14u,label==8u));
  mark(reason);
}
fn ownerOf(h:At,m:Coat,hit:Hit,dir:vec3f,pixel:vec2u)->Receiver {
  let emission=bitcast<vec3u>(m.emission);
  var owner=fmix(fmix(u32(h.row))^u32(hit.face));
  owner=fmix(fmix(fmix(owner^emission.x)^emission.y)^emission.z);
  var result=Receiver(owner,hit.t,pack4x8snorm(vec4f(oriented(h,dir),0.0)),0.0,0);
  let c=previousCamera;
  if(c.right.w<0.0){return result;}
  if(c.right.w==0.0){result.expected=hit.t;return result;}
  let delta=h.position-c.eye.xyz;
  let z=dot(delta,c.forward.xyz);
  let ortho=c.up.w>0.0;
  if(z<=c.eye.w || (ortho && z>c.forward.w)){return result;}
  let size=sceneAt(1).xy;
  let k=c.right.w/select(z,1.0,ortho);
  let samplePosition=0.5*size+vec2f(dot(delta,c.right.xyz),-dot(delta,c.up.xyz))*k;
  if(any(samplePosition<vec2f(0.0)) || any(samplePosition>=size)){return result;}
  let translation=vec2i(floor(samplePosition))-vec2i(pixel);
  result.offset=translation.x+translation.y*i32(size.x);
  result.expected=select(length(delta),z,ortho);
  return result;
}
fn previousAt(slot:u32)->Reservoir {
  if(receiver.expected<=0.0){return Reservoir();}
  return previous[u32(i32(slot)+receiver.offset)];
}
fn validReceiver(old:Reservoir)->bool {
  let normals=dot(unpack4x8snorm(receiver.normal).xyz,unpack4x8snorm(old.normal).xyz);
  return old.owner==receiver.owner && receiver.expected>0.0 && normals>=0.95 &&
    abs(receiver.expected-old.depth)<=max(0.001,receiver.expected*0.01);
}
fn matching(old:Reservoir,label:u32)->bool {
  let count=old.population&255u;
  if(count==0u){return false;}
  tally(label+1u);
  return count<=8u && validReceiver(old) && positive(old.sum) && positive(old.proposal) && positive(old.density);
}
// A valid contribution can have an unrepresentable auxiliary area density
// at a grazing connection. Return the original MIS estimate in that case,
// but never submit that sample for resampling or future replay.
fn importance(c:Candidate,label:u32)->f32 {
  if(!validRGB(c.value)){issue(label,${issue.radiance}u,true);return -1.0;}
  if(!finiteScalar(c.proposal) || c.proposal<0.0){issue(label,${issue.proposal}u,true);return -1.0;}
  let y=dot(c.value,vec3f(0.2126,0.7152,0.0722));
  if(y==0.0 && all(c.value==vec3f(0.0))){return 0.0;}
  if(!positive(y)){issue(label,${issue.luminance}u,!finiteScalar(y));return -1.0;}
  if(c.proposal==0.0){issue(label,${issue.zeroPdf}u,label==4u);return -1.0;}
  if((bitcast<u32>(c.proposal)&0x7f800000u)==0u){issue(label,${issue.subnormalPdf}u,false);return -1.0;}
  let targetDensity=y*c.proposal;
  if((bitcast<u32>(targetDensity)&0x7f800000u)==0u){issue(label,${issue.lowDensity}u,false);return -1.0;}
  if(!finiteScalar(targetDensity)){issue(label,${issue.highDensity}u,false);return -1.0;}
  return y;
}
fn combine(slot:u32,label:u32,fresh:Candidate,other:Candidate,u:f32)->vec3f {
  tally(label);
  let old=previousAt(slot);
  let base=importance(fresh,label);
  if(base<0.0){
    current[slot]=Reservoir();
    return select(vec3f(0.0),fresh.value,validRGB(fresh.value));
  }
  var sum=base;
  var count=1u;
  var chosen=fresh;
  var y=base;
  let fromHistory=importance(other,label);
  if(fromHistory>0.0 && other.connection==(old.population>>8u)){
    let oldCount=old.population&255u;
    let retained=min(${maxHistoryCandidates}u,oldCount);
    // target_now = Y_now*q_now, J = q_old/q_now. Cancel q_now
    // before arithmetic so two finite PDFs cannot overflow their ratio.
    let fraction=f32(retained)/f32(oldCount);
    let oldY=old.density/old.proposal;
    var shifted=fromHistory*(old.sum/oldY)*fraction;
    if(!positive(shifted)){
      // A rare dim proposal may still have a representable final weight.
      let exponent=log2(fromHistory)+log2(old.sum)+log2(old.proposal)-log2(old.density)+log2(fraction);
      if(exponent>= -126.0 && exponent<128.0){shifted=exp2(exponent);}
    }
    if(positive(shifted) && positive(shifted+sum)){
      tally(label+2u);
      count+=retained;
      sum+=shifted;
      if(u*sum<shifted){chosen=other; y=fromHistory; tally(label+3u);}
    }else{issue(label,${issue.shifted}u,true);}
  }
  // A fully dark, valid population still belongs in the denominator.
  // Omitting it would selectively reuse lit proposals on subsequent frames.
  if(old.sum==0.0 && old.density==0.0 && old.population>0u && old.population<=8u && validReceiver(old)){
    tally(label+2u);
    count+=min(${maxHistoryCandidates}u,old.population);
  }
  if(!positive(sum) || !positive(y)){
    current[slot]=Reservoir(0u,0.0,0.0,0.0,count,receiver.owner,receiver.depth,receiver.normal);
    return vec3f(0.0);
  }
  current[slot]=Reservoir(chosen.address,chosen.proposal,chosen.proposal*y,sum,
    count|(chosen.connection<<8u),receiver.owner,receiver.depth,receiver.normal);
  if(count==1u){return fresh.value;}
  let answer=(chosen.value/y)*(sum/f32(count));
  if(!validRGB(answer)){issue(label,${issue.normalization}u,true);current[slot]=Reservoir();return fresh.value;}
  return answer;
}
`
