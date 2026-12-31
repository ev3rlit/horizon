import { wgsl } from '@everlight/rendering'
import { farSurface } from '@everlight/rendering/features'
import { saturate } from './basin'

/** All scatter (shoot, flower and tuft) uses the engine's world hash.
 * Particle identity never contains a frame, screen coordinate or camera. */
export const scatter =
  farSurface.farSurfaceShader('wgsl') +
  wgsl`
fn scatter(seed:u32)->vec4f{
 let n=far_mix(seed);
 return vec4f(vec4u(n,n>>8u,n>>16u,n>>24u)&vec4u(255u))/256.;
}
`

/** A periodic canopy, observed from above. Four area averages survive
 * reduction: height, sunward facet, ripe tips, and covered area. Empty
 * texels contribute zero. Keep coverage premultiplied through every mip. */
export const canopySide = 256
export function turf() {
  const width = canopySide
  const n = width * width
  const leaves = new Float32Array(n)
  const glint = new Float32Array(n)
  const index = (x: number, y: number) => ((y + width) % width) * width + ((x + width) % width)
  const count = 40
  for (let i = 0; i < count; i++)
    for (let j = 0; j < count; j++) {
      const sample = (seed: number) => farSurface.white(i, j, seed)
      const x = ((i + sample(419)) * width) / count
      const y = ((j + sample(1897)) * width) / count
      const dir = 0.53 + 1.32 * (sample(337) - 0.5) + 0.39 * Math.sin(y * 0.0491)
      const radius = 2.8 + 3.7 * sample(217)
      const h = 0.49 + 0.48 * sample(797)
      const dx = Math.cos(dir),
        dy = Math.sin(dir)
      const ripe = sample(107) > 0.63
      for (let iz = -8; iz <= 8; iz++)
        for (let ix = -8; ix <= 8; ix++) {
          const a = Math.floor(x) + ix,
            b = Math.floor(y) + iz
          const u = (dx * (a - x) + dy * (b - y)) / radius
          const v = (dy * (a - x) - dx * (b - y)) / radius
          const t = 1 - 0.705 * u * u - 1.53 * v * v
          if (t <= 0) continue
          const k = index(a, b)
          const blade = farSurface.white(a & 255, b & 255, 83)
          const rise = h * Math.sqrt(t) * (0.69 + 0.37 * blade)
          if (rise <= leaves[k]) continue
          leaves[k] = rise
          glint[k] = ripe && t > 0.4 && blade > 0.678 ? saturate(0.42 + rise * 0.67) : 0
        }
    }
  const out = new Uint8Array(n * 4)
  for (let j = 0; j < width; j++)
    for (let i = 0; i < width; i++) {
      const k = index(i, j),
        h = leaves[k]
      const dx = leaves[index(i + 1, j)] - leaves[index(i - 1, j)]
      const dz = leaves[index(i, j + 1)] - leaves[index(i, j - 1)]
      const cover = saturate(h * 3.7)
      out[4 * k] = Math.round(saturate(h) * 255 * cover)
      out[4 * k + 1] = Math.round(saturate(0.45 + dx * 0.91 - 0.276 * dz) * 255 * cover)
      out[4 * k + 2] = Math.round(glint[k] * 255 * cover)
      out[4 * k + 3] = Math.round(255 * cover)
    }
  return out
}

/** The same climate drives the geometric stems and their unresolved canopy. */
export const season = wgsl`
fn moisture(p:vec3f,plant:f32)->f32{return 1.-smoothstep(1.4,7.7,p.y+.95*plant);}
fn season(cool:f32,plant:f32,grain:f32,wet:f32,shade:f32,scatterY:f32)->f32{
 return smoothstep(.29,.84,clamp(cool*.28+.45*plant+.29*grain+wet*.32+shade*.11+.25*scatterY-.12,0.,1.));
}
fn colourOfGrass(green:f32,wet:f32,shade:f32,variation:f32)->vec3f{
 let wheat=mix(vec3f(.365,.274,.079),vec3f(.712,.531,.193),variation);
 let sage=mix(vec3f(.193,.275,.082),vec3f(.496,.537,.115),variation);
 let leaf=mix(sage,vec3f(.226,.443,.273),.47*wet+.38*shade);
 return mix(wheat,leaf,green);
}
`
/** Read the distribution at three fixed world scales. Adjacent mips
 * interpolate in area space before applying light. A distant pixel retains
 * the same wetland or flower-bed envelope as its constituent stems. */
export const relief =
  season +
  wgsl`
fn meadowArea(p:vec2f,metres:f32,span:f32)->vec4f{
 let mip=log2(max(1.,metres*(${canopySide}./span)));
 return textureSampleLevel(turf,tiled,p/span,clamp(mip,0.,5.));
}
fn farGrass(p:vec3f,rel:vec3f,n:vec3f,clear:f32,soil:vec3f)->vec3f{
 let d=length(rel);
 let grazing=clamp(abs(dot(n,rel))/max(1.,d),.17,1.);
 let pixel=max(.015,d*u.optics.x);
 let footprint=pixel*inverseSqrt(grazing);
 let region=textureSampleLevel(weather,tiled,p.xz*.0023,clamp(log2(footprint*.589),0.,5.));
 let cold=textureSampleLevel(weather,tiled,p.xz*.0041+vec2f(.36,.7),clamp(log2(footprint),0.,5.));
 let grain=textureSampleLevel(weather,tiled,p.xz*.021,clamp(log2(footprint*5.37),0.,5.));
 let wet=moisture(p,region.r);
 let moistureBand=season(cold.r,region.r,grain.r,wet,clear,.5);
 let local=p.xz+vec2f(.61,.28)*p.y;
 let warp=(region.rg-.5)*vec2f(8.,5.)+(cold.gr-.5)*vec2f(4.,7.);
 let azimuth=vec2f(.854*local.x+.52*local.y,.854*local.y-.52*local.x);
 let flat=meadowArea(local+warp,footprint,32.);
 let middle=meadowArea(azimuth+warp*1.39,footprint,139.);
 let broad=meadowArea(vec2f(-local.y,local.x)+1.97*warp,footprint,547.);
 let first=mix(flat,middle,smoothstep(.19,1.11,footprint));
 let mixed=mix(first,broad,smoothstep(.85,4.19,footprint));
 let high=clamp(.66*mixed.r+.34*mixed.g,0.,1.);
 let mass=clamp(mixed.a,0.,1.);
 let lightSide=mixed.g-.45*mass;
 let speckle=high-.422;
 let form=clamp(.58+.292*grain.r+.303*cold.r+.231*(middle.r-.42)+.29*(broad.r-.42),.18,1.);
 let base=colourOfGrass(moistureBand,wet,clear,clamp(.54+.61*speckle+.21*(region.r-.5),.12,1.));
 let motor=.045*sin(dot(p.xz,vec2f(.122,.086))-u.eye.w*1.41+region.g*8.);
 let shadow=clamp(.821+.87*speckle+.69*lightSide+.32*(mass-.89)+.33*(middle.r-.42)+.344*(broad.g-.41)+motor,.39,1.9);
 let herbs=base*shadow*mix(vec3f(.96,.988,.941),vec3f(.56,.708,.623),clear);
 let ears=mixed.b*(.75+(.9*region.g))*(1.-.66*clear);
 let pollen=vec3f(.978,.821,.456)*(.64+.36*wet);
 let mixture=mix(soil,herbs,.27+.66*form);
 return mix(mixture,pollen,clamp(ears*.49,0.,.48));
}
`
