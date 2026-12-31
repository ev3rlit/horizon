import { fail } from '../ir/fault'
import { displaySettings, type FilmDisplay } from '../offline/film/display'

/** A pure exposure/print transform. It never changes any path or reconstruction state. */
export interface ScreenLook extends FilmDisplay {
  exposure?: number
  raw?: boolean
  print?: Readonly<{
    pivot: number
    toe: number
    contrast: number
    redToBlue: number
    gain: number
    knee: number
    tint: readonly [number, number, number]
    bloom: number
  }>
}

export function screenParameters(look: ScreenLook) {
  const { curve, bloom, haze, spread, levels } = displaySettings(look)
  const { exposure = 1, print: p, raw = false } = look
  const amount = p?.bloom ?? bloom
  const data = new Float32Array([
    exposure,
    haze?.extinctionPerM ?? 0,
    amount,
    +raw,
    ...(haze?.radiance ?? [0, 0, 0]),
    +(curve === 'agx'),
    p?.pivot ?? 1,
    p?.toe ?? 1,
    p?.contrast ?? 1,
    p?.redToBlue ?? 0,
    ...(p?.tint ?? [1, 0, 0]),
    p?.gain ?? 0,
    p?.knee ?? 1,
    spread,
    levels,
    0,
  ])
  if (
    data.length !== 20 ||
    !data.every(Number.isFinite) ||
    exposure < 0 ||
    data[1] < 0 ||
    data.slice(4, 7).some((n) => n < 0) ||
    amount < 0 ||
    amount > 1 ||
    spread < 0 ||
    spread > 1 ||
    !Number.isInteger(levels) ||
    levels < 2 ||
    levels > 8 ||
    !['linear', 'agx'].includes(curve) ||
    data[8] <= 0 ||
    data[9] <= 0 ||
    data[10] <= 0 ||
    data[12] - data[11] * data[14] <= 0 ||
    data[15] < 0 ||
    data[16] <= 0
  )
    fail('film.display', ['display'], 'Invalid native display transform')
  return data
}

// One row convention and one set of coefficient expressions for WGSL and GLSL.
// Every tent reads the full-resolution image. Radius changes; pixel density never does.
const tone = `
fn fit(x:f32)->f32 {
  var t:f32=clamp((log2(max(x,1e-10))+12.47393)/16.499999,0.0,1.0);
  return (((((15.5*t-40.14)*t+31.96)*t-6.868)*t+0.4298)*t+0.1191)*t-0.00232;
}
fn agx(rgb:vec3f)->vec3f {
  var x:f32=dot(rgb,vec3f(0.6274,0.3293,0.0433));
  var y:f32=dot(rgb,vec3f(0.0691,0.9195,0.0113));
  var z:f32=dot(rgb,vec3f(0.0164,0.088,0.8956));
  var a:f32=fit(0.856627153315983*x+0.0951212405381588*y+0.0482516061458583*z);
  var c:f32=fit(0.137318972929847*x+0.761241990602591*y+0.101439036467562*z);
  var d:f32=fit(0.11189821299995*x+0.0767994186031903*y+0.811302368396859*z);
  var u:f32=pow(max(0.0,1.1271005818144368*a-0.11060664309660323*c-0.016493938717834573*d),2.2);
  var v:f32=pow(max(0.0,-0.1413297634984383*a+1.157823702216272*c-0.016493938717834257*d),2.2);
  var w:f32=pow(max(0.0,-0.14132976349843826*a-0.11060664309660294*c+1.2519364065950405*d),2.2);
  return vec3f(1.6605*u-0.5876*v-0.0728*w,-0.1246*u+1.1329*v-0.0083*w,-0.0182*u-0.1006*v+1.1187*w);
}
fn encode(x:f32)->f32 {
  if (x<=0.0031308) { return 12.92*max(x,0.0); }
  return 1.055*pow(min(x,1.0),1.0/2.4)-0.055;
}
`
const develop = `
  var source:vec4f=fetch(p);
  var e:vec3f=layer(p,0);
  var rgb:vec3f=source.xyz;
  if (settings.a.w>0.0) {rgb=e+layer(p,1)+layer(p,2);}
  var high:f32=max(0.0,(e.r-settings.c.w*e.b)/(settings.d.r-settings.c.w*settings.d.b));
  var glow:f32=settings.d.w*high/(1.0+high/settings.e.x);
  var lum:f32=max(0.0,dot(rgb,vec3f(0.2126,0.7152,0.0722)));
  var weight:f32=pow((lum+settings.c.y)/(settings.c.x+settings.c.y),settings.c.z-1.0);
  rgb=max(vec3f(0.0),rgb*weight+settings.d.rgb*glow);
  return vec4f(mix(settings.b.rgb,rgb,exp(-settings.a.y*source.w))*settings.a.x,1.0);
`
const blur = `
  var stepSize:i32=i32(settings.e.w);
  var a:vec3f=vec3f(0.0);
  for(var y:i32=-1;y<=1;y++){
    for(var x:i32=-1;x<=1;x++){
      a+=fetch(p+vec2i(x,y)*stepSize).rgb*f32((2-abs(x))*(2-abs(y)));
    }
  }
  return vec4f(mix(fetch(p).rgb,a/16.0,settings.e.y),1.0);
`
const finish = `
  var rgb:vec3f=mix(original(p),fetch(p).rgb,settings.a.z);
  if(settings.b.w>0.0){rgb=agx(rgb);}
  return vec4f(encode(rgb.r),encode(rgb.g),encode(rgb.b),1.0);
`
export type DisplayPass = 'develop' | 'blur' | 'finish'
export function screenShader(pass: DisplayPass, gl: boolean) {
  const body =
    (pass === 'finish' ? tone : '') +
    `
fn evaluate(p:vec2i)->vec4f {
${pass === 'develop' ? develop : pass === 'blur' ? blur : finish}
}`
  if (gl)
    return `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D image,extra,lightD,lightI;
struct Settings { vec4 a,b,c,d,e; };
uniform Settings settings;
out vec4 result;
vec4 fetch(ivec2 p){return texelFetch(image,clamp(p,ivec2(0),textureSize(image,0)-1),0);}
vec3 original(ivec2 p){return texelFetch(extra,p,0).rgb;}
vec3 layer(ivec2 p,int i){
 if(i==0)return original(p);
 if(i==1)return texelFetch(lightD,p,0).rgb;
 return texelFetch(lightI,p,0).rgb;
}
${body
  .replace(/fn (\w+)\((\w+):(\w+)\)->(\w+)/g, '$4 $1($3 $2)')
  .replace(/var (\w+):(\w+)/g, '$2 $1')
  .replaceAll('vec3f', 'vec3')
  .replaceAll('vec4f', 'vec4')
  .replaceAll('vec2i', 'ivec2')
  .replaceAll('i32', 'int')
  .replaceAll('f32', 'float')}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  ${pass === 'finish' ? 'p.y=textureSize(image,0).y-1-p.y;' : ''}
  result=evaluate(p);
}`
  return `
struct Settings { a:vec4f,b:vec4f,c:vec4f,d:vec4f,e:vec4f }
@group(0) @binding(0) var<uniform> settings:Settings;
@group(0) @binding(1) var image:texture_2d<f32>;
fn fetch(p:vec2i)->vec4f {return textureLoad(image,clamp(p,vec2i(0),vec2i(textureDimensions(image))-vec2i(1)),0);}
${
  pass === 'develop'
    ? `@group(0) @binding(2) var<storage,read> light:array<vec4f>;
fn layer(p:vec2i,i:i32)->vec3f{return light[(p.y*i32(textureDimensions(image).x)+p.x)*4+i].xyz;}`
    : pass === 'finish'
      ? `@group(0) @binding(2) var extra:texture_2d<f32>;
fn original(p:vec2i)->vec3f{return textureLoad(extra,p,0).xyz;}`
      : ''
}
${body}
@vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(f32((i<<1u)&2u)*2.0-1.0,f32(i&2u)*2.0-1.0,0.0,1.0);
}
@fragment fn fragment(@builtin(position) pos:vec4f)->@location(0) vec4f{
  return evaluate(vec2i(pos.xy));
}`
}
