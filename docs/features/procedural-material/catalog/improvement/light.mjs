// CPU development rig, independent of the graph compiler. Same orthographic object, lighting,
// tangent basis and display response on both sides. The studio is synthetic, not the holdout HDRI.
const sat=x=>Math.max(0,Math.min(1,x))
const lights=[
  [[-.42,.56,.8,1.35,1.35,1.35],[.65,-.12,.7,1.22,1.22,1.22],[0,0,1,.49,.49,.49]],
  [[-.72,.52,.31,4.7,4.7,4.7]],
  [[-.78,.54,.46,3.9,3.35,2.9],[.75,.2,.47,1.25,1.46,2.05],[.1,-.83,.34,.5,.42,.33],[.3,.92,-.2,2.5,2.68,3.15]],
].map(group=>group.map(([x,y,z,...power])=>{
  const n=Math.hypot(x,y,z)
  x/=n;y/=n;z/=n
  const h=Math.hypot(x,y,z+1)
  return {x,y,z,hx:x/h,hy:y/h,hz:(1+z)/h,f:(1-(1+z)/h)**5,power}
}))
export function captures(set,shape='plane',coverage){
  const {normal,color,roughness,metallic,width,height}=set
  if(!normal||!metallic)return
  const n=width*height
  const data=lights.map(()=>new Float32Array(3*n))
  const mask=new Uint8Array(n)
  for(let i=0;i<n;i++){
    let index=i, nx,ny,nz
    if(shape==='sphere'){
      const x=((i%width+.5)/width-.5)*2.08,y=(.5-(Math.floor(i/width)+.5)/height)*2.08
      if(x*x+y*y>=1)continue
      const z=Math.sqrt(1-x*x-y*y),r=Math.hypot(x,z)
      const u=.5+Math.atan2(x,z)/Math.PI,v=.5-Math.asin(y)/Math.PI
      index=Math.floor(u*width)+width*Math.floor(v*height)
      const a=normal[3*index],b=normal[3*index+1],c=normal[3*index+2]
      nx=a*z/r-b*x*y/r+c*x; ny=b*r+c*y; nz=-a*x/r-b*z*y/r+c*z
    }else{nx=normal[3*i];ny=normal[3*i+1];nz=normal[3*i+2]}
    mask[i]=1
    if(nz<=0)continue
    const a=Math.max(.001,roughness[index]**2),a2=a*a,m=metallic[index]
    const opacity=coverage?.[index]??1
    const gv=Math.sqrt(nz*nz*(1-a2)+a2)
    for(let p=0;p<3;p++){
      const target=data[p]
      for(const light of lights[p]){
        const nl=nx*light.x+ny*light.y+nz*light.z
        if(nl<=0)continue
        const nh=sat(nx*light.hx+ny*light.hy+nz*light.hz)
        const k=a/(1+(a2-1)*nh*nh)
        const visibility=.5/Math.max(1e-6,nl*gv+nz*Math.sqrt(nl*nl*(1-a2)+a2))
        for(let c=0;c<3;c++){
          const albedo=color[3*index+c],f0=.04*(1-m)+m*albedo,f=f0+(1-f0)*light.f
          const radiance=nl*light.power[c]*((1-f)*(1-m)*albedo+f*k*k*visibility)/Math.PI
          target[3*i+c]+=radiance
        }
      }
      for(let c=0;c<3;c++){
        const j=3*i+c
        target[j]=opacity*target[j]/(1+target[j])
      }
    }
  }
  return {width,height,mask,diffuse:data[0],directional:data[1],hdri:data[2]}
}

// Directional half width across an 80° strip. Reuse 32² evenly spaced samples per exposure.
export function lobe(set){
  const {normal,roughness,metallic,color}=set
  if(!normal||!metallic)return null
  const samples=[]
  for(let i=0;i<roughness.length;i+=Math.max(1,Math.floor(roughness.length/1024)+1)){
    const a2=Math.max(1e-6,roughness[i]**4)
    const f0=.04*(1-metallic[i])+metallic[i]*(.2126*color[3*i]+.7152*color[3*i+1]+.0722*color[3*i+2])
    const x=normal[3*i],z=normal[3*i+2]
    if(z>0)samples.push({a2,f0,x,z,v:Math.sqrt(z*z*(1-a2)+a2)})
  }
  const strip=[]
  for(let deg=-80;deg<=80;deg+=2){
    const rad=deg*Math.PI/180, x=Math.sin(rad),z=Math.cos(rad)
    const hx=Math.sin(rad/2),hz=Math.cos(rad/2),f=(1-hz)**5
    let total=0
    for(const s of samples){
      const n=s.x*x+s.z*z
      if(n<=0)continue
      const h=sat(s.x*hx+s.z*hz)
      const v=n*s.v+s.z*Math.sqrt(n*n*(1-s.a2)+s.a2)
      total+=n*(s.f0+(1-s.f0)*f)*s.a2/(Math.PI*2*v*(1+(s.a2-1)*h*h)**2)
    }
    strip.push(total/samples.length)
  }
  const peak= Math.max(...strip),p=strip.indexOf(peak)
  if(!(peak>0))return null
  let lo=p,hi=p
  while(lo>0&&strip[lo]>peak/2)lo--
  while(hi<strip.length-1&&strip[hi]>peak/2)hi++
  return {peakDeg:2*p-80,widthDeg:strip[lo]<=peak/2&&strip[hi]<=peak/2?2*(hi-lo):null}
}
