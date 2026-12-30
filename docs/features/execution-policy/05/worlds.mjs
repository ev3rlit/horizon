// Untimed Node checkpoint reconstruction from the installed public API.
// Keep the actual images only after comparing them with the retained receipts.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { makeCase, drive, handles, take, equal } from '../04/cases.mjs'
import { digest } from '../../multicore-execution/04/common.mjs'
import { canonical } from '../../multicore-execution/04/canonical.mjs'

const dir = process.argv[2]
const read = (name) => JSON.parse(readFileSync(join(dir, name + '.json')))
const expected = read('villages')
const { rows, environment } = read('manifest')
const row = rows.find((r) => r.id === 'E2')
const checks = []
for (const policy of [row.A, row.B]) {
  const app = makeCase({ ...row, policy, logical: environment.logical })
  app.attach()
  try {
    const start = await app.open('world', 0)
    const original = [start.execution().owners[0].world]
    for (let i = 1; i <= 86; i++) take(await drive(start, original))
    take(await start.dispatch(app.split))
    const targets = handles(start, app.names)
    for (let i = 1; i <= row.settings.rounds; i++)
      take(await drive(start, targets, i === 1 ? app.seeds : {}))
    take(await drive(start, targets, {}, true))
    take(await start.dispatch({ verb: 'observe' }))
    const saved = await start.checkpoint()
    const checkpoint = await digest(Array.from(saved.data))
    equal(expected.checkpoints[policy], checkpoint, 'physical checkpoint')
    await start.close()
    const restored = await app.open('world', 0, saved, 2)
    const owners = handles(restored, app.names)
    const { records, commit, rows: published } = take(await drive(restored, owners))
    equal(expected.villages, published.length)
    for (const r of published) equal(207, r.steps)
    const frames = take(await drive(restored, owners, {}, true)).shown
    const resumed = await digest(canonical({ frames, records }))
    equal(expected.resumed, resumed, 'resumed projection')
    await restored.close()
    const { actual: to, learning } = restored.decision()
    equal('resumed', learning)
    equal(2, to)
    checks.push({
      policy,
      checkpoint,
      bytes: saved.data.byteLength,
      from: start.decision().actual,
      to,
      learning,
      commit,
      resumed,
    })
    mkdirSync(join(dir, 'worlds'), { recursive: true })
    writeFileSync(join(dir, 'worlds', policy + '.gz'), gzipSync(saved.data), { flag: 'wx' })
  } finally {
    await app.close()
    const { used, retiring, idle, pending, bytes } = app.inspect()
    equal([0, 0, 0, 0, 0], [used, retiring, idle, pending, bytes])
  }
}
console.log(JSON.stringify(checks, null, 2))
