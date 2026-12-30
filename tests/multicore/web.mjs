import { scheduledCases, villageCases } from './schedules.mjs'
import { verifyWidths } from './widths.mjs'
export { attachWidthPort } from './widths.mjs'
import { verifyCheckpointWire, verifyWire } from './wire.mjs'
import { residentCases } from '../multi-world-resident.cases.ts'
import { recoveryCases } from '../multi-world-resident-recovery.cases.ts'
import { webWorldPool } from 'everlight-engine/worlds/web'
import { encode } from '../../packages/engine/src/cpu/wire.ts'
import { createCpuPool } from '../../packages/engine/src/cpu/internal.ts'
import { verifyWorlds } from './web-world.mjs'
import { webCpuPool } from 'everlight-engine/cpu/web'
import { asWorldPool } from 'everlight-engine/worlds'
import { createExecutionHost } from 'everlight-engine/execution'
import { executionCases } from '../execution-batch.cases.mjs'
import { seriesSource, seriesAdapter } from '../fixtures/execution/series.ts'
import { ResidentLaboratory } from '../../examples/multi-world-runtime/lab/resident.ts'
import { claimCpu } from '../../packages/engine/src/cpu/internal.ts'
import { claimWorld } from '../../packages/engine/src/worlds/view.ts'

const check = (ok, message) => {
  if (!ok) throw Error(message)
}
function equal(a, b, message = '') {
  check(Object.is(a, b), message + ' ' + String(a) + ' != ' + String(b))
}
function deepEqual(a, b, path = '') {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return equal(a, b, path)
  equal(a.constructor?.name, b.constructor?.name, path)
  const keys = Object.keys(a).sort()
  equal(JSON.stringify(keys), JSON.stringify(Object.keys(b).sort()), path)
  for (const key of keys) deepEqual(a[key], b[key], path + '/' + key)
}
const empty = { used: 0, retiring: 0, pending: 0, bytes: 0 }
const pool = (width) => webCpuPool(width, new URL('cpu-worker.js', location.href))
const cases = []
const test = (name, run) => cases.push({ name, run })
const assertions = Object.assign(check, {
  equal,
  deepEqual,
  throws(action, pattern) {
    try {
      action()
    } catch (error) {
      check(pattern.test(error.message), error.message)
      return
    }
    throw Error('Expected synchronous rejection')
  },
  async rejects(pending, pattern) {
    try {
      await pending
    } catch (error) {
      if (pattern) check(pattern.test(error.message), error.message)
      return
    }
    throw Error('Expected asynchronous rejection')
  },
})
function interceptingPorts(width) {
  let intercept
  const root = createCpuPool(width, 128 * 1024 * 1024, (_, receive, fail) => {
    const worker = new Worker(new URL('cpu-worker.js', location.href), { type: 'module' })
    worker.onmessage = ({ data }) => {
      if (!intercept) return receive(data)
      intercept(
        data,
        () => {
          if (!data.chunk) data.size = encode(data.value).size
          receive(data)
        },
        () => {
          worker.terminate()
          fail(new Error('injected slot loss'))
        },
      )
    }
    worker.onerror = fail
    return {
      send: (data, transfer) => worker.postMessage(data, transfer),
      async terminate() {
        worker.terminate()
      },
    }
  })
  return {
    root,
    pool: asWorldPool(root),
    route(fn) {
      intercept = fn
    },
  }
}
residentCases(
  test,
  assertions,
  (width) => webWorldPool(width, new URL('cpu-worker.js', location.href)),
  pool,
)
recoveryCases(test, assertions, interceptingPorts)
executionCases(test, { equal, deepEqual }, pool)
test('C1 • partial installation and delayed release at widths 1–16', () => verifyWidths())
test('C1/R2 • byte ceilings for messages and replies', () => verifyWire(assertions))
test('R2 • checkpoint bytes, reserved fields and transferred UTF-8 chunk boundaries', () =>
  verifyCheckpointWire(assertions))
test('B1–B4 / W3–W4 • broadcast, clocks and routing', verifyWorlds)
function refuses(action, code) {
  try {
    action()
  } catch (error) {
    return equal(error.data?.code, code)
  }
  throw Error('Expected ' + code)
}
test('C1/C3/C4 • exact limits, stale releases, protocol mismatch and close during startup', async () => {
  for (let width = 1; width <= 16; width++) {
    const root = pool(width),
      view = asWorldPool(root)
    refuses(() => claimCpu(root, width, 128 * 1024 ** 2 + 1), 'execution.workerCapacity')
    const full = claimCpu(root, width, 128 * 1024 ** 2)
    equal(root.inspect().bytes, 128 * 1024 ** 2)
    await full.release()
    const first = view.reserve()
    first()
    const second = view.reserve()
    first()
    refuses(() => claimWorld(view), 'world.workerBusy')
    second()
    const current = claimWorld(view)
    second()
    refuses(() => view.reserve(), 'world.workerBusy')
    const pending = current.call(0, 'resident', {}).then(
      () => false,
      () => true,
    )
    await Promise.all([root.close(), root.close()])
    equal(await pending, true)
    deepEqual(root.inspect(), empty)
  }
  const url = URL.createObjectURL(
    new Blob(['self.onmessage=()=>postMessage({version:0})'], { type: 'text/javascript' }),
  )
  const root = webCpuPool(1, new URL(url))
  try {
    const lease = claimCpu(root, 1)
    equal(
      await lease.call(0, 'execution', {}).then(
        () => '',
        (e) => e.data.code,
      ),
      'execution.workerProtocol',
    )
    await lease.release()
    deepEqual(root.inspect(), empty)
  } finally {
    await root.close()
    URL.revokeObjectURL(url)
  }
})
function displayCases(test, pool) {
  test('C2/W8 • shared root, partial views, stale and omitted displays', async () => {
    const root = pool(4),
      view = asWorldPool(root, 2),
      all = asWorldPool(root)
    const api = createExecutionHost([seriesAdapter()]).value
    const sessions = ['a', 'b', 'c', 'd'].map((id) => ({ scope: { id, generation: 1 }, config: 2 }))
    const source = seriesSource(sessions)
    const open = (workers) =>
      api.openExecutionBatch(source, { mode: 'parallel', pool: root, placement: 'sessions', workers })
    const full = claimWorld(all)
    equal((await open(4)).error.code, 'execution.workerBusy')
    equal((await open(2)).error.code, 'execution.workerBusy')
    await full.release()
    const first = (await open(4)).value
    refuses(() => claimWorld(all), 'world.workerBusy')
    await first.close()
    const lab = await ResidentLaboratory.open({ mode: 'parallel', pool: view })
    const batch = (await open(2)).value
    try {
      equal(root.inspect().used, 4)
      const [report] = await Promise.all([
        batch.advance(
          sessions.map(({ scope }) => ({
            scope,
            clock: 'sample',
            seq: 1,
            through: 1000000,
            inputs: [],
            cuts: {},
          })),
        ),
        lab.advance(),
      ])
      deepEqual(
        report.value.rows.map((r) => r.outputs),
        [[27], [27], [27], [27]],
      )
      await batch.close()
      equal(root.inspect().used, 2)
      await lab.split()
      equal(lab.worlds.length, 100)
      const original = lab.session
      let calls = 0,
        inject = ''
      lab.session = {
        ...original,
        async drive(input) {
          calls++
          const result = await original.drive(input)
          if (!inject || !result.ok) return result
          const shown = result.value.shown.slice()
          if (inject === 'omit') shown.pop()
          else if (inject === 'future') shown[0] = { ...shown[0], tick: shown[0].tick + 1 }
          else shown[0] = { ...shown[0], generation: 0 }
          inject = ''
          return { ok: true, value: { ...result.value, shown } }
        },
      }
      for (const intervention of ['omit', 'stale', 'future']) {
        const tick = lab.tick
        const count = calls
        inject = intervention
        await lab.advance()
        equal(calls, count + 2)
        equal(lab.tick, tick + 1)
        const log = structuredClone(lab.worlds[0].log)
        await lab.select([0, 1])
        deepEqual(lab.worlds[0].log, log)
        await lab.select([])
        equal(lab.tick, tick + 1)
      }
      await lab.close()
      const count = calls
      await lab.select([0, 1])
      equal(calls, count)
      deepEqual(root.inspect(), empty)
    } finally {
      await lab.close()
      await batch.close()
      await view.close()
      await all.close()
      await root.close()
    }
  })
}
displayCases(test, pool)
export async function verify(schedules = false) {
  if (schedules) villageCases(test, assertions, pool)
  if (schedules)
    scheduledCases(
      test,
      assertions,
      (receive, fail) => {
        const worker = new Worker(new URL('cpu-worker.js', location.href), { type: 'module' })
        worker.onmessage = ({ data }) => receive(data)
        worker.onmessageerror = fail
        worker.onerror = (event) => {
          event.preventDefault()
          fail(event)
        }
        return {
          send: (data, transfer) => worker.postMessage(data, transfer),
          async terminate() {
            worker.terminate()
          },
        }
      },
      128,
      displayCases,
    )
  const names = []
  for (const { name, run } of cases) {
    const cleanup = []
    try {
      await run({ after: (fn) => cleanup.push(fn) })
      names.push(name)
      console.log('PASS', name)
    } catch (e) {
      throw Error(name + ' ' + e.stack)
    } finally {
      for (const fn of cleanup) await fn()
    }
  }
  return { isolated: crossOriginIsolated, names }
}
