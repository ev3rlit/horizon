// Descriptive run after the clock-only stop. Same B3, same workload,
// independent new ledger. Timings never change the list of requested pairs.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { sha } from '../verify.mjs'
import { adapt } from '../retest/prepare.mjs'
import {
  registered,
  archive,
  read,
  hash,
  slots,
  work,
  root,
  plan,
  seed,
  build,
  baseline,
  details,
  actual,
} from '../retest/schedule.mjs'
import { work as original } from '../followup/study.mjs'
import { nameOf } from '../retest/evidence.mjs'

export { root, archive, work, plan, build, baseline, details, actual, read, hash, nameOf }
export const here = import.meta.dirname
export const folder = (host) => join(here, 'data-' + host)
export const registry = join(here, 'run.json')
export const webSource = () => adapt(readFileSync(join(original, 'meter-web/main.mjs'), 'utf8'), false)
export function programs() {
  const v2 = registered()
  const web = read(join(archive, 'followup/bundles.json'))['meter-web']
  assert.equal(hash(join(original, 'meter-web/main.mjs')), web.hashes.main)
  const files = {
    ...v2.bundles,
    'meter-web': { original: web.hashes, hashes: { main: sha(webSource()) } },
  }
  for (const [name, entry] of Object.entries(v2.bundles))
    for (const [part, id] of Object.entries(entry.hashes))
      assert.equal(hash(join(work, name, part + '.mjs')), id)
  return files
}
export function schedule(host) {
  const targets = plan.conditions.filter((c) => c.host === host)
  const result = []
  const token = (kind, block, id, role) => sha([seed, 'observed', host, kind, block, id, role].join('/'))
  for (const [phase, rounds] of [
    ['calibration', 5],
    ['product', 23],
    ['diagnostic', host === 'node' ? 1 : 0],
  ]) {
    for (let block = 1; block <= rounds; block++) {
      const entries = targets.flatMap((c) => {
        const roles =
          phase === 'calibration' ? c.controls.map((k) => k + k) : [phase === 'product' ? 'AB' : 'trace']
        return roles.map((role) => ({ id: c.id, role, key: token('queue', block, c.id, role) }))
      })
      for (const { id, role } of entries.toSorted((a, b) => (a.key < b.key ? -1 : 1))) {
        const ref = slots.filter((s) => s.id === id && s.role === role && s.block === block)
        const stage =
          role === 'trace' ? 'P3' : id === 'worldProfile-100-4' ? 'P1' : role === 'AB' ? 'P2' : 'P0'
        const orders =
          host === 'node'
            ? ref.map((s) => s.order)
            : parseInt(token('order', block, id, role)[0], 16) % 2
              ? ['BA', 'AB']
              : ['AB', 'BA']
        assert.deepEqual(orders.toSorted(), ['AB', 'BA'])
        for (const order of orders)
          result.push({ host, no: result.length + 1, stage, id, role, block, order })
      }
    }
  }
  assert.equal(result.length, plan.limits[host].maxNew)
  return result
}
export const queue = { node: schedule('node'), web: schedule('web') }
export function expected() {
  const sources = Object.fromEntries(
    [
      'plan.mjs',
      'collect.mjs',
      'validate.mjs',
      '../retest/registration.json',
      '../retest/tables/closure.json',
      '../followup/chrome.mjs',
      '../followup/environment.mjs',
    ].map((file) => [file, hash(join(here, file))]),
  )
  return {
    protocol: 'observed-04',
    seed,
    reason:
      'User requested actual measurements, with clock, load, same-path variation and speed targets retained as context only.',
    build: build.source,
    tree: build.tree,
    sources,
    programs: programs(),
    queue,
    timing: { node: 10800, web: 5400, reserve: 600 },
    historical: 810,
  }
}
export function confirm() {
  const doc = read(registry)
  assert.deepEqual(doc, expected())
  return doc
}
if (import.meta.main) {
  assert(['--register', '--check'].includes(process.argv[2]))
  if (process.argv[2] === '--register') {
    assert(!existsSync(folder('node')) && !existsSync(folder('web')))
    writeFileSync(registry, JSON.stringify(expected(), null, 2) + '\n', { flag: 'wx', flush: true })
  }
  confirm()
  console.log('Observed 04', hash(registry), 'Node', queue.node.length, 'Chrome', queue.web.length)
}
