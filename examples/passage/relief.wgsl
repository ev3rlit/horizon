// Exponential texel spacing keeps the shore detailed without clipping distant peaks.
fn kernel(id:vec3u) -> Out {
  let uv=(vec2f(id.xy)+.5)/1024.0-1.0;
  let p=sign(uv)*28.0*(exp(abs(uv)*5.6)-1.0);
  let d=length(p);
  let n=fractal(p*.026);
  let t=p.y;
  let river=p.x+19.0*sin(t*.024)+13.0*sin(t*.053)+30.0;
  let braid=abs(river+18.0*sin(t*.018)+12.0*n-32.0)-8.0;
  let channel=min(abs(river)-12.0,min(braid,abs(river+47.0*sin(t*.015)+7.0)-5.0));
  let plain=0.073*(channel+12.0*(n-.49))+1.0*(n-.5);
  let ridge=8.0*exp(-dot(p*vec2f(.033,.078),p*vec2f(.033,.078)));
  let valley=mix(min(plain,4.0)+ridge,8.0,1.0-smoothstep(1.0,3.0,d));
  // Broader erosion in the outer ranges stops distant ridges aliasing into needles.
  let wide=fractal(p*.00044);
  var q=p*(.00054+.00134/(1.0+d*.00124))+wide*1.12;
  var mass=0.0;
  var amp=.55;
  var weight=1.0;
  for(var i=0;i<10;i++){
    let a=1.0-abs(2.0*noise(q)-1.0);
    mass+=a*a*amp*weight*(1.0-smoothstep(4.0,8.0,f32(i)+d*.00039));
    weight=clamp(a*1.9,.26,1.0);
    q=twist(q);
    amp*=.51;
  }
  let hills=smoothstep(155.0,570.0,abs(p.x)+70.0*n)*(.3+.7*fractal(p*.005));
  let rangeA=smoothstep(440.0,2150.0,d+320.0*(wide-.5));
  let peak=mass*(hills*163.0+rangeA*min(d,3350.0)*.257);
  let sand=fractal(p*.39);
  let shelf=smoothstep(.34,.72,n)*smoothstep(1.6,7.0,d);
  let lumps=pow(smoothstep(.52,.93,sand),3.0)*shelf;
  let ground=valley+peak+lumps*(.31+.41*noise(p*.13))+smoothstep(1.0,4.0,d)*(.36*(sand-.5)+.13*noise(p*1.8));
  // Local basalt outcrops in the ford, scattered around two shelves of bedrock.
  let b=p-vec2f(-19.0,-93.0);
  let shoal=1.0-smoothstep(1.4,7.0,length(b*vec2f(.87,1.0)));
  let flank=1.0-smoothstep(1.7,8.5,length(p-vec2f(-34.0,-105.0)));
  let edge=1.0-smoothstep(0.0,.36,abs(ground-.08));
  let cluster=max(shoal,flank)+.29*edge;
  let rocks=smoothstep(.27,.82,fractal(p*.61)+.23*(noise(p*1.5)-.5));
  let outcrop=cluster*rocks;
  let crest=smoothstep(.86,2.6,d)*(1.0-smoothstep(8.0,16.0,d));
  let near=crest*smoothstep(.48,.7,noise(p*1.53))*.31*smoothstep(.39,.68,sand);
  let height=ground+near+outcrop*1.09;
  return Out(vec4f(height,n,outcrop+near,sand));
}
