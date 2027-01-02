import {
  compileMaterialTransfer,
  diffuseMaterialLight,
  materialTransferSchema,
  opticalSurface,
  surface,
  type MaterialScatterSite,
  type MaterialTransfer,
} from '@everlight/rendering/material'

/** Illustrative wax sheet. Metres and linear RGB. No fitted sample or new catalog ID. */
export function waxSheet(thicknessM: number, radiusM = 0.0028): MaterialTransfer {
  return materialTransferSchema.parse({
    version: 1,
    albedo: [0.81, 0.61, 0.32],
    roughness: 0.46,
    regions: [],
    layers: [{ kind: 'subsurface', thicknessM, radiusM, weight: 0.78 }],
  })
}

/** A local shading approximation for a single layer. */
export function waxSurface(thicknessM: number) {
  const sheet = waxSheet(thicknessM)
  return opticalSurface(surface.of({ color: sheet.albedo, roughness: sheet.roughness }), sheet.layers)
}

/** A pair of sampled faces. Preserve the incident flux budget by distributing
 * just the scattered component, separately from surface reflection and absorption.
 * Sites can also represent disconnected pieces, gaps and hidden receivers. */
export function scatterSheet(
  material: MaterialTransfer,
  sites: readonly MaterialScatterSite[],
  through = 1,
) {
  const layers = material.layers.filter((layer) => layer.kind === 'subsurface')
  if (material.regions.length || layers.length !== 1) throw RangeError('Expected one diffusing sheet')
  const { radiusM } = layers[0]
  const solve = compileMaterialTransfer(material)
  const paths = solve()
  const illumination = diffuseMaterialLight(sites, radiusM, 8 * radiusM, through)
  return paths.map(({ wavelengthNm, reflected, transmitted, absorbed, scattered }) => ({
    wavelengthNm,
    reflection: Float64Array.from(sites, (s) => s.incoming * reflected),
    transmission: Float64Array.from(sites, (s) => s.incoming * transmitted),
    absorption: Float64Array.from(sites, (s) => s.incoming * absorbed),
    diffusion: Float64Array.from(illumination, (flux) => flux * scattered),
  }))
}
