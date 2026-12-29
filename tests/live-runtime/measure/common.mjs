import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, lstat, writeFile, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export const now = () => performance.now()
export const root = 'docs/features/live-authoring/verification/04'
export const build = 'artifacts/cli/dist/everlight.mjs'
export const changeId = (sequence) => ({ writer: 'rule', sequence })
export const target = (id, kind = 'game') => ({ kind, id, generation: 1 })
export const health = (sequence) => ({
  target: target('training'),
  changeId: changeId(sequence),
  operation: { kind: 'state', id: 'trainingHealth', expected: 101 - sequence, value: 100 - sequence },
})
export const shot = (v) => Math.round(v * 1000) / 1000
export const hash = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
export const percentile = (values, p = 0.95) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1]
export function sampleSeries(value) {
  assert.match(value, /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, 'Choose a new measurement directory name')
  return value
}
export async function unused(path) {
  await assert.rejects(lstat(path), { code: 'ENOENT' }, 'Measurement already exists at ' + path)
}
export async function save(path, object) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(object, (k, v) => (typeof v === 'number' ? shot(v) : v)) + '\n', {
    flag: 'wx',
  })
}
export async function until(test, ms = 5000) {
  const end = now() + ms
  while (!(await test())) {
    if (now() >= end) throw Error('Live evidence timed out: ' + String(test))
    await delay(4)
  }
}
export function observeChanges() {
  const changes = []
  const observeFrame = (transport, link) => {
    const received = now()
    const byOrder = new Map()
    return (phase, order) => {
      const time = now()
      if (phase === 'accepted') {
        const row = { order, transport, link, received, accepted: time }
        changes.push(row)
        byOrder.set(order, row)
      } else {
        const row = byOrder.get(order)
        if (row) {
          row.committed = time
          row.host = time - received
        }
      }
    }
  }
  return { changes, observeFrame }
}
export async function cli(file, verb, input) {
  const args = [build, verb, 'live', '--live', file, '--transport', 'http', '--json', '--file', '-']
  let stdout = '',
    stderr = ''
  const text = JSON.stringify(input)
  const start = now()
  const child = spawn(process.execPath, args, { timeout: 20000 })
  child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk))
  const closed = once(child, 'close')
  child.stdin.end(text)
  const [code] = await closed
  const elapsed = now() - start
  assert.equal(code, 0, stderr.slice(0, 200) + ' ' + stdout.slice(0, 230))
  const answer = JSON.parse(stdout)
  assert(answer.ok)
  assert.equal(answer.value.status, 'applied')
  return { value: answer.value, start, elapsed, pid: child.pid }
}
export async function verifyReleased(host) {
  const released = host.inspect()
  assert(
    Object.values(released).every((n) => n === 0),
    JSON.stringify(released),
  )
  await assert.rejects(lstat(dirname(host.file)), { code: 'ENOENT' })
  return released
}
export function receipt(value, i) {
  assert.equal(value.status, 'applied')
  assert.equal(value.order, i)
  assert.equal(value.changeId.sequence, i)
  assert.deepEqual(value.observed.Hero, { hp: 100 - i })
  assert.equal(value.revision, 0)
  return {
    n: i,
    hp: value.observed.Hero.hp,
    tick: value.tick,
    revision: value.revision,
    stateVersion: value.stateVersion,
  }
}
