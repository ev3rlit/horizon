import { bounds, controls, defaults, keys, type Key } from './parameters'
import type { Shot } from './studio'

// One locked camera and one changing source value per triptych.
const views: Record<Key, Shot> = {
  bedLength: 'side',
  bedDepth: 'box',
  cabLength: 'side',
  roofRise: 'side',
  rake: 'side',
  bodyWidth: 'head',
  bodyHeight: 'side',
  clearance: 'side',
  hoodLength: 'side',
  hoodHeight: 'front',
  flare: 'front',
  archGap: 'side',
  tire: 'side',
  tread: 'head',
  rim: 'side',
  shoulder: 'rear',
  crown: 'front',
}
export const comparisons = keys.map((key) => {
  const view = views[key],
    { min, max } = bounds(key, defaults)
  const trio = [
    { name: view + '-min-' + key, title: '최소', value: min },
    { name: view, title: '기본', value: defaults[key] },
    { name: view + '-max-' + key, title: '최대', value: max },
  ]
  const { label, group, unit, description } = controls[key]
  return { key, view, label, group, unit, description, trio }
})
export const comparisonShots = [...new Set(comparisons.flatMap((r) => r.trio.map(({ name }) => name)))]
