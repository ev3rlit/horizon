import { bounds, type Block } from './level'
import { surfaces, type SurfaceId } from './surfaces'

/** Each draw batch and its picker share a single binding. Scale textured
 * boards and pots in metres, but let one leaf span a whole vein pattern. */
const mapping: Partial<Record<SurfaceId, 'metres' | 'unit'>> = {
  wood: 'metres',
  clay: 'metres',
  soil: 'metres',
  bark: 'metres',
  leaf: 'unit',
  fruit: 'unit',
}
export function finishOf(batch: SurfaceId | 'floor') {
  const source = batch === 'floor' ? 'stone' : batch
  const coordinates = mapping[source] ?? 'world'
  return {
    source,
    coordinates,
    extent: coordinates === 'unit' ? 1 : surfaces[source].extent,
    paving: batch === 'floor',
    translucent: source === 'leaf',
    windowPane: source === 'glass',
    glowing: source === 'light',
  }
}

// Approximate the soft contact shadow in the narrow gap under each prop.
// This scalar field is lighting only. It is never baked into the stone graph.
export function contactField(blocks: readonly Block[]) {
  const scale = 32
  const width = 2 * bounds.x * scale,
    height = (bounds.far - bounds.near) * scale
  const data = new Uint8Array(width * height).fill(255)
  for (const [x, z, w, h] of blocks) {
    const cx = (x + bounds.x) * scale,
      cy = (z - bounds.near) * scale
    const pad = 0.5
    const dx = (w + pad) * scale,
      dy = (h + pad) * scale
    const radial = w === h
    const weight = radial ? 0.72 : 0.68
    for (let j = Math.max(0, Math.floor(cy - dy)); j < Math.min(height, cy + dy); j++) {
      for (let i = Math.max(0, Math.floor(cx - dx)); i < Math.min(width, cx + dx); i++) {
        const a = Math.abs(i + 0.5 - cx) / scale,
          b = Math.abs(j + 0.5 - cy) / scale
        const d = radial ? Math.hypot(a, b) - 0.72 * w : Math.max(a - w + 0.06, b - h + 0.06)
        const occlusion = weight * Math.exp(-6.7 * Math.max(0, d))
        const k = j * width + i
        data[k] = Math.min(data[k], Math.round(255 * (1 - occlusion)))
      }
    }
  }
  return { width, height, data }
}
