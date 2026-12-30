// A performance measurement is an observation. Do not use clock, load, speed,
// noise or order as a reason to suppress or replace an observation.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { inputId } from '../identity.mjs'
import { reserve } from '../followup/environment.mjs'
import { pageForMeter, sampleClock } from '../followup/chrome.mjs'
import { calibrate, observe, machine, safe, stamp } from '../retest/environment.mjs'
import { save, writer, journal } from '../retest/journal.mjs'
import { reference, ns } from '../retest/evidence.mjs'
import { check } from './validate.mjs'
import {
  root,
  work,
  here,
  read,
  hash,
  confirm,
  webSource,
  registry,
  folder,
  queue,
  build,
  baseline,
  details,
  actual,
  nameOf,
} from './plan.mjs'

const [mode, host, number] = process.argv.slice(2)
assert(['--run', '--pair'].includes(mode) && ['node', 'web'].includes(host))
const dir = folder(host),
  runId = hash(registry),
  list = queue[host]
const lock = join(work, '../active.lock')
const readEvents = () =>
  readFileSync(join(dir, 'events.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse)
const deadline = (events) => events[0].until
function verifySource() {
  assert.equal(inputId(root), build.tree)
  assert.equal(hash(join(root, 'package-lock.json')), baseline.lockfile.sha256)
  assert.equal(
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    baseline.revision,
  )
}
function cpu() {
  const cores = cpus()
  let busy = 0,
    idle = 0
  for (const { times: t } of cores) {
    busy += t.user + t.nice + t.sys + t.irq
    idle += t.idle
  }
  return { ms: performance.now(), at: Date.now(), cores: cores.length, busy, idle, user: 0, system: 0 }
}
async function browser(slot, d, start) {
  const body = webSource()
  const marks = {}
  await pageForMeter(async (page, version, verifyPage) => {
    d.chrome = version
    let served = 0
    await page.route('**/main.mjs', (route) => {
      served++
      return route.fulfill({ status: 200, body, contentType: 'text/javascript' })
    })
    await page.exposeFunction('outerMark', async (label, choice, open) => {
      assert.equal(choice, actual(slot, label))
      if (open) {
        assert(!marks[label])
        marks[label] = { choice, start: cpu() }
      } else {
        const a = marks[label]
        a.end = cpu()
        if (a.end.ms - a.start.ms < 1000) {
          await delay(Math.ceil(1001 - a.end.ms + a.start.ms))
          a.padded = cpu()
        }
      }
    })
    await page.evaluate(
      async ({ cfg, role }) => {
        const mod = await import('/main.mjs')
        globalThis.aaProbe = {
          async measure(label, arm) {
            const choice = role === 'AA' ? 'A' : label
            await globalThis.outerMark(label, choice, true)
            const result = await arm(choice)
            await globalThis.outerMark(label, choice, false)
            result.data.actual = choice
            return result
          },
        }
        globalThis.runObserved = await mod.setup(cfg)
      },
      {
        cfg: { ...d.cfg, build: build.source, platform: 'web', host: version, pilot: false },
        role: slot.role,
      },
    )
    assert.equal(served, 1)
    const probe = async () => {
      const { consecutive, empty, secure, isolated, cores } = await sampleClock(page)
      assert(secure && isolated && cores === baseline.machine.threads)
      Object.assign(d, { secure, isolated, cores })
      return { consecutive: ns(consecutive), empty: ns(empty) }
    }
    d.pre = await probe()
    start()
    d.arms = marks
    d.pair = await page.evaluate((order) => globalThis.runObserved(order), slot.order)
    d.post = await probe()
    verifyPage()
    assert.equal(served, 1)
  })
}
async function pair() {
  const events = readEvents(),
    append = writer(dir, events)
  const slot = list[+number - 1],
    no = slot.no
  const doc = read(registry)
  const request = events.at(-1)
  assert.equal(request.kind, 'request')
  assert.equal(request.no, no)
  assert.equal(events[0].registry, runId)
  assert.equal(read(lock).pid, process.ppid)
  assert.equal(process.ppid, request.owner)
  assert.equal(events.filter((e) => e.kind === 'pending').length, no - 1)
  assert.deepEqual(doc.queue[host][no - 1], slot)
  const bundle = host === 'web' ? 'meter-web' : nameOf(slot)
  const d = {
    slot,
    cfg: details(slot.id).cfg,
    pid: process.pid,
    origin: performance.timeOrigin,
    machine: machine(),
    bundle,
    hashes: doc.programs[bundle].hashes,
    registry: runId,
    opened: stamp(),
  }
  let pending = false
  function start() {
    d.before = stamp()
    safe(d.before)
    d.startLoad = loadavg()
    assert(!pending && Date.now() < deadline(events))
    append('pending', { no })
    pending = true
  }
  try {
    safe(d.opened)
    reference(slot.id)
    if (host === 'node') {
      for (const [part, digest] of Object.entries(d.hashes))
        assert.equal(hash(join(work, bundle, part + '.mjs')), digest)
      const mod = await import(pathToFileURL(join(work, bundle, 'main.mjs')))
      const run = await mod.setup({
        ...d.cfg,
        build: build.source,
        platform: host,
        host: process.version,
        pilot: false,
      })
      d.pre = calibrate()
      start()
      await observe(slot, d.cfg, run, d)
      d.post = calibrate()
    } else await browser(slot, d, start)
    d.endLoad = loadavg()
    d.after = stamp()
    const record = JSON.parse(JSON.stringify(d))
    check(slot, record, doc)
    const ref = save(dir, 'pair-' + no, record)
    append('complete', { no, ref })
    if (no < 5 || no % 5 === 0 || slot.id === 'worldProfile-100-4' || slot.role === 'trace') {
      const p95 = (a) => a.elapsed.toSorted((a, b) => a - b)[Math.ceil(0.95 * a.elapsed.length) - 1]
      console.log(
        new Date().toISOString(),
        host,
        no + '/' + list.length,
        slot.id,
        slot.role,
        slot.order,
        'p95 us',
        p95(d.pair.A),
        p95(d.pair.B),
      )
    }
  } catch (e) {
    const ref = save(dir, 'fault-' + no + '-' + request.seq, {
      record: d,
      error: String(e.message).slice(0, 1000),
    })
    append('fault', { no, pending, ref })
    throw e
  }
}
async function run() {
  const release = reserve('observed-' + host)
  try {
    const started = Date.now()
    const doc = confirm()
    verifySource()
    machine()
    if (!existsSync(dir)) {
      mkdirSync(dir)
      writer(dir)('open', {
        host,
        started,
        registry: runId,
        until: started + (doc.timing[host] - doc.timing.reserve) * 1000,
        point: stamp(),
      })
    }
    let events = journal(dir)
    assert.equal(events[0].registry, runId)
    assert.equal(events[0].host, host)
    if (events.at(-1).kind === 'closed') {
      console.log(host, 'already closed')
      return
    }
    assert(
      !events.some((e) => e.kind === 'fault' && e.pending),
      'charged error: inspect original receipt',
    )
    const used = events.filter((e) => e.kind === 'pending')
    assert.equal(used.length, events.filter((e) => e.kind === 'complete').length)
    assert(used.every((e, i) => e.no === i + 1))
    for (const slot of list.slice(used.length)) {
      const left = deadline(events) - Date.now()
      if (left <= 0) break
      writer(dir, events)('request', { no: slot.no, owner: process.pid })
      const result = spawnSync(
        process.execPath,
        ['--expose-gc', join(here, 'collect.mjs'), '--pair', host, String(slot.no)],
        {
          cwd: root,
          timeout: left,
          stdio: 'inherit',
        },
      )
      events = readEvents()
      if (result.status !== 0)
        throw (
          result.error ??
          Error('inspect ' + host + ' ' + slot.no + ' ' + (result.signal ?? result.status))
        )
      assert.equal(events.at(-1).kind, 'complete')
      assert.equal(events.at(-1).no, slot.no)
    }
    events = journal(dir)
    verifySource()
    confirm()
    const count = events.filter((e) => e.kind === 'complete').length
    writer(dir, events)('closed', { count, reason: count === list.length ? 'planned' : 'time' })
    console.log(host, 'closed', count, 'elapsed seconds', (Date.now() - events[0].started) / 1000)
  } finally {
    release()
  }
}
if (mode === '--run') await run()
else await pair()
