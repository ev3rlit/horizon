// Compare two submissions of the same unmodified diagnostic policy, with scene time frozen.
import * as hybrid from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'

function differ(a, b, k) {
  return a[k] !== b[k] || a[k + 1] !== b[k + 1] || a[k + 2] !== b[k + 2]
}

function measure(first, last, { surface, confidence, row }) {
  const table = { zero: [0, 0], positive: [0, 0] }
  const dominant = {}
  let visible = 0,
    high = 0,
    peak = 0,
    totalChanged = 0,
    unoccupiedChanged = 0
  for (let i = 0; i < surface.length; i++) {
    const k = i * 3
    if (differ(first.emission, last.emission, k)) throw Error('Changed primary emission or sky')
    const total = differ(first.total, last.total, k)
    if (!surface[i]) {
      if (total) unoccupiedChanged++
      continue
    }
    visible++
    if (total) totalChanged++
    const supported = confidence[i] > 0
    const changed = differ(first.indirect, last.indirect, k)
    table[supported ? 'positive' : 'zero'][Number(changed)]++
    if (confidence[i] >= 0.8) high++
    peak = Math.max(peak, confidence[i])
    if (supported) dominant[row[i]] = (dominant[row[i]] ?? 0) + 1
  }
  return { visible, high, peak, table, dominant, totalChanged, unoccupiedChanged }
}

window.receive = async (id, api, count) => {
  const view = observations.view(id)
  const frame = observations.playback(view)('cold')
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = frame.size
  document.body.appendChild(canvas)
  const session = await hybrid.open(canvas, api)
  try {
    let first,
      grids,
      bound = 0,
      admitted = 0
    const decisions = {},
      changes = []
    for (let step = 0; step < count; step++) {
      const sent = await session.draw(frame, 'hybrid')
      await sent.done
      const s = sent.stats
      if (s.policy !== 'hybrid' || s.unsupported || !s.budget || (step === 0 && s.support !== 0)) {
        throw Error('Unexpected start or policy')
      }
      if (s.admitted && !s.budget.allowed) throw Error('Unadmitted job')
      const reason = s.budget.reason
      decisions[reason] = (decisions[reason] ?? 0) + 1
      admitted += s.admitted
      if (s.support) bound++
      const state = [s.demanded, s.published, s.support, s.discarded]
      if (!step || step === count - 1 || changes.at(-1).state.some((v, i) => v !== state[i])) {
        changes.push({ step, state })
      }
      if (!step) first = await session.layers()
      grids = sent.grids
    }
    const last = await session.layers()
    const mask = await session.confidence()
    return {
      source: frame.sourceKey,
      key: frame.viewKey,
      time: frame.time,
      count,
      grids,
      decisions,
      bound,
      admitted,
      changes,
      ...measure(first, last, mask),
    }
  } finally {
    session.dispose()
  }
}
