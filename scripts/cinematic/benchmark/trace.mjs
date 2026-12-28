/** Relate one request to its originating main frame and actual display feedback.
 * Keep reporter ids local to their process/thread and lifetime. A later DrawFrame
 * can carry earlier main-thread work. Time proximity is never a join key. */
const proxy = 'ProxyMain::BeginMainFrame'
const reporter = 'PipelineReporter'
const compositor = 'SubmitCompositorFrameToPresentationCompositorFrame'
const display = 'Display::FrameDisplayed'
const add = (index, id, value) => {
  if (!index.has(id)) index.set(id, [])
  index.get(id).push(value)
}
const one = (entries) => (entries?.length === 1 ? entries[0] : undefined)
const ordered = (a, b) => a.ts - b.ts
const threadOf = (e) => e.pid + '/' + e.tid
const laneOf = (e) => threadOf(e) + '/' + e.id2?.local
const sequence = (e, id) => e.pid + '/' + id
function enclosing(entries, t) {
  let lo = 0,
    hi = entries?.length ?? 0
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (entries[mid].ts <= t) lo = mid + 1
    else hi = mid
  }
  const match = entries?.[lo - 1]
  return match && match.ts + match.dur >= t ? match : undefined
}
export function compositorTrace(trace) {
  const marks = new Map(),
    main = new Map(),
    begins = new Map(),
    packets = new Map(),
    flips = new Set()
  const draws = new Set()
  for (const e of trace.events) {
    if (e.name.startsWith('cin') && e.ph === 'I') add(marks, e.name, e)
    if (e.name === display && e.ph === 'I') flips.add(e.ts)
    if (e.name === proxy && e.ph === 'X') add(main, threadOf(e), e)
    if (e.name === 'DrawFrame') draws.add(sequence(e, e.args.frameSeqId))
    if (e.name === reporter || e.name === compositor) {
      if (!e.id2?.local) continue
      add(packets, laneOf(e), e)
      if (e.name === reporter && e.ph === 'b')
        add(begins, sequence(e, e.args.frame_reporter?.frame_sequence), e)
    }
  }
  for (const entries of main.values()) entries.sort(ordered)
  const spans = new Map()
  for (const entries of packets.values()) {
    // Chrome reuses a small async id after each end. Require both nested slices.
    entries.sort(ordered)
    let begin, submitted, shown
    for (const e of entries) {
      if (e.name === reporter && e.ph === 'b') {
        begin = e
        submitted = shown = undefined
      } else if (e.name === compositor && e.ph === 'b') {
        submitted = e
        shown = undefined
      } else if (e.name === compositor && e.ph === 'e') shown = e
      else if (e.name === reporter && e.ph === 'e') {
        if (
          begin &&
          submitted &&
          shown &&
          shown.ts === e.ts &&
          submitted.ts <= shown.ts &&
          flips.has(e.ts)
        )
          spans.set(begin, { submitted, end: e })
        begin = submitted = shown = undefined
      }
    }
  }
  const mark = (key, stamp) => {
    const m = one(marks.get(key))
    if (
      !m ||
      !Number.isFinite(m.ts) ||
      !Number.isFinite(m.args.data?.startTime) ||
      !Number.isFinite(stamp) ||
      Math.abs(m.args.data.startTime - stamp) > 0.001
    )
      return
    return m
  }
  return function identify(row) {
    const { seq, requested, submitted } = row.clock
    const b = mark('cinB' + seq, requested),
      s = mark('cinS' + seq, submitted),
      e = mark('cinE' + seq, row.marked)
    if (
      !b ||
      !s ||
      !e ||
      threadOf(b) !== threadOf(s) ||
      threadOf(s) !== threadOf(e) ||
      !(b.ts <= s.ts && s.ts <= e.ts)
    )
      return { reason: 'marker' }
    const us = s.tts - b.tts
    const cpu = { execMs: us / 1000, wallMs: submitted - requested, traceUs: s.ts - b.ts }
    const frame = enclosing(main.get(threadOf(e)), e.ts)
    if (!frame || frame.ts > b.ts) return { reason: 'outside main frame', cpu }
    const id = frame.args.begin_frame_id
    const key = sequence(e, id)
    const flags = begins.get(key) ?? []
    const candidates = flags.filter((k) => {
      const r = k.args.frame_reporter
      return (
        r.state === 'STATE_PRESENTED_ALL' &&
        !r.has_missing_content &&
        !r.checkerboarded_needs_raster &&
        !r.checkerboarded_needs_record
      )
    })
    const r = one(candidates)
    if (!r)
      return {
        reason: candidates.length
          ? 'ambiguous presentation'
          : flags.length
            ? 'no complete presentation'
            : 'no reporter',
        cpu,
        id,
        states: flags.map((x) => x.args.frame_reporter.state),
      }
    const chain = spans.get(r)
    if (!chain || chain.submitted.ts < e.ts) return { reason: 'feedback', cpu, id }
    const stamp = row.marked + (chain.end.ts - e.ts) / 1000
    if (stamp < submitted || !Number.isFinite(stamp)) return { reason: 'clock', cpu, id }
    return {
      cpu,
      id,
      stamp,
      sameDraw: draws.has(key),
      compositorMs: (chain.end.ts - chain.submitted.ts) / 1000,
      compositorSubmitted: row.marked + (chain.submitted.ts - e.ts) / 1000,
      proof: [laneOf(r), id, chain.submitted.ts, chain.end.ts].join('/'),
    }
  }
}
