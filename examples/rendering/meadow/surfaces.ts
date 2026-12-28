// Tag each winning source in the otherwise unused A channel of exposure.
// The normal lens uses only RGB. The map reads the point sample before
// history, grain or colour adjustments. The sky never counts as ground.
export const layers = {
  sky: 0x243447,
  relief: 0xe55a45,
  trunks: 0x82543a,
  leafage: 0x248865,
  wood: 0x194f4d,
  detail: 0x94dc56,
  blades: 0x50b148,
  ears: 0xffdb78,
  forbs: 0xeb94c4,
  tufts: 0x3a933b,
  bank: 0x46cbbb,
  sward: 0x3ca3c3,
  prairie: 0x7878c9,
  mulch: 0xc5a670,
  shoots: 0x94b445,
} as const
export type Layer = keyof typeof layers

export function surface(layer: Layer) {
  const id = Object.keys(layers).indexOf(layer)
  if (id < 0) throw Error('Unknown wilderness surface ' + layer)
  return 'fn surfaceId()->f32 {return ' + id + './255.;}\n'
}
export const layerView = `
fn kernel(id:vec3u)->Out {
  let key=u32(round(textureLoad(exposure,vec2i(id.xy),0).a*255.));
  ${Object.values(layers)
    .map((rgb, i) => {
      const value = [rgb >> 16, (rgb >> 8) & 255, rgb & 255].map((v) => v + '.').join(',')
      return 'if(key==' + i + 'u){return Out(vec4f(vec3f(' + value + ')/255.,1.));}'
    })
    .join('\n  ')}
  return Out(vec4f(1.,0.,1.,1.));
}
`
