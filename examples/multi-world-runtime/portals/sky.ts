import * as T from 'three'

// A camera-centred dome keeps the celestial bodies at infinity for both views.
export function sky(night: boolean) {
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: { clock: { value: 0 } },
    defines: { NIGHT: night ? 1 : 0 },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray = position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float clock;
      varying vec3 ray;
      float hash(vec3 p) {
        p = fract(p*vec3(.1031,.1030,.0973));
        p += dot(p,p.yxz+33.33);
        return fract((p.x+p.y)*p.z);
      }
      void main(){
        vec3 d=normalize(ray);
        float h=max(0.,d.y);
        #if NIGHT
          vec3 color=mix(vec3(.32,.18,.52),vec3(.038,.044,.23),smoothstep(-.1,.39,h));
          color=mix(color,vec3(.006,.008,.056),smoothstep(.23,.75,h));
          float bend=sin(5.*d.x+clock*.09+3.*d.z)*.08+sin(11.*d.x-clock*.18)*.04;
          float curtain = .55+.45*sin(54.*d.x+18.*bend+clock*.4);
          color+=vec3(.01,.45,.43)*exp(-abs(h-.39-bend)*15.)*(.48+.52*curtain);
          vec3 cell=d*132.;
          float star=hash(floor(cell));
          color+=step(.928,star)*(1.-smoothstep(.03,.23,length(fract(cell)-.5)))*
            (.6+.4*sin(star*340.+clock*2.));
          vec3 moon=normalize(vec3(-.045,.299,1.));
          float r=length(d-moon);
          color+=vec3(.42,.35,.65)*exp(-9.*r);
          vec2 v=d.xy-moon.xy;
          vec2 ring=mat2(.96,-.28,.28,.96)*v;
          float band=length(vec2(ring.x,ring.y*4.));
          if(r<.103){
            float z=sqrt(max(0.,.010609-r*r));
            float light=smoothstep(-.1,.1,-v.x+.8*v.y+.76*z);
            color=mix(vec3(.27,.22,.75),vec3(.86,.98,1.),light);
          }
          // The antipodal hemisphere has the same projected XY coordinates.
          if(d.z>0. && (r>=.103 || ring.y<0.)){
            color+=vec3(.85,.60,.77)*(smoothstep(.127,.137,band)-smoothstep(.143,.159,band));
            color+=vec3(.5,.32,.7)*exp(-abs(band-.176)*530.);
          }
        #else
          vec3 color=mix(vec3(1.,.707,.38),vec3(.22,.64,.86),smoothstep(.015,.46,h));
          color=mix(color,vec3(.044,.30,.65),smoothstep(.33,.95,h));
          vec3 sun=normalize(vec3(-.53,.34,-1.));
          float r=length(d-sun);
          color+=vec3(.86,.49,.14)*exp(-5.*r)+vec3(1.,.85,.46)*(1.-smoothstep(.068,.072,r));
          if(d.y>.02){
            vec2 plane=d.xz/d.y;
            float cloud = sin(plane.y*7. +sin(plane.x*2.+clock*.016))+
              .34*sin(plane.x*2.9+plane.y*15.+clock*.05)+.14*sin(plane.y*45.-plane.x*5.);
            color=mix(color,vec3(1.,.87,.70),smoothstep(.76,1.15,cloud)*.7*(1.-smoothstep(.3,.52,h)));
          }
        #endif
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  })
  const dome = new T.Mesh(new T.SphereGeometry(145, 48, 32), material)
  dome.renderOrder = -5
  return dome
}
