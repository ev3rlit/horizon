import type { ReceiverVolume } from './receivers'
import { outerLeafRange, budShape } from './buds'
import { meadow } from './planting'
import { wgsl } from '@everlight/rendering'
import type { Land } from './land'
import type { Pose } from './camera'
import { shoots, recordCount } from './canopy'

// Each bud in the original crown gives rise to seven twigs. The mesh and
// its more distant spray share the same tip, lighting and wind field.
export const twigFan = 7
export const bladesPerTwig = 9
export const leavesPerShoot = twigFan * bladesPerTwig
export const shootCapacity = 65536
export const twigSides = 4
export const twigVertices = 3 * twigSides
const stemVertices = (1 + twigFan) * twigVertices
export const tipVertices = stemVertices + leavesPerShoot * 15

export function shootIndices() {
  const indices: number[] = []
  const quad = (a: number, b: number, c: number, d: number) => indices.push(a, b, c, c, b, d)
  for (let i = 0; i <= twigFan; i++) {
    const root = i * twigVertices
    for (let row = 0; row < 2; row++) {
      const at = root + row * twigSides
      for (let j = 0; j < twigSides; j++) {
        const a = at + j,
          b = at + ((j + 1) % twigSides)
        quad(a, b, a + twigSides, b + twigSides)
      }
    }
    // Cap the bud and the heel even when the parent joint is very thin.
    quad(root + 1, root, root + 2, root + 3)
    const tip = root + 2 * twigSides
    quad(tip, tip + 1, tip + 3, tip + 2)
  }
  for (let leaf = 0; leaf < leavesPerShoot; leaf++)
    for (let v = 0; v < 4; v++)
      for (let u = 0; u < 2; u++) {
        const base = stemVertices + 15 * leaf + v * 3 + u
        quad(base, base + 1, base + 3, base + 4)
      }
  return new Uint32Array(indices)
}
export const shootTopology = shootIndices()

// Only upload shoot identities. Cull in the undeformed frame; the shader
// computes the blend at that same anchor, so a moving tip cannot select LOD.
// An extra margin covers survey float16 conversion and bilinear filtering.
export function nearShoots(
  land: Land,
  skeleton: Float32Array | undefined,
  trees: Float32Array,
  pose: Pose,
) {
  return selectShoots(land, skeleton, trees, pose, false).all
}

// The colour draw reads a prefix. The light always consumes the entire
// selection, including foliage behind the camera or outside its frustum.
export function selectShoots(
  land: Land,
  skeleton: Float32Array | undefined,
  trees: Float32Array,
  pose: Pose,
  clip = true,
  receives?: ReceiverVolume,
) {
  if (!skeleton || !trees.length) return { all: new Float32Array(), visible: 0 }
  const picked: number[] = [],
    back: number[] = []
  const sa = Math.sin(pose.yaw),
    ca = Math.cos(pose.yaw),
    cp = Math.cos(pose.pitch),
    sp = Math.sin(pose.pitch)
  const ty = Math.tan(meadow.fov * 0.5),
    tx = (ty * 16) / 9
  const ex = Math.hypot(1, tx),
    ey = Math.hypot(1, ty)
  const eye = land.height(pose.x, pose.z) + pose.height
  const reach = outerLeafRange + 0.19
  for (let i = 0; i < trees.length; i += 4) {
    const x = trees[i],
      z = trees[i + 1],
      height = trees[i + 2],
      type = trees[i + 3]
    const dx = x - pose.x,
      dz = z - pose.z,
      dy = land.height(pose.x + dx, pose.z + dz) - eye
    if (
      dx * dx + dz * dz > (reach + height * 0.85) ** 2 ||
      dy - height * 0.12 > reach ||
      dy + height * 1.1 < -reach
    )
      continue
    const species = Math.floor(type)
    const seed = type - species
    const scale = height * (0.84 + 0.38 * ((seed * 31) % 1))
    const cos = Math.cos(seed * 6.283),
      sin = Math.sin(seed * 6.283)
    const ax = dx * cos + dz * sin,
      az = dz * cos - dx * sin
    const base = (species * recordCount + 384) * 8
    for (let k = 0; k < shoots; k++) {
      const at = base + k * 8
      const y = dy + height * (skeleton[at + 5] - 0.02)
      if (Math.abs(y) > reach) continue
      const u = ax + scale * skeleton[at + 4],
        v = az + scale * skeleton[at + 6]
      if (u * u + v * v + y * y > reach * reach) continue
      // A sphere covers the twig from its low endpoint through each
      // bent petiole. The radius includes a 2.5× gust, tree scale and
      // floating-point survey error. No current wind sample enters culling.
      const a = (skeleton[at] - skeleton[at + 4]) * scale * 0.5
      const b = (skeleton[at + 1] - skeleton[at + 5]) * height * 0.5
      const c = (skeleton[at + 2] - skeleton[at + 6]) * scale * 0.5
      const upper = Math.max(Math.abs(skeleton[at + 1]), Math.abs(skeleton[at + 5])) + 0.122
      const radius =
        Math.sqrt(a * a + b * b + c * c) +
        0.119 * Math.max(height, scale) +
        0.043 * upper * upper * height +
        0.19
      const x0 = (u + a) * cos - (v + c) * sin,
        y0 = y + b,
        z0 = (u + a) * sin + (v + c) * cos
      const along = sa * x0 + ca * z0
      const distance = along * cp + y0 * sp
      const outside =
        clip &&
        (distance < -radius ||
          Math.abs(ca * x0 - sa * z0) > tx * distance + radius * ex ||
          Math.abs(y0 * cp - along * sp) > ty * distance + radius * ey)
      if (outside && receives && !receives(x0, y0, z0, radius)) continue
      const group = outside ? back : picked
      group.push(x, z, height, type, k, 0, 0, 0)
    }
  }
  if (picked.length + back.length > shootCapacity * 8) throw Error('Shoot buffer capacity exceeded')
  const all = new Float32Array(picked.length + back.length)
  all.set(picked)
  all.set(back, picked.length)
  return { all, visible: picked.length / 8 }
}

// The same branch frame is used for each of the fifteen vertices of a
// folded leaf, including vertices emitted again for the shadow map.
export const preparedBuds = 4096
const elbow = wgsl`
// The mesh has a ring at the elbow. Sample the two actual spans here
// so alternating nodes remain attached under both curl and gusts.
fn elbow(a:vec3f,b:vec3f,bend:vec3f,t:f32)->vec3f{
  return mix(a,b,t)+bend*(1.-abs(t*2.-1.));
}
`
const specimenData = wgsl`
  let species=u32(specimen.w);
  let pine=species>=4u;
  let seed=fract(specimen.w);
  let k=u32(bud.x);
  let part=skeleton[species*${recordCount}u+384u+k];
`
const joint = wgsl`
  let start=part.low.xyz;
  let end=part.high.xyz;
  let g=fract(f32(k)*.618034+seed);
  let radius=select(.077,.071,pine)*(.61+.79*fract(g*75.));
  let fan=select((leaf/15u)/${bladesPerTwig}u+1u,index/${twigVertices}u,stem);
  let branch=f32(fan);
  let rank=f32(leaf/15u%${bladesPerTwig}u);
  let phase=fract(g*187.13+branch*.61803);
  let phi=(g+.381966*branch)*6.2831853;
  let axis=vec3f(cos(phi),0.,sin(phi));
  let vertical=vec3f(0.,1.,0.);
  let lift=fract(29.17*phase)*1.25-.47;
  let forward=normalize(axis+vertical*lift);
  let spring=sin(u.eye.w*(1.76+phase)+g*41.+branch*.67)*u.facing.z;
  let crook=(vec3f(fract(g*37.),fract(g*64.67),fract(g*181.))-.5)*(.049*radius);
  let origin=select(elbow(start,end,crook,.55+.44*phase),start,fan==0u);
  let tip=select(origin+radius*(forward*(.285+.19*phase)+vec3f(.021,.013,.0)*spring),end,fan==0u);
  let aim=normalize(tip-origin+vec3f(.0,.000001,.0));
  let side=normalize(cross(aim,vec3f(.002,1.,.0)));
  let up=cross(side,aim);
  let bend=select((side*(phase-.5)+up*(fract(phase*82.)-.56))*.063*radius,crook,fan==0u);
`
const makePose = wgsl`
  ${joint}
    let gene=fract(phase*79.39+rank*.618034);
    let t=(rank+.38+.33*gene)/${bladesPerTwig}.;
    let direction=select(-1.,1.,rank%2.==0.);
    let azimuth=direction*(.65+.91*gene)+.35*spring;
    let lean=fract(gene*239.8)-.5;
    let roll=sin(u.eye.w*(2.3+1.74*gene)+26.82*gene+phase*6.28)*u.facing.z;
    // The axis starts at the same point on the twig for every wind phase.
    let a=normalize(aim*cos(azimuth)+side*sin(azimuth)+up*(lean+.12*roll));
    let perpendicular=normalize(cross(up,a));
    let angle=lean*1.26+.37*roll;
    let across=perpendicular*cos(angle)+cross(a,perpendicular)*sin(angle);
    let len=radius*(.111+.112*gene);
    let width=len*select(.54+.28*phase,.18+.15*phase,pine);

    frame.node=vec4f(elbow(origin,tip,bend,t),len);
    frame.aim=vec4f(a,roll);
    frame.edge=vec4f(across,width);
    frame.curve=vec4f(gene,lean,0.,0.);
`

export const poseLeaves =
  elbow +
  wgsl`
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
  if(lane>=${leavesPerShoot}u){return;}
  let specimen=shootList[group.x].placement;
  let bud=shootList[group.x].bud;
  let leaf=lane*15u;
  let index=${stemVertices}u+leaf;
  let stem=false;
  ${specimenData}
  var frame:LeafPose;
  ${makePose}
  cached[group.x*${leavesPerShoot}u+lane]=frame;
}
`

const loadPose = wgsl`
    if(slot<${preparedBuds}u) {
      frame=cached[slot*${leavesPerShoot}u+leaf/15u];
    } else {
      // The cache is bounded, geometry is not. Excess shoots evaluate
      // exactly the same pose on demand, as in the direct renderer.
      ${makePose}
    }
`

export function closeLeaves(prepared: boolean) {
  return (
    budShape +
    elbow +
    (prepared
      ? ''
      : wgsl`
struct LeafPose {
  node:vec4f,
  aim:vec4f,
  edge:vec4f,
  curve:vec4f,
}
`) +
    wgsl`
struct BudVertex {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) normal:vec3f,
  @location(2) rel:vec3f,
  @location(3) hue:vec3f,
  @location(4) data:vec3f,
  @location(5) axis:vec3f,
}
@vertex
fn vertex(@builtin(vertex_index) index:u32,${prepared ? '@builtin(instance_index) slot:u32,' : ''}@location(0) specimen:vec4f,@location(1) bud:vec4f)->BudVertex {
  let p=specimen.xy;
  let ground=field(p);
  let root=vec3f(p.x,ground.x,p.y)-u.eye.xyz;
  ${specimenData}
  let h=specimen.z;
  let sc=vec2f(cos(seed*6.283),sin(seed*6.283));
  let spread=h*(.84+.38*fract(seed*31.));
  let weight=budWeight(root,part.high.xyz,sc,h,spread);
  if(weight<=0.){return BudVertex(vec4f(-2,-2,-2,1),vec2f(0),vec3f(0),vec3f(0),vec3f(0),vec3f(0),vec3f(0));}
  let stem=index<${stemVertices}u;
  let leaf=max(index,${stemVertices}u)-${stemVertices}u;
  var pos=vec3f(0.);
  var normal=vec3f(0.);
  var tint=vec3f(0.);
  var uv=vec2f(0.);
  var variant=-1.;
  var textureAxis=vec3f(0.);
  if(stem){
    ${joint}
    textureAxis=side;
    let along=f32((index/${twigSides}u)%3u)*.5;
    let theta=f32(index%${twigSides}u)*1.5707963+.79*phase;
    normal=side*cos(theta)+up*sin(theta);
    let width=radius*select(.0031,.0064,fan==0u)*(1.-.79*along);
    pos=elbow(origin,tip,bend,along)+width*normal;
    tint=mix(vec3f(.56,.357,.165),vec3f(.554,.521,.171),.45*along+.5*phase);
    uv=vec2f(phase,along);
  }else{

    var frame:LeafPose;
    ${prepared ? loadPose : '{' + makePose + '}'}
    let len=frame.node.w;
    let a=frame.aim.xyz;
    let across=frame.edge.xyz;
    let width=frame.edge.w;
    let gene=frame.curve.x;
    let lean=frame.curve.y;
    let roll=frame.aim.w;
    let n=cross(a,across);
    textureAxis=across;
    let u0=f32(leaf%3u)*.5;
    let v=f32((leaf%15u)/3u)*.25;
    let shape=select(.39,select(1.02,1.13,v==.5),v>.0&&v<1.);
    let margin=(u0-.5)*width*shape;
    let droop=len*v*v*(lean*.39-.22+.14*roll);
    let twist=margin*(.41*lean+.39*roll)*(v-.33);
    let fold=abs(margin)*(.28+.26*gene);
    pos=frame.node.xyz+a*(len*v)+across*margin+n*(fold+twist+droop);
    normal=normalize(n-across*((u0-.5)*(.55+.51*gene)+.37*lean*v)-a*v*(.78*lean-.44+.28*roll));
    let olive=mix(vec3f(.388,.42,.152),vec3f(.687,.529,.219),smoothstep(.47,.94,gene)*(.37+.61*seed));
    tint=select(olive,vec3f(.298,.332,.159)*(.79+.44*gene),pine)*(.81+.46*fract(gene*51.1));
    uv=vec2f(.5+(u0-.5)*shape,v);
    variant=floor(gene*8.);
  }
  let moved=branchWind(p)*h*pos.y*pos.y;
  let rel=root+vec3f((pos.x*sc.x-pos.z*sc.y)*spread+moved.x,(pos.y-.02)*h,(pos.z*sc.x+pos.x*sc.y)*spread+moved.y);
  let axisN=vec3f(normal.x*sc.x-normal.z*sc.y,normal.y,normal.z*sc.x+normal.x*sc.y);
  let offset=u32(floor(seed*8.+.5))%8u;
  let open=f32((u32(part.high.w)>>(offset*3u))&7u)/7.;
  let light=(.73+.27*ground.y)*part.low.w*(.79+.32*part.high.y);
  let at=vec3f(textureAxis.x*sc.x-textureAxis.z*sc.y,textureAxis.y,textureAxis.z*sc.x+textureAxis.x*sc.y);
  return BudVertex(project(rel),uv,axisN,rel,tint*select(light,.55+.48*light,stem),vec3f(variant,weight,open),at);
}
// Match the same UV island in both light and colour projections. The
// alpha is a measured silhouette on a folded mesh with 15 vertices.
fn leafMipmap(uv:vec2f)->f32 {
  // The long axis is oversampled relative to the blade width. Keep
  // around half a mip more of the cross veins on long, steep leaves.
  let footprint=fwidth(uv)*vec2f(256.,545.);
  return clamp(log2(max(1.,max(footprint.x,footprint.y)))-.39,0.,6.);
}
fn specimenUV(uv:vec2f,id:f32,mip:f32)->vec2f {
  let bounds=vec2f(256.,1024.);
  let tile=vec2f(4.+id%4.,floor(id*.25));
  let pad=.5*exp2(ceil(mip));
  return (tile*bounds+clamp(uv*bounds,vec2f(pad),bounds-pad))/2048.;
}
fn leafColour(uv:vec2f,id:f32,mip:f32)->vec4f{
  return textureSampleLevel(cuticle,veinFilter,specimenUV(uv,id,mip),mip);
}
fn outOfLeaf(uv:vec2f,alpha:f32,mip:f32)->bool{
  // Keep a narrow petiole between the node and the scanned lamina.
  let stalk=uv.y<.173&&abs(uv.x-.5)<.019+.04*(.173-uv.y);
  return !stalk&&(abs(uv.x-.5)>.5||alpha<.45-.17*smoothstep(1.,6.,mip));
}
@fragment
fn fragment(in:BudVertex)->Out {
  let mip=leafMipmap(in.uv);
  if(1.-in.data.y>threshold(in.position.xy)){discard;}
  let bud=round(in.data.x);
  let leaf=bud>=.0;
  let sun=normalize(vec3f(-1.,.39,.225));
  let normal=normalize(in.normal);
  let n=select(normal,-normal,dot(normal,in.rel)>.0);
  let gaps=lightGap(in.rel,.019);
  let direct=.16*in.data.z+.84*gaps;
  let eye=normalize(-in.rel);
  let rim=max(.0,dot(-eye,sun));
  var tone=in.hue;
  var cosine=dot(n,sun);
  var gloss=vec3f(0.);
  if(leaf) {
    let co=leafColour(in.uv,bud,mip);
    if(outOfLeaf(in.uv,co.a,mip)){discard;}
    let paper=co.rgb/max(.27,co.a);
    let groove=textureSampleLevel(veins,veinFilter,specimenUV(in.uv,bud,mip),mip).xyz*2.-1.;
    let tile=vec2f(2.+bud%2.,floor(bud*.5)%2.);
    let pad=.5*exp2(ceil(mip));
    let bounds=vec2f(256.,512.);
    let at=tile*bounds+clamp(in.uv*bounds,vec2f(pad),bounds-pad);
    let m=textureSampleLevel(tissue,veinFilter,at/1024.,mip);
    let yellow=mix(vec3f(1.),vec3f(1.3,.934,.61),m.g);
    // Rotate the relief with the folded lamina. Keep the midrib more
    // opaque than the paper between veins when the sun is behind it.
    let tangent=normalize(in.axis-normal*dot(in.axis,normal));
    let longitudinal=cross(tangent,normal);
    let corrugation=groove*.89+vec3f((m.b-.5)*.33,.11*(m.r-.47),.0);
    let facing=select(-1.,1.,dot(normal,eye)>.0);
    let tissueN=normalize(n+facing*(corrugation.x*tangent-corrugation.y*longitudinal));
    let ridge=1.-smoothstep(.0,.027+exp2(mip)*.0019,abs(in.uv.x-.5));
    let mass=clamp(.5+.36*ridge+.56*(m.r-.42),.27,.95);
    cosine=dot(tissueN,sun);
    let through=.18+.8*max(0.,-cosine)+.61*rim*rim*rim;
    let margin=1.-smoothstep(.43,.985,co.a);
    let mineral=clamp(in.hue*vec3f(2.45,2.52,4.75),vec3f(.57),vec3f(1.54));
    tone=paper*mineral*yellow*(.56+.87*m.r+.36*(m.b-.5));
    tone*=.95+.52*groove.x-.31*groove.y;
    let scatter=through*(.11+.89*direct)*(.38+.84*m.a)*(1.46-1.12*mass+.61*margin);
    tone+=vec3f(1.19,1.12,.41)*scatter;
    tone+=vec3f(.34,.27,.13)*ridge*(.54+.46*direct);
    if(co.a<.31){tone=vec3f(.426,.389,.141);}
    let wet=max(.0,dot(tissueN,normalize(eye+sun)));
    let sheen=pow(1.-abs(dot(eye,tissueN)),3.4)*(.12+.09*min(1.,direct));
    gloss=vec3f(.294,.274,.19)*pow(wet,33.)*direct+vec3f(.53,.62,.67)*sheen;
  }else{
    let node=fract(in.uv.y*9.+.5*in.uv.x+.17*sin(13.*in.uv.y+in.uv.x*9.));
    let edge=abs(node-.5);
    tone*=.967+.137*smoothstep(.34,.48,edge)+.041*sin(in.uv.y*137.+in.uv.x);
    tone+=vec3f(.19,.15,.053)*direct*max(.0,-cosine);
  }
  let sky=vec3f(.565,.652,.797)+vec3f(.142,.175,.164)*n.y;
  let color=tone*(sky+vec3f(1.41,1.236,.93)*direct*max(.0,cosine))+gloss+vec3f(.014,.019,.041);
  return Out(vec4f(aerial(color,in.rel),surfaceId()));
}
`
  )
}
