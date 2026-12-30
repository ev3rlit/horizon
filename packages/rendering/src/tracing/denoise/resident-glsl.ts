import { estimator, glslEstimator, records } from './reproject'

export const vertex = `#version 300 es
void main(){
  vec2 xy=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(xy*2.-1.,0.,1.);
}
`

function raster(inputs: string[], outputs: string[], body: string) {
  const code = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 rows[7];
vec4 params(int k){return rows[k];}
${inputs.map((name) => 'uniform highp sampler2D ' + name + ';').join('\n')}
${outputs.map((name, n) => 'layout(location=' + n + ') out vec4 ' + name + ';').join('\n')}
${body}`
  return { code, inputs }
}

export const fragments = {
  temporal: raster(
    [
      'guideN',
      'guideTag',
      'world',
      'lightE',
      'lightD',
      'lightI',
      'oldN',
      'oldTag',
      'oldE',
      'oldD',
      'oldI',
      'veto',
    ],
    ['nextTag', 'nextD', 'nextI', 'stats'],
    glslEstimator(records) +
      `
vec4 normalAt(ivec2 p){return texelFetch(guideN,p,0);}
vec2 tagAt(ivec2 p){return texelFetch(guideTag,p,0).xy;}
vec3 worldAt(ivec2 p){return texelFetch(world,p,0).xyz;}
vec3 currentE(ivec2 p){return texelFetch(lightE,p,0).rgb;}
vec3 currentD(ivec2 p){return texelFetch(lightD,p,0).rgb;}
vec3 currentI(ivec2 p){return texelFetch(lightI,p,0).rgb;}
vec4 previousNormal(ivec2 p){return texelFetch(oldN,p,0);}
vec4 previousTag(ivec2 p){return texelFetch(oldTag,p,0);}
Signal previousLight(ivec2 p){return Signal(texelFetch(oldE,p,0),texelFetch(oldD,p,0),texelFetch(oldI,p,0));}
bool reactiveAt(ivec2 p){return texelFetch(veto,p,0).r>0.;}
` +
      glslEstimator(estimator) +
      `
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  Estimate r=estimate(p);
  nextTag=r.tag;
  nextD=r.signal.d;
  nextI=r.signal.i;
  stats=vec4(r.variance,r.signal.e.w,0.);
}
`,
  ),
  unpack: raster(
    ['guideN', 'lightE', 'sourceD', 'sourceI', 'stats'],
    ['normalZ', 'nextE', 'lightD', 'lightI'],
    `
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec3 noise=texelFetch(stats,p,0).rgb;
  normalZ=texelFetch(guideN,p,0);
  nextE=vec4(texelFetch(lightE,p,0).rgb,noise.z);
  lightD=vec4(texelFetch(sourceD,p,0).rgb,noise.x);
  lightI=vec4(texelFetch(sourceI,p,0).rgb,noise.y);
}
`,
  ),
  resolve: raster(
    ['guideN', 'lightE', 'lightD', 'lightI', 'priorD', 'priorI'],
    ['display', 'nextD', 'nextI'],
    `
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec4 e=texelFetch(lightE,p,0);
  vec4 d=texelFetch(lightD,p,0);
  vec4 i=texelFetch(lightI,p,0);
  if(params(1).w>0.0 && e.w<1.0){
    vec3 a=texelFetch(priorD,p,0).rgb;
    vec3 b=texelFetch(priorI,p,0).rgb;
    d.rgb=a+(d.rgb-a)*e.w;
    i.rgb=b+(i.rgb-b)*e.w;
  }
  nextD=d;
  nextI=i;
  display=vec4(e.rgb+d.rgb+i.rgb,texelFetch(guideN,p,0).w);
}
`,
  ),
}
