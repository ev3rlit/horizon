import { seed } from './savanna.js'
import { skyVertex, view } from './shaders.js'

// Render the cloud layer once, in direction space. Neighbouring faces use
// the same volume and the lookup at infinity has no camera translation.
const bakeSky =
  `#version 300 es
` +
  view +
  `
uniform highp sampler3D field;
uniform int face;
in vec2 clip;
out vec4 color;
vec3 ray(vec2 p){
 if(face==0)return vec3(1.,-p.y,-p.x);
 if(face==1)return vec3(-1.,-p.y,p.x);
 if(face==2)return vec3(p.x,1.,p.y);
 if(face==3)return vec3(p.x,-1.,-p.y);
 if(face==4)return vec3(p.x,-p.y,1.);
 return vec3(-p.x,-p.y,-1.);
}
float noise3(vec3 p){return textureLod(field,(p+.5)/64.,0.).r;}
float body(vec3 p){
 vec3 q=p*vec3(.85,1.4,.85)+vec3(14.,6.,9.);
 float center=1.38+.23*noise3(q*.84);
 float h=p.y-center;
 float falloff=abs(h)*(h>0.? .48:1.56);
 return .59*noise3(q)+.29*noise3(2.48*q)+.12*noise3(5.7*q)-.46-falloff;
}
void main(){
 vec3 d=normalize(ray(clip));
 vec3 light=normalize(sun);
 float h=max(0.,d.y),glow=max(0.,dot(d,light));
 vec3 sky=mix(vec3(1.,.888,.684),vec3(.27,.745,.952),smoothstep(-.03,.193,h));
 sky=mix(sky,vec3(.049,.334,.793),smoothstep(.088,.74,h));
 sky+=vec3(.51,.35,.13)*pow(glow,11.)+.69*smoothstep(.9986,.9999,glow);
 vec3 wisp=d*vec3(25.,86.,21.);
 float cirrus=noise3(wisp)+.39*noise3(2.75*wisp);
 sky=mix(sky,vec3(.97,.985,1.),.18*smoothstep(.81,1.29,cirrus)*smoothstep(.1,.44,h));
 if(h>.033){
  vec3 clouds=vec3(0.);
  float trans=1.;
  float delta=1.18/(28.*h);
  for(int i=0;i<28;i++){
    vec3 p=d*(1.235/h+delta*(float(i)+.5));
    float vapor=body(p);
    if(vapor<-.07)continue;
    vapor+=.095*(noise3(p*12.)-.5)+.048*(noise3(p*28.)-.5);
    if(vapor<=0.)continue;
    float amount=1.-exp(-vapor*delta*22.);
    float sunlit=clamp(.54+2.9*(vapor-body(p+light*.23))+(p.y-1.54)*1.02,0.,1.);
    vec3 scattering=mix(vec3(.60,.723,.878),vec3(1.065,1.028,.965),sunlit);
    scattering+=vec3(.14,.09,.047)*pow(glow,5.);
    clouds+=scattering*amount*trans;
    trans*=1.-amount;
    if(trans<.01)break;
  }
  sky=mix(sky,clouds+sky*trans,smoothstep(.046,.195,h));
 }
 color=vec4(sky,1.);
}`

export const skyFragment =
  `#version 300 es
` +
  view +
  `
in vec2 clip;
uniform samplerCube skybox;
out vec4 color;
void main(){
 vec3 ray=forward+right*clip.x/lens.x+up*clip.y/lens.y;
 color=texture(skybox,ray);
}`

export function makeSkybox(gl, program) {
  const size = 512
  const field = gl.createTexture(),
    box = gl.createTexture()
  const random = seed(70083)
  gl.activeTexture(gl.TEXTURE2)
  gl.bindTexture(gl.TEXTURE_3D, field)
  gl.texImage3D(
    gl.TEXTURE_3D,
    0,
    gl.R8,
    64,
    64,
    64,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    Uint8Array.from({ length: 64 ** 3 }, () => random() * 256),
  )
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.bindTexture(gl.TEXTURE_CUBE_MAP, box)
  gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, size, size)
  gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, axis, gl.CLAMP_TO_EDGE)
  const { p, loc } = program(skyVertex, bakeSky)
  gl.useProgram(p)
  gl.uniform1i(loc.field, 2)
  const fbo = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.viewport(0, 0, size, size)
  for (let i = 0; i < 6; i++) {
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_CUBE_MAP_POSITIVE_X + i,
      box,
      0,
    )
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('Skybox face ' + i)
    gl.uniform1i(loc.face, i)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  gl.deleteFramebuffer(fbo)
  gl.deleteProgram(p)
  gl.deleteTexture(field)
  gl.activeTexture(gl.TEXTURE0)
}
