/** Print the per-setting gates from the committed records, without a browser.
 * An absent order test remains missing. Never substitute a partial timing run. */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { revisionFor } from './builds'
import type { compare } from './compare'
import { decide } from './decision'
import { paired, summary, type PairLog } from './pairs'
import type { Result } from './series'
import { reviewCapture, type aggregate } from './trials'
import type { Height, Api, Mode } from './route'

type RecordSet = {
  api: Api
  mode: Mode
  version: string
  input: string
  height: Height
  qualified: boolean
  capture: Result
  comparison: ReturnType<typeof compare> | null
  summary: ReturnType<typeof aggregate> | null
}
const dir = 'docs/features/graphics/v1/measurements'
const read = (file: string) => JSON.parse(gunzipSync(readFileSync(join(dir, file))).toString())
function checkOrders(orders: PairLog, a: RecordSet, b: RecordSet) {
  if (
    orders.input !== b.input ||
    orders.version !== b.version ||
    orders.height !== b.height ||
    orders.mode !== b.mode ||
    orders.api !== b.api ||
    orders.qualified !== b.qualified ||
    orders.visits.length !== 4 ||
    new Set(orders.visits.map((r) => r.id)).size !== 4
  )
    throw Error('Different control configuration')
  const values = orders.visits.map((visit, i) => {
    const source = i === 0 || i === 3 ? a : b
    const record = source.capture
    const { name, rows, hash, capture } = visit.data
    if (
      name !== ['AB-A', 'AB-B', 'BA-B', 'BA-A'][i] ||
      visit.data.mode !== b.mode ||
      (i > 0 && visit.started < orders.visits[i - 1].started) ||
      visit.driver !== record.driver ||
      visit.browser !== record.browser ||
      visit.input !== b.input ||
      visit.api !== b.api ||
      visit.height !== b.height ||
      !isDeepStrictEqual(visit.gpu.adapter, record.gpu.adapter) ||
      hash !== record.data.start.hash ||
      capture !== record.id ||
      visit.build.revision !== revisionFor(source.version) ||
      visit.build.version !== source.version ||
      (record.build && record.build.script !== visit.build.script) ||
      rows.some((r) =>
        r.valid
          ? !!r.missing || r.submissions.length !== 1 || r.submissions[0] !== r.seq + 1
          : !r.missing,
      )
    )
      throw Error('Changed control leg ' + name)
    const result = summary(rows)
    if (!isDeepStrictEqual(visit.data.summary, result)) throw Error('Bad idle summary')
    return result
  })
  const first = paired(values[0], values[1], orders.qualified),
    last = paired(values[3], values[2], orders.qualified)
  if (
    !isDeepStrictEqual(first, orders.first) ||
    !isDeepStrictEqual(last, orders.last) ||
    orders.pass !== (first.pass && last.pass)
  )
    throw Error('Wrong AB/BA conclusion')
  return { first, last }
}

for (const file of readdirSync(dir).sort()) {
  if (!/^web(gpu|gl2)-(720|1080)-\w+-\w+\.json\.gz$/.test(file) || file.endsWith('-baseline.json.gz'))
    continue
  const b: RecordSet = read(file)
  const { api, mode, height, version, comparison } = b
  const a: RecordSet = read([api, height, mode, 'baseline'].join('-') + '.json.gz')
  if (
    file !== [api, height, mode, version].join('-') + '.json.gz' ||
    a.api !== api ||
    a.mode !== mode ||
    a.height !== height ||
    a.version !== 'baseline' ||
    b.input !== a.input ||
    a.qualified !== b.qualified ||
    !a.summary ||
    b.capture.build.revision !== revisionFor(version) ||
    b.capture.browser !== a.capture.browser ||
    !isDeepStrictEqual(b.capture.gpu.adapter, a.capture.gpu.adapter) ||
    !comparison ||
    comparison.reference !== a.capture.id ||
    comparison.comparison !== b.capture.id ||
    comparison.input !== b.input ||
    (b.qualified && !b.summary)
  )
    throw Error('Unmatched settings ' + file)
  const base = reviewCapture(a, a.capture),
    current = reviewCapture(b, b.capture)
  if (
    comparison.stable !== current.metrics.deviation <= base.metrics.deviation ||
    comparison.reveal !== current.metrics.revealed.p95 <= base.metrics.revealed.p95 ||
    comparison.light !== (current.light === base.light)
  )
    throw Error('Inconsistent image report')
  const control = file.replace('.json.gz', '.controls.json.gz')
  const orders = existsSync(join(dir, control)) ? checkOrders(read(control), a, b) : null
  const result = decide(a.summary, b.summary, comparison, orders)
  console.log([api, height, mode, version].join(' '), JSON.stringify(result))
}
