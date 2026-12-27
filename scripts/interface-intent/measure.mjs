import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrtime } from 'node:process'
import {
  base,
  checkRow,
  controls,
  hash,
  json,
  protocol,
  recalculate,
  schedule,
  source,
} from './protocol.mjs'
import { coreHash, environment, git, options, requireCleanSource, scratch } from './prepare.mjs'

const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })

export function verify(stage = '04a') {
  const dir = join(base, stage)
  assert.equal(json(join(dir, 'context.json')).stage, stage)
  const summary = recalculate(dir)
  assert.deepEqual(summary, json(join(dir, 'summary.json')))
  return summary
}

// Run the child in a new V8 instance. Flush the partial run even if a control fails.
async function worker(dir, position, tmp) {
  const { input, run } = schedule[position]
  const file = join(dir, input + '-' + run + '.jsonl')
  assert.ok(!existsSync(file))
  const start = hrtime.bigint()
  const { fixtures, sample } = await import('./sample.mjs')
  const cases = await fixtures(input, tmp, json(join(dir, 'context.json')))
  const initNs = Number(hrtime.bigint() - start)
  const lines = [JSON.stringify({ input, run, pid: process.pid, initNs })]
  try {
    for (let index = 0; index < protocol.warmup + protocol.samples; index++) {
      const row = sample(index, cases)
      checkRow(input, index, row)
      lines.push(JSON.stringify(row))
    }
  } catch (error) {
    console.error('First mismatch', { input, run, index: lines.length - 1 })
    throw error
  } finally {
    writeFileSync(file, lines.join('\n') + '\n', { flag: 'wx' })
  }
}

function measure(stage) {
  assert.match(stage, /^04(?:a|b-[123])$/)
  const dir = join(base, stage)
  assert.ok(!existsSync(dir), 'Set already started. Use verify to recalculate saved data.')
  const { tmp, ...ready } = json(join(scratch, 'ready.json'))
  assert.equal(ready.head, requireCleanSource())
  assert.deepEqual(ready.environment, environment())
  for (const name of ['before', 'off']) {
    assert.equal(coreHash(join(tmp, name, 'dist/core')), ready.build[name].js)
    for (const file of ['direct.ts', 'scout-domain.ts', 'shop-network.ts'])
      assert.deepEqual(
        readFileSync(join(tmp, name, 'control/examples/interface-intent', file)),
        readFileSync(join('examples/interface-intent', file)),
      )
  }
  assert.equal(ready.build.before.js, controls.beforeJs)
  const driver = hash(readFileSync(new URL('./sample.mjs', import.meta.url)))
  if (stage === '04a') {
    git('diff', '--exit-code', source, 'HEAD', '--', 'packages/engine/src')
    assert.equal(ready.build.off.js, controls.sourceJs)
  } else {
    verify()
    const reference = json(join(base, '04a/context.json'))
    assert.deepEqual(ready.environment, reference.environment)
    assert.equal(driver, reference.driver)
  }
  // Creating this directory consumes the set, including a stopped or interrupted one.
  mkdirSync(base, { recursive: true })
  mkdirSync(dir)
  save(join(dir, 'context.json'), {
    stage,
    started: new Date().toISOString(),
    driver,
    protocol,
    ...ready,
  })
  for (const [i, job] of schedule.entries()) {
    console.log(job)
    execFileSync(process.execPath, [...options, import.meta.filename, 'worker', dir, String(i), tmp], {
      stdio: 'inherit',
    })
  }
  const summary = recalculate(dir)
  save(join(dir, 'summary.json'), summary)
  return summary
}

if (process.argv[1] === import.meta.filename) {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === 'worker') await worker(...args)
  else {
    const summary = mode === 'verify' ? verify(args[0]) : measure(mode)
    console.log(JSON.stringify(summary, null, 2))
  }
}
