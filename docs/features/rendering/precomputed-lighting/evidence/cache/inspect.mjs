// Compare the exact same camera three times. This diagnostic bundle can
// withhold the published rows from the receiver, never add a row or a job.
import { open } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { view, playback } from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'

function compare(a, b, stride) {
  let changed = 0,
    peak = 0,
    total = 0
  for (let i = 0; i < a.length; i += stride) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    )
    if (d > 0) changed++
    peak = Math.max(peak, d)
    total += d
  }
  return { changed, peak, mean: total / (a.length / stride) }
}

window.inspectCells = async (id, api, count, linear) => {
  const v = view(id),
    frame = playback(v)('cold')
  const [width, height] = v.size
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  document.body.append(canvas)
  const session = await open(canvas, api)
  const reasons = {}
  let startup = 0,
    scheduled = 0,
    bound = 0,
    first = null
  async function draw() {
    const sent = await session.draw(frame, 'hybrid')
    if (
      sent.stats.unsupported ||
      Object.values(sent.grids).some(([w, h]) => w !== width || h !== height)
    )
      throw Error(sent.stats.unsupported ?? 'Native grid changed')
    return sent
  }
  try {
    for (let i = 0; i < count;) {
      const { stats, done } = await draw()
      await done
      if (stats.policy !== 'hybrid') {
        if (i || !stats.preparing || ++startup > 1800) throw Error('Unexpected direct frame')
        await new Promise(requestAnimationFrame)
        continue
      }
      const { budget, admitted, support } = stats
      if (!budget || (admitted && !(budget.allowed > 0))) throw Error('Invalid admission')
      reasons[budget.reason] = (reasons[budget.reason] ?? 0) + 1
      scheduled += admitted
      if (support) {
        first ??= i
        bound++
      }
      i++
    }
    const pixels = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
    async function sample(hide) {
      globalThis.withholdCells = hide
      const { stats, done } = await draw()
      if (stats.policy !== 'hybrid') throw Error('Lost hybrid policy')
      pixels.drawImage(canvas, 0, 0)
      const data = pixels.getImageData(0, 0, width, height).data
      await done
      const layers = linear ? await session.layers() : undefined
      return { data, stats, layers }
    }
    const a = await sample(true)
    const b = await sample(false)
    let coverage
    if (linear) {
      const { surface, confidence } = await session.confidence()
      let visible = 0,
        positive = 0,
        covered = 0
      for (let i = 0; i < surface.length; i++) {
        visible += surface[i]
        if (confidence[i] > 0) positive++
        if (confidence[i] >= 0.8) covered++
      }
      coverage = { visible, positive, covered }
    }
    const c = await sample(true)
    const display = compare(a.data, b.data, 4)
    const control = compare(a.data, c.data, 4)
    const layer = (key, x, y) => compare(x.layers[key], y.layers[key], 3)
    if (control.changed || (linear && layer('total', a, c).changed))
      throw Error('Withheld controls differ at the same instant')
    if (!b.stats.support && display.changed) throw Error('Changed image without any published row')
    return {
      source: frame.sourceKey,
      key: frame.viewKey,
      startup,
      count,
      scheduled,
      first,
      bound,
      reasons,
      cells: b.stats.support,
      published: b.stats.published,
      display,
      control,
      coverage,
      ...(linear
        ? {
            indirect: layer('indirect', a, b),
            total: layer('total', a, b),
            emission: layer('emission', a, b),
          }
        : {}),
    }
  } finally {
    delete globalThis.withholdCells
    session.dispose()
  }
}
