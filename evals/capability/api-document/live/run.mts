import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { hashContent } from '../../../../packages/capability/src/hash.js'
import { limits, requirements, tasks } from '../tasks.js'
import { solutionT1, solutionT2 } from '../render.mts'
import { solutionT3 } from '../pad.js'
import { openCodex } from './codex.mts'
import {
  openCopy,
  loadRelease,
  release,
  destination,
  frozenJudge,
  lanes,
  read,
  root,
} from './release.mts'
import { runSession } from './session.mts'
import { summarize } from './report.mts'

const { values } = parseArgs({
  options: {
    preflight: { type: 'boolean' },
    'check-account': { type: 'boolean' },
    run: { type: 'boolean' },
    'allow-ai': { type: 'boolean' },
    resume: { type: 'boolean' },
    limit: { type: 'string' },
    report: { type: 'boolean' },
    audit: { type: 'boolean' },
    binary: { type: 'string' },
  },
})
const modes = [values.preflight, values.run, values.report, values.audit].filter(Boolean)
if (
  modes.length > 1 ||
  (values.run !== values['allow-ai'] && (values.run || values['allow-ai'])) ||
  (!values.run && (values.resume || values.limit)) ||
  (!values.preflight && values['check-account'])
)
  throw Error(
    'Use --run --allow-ai explicitly, or use --preflight [--check-account], --report, --audit or no flags',
  )
const count = Number(values.limit ?? limits.attempts)
if (!Number.isSafeInteger(count) || count < 1 || count > limits.attempts)
  throw Error('Invalid invocation limit')
const input = loadRelease(values.binary)
const { spec } = input
const fingerprint = hashContent(spec)
const proof = join(release, 'preflight-04a-' + fingerprint.slice(7) + '.json')
const file = (path: string, data: unknown, exclusive = false) => {
  const temp = exclusive ? path : path + '.tmp'
  writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', {
    flag: exclusive ? 'wx' : 'w',
    flush: true,
    mode: 0o600,
  })
  if (!exclusive) renameSync(temp, path)
}

async function check() {
  const expected = read(join(root, 'docs/features/api-document/v2/evidence.json'))
  const actual = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      join(import.meta.dirname, '../verify.mjs'),
      release,
      join(release, 'public-api.log'),
    ],
    { cwd: root, encoding: 'utf8', timeout: 180_000 },
  )
  assert.deepEqual(JSON.parse(actual), expected)
  const isolated = await frozenJudge(input)
  const controls = []
  try {
    for (const [i, task] of tasks.entries()) {
      const lane = lanes[i]
      const session = openCopy(input, lane)
      try {
        for (const good of [true, false]) {
          const answer = structuredClone(solutionT1)
          if (!good) answer.diagnoses.both.code = 'render.unknownModule'
          const files = new Map([
            [
              'solution/claims.json',
              Buffer.from(
                JSON.stringify({
                  ...(task === 'T1' ? answer : {}),
                  claims: requirements(task),
                }),
              ),
            ],
          ])
          if (task === 'T2')
            files.set(
              'solution/scene.ts',
              Buffer.from(good ? solutionT2 : solutionT2.replace('options.elevation', '14')),
            )
          if (task === 'T3')
            files.set(
              'solution/pad.ts',
              Buffer.from(good ? solutionT3 : solutionT3.replace('!inside || !powered', '!inside')),
            )
          const receipt = await isolated.judge(task, session.copy, files)
          if (good)
            assert.deepEqual(receipt, {
              errors: [],
              support: { total: requirements(task).length, errors: 0, missing: [] },
            })
          else {
            assert.match(
              receipt.errors.join('\n'),
              [/both first diagnostic/, /Error: elevation/, /grant count/][i],
            )
            if (task !== 'T1') assert.ok(receipt.support.errors > 0)
          }
          controls.push({ lane, task, good, receipt })
        }
        session.verify()
        if (values['check-account'] && i === 0) {
          const agent = await openCodex(session.desk, spec.runner.codex.path)
          try {
            console.log(JSON.stringify(agent.settings))
          } finally {
            agent.close()
          }
        }
      } finally {
        session.close()
      }
    }
    const result = { fingerprint, modelCalls: 0, originalJudge: spec.originalJudge, controls }
    file(proof, result)
    console.log(JSON.stringify(result))
  } finally {
    isolated.close()
  }
}

function lock() {
  const path = join(destination, 'running.pid')
  if (existsSync(path) && values.resume) {
    const pid = Number(readFileSync(path, 'utf8'))
    assert.ok(Number.isSafeInteger(pid) && pid > 1)
    try {
      process.kill(pid, 0)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') unlinkSync(path)
      else throw e
    }
  }
  writeFileSync(path, String(process.pid), { flag: 'wx' })
  return () => unlinkSync(path)
}

async function measure() {
  const preflight = read(proof)
  assert.equal(preflight.fingerprint, fingerprint)
  assert.equal(preflight.modelCalls, 0)
  assert.equal(preflight.controls.length, 6)
  if (!values.resume) {
    mkdirSync(destination, { mode: 0o700 })
    file(join(destination, 'plan.json'), spec, true)
  }
  const releaseLock = lock()
  const stop = new AbortController()
  const cancel = () => stop.abort()
  process.on('SIGTERM', cancel)
  process.on('SIGINT', cancel)
  try {
    const frozen = await frozenJudge(input)
    try {
      for (let n = 0; ; n++) {
        const report = await summarize(destination, input, frozen.judge, { recover: values.resume })
        file(join(destination, 'summary.json'), report)
        const next = report.next
        const last = report.rows.at(-1)
        console.log(
          JSON.stringify({
            started: report.rows.length,
            judged: report.valid.started,
            remaining: report.missing.length,
            last: last?.trial.attemptId,
            reason: last?.reason,
            error: last?.error,
            next: next?.attemptId,
          }),
        )
        if (!next || n >= count || stop.signal.aborted) return
        if (report.rows.length >= 3 && report.rows.slice(-3).every((r) => r.reason === 'infraError'))
          throw Error('Three consecutive infrastructure failures')
        if (n > 0 && last?.reason === 'infraError')
          throw Error('Check infrastructure before using a retry')
        const session = openCopy(input, next.condition)
        try {
          const agent = await openCodex(session.desk, spec.runner.codex.path, true)
          try {
            if (stop.signal.aborted) return
            await runSession(destination, next, session.copy, agent, stop.signal)
            session.verify()
          } finally {
            agent.close()
          }
        } finally {
          session.close()
        }
      }
    } finally {
      frozen.close()
    }
  } finally {
    process.off('SIGTERM', cancel)
    process.off('SIGINT', cancel)
    releaseLock()
  }
}

if (values.preflight) await check()
else if (values.run) await measure()
else if (values.report || values.audit) {
  const frozen = values.audit ? await frozenJudge(input) : undefined
  try {
    const report = await summarize(destination, input, frozen?.judge, { audit: values.audit })
    assert.deepEqual(report, read(join(destination, 'summary.json')))
    console.log(
      JSON.stringify({
        fingerprint,
        audited: !!frozen,
        modelCalls: 0,
        unique: report.unique,
        valid: report.valid,
        remaining: report.missing,
        totals: report.totals,
      }),
    )
  } finally {
    frozen?.close()
  }
} else console.log(JSON.stringify({ fingerprint, modelCalls: 0, ...spec }, null, 2))
