import { field } from './field'
import { fieldNode, node, literal, vector, type Field, type Surface } from './node'
import { surface } from './surface'
import { checkCalibration, type MaterialCalibration, applyMaterialCalibration } from './research-samples'
import { bakeMaterial, materialSamples, type MaterialGrid } from './bake'

function transfer(x: Field, ramp: MaterialCalibration['luminance']) {
  let value = field.constant(ramp[0][1])
  for (let i = 1; i < ramp.length; i++) {
    const [from, a] = ramp[i - 1],
      [to, b] = ramp[i]
    if (a !== b) value = field.add(value, field.multiply(field.remap(x, [from, to]), b - a))
  }
  return value
}
/** Compile fitted coefficients into the original graph. No reference image is retained. */
export function calibratedSurface(base: Surface, fit: MaterialCalibration): Surface {
  checkCalibration(fit)
  const original = surface.color(base)
  const luma = fieldNode('field_constant(dot($0, vec3f(0.2126,0.7152,0.0722)))', [original], {
    op: 'luminance',
    uses: ['field.values'],
  })
  const paint = node(
    'color',
    'saturate((vec3f(($2).value) + ' +
      literal(fit.saturation) +
      ' * ($0 - vec3f(($1).value))) * ' +
      vector(fit.gains, 'gains') +
      ')',
    [original, luma, transfer(luma, fit.luminance)],
    { op: 'calibration', literals: [fit.saturation, ...fit.gains] },
  )
  return surface.with(base, {
    color: paint,
    roughness: transfer(surface.roughness(base), fit.roughness),
  })
}
/** Keep one dry coupon for repeated edits of the finish. Returned typed arrays never alias the cache. */
export function prepareMaterialFinish(base: Surface, grid: MaterialGrid) {
  const dry = bakeMaterial(base, grid)
  const samples = materialSamples(dry, grid.extentM)
  return (fit: MaterialCalibration) => {
    const finish = applyMaterialCalibration(samples, fit)
    const planes = dry.planes.map((p) => p.slice())
    for (let i = 0; i < dry.width * dry.height; i++) {
      for (let c = 0; c < 3; c++) planes[0][4 * i + c] = finish.color[3 * i + c]
      planes[1][4 * i] = finish.roughness[i] ** 4
    }
    return { ...dry, planes }
  }
}
