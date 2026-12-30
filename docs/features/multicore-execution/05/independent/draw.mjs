// One independent draw after fixing the engine and workload. Do not resample.
import { randomInt, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { inputId } from '../../04/identity.mjs'

const tree = inputId('dist/multicore-04/checkpoint/C2')
assert.equal(tree, 'fbbc8ee391ae39b566220e8dd96858056284edef765afbb05587397061bd9481')
const draw = () => {
  const count = randomInt(19, 30),
    workers = randomInt(2, 5)
  const owners = randomInt(6, 10),
    slots = randomInt(2, 5)
  return {
    broadcast: {
      inputs: [randomInt(1, 5), 0, -randomInt(1, 5), randomInt(1, 4), -1],
      restoreAfter: randomInt(25, 61),
      ticks: 100,
      adds: 1,
      cases: [
        { rows: randomInt(33, 256), selected: 'batch' },
        { rows: randomInt(8193, 9000), selected: 'scalar' },
      ],
    },
    worlds: {
      count,
      workers,
      auto: 'serial',
      parallel: 'resident',
      distribution: Array.from({ length: workers }, (_, j) =>
        Math.floor((count + workers - 1 - j) / workers),
      ),
      splitTick: 86,
      restoreAfter: randomInt(41, 61),
      rounds: 100,
    },
    sessions: {
      grid: randomInt(18, 23),
      owners,
      slots,
      assignment: Array.from({ length: owners }, (_, j) => j % slots),
      generation: randomInt(10, 26),
      checkpointAfter: randomInt(35, 50),
      through: randomInt(74, 90),
      auto: 'serial',
      parallel: 'sessions',
    },
    prepare: {
      grid: randomInt(35, 51),
      slots: 2,
      reverseAt: randomInt(6, 12),
      retryAt: randomInt(30, 53),
      through: randomInt(72, 96),
      auto: 'serial',
      parallel: 'prepare',
    },
  }
}
const plan = {
  tree,
  engines: ['node', 'web'],
  orders: ['AB', 'BA', 'AB', 'BA', 'AB'],
  performance: { broadcast: [50, 500], worlds: [20, 100], sessions: [20, 100], prepare: [20, 100] },
  paths: ['broadcast opt-in', 'unmeasured auto', 'forced parallel'],
  chrome: [
    ['sessions', 32, 4],
    ['executionProfile', 32, 4],
    ['sessions', 32, 1],
    ['prepare', 64, 2],
    ['prepare', 64, 1],
  ],
}
const path = join(import.meta.dirname, 'fresh.json')
if (process.argv[2] === '--draw')
  writeFileSync(
    path,
    JSON.stringify({ ...plan, drawnAt: new Date().toISOString(), fresh: draw() }, null, 2) + '\n',
    { flag: 'wx' },
  )
const raw = readFileSync(path)
const { drawnAt, fresh, ...sealed } = JSON.parse(raw)
assert.deepEqual(sealed, plan)
console.log(createHash('sha256').update(raw).digest('hex'), drawnAt, fresh)
