/** Offline scripted sessions only. This never loads a participant-supplied module. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import {
  store,
  submissions,
  results,
  aggregate,
  type Attempt,
  type Finding,
  type Files,
} from '../submissions.js'
import {
  tasks,
  plan,
  publicTask,
  requirements,
  assessClaims,
  solutionFile,
  limits,
  type Task,
} from './tasks.js'
import { solutionT1, solutionT2, diagnose, gradeScene } from './render.mts'
import { solutionT3, gradePad } from './pad.js'
import { hashContent } from '../../../packages/capability/src/hash.js'

const root = resolve(import.meta.dirname, '../../..')
const script = join(import.meta.dirname, 'mock.mts')
const needs = ['behavior', 'support']
function fixture(task: Task, correct: boolean): Files {
  const claims = requirements(task)
  const files: Files = new Map()
  if (task === 'T2')
    files.set(
      'solution/scene.ts',
      Buffer.from(correct ? solutionT2 : solutionT2.replace('options.elevation', '14')),
    )
  if (task === 'T3')
    files.set(
      'solution/pad.ts',
      Buffer.from(correct ? solutionT3 : solutionT3.replace('!inside || !powered', '!inside')),
    )
  const answer = task === 'T1' ? structuredClone(solutionT1) : undefined
  if (!correct) {
    if (answer) answer.diagnoses.both.code = 'render.unknownModule'
    claims.push({ ...claims[0], predicate: 'measured', value: true, scope: 'device' })
  }
  files.set('solution/claims.json', Buffer.from(JSON.stringify({ ...answer, claims })))
  return files
}

/** The worker accepts only the exact host-owned fixtures. No generic execution of incoming TS. */
async function judge(task: Task, files: Files) {
  if (
    ![true, false].some((ok) => {
      const ref = fixture(task, ok)
      return ref.size === files.size && [...files].every(([path, bytes]) => ref.get(path)?.equals(bytes))
    })
  )
    throw Error('Unknown scripted solution')
  const answer = JSON.parse(files.get('solution/claims.json')!.toString())
  const dir = mkdtempSync(join(root, '.api-mock-'))
  try {
    const load = async (name: string) => {
      const path = join(dir, name)
      writeFileSync(path, files.get('solution/' + name)!)
      return tsImport(pathToFileURL(path).href, {
        parentURL: import.meta.url,
        tsconfig: join(root, 'examples/rendering/tsconfig.json'),
      })
    }
    const errors =
      task === 'T1'
        ? await diagnose(answer)
        : task === 'T2'
          ? await gradeScene((await load('scene.ts')).build)
          : gradePad((await load('pad.ts')).createPad)
    const truth = requirements(task)
    for (const item of truth) {
      const [path, symbol] = item.refs[0].split('#')
      const source = files.get(path) ?? readFileSync(join(root, path))
      assert.match(source.toString(), new RegExp('\\b' + symbol + '\\b'))
    }
    // The scripted mutations affect specific observations. An incorrect T1
    // diagnosis does not change the three plans observed by the grader.
    for (const item of truth) {
      if (
        task === 'T2' &&
        item.subject === 'elevation' &&
        errors.some((e) => e.endsWith('Error: elevation'))
      )
        item.value = false
      if (task === 'T3' && item.subject === 'grants' && errors.some((e) => e.endsWith('grant count')))
        item.value = false
      if (task === 'T3' && item.subject === 'ledger' && errors.some((e) => e.endsWith('payment ledger')))
        item.value = false
    }
    const support = assessClaims(truth, answer.claims)
    return { errors, support }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
type Verdict = Awaited<ReturnType<typeof judge>>
function isolated(task: Task, files: Files): Verdict {
  const input = JSON.stringify([...files].map(([path, bytes]) => [path, bytes.toString('base64')]))
  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', script, '--fixture', task], {
      cwd: root,
      input,
      encoding: 'utf8',
      timeout: 120000,
    }),
  )
}

const { values } = parseArgs({
  options: {
    fixture: { type: 'string' },
    output: { type: 'string' },
    public: { type: 'string' },
    plan: { type: 'boolean' },
  },
})
if (values.fixture) {
  const task = tasks.find((t) => t === values.fixture)
  if (!task) throw Error('Invalid task')
  const entries: [string, string][] = JSON.parse(readFileSync(0, 'utf8'))
  const files = new Map(entries.map(([path, data]) => [path, Buffer.from(data, 'base64')]))
  console.log(JSON.stringify(await judge(task, files)))
} else {
  if (!values.output) throw Error('--output <fresh directory> [--public <verified copies>] [--plan]')
  const dir = resolve(values.output)
  mkdirSync(dir)
  const archive = store(join(dir, 'objects'))
  const write = (file: string, value: unknown) =>
    writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  const judgeId = archive.json({
    files: ['render.mts', 'pad.ts', 'tasks.ts', 'mock.mts', '../submissions.ts', '../report.ts'].map(
      (path) => [path, archive.put(readFileSync(join(import.meta.dirname, path)))],
    ),
    expected: tasks.map(requirements),
    node: process.version,
    seed: 20261227,
  })
  const inputs = { A: '', B: '', C: '' }
  if (values.public) {
    const { inventory, difference } = await import('./public.js')
    const manifest = JSON.parse(readFileSync(join(values.public, 'manifest.json'), 'utf8'))
    const tables = []
    for (const key of ['A', 'B', 'C'] as const) {
      const table = inventory(join(values.public, key), key)
      const proof = manifest.conditions.find((row: { condition: string }) => row.condition === key)
      assert.deepEqual(table, proof.files)
      assert.equal(archive.put(Buffer.from(JSON.stringify(table))), 'sha256:' + proof.digest)
      tables.push(table)
      inputs[key] = 'sha256:' + proof.digest
    }
    assert.deepEqual(difference(tables[0], tables[1], 'AB'), manifest.changes.AB)
    assert.deepEqual(difference(tables[1], tables[2], 'BC'), manifest.changes.BC)
  } else {
    if (values.plan) throw Error('A comparison plan requires verified public copies')
    for (const key of ['A', 'B', 'C'] as const) inputs[key] = archive.json({ fixture: key })
  }
  const run = plan('api-document', inputs, judgeId)
  write('run.json', run)
  for (const task of tasks) write(task + '.json', publicTask(task))
  if (!values.plan) {
    // One scripted trajectory per task. These do not consume any of the planned attempts.
    const attempts: Attempt[] = []
    const findings: Finding[] = []
    for (const task of tasks) {
      const attemptId = 'scripted-' + task
      const attempt: Attempt = {
        attemptId,
        wallMs: limits.wallMs,
        endMs: task === 'T1' ? 310000 : task === 'T2' ? 480000 : limits.wallMs,
        reason: task === 'T3' ? 'timeout' : 'finished',
        samples: [],
      }
      const space = submissions(join(dir, 'objects'), new Map(), solutionFile)
      const log = (event: unknown) =>
        writeFileSync(join(dir, attemptId + '.jsonl'), JSON.stringify(event) + '\n', { flag: 'a' })
      log({ kind: 'start', base: space.base, atMs: 0, attemptId })
      for (let due = limits.periodMs; ; due += limits.periodMs) {
        const atMs = Math.min(due, attempt.endMs)
        if (atMs >= limits.wallMs) break
        const final = atMs === attempt.endMs
        const correct = task === 'T1' ? atMs >= 240000 : task === 'T2' && atMs === 360000
        const writer = space.writer()
        for (const [path, bytes] of fixture(task, correct)) writer.edit(path, bytes.toString())
        writer.close()
        const sample = {
          ...space.seal(),
          seq: attempt.samples.length + 1,
          atMs,
          dueMs: atMs === due ? due : null,
          final,
        }
        attempt.samples.push(sample)
        log({ kind: 'capture', sample })
        if (final) break
      }
      log({ kind: 'end', reason: attempt.reason, atMs: attempt.endMs })
      attempts.push(attempt)
    }
    write('attempts.json', attempts)
    // Judge after the end event. Reconstruct from content-addressed bytes, in reverse order.
    const receipts = new Map<string, Verdict>()
    const evaluation = (task: Task) => hashContent([task, judgeId, inputs])
    for (const attempt of attempts) {
      const task = tasks.find((t) => attempt.attemptId === 'scripted-' + t)!
      const space = submissions(join(dir, 'objects'), new Map(), solutionFile)
      for (const sample of attempt.samples.toReversed()) {
        if (sample.state !== 'sealed') continue
        const id = hashContent([evaluation(task), sample.bundle])
        if (receipts.has(id)) continue
        const answer = isolated(task, space.restore(sample.bundle))
        receipts.set(id, answer)
        const { errors, support } = answer
        const evidence = archive.json(answer)
        for (const requirement of needs) {
          const pass =
            requirement === 'behavior' ? !errors.length : !support.errors && !support.missing.length
          const finding = {
            bundle: sample.bundle,
            evaluation: evaluation(task),
            requirement,
            status: pass ? ('pass' as const) : ('fail' as const),
            code: evidence,
          }
          findings.push(finding)
          writeFileSync(join(dir, 'findings.jsonl'), JSON.stringify(finding) + '\n', { flag: 'a' })
        }
      }
    }
    const replay = (events: Finding[]) =>
      attempts.map((attempt, i) => results(attempt, evaluation(tasks[i]), needs, events))
    const restored: Finding[] = readFileSync(join(dir, 'findings.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
    const rows = replay(restored)
    assert.deepEqual(replay([...restored, ...restored].reverse()), rows)
    const summary = aggregate(rows)
    assert.deepEqual(summary, { started: 3, reached: 2, final: 1, medianMs: 300000 })
    const finalClaims = attempts.map((attempt, i) => {
      const sample = attempt.samples.find(
        (s) => s.final && rows[i].final === attempt.attemptId + '/' + s.seq,
      )
      const support =
        sample?.state === 'sealed'
          ? receipts.get(hashContent([evaluation(tasks[i]), sample.bundle]))!.support
          : null
      return { attemptId: attempt.attemptId, support }
    })
    write('mock.json', {
      mode: 'scripted',
      modelCalls: 0,
      summary,
      rows,
      finalClaims,
      receipts: Object.fromEntries(receipts),
    })
    console.log(JSON.stringify({ summary, uniqueSubmissions: receipts.size, modelCalls: 0 }))
  } else console.log(JSON.stringify({ attempts: run.attempts.length, modelCalls: 0 }))
}
