import type { World } from './world.js'

// A coastline may use fixed geometry and still stream its surface maps.
export function coastTextureMiB(render: World['render']) {
  if (render.materialStreaming === false) return
  const limit =
    render.virtualGeometry?.textureBudgetMiB ??
    Math.min(136, Math.floor((render.materialStreaming?.budgetMiB ?? 384) * 0.7))
  if (limit < 6) throw RangeError('Insufficient budget for coastal base textures')
  return limit
}

// Apply defaults on the render copy only. Editor keys and serialized documents
// must continue to compare the author's exact choices.
export function materialWorld(world: World) {
  const render = world.render
  const v = render.virtualGeometry
  if (!v) return world
  const off = render.materialStreaming === false
  const scans = v.scans && { ...v.scans }
  if (scans) {
    if (off && (scans.multiscale === 'auto' || scans.multiscale === 'predictive'))
      scans.multiscale = false
    if (!off && scans.multiscale === undefined) scans.multiscale = 'predictive'
  }
  const coast = world.terrain.profile === 'coast'
  let limit = v.textureBudgetMiB
  if (off) limit = undefined
  else if (coast) limit = coastTextureMiB(render)
  else if (limit === undefined && (scans?.multiscale === 'predictive' || scans?.multiscale === 'auto')) {
    const total = (render.materialStreaming && render.materialStreaming.budgetMiB) || 384
    const min = render.passes?.compactAlpine ? 30 : 46
    limit = Math.min(256, Math.floor(total * 0.7))
    if (limit < min) throw RangeError('Insufficient budget for scan fallback textures')
  }
  return { ...world, render: { ...render, virtualGeometry: { ...v, scans, textureBudgetMiB: limit } } }
}
