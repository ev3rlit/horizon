import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { version as esbuild } from 'esbuild'
import { hashContent } from '../../../../packages/capability/src/hash.js'
import { store } from '../../submissions.js'
import { inventory, difference, requireEntries } from '../public.js'
import { plan, publicTask, tasks } from '../tasks.js'
import { binary, defaultBinary } from './codex.mts'
import { cli } from './actions.mts'
import type { Copy } from './build.mts'

export const root = resolve(import.meta.dirname, '../../../..')
export const release = join(root, 'artifacts/api-document/v2')
export const destination = join(release, 'measurements')
export const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
export const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
export type Lane = 'A' | 'B' | 'C'
export const lanes = ['A', 'B', 'C'] as const
export type Slot = ReturnType<typeof plan>['attempts'][number]
export type Trial = Omit<Slot, 'retryOf'> & { retryOf: string | null }
const base = 'evals/capability/api-document'
const supportFiles = [
  'examples/passage/vite.config.ts',
  'examples/rendering/viewer/vite.config.ts',
  'packages/capability/src/canonical.ts',
  'packages/capability/src/hash.ts',
  'evals/capability/report.ts',
  'evals/capability/submissions.ts',
  base + '/tasks.ts',
  base + '/render.mts',
  base + '/pad.ts',
  base + '/live/build.mts',
  base + '/live/judge.mts',
  base + '/live/relay.mjs',
  base + '/live/isolate.mjs',
]
export function loadRelease(executable = defaultBinary) {
  const evidence = read(join(root, 'docs/features/api-document/v2/evidence.json'))
  assert.equal(process.version, evidence.node)
  const record = read(join(release, 'public/manifest.json'))
  const baseline = read(join(release, 'mock/run.json'))
  const archive = store(join(release, 'mock/objects'))
  assert.equal(baseline.judge, evidence.mock.judge)
  const checks = JSON.parse(archive.get(baseline.judge).toString())
  for (const [file, id] of checks.files) {
    assert.ok(
      ['render.mts', 'pad.ts', 'tasks.ts', 'mock.mts', '../report.ts', '../submissions.ts'].includes(
        file,
      ),
    )
    assert.deepEqual(archive.get(id), readFileSync(join(root, base, file)))
  }
  const copies = {} as Record<Lane, Copy>
  const inputs = {} as Record<Lane, string>
  const builds = lanes.map((lane, i) => {
    const dir = join(release, 'public', lane)
    assert.equal(realpathSync(dir), dir)
    const files = inventory(dir, lane)
    const row = record.conditions[i]
    const expected = evidence.trials[i]
    const build = read(join(release, 'logs', lane + '-build-inputs.json'))
    assert.equal(lane, row.condition)
    assert.equal(expected.condition, lane)
    assert.deepEqual(files, row.files)
    assert.equal(sha(JSON.stringify(files)), expected.digest)
    assert.equal(row.digest, expected.digest)
    assert.equal(row.surface, evidence.surface)
    assert.deepEqual(Object.fromEntries(requireEntries(dir)), row.proof.entries)
    assert.equal(files['dist/core/api.json'], expected.fileHash)
    assert.equal(build.sha256, expected.fileHash)
    assert.equal(build.hash, expected.hash)
    assert.equal(build.bytes, readFileSync(join(dir, 'dist/core/api.json')).length)
    copies[lane] = { root: dir, files }
    inputs[lane] = 'sha256:' + row.digest
    return {
      lane,
      hash: build.hash,
      bytes: build.bytes,
      buildMs: build.buildMs,
      revision: build.revision,
    }
  })
  assert.deepEqual(difference(copies.A.files, copies.B.files, 'AB'), record.changes.AB)
  assert.deepEqual(difference(copies.B.files, copies.C.files, 'BC'), record.changes.BC)
  for (const task of tasks)
    assert.deepEqual(read(join(release, 'mock', task + '.json')), publicTask(task))
  assert.deepEqual(plan('api-document', inputs, baseline.judge), baseline)
  const sources = [
    ...new Set([
      ...supportFiles,
      base + '/public.ts',
      'evals/capability/agents.ts',
      'evals/capability/workspace.ts',
      'package-lock.json',
      ...readdirSync(import.meta.dirname)
        .filter((p) => /\.(mjs|mts)$/.test(p) && !p.includes('.test.'))
        .map((p) => base + '/live/' + p),
    ]),
  ].sort()
  const source = Object.fromEntries(sources.map((p) => [p, sha(readFileSync(join(root, p)))]))
  const runner = {
    codex: binary(executable),
    node: process.version,
    nodeHash: sha(readFileSync(process.execPath)),
    platform: process.platform,
    arch: process.arch,
    esbuild,
    source,
  }
  const schedule = plan('api-document-04a', inputs, hashContent({ runner, judge: baseline.judge }))
  const spec = { schedule, runner, originalJudge: baseline.judge, builds, surface: evidence.surface }
  return { copies, spec }
}
export type Release = ReturnType<typeof loadRelease>

/** Use a separate host-only tree, even if other changes are being made in the developer checkout. */
export async function frozenJudge(input: Release) {
  const dir = mkdtempSync(join(release, '.judge-'))
  const close = () => rmSync(dir, { force: true, recursive: true })
  try {
    cpSync(input.copies.A.root, dir, { recursive: true })
    assert.deepEqual(inventory(dir, 'A'), input.copies.A.files)
    for (const file of supportFiles) {
      const bytes = readFileSync(join(root, file))
      assert.equal(sha(bytes), input.spec.runner.source[file])
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    }
    const mod = (await import(
      pathToFileURL(join(dir, base, 'live/judge.mts')).href
    )) as typeof import('./judge.mts')
    return { judge: mod.judge, close }
  } catch (e) {
    close()
    throw e
  }
}

export function openCopy(input: Release, lane: Lane) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'api-document-'))
  const desk = { root: dir, home: join(dir, 'home'), tmp: join(dir, 'tmp'), repo: join(dir, 'project') }
  const close = () => rmSync(dir, { force: true, recursive: true })
  try {
    mkdirSync(desk.home)
    mkdirSync(desk.tmp)
    cpSync(input.copies[lane].root, desk.repo, { recursive: true })
    const files = inventory(desk.repo, lane)
    assert.deepEqual(files, input.copies[lane].files)
    const copy = { root: desk.repo, files }
    const proof = read(join(release, 'public/manifest.json')).conditions[lanes.indexOf(lane)].proof
    const index = read(join(desk.repo, 'dist/core/api.json'))
    assert.equal(index.schemaVersion, lane === 'C' ? 3 : 2)
    assert.equal(index.hash, proof.hash)
    assert.equal(proof.fileHash, files['dist/core/api.json'])
    assert.ok(!existsSync(join(desk.repo, 'node_modules/everlight-engine')))
    assert.equal(Object.keys(proof.results).length, lane === 'C' ? 4 : 3)
    for (const [command, digest] of Object.entries(proof.results)) {
      const query = cli(copy, [...command.split(' '), '--json'], 60_000, true)
      assert.equal(query.status, 0)
      assert.equal(sha(query.text), digest, command)
      const actual = JSON.parse(query.text)
      assert.equal(actual.ok, true)
      if (command.startsWith('describe example ')) {
        assert.equal(actual.value.index.origin, 'project')
        assert.equal(actual.value.index.fileHash, 'sha256:' + files['dist/core/api.json'])
        assert.equal(actual.value.items.length, 8)
      }
    }
    return { copy, desk, close, verify: () => assert.deepEqual(inventory(desk.repo, lane), files) }
  } catch (e) {
    close()
    throw e
  }
}
