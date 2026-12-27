/** Explicit, offline-only job. A report is data. It never selects a module or command. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  executionDifference,
  key,
  prepare,
  readReport,
  specifications,
  summarize,
} from '../packages/capability/src/evidence.ts'
import { hashContent } from '../packages/capability/src/hash.ts'

const root = resolve(import.meta.dirname, '..')
const { values } = parseArgs({
  options: {
    output: { type: 'string' },
    case: { type: 'string' },
    merge: { type: 'string' },
  },
})
if (!values.output)
  throw Error('Expected --output <report.json> [--case id@variant] [--merge previous.json]')
const output = resolve(values.output)
const dir = dirname(output)
const all = specifications(root)
const name = ({ cell }) => cell.example + '@' + cell.variant
const selected = new Set(
  all.filter((spec) => values.case === undefined || name(spec) === values.case).map(name),
)
if (!selected.size) throw Error('Unknown example or variant: ' + values.case)
for (const spec of all)
  if (selected.has(name(spec)) && spec.input.compare)
    selected.add(spec.cell.example + '@' + spec.input.compare)
const items = prepare(
  root,
  all.filter((spec) => selected.has(name(spec))),
)
for (const item of items) if (!item.current) throw Error(key(item.cell) + ': ' + item.error)
const results = values.merge ? readReport(resolve(values.merge)) : new Map()
const scratch = mkdtempSync(join(tmpdir(), 'api-checks-'))
function save(ref, bytes) {
  const dest = join(dir, ref)
  try {
    writeFileSync(dest, bytes, { flag: 'wx' })
  } catch (error) {
    if (error.code !== 'EEXIST' || !readFileSync(dest).equals(Buffer.from(bytes))) throw error
  }
}
function run({ def, cell }) {
  const cwd = dirname(resolve(root, def.project))
  let project = resolve(root, def.project)
  if (def.aliases) {
    const paths = Object.fromEntries(
      Object.entries(def.aliases).map(([k, path]) => [k, [resolve(root, path)]]),
    )
    const file = join(scratch, 'tsconfig.json')
    writeFileSync(file, JSON.stringify({ extends: project, compilerOptions: { paths } }))
    project = file
  }
  const args = [cell.variant, cell.profile, cell.scope, cell.example]
  const script = `
    import {observe} from ${JSON.stringify(resolve(root, def.adapter))}
    import {writeFileSync} from 'node:fs'
    const response = await observe(...JSON.parse(process.argv[1]))
    writeFileSync(process.argv[2], JSON.stringify(response))
  `
  const file = join(scratch, 'result.json')
  rmSync(file, { force: true })
  execFileSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script, JSON.stringify(args), file],
    {
      cwd,
      env: { ...process.env, TSX_TSCONFIG_PATH: project },
      timeout: 90000,
    },
  )
  return JSON.parse(readFileSync(file, 'utf8'))
}
try {
  mkdirSync(join(dir, 'records'), { recursive: true })
  for (const [id, previous] of results) {
    if (!all.some((spec) => key(spec.cell) === id)) throw Error('Unknown prior result: ' + id)
    const { ref } = previous.result.artifact
    save(ref, readFileSync(join(dirname(resolve(values.merge)), ref)))
  }
  for (const item of items) {
    const { cell, inputs, expected } = item
    let answer
    try {
      answer = run(item)
    } catch (error) {
      const difference = String(error).replaceAll(root, '.').replaceAll(scratch, '<temp>').slice(0, 2000)
      answer = {
        observed: { outcome: 'error', facts: [{ kind: 'error', id: 'runner', value: difference }] },
        difference,
      }
    }
    const { check, bytes } = summarize({
      ...cell,
      inputs,
      expected,
      observed: answer.observed,
      difference: answer.difference ?? executionDifference(item, answer.execution),
    })
    save(check.result.artifact.ref, bytes)
    results.set(key(cell), check)
    console.log(key(cell), check.result.observed.outcome, check.result.verdict)
    if (check.result.verdict === 'fail') process.exitCode = 1
  }
  // A concurrent edit must never relabel an earlier observation as current.
  const after = prepare(
    root,
    specifications(root).filter((spec) => selected.has(name(spec))),
  )
  if (hashContent(after.map((i) => i.current)) !== hashContent(items.map((i) => i.current)))
    throw Error('Inputs changed during observation, report not published')
  const body = { version: 1, checks: all.flatMap(({ cell }) => results.get(key(cell)) ?? []) }
  const next = output + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(next, JSON.stringify({ ...body, digest: hashContent(body) }) + '\n', { flag: 'wx' })
    readReport(next)
    renameSync(next, output)
  } finally {
    rmSync(next, { force: true })
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
