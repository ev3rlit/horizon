// Package-level K08/K20 check. The installation is read-only. Only temporary directories
// created by this command receive the draft and re-exported graph.
import { build } from 'esbuild'
import { mkdtempSync, mkdirSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { hash, lines, read } from './reference.mjs'
const q = (n) => new URL(n, import.meta.url)
const library = realpathSync(process.argv[2])
const index = read(join(library, 'index.json'))
assert.equal(index.revision, read(q('bytes.json')).catalogRevision)
const replay = new Map(lines('../replay.jsonl').map((p) => [[p.id, p.variant].join('/'), p]))
const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'everlight-reopen-')))
try {
  const executable = join(temporary, 'reader.mjs'),
    drafts = join(temporary, 'drafts'),
    packed = join(temporary, 'published')
  mkdirSync(drafts)
  mkdirSync(packed)
  const { metafile } = await build({
    entryPoints: [fileURLToPath(q('restart-client.mts'))],
    bundle: true,
    platform: 'node',
    mainFields: ['module', 'main'],
    banner: {
      js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url)',
    },
    metafile: true,
    outfile: executable,
    format: 'esm',
  })
  const catalogSources = Object.keys(metafile.inputs).filter((f) => f.includes('materials/catalog/'))
  assert.deepEqual(catalogSources, ['examples/rendering/materials/catalog/installed.ts'])
  const imports = Object.values(metafile.outputs).flatMap((x) => x.imports.map((y) => y.path))
  for (const name of imports)
    assert.ok(
      [
        'process',
        'buffer',
        'node:path',
        'node:fs',
        'node:crypto',
        'node:assert/strict',
        'node:module',
      ].includes(name),
      name,
    )
  const processes = []
  let text = ''
  for (const [action, from, to] of [
    ['edit', library, drafts],
    ['open', drafts, packed],
    ['check', packed, null],
  ]) {
    const flags = ['--permission', '--allow-fs-read=' + executable, '--allow-fs-read=' + from]
    if (action === 'check') flags.push('--allow-fs-read=' + library)
    if (to) flags.push('--allow-fs-write=' + to)
    const r = spawnSync(
      process.execPath,
      [...flags, executable, action, library, from, to ?? '-', index.revision],
      {
        cwd: temporary,
        env: {},
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        timeout: 1800000,
      },
    )
    assert.equal(r.status, 0, (r.error?.message ?? '') + r.stderr.slice(-1250))
    const summary = JSON.parse(r.stderr.trim())
    console.log(summary)
    assert.equal(summary.count, 972)
    processes.push(summary)
    if (action === 'check') text = r.stdout
    else assert.equal(r.stdout, '')
  }
  const checks = text
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const seen = new Set()
  for (const s of checks) {
    const key = [s.id, s.variant].join('/')
    const published = replay.get(key)
    assert.ok(published && !seen.has(key))
    seen.add(key)
    assert.equal(s.before, published.sample)
    assert.equal(s.digest, published.digest)
    assert.notEqual(s.derived, s.digest)
  }
  assert.equal(seen.size, replay.size)
  const report = {
    revision: index.revision,
    compiler: process.version,
    sources: catalogSources,
    imports,
    processes,
    keys: new Set(checks.map((r) => r.id)).size,
    bodies: seen.size,
    changedSamples: checks.filter((r) => r.before !== r.after).length,
    observationHash: hash(text),
  }
  console.log(report)
  for (const [key, value] of Object.entries({
    'restart-observations.jsonl': text,
    'restart.json': JSON.stringify(report, null, 2) + '\n',
  })) {
    if (process.argv.includes('--verify')) assert.equal(hash(readFileSync(q(key))), hash(value))
    else writeFileSync(q(key), value)
  }
} finally {
  rmSync(temporary, { recursive: true, force: true })
}
