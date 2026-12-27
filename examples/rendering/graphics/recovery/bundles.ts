/** Rebuild the saved browser scripts without starting a browser, from the
 * checkout containing the measured revisions. The script excludes the map
 * (which embeds the workspace root), just as in the acquisition harness. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { build, type Plugin } from 'esbuild'
import { sourceFor } from '../builds'
import { heights, type Height } from '../route'

type Script = ReturnType<typeof sourceFor>['info']
type Sample = { id: string; height: Height; head: string; build?: Script }
type Bundle = { entry: string; info: Script; height: Height; head: string; count: number }
const groups = new Map<string, Bundle>()
const absent: string[] = []
const ids = new Set<string>()
const root = 'docs/features/graphics/v1/measurements/'
function inspect(file: string, s: Sample, capture = false) {
  assert(s.id && !ids.has(s.id), 'Duplicate session ' + s.id)
  ids.add(s.id)
  assert(heights.includes(s.height))
  const { build: info, height, head } = s
  assert.match(head, /^[0-9a-f]{40}$/)
  if (!info) {
    assert(capture && /^web(gpu|gl2)-720-(native|spatial|temporal|taa)-baseline\.json\.gz$/.test(file))
    absent.push(file)
    return
  }
  const entry = /^recovery\/(sky|stone)Costs-/.test(file) ? 'option-page' : 'page'
  const { script, ...source } = info
  assert.match(script, /^[a-f0-9]{64}$/)
  const key = JSON.stringify([entry, source, head])
  const current = groups.get(key)
  if (current) {
    assert.deepEqual(info, current.info, 'One source has multiple script fingerprints')
    current.count++
  } else groups.set(key, { entry, info, height, head, count: 1 })
}

for (const part of ['', 'recovery/']) {
  for (const name of readdirSync(root + part).sort()) {
    if (
      !name.endsWith('.json.gz') ||
      ['probes.json.gz', 'floor-rgb.json.gz', 'contact.json.gz'].includes(name)
    )
      continue
    const file = part + name
    const data = JSON.parse(gunzipSync(readFileSync(root + file)).toString('utf8'))
    let records: Sample[]
    if (data.capture && data.runs) {
      inspect(file, data.capture, true)
      records = data.runs
    } else if (data.visits) records = data.visits
    else if (name === 'qualification.json.gz')
      records = Object.values<Record<string, Sample>>(data).flatMap((r) => Object.values(r))
    else if (name === 'preflight.json.gz')
      records = data.flatMap((r: { sessions: Sample[] }) => r.sessions)
    else if (name === 'turn.json.gz') records = data.records.map((r: { record: Sample }) => r.record)
    else if (data.id) records = [data]
    else records = Object.values(data.records ?? data)
    if (!records.length) {
      // Before timer qualification only the candidate image was available.
      assert(data.capture && /^webgl2-720-/.test(file) && !file.endsWith('-baseline.json.gz'), file)
    }
    for (const sample of records) inspect(file, sample)
  }
}
// The renderer and the page are pinned by sourceFor. The surrounding tools
// (including the clock, reader and execution probes) came from the host HEAD.
// Restore only those imports not served by the first plugin.
function hostFiles(head: string): Plugin {
  const files = new Set(
    execFileSync(
      'git',
      [
        'diff',
        '--name-only',
        '--diff-filter=MD',
        '-z',
        head,
        '--',
        'examples/rendering',
        'packages/rendering/tests/gpu',
      ],
      { encoding: 'utf8' },
    ).split('\0'),
  )
  return {
    name: 'measurement-host',
    setup(build) {
      build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
        const name = relative(process.cwd(), path)
        if (files.has(name))
          return { loader: 'ts', contents: execFileSync('git', ['show', head + ':' + name]) }
      })
    },
  }
}

async function rebuild({ entry, info, height, head, count }: Bundle) {
  const { version, revision, timerPage } = info
  const pin = sourceFor(version, height, version === 'baseline' ? revision : undefined, timerPage)
  const result = await build({
    entryPoints: [resolve('examples/rendering/graphics/' + entry + '.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2023',
    plugins: [pin.plugin, hostFiles(head)],
    sourcemap: 'inline',
    logLevel: 'silent',
  })
  assert.deepEqual(result.warnings, [])
  assert.equal(result.outputFiles.length, 1)
  const text = result.outputFiles[0].text
  const marker = text.lastIndexOf('//# sourceMappingURL=')
  assert(marker > 0 && text.slice(marker).trimEnd().indexOf('\n') === -1)
  const script = createHash('sha256').update(text.slice(0, marker)).digest('hex')
  assert.equal(script, info.script, entry + ' ' + version + ' ' + revision)
  assert.deepEqual(pin.info, info)
  console.log(version, revision.slice(0, 8), head.slice(0, 8), entry, script, count)
}

// Frozen 04 inventory. Dropping a capture or a timing file must fail even
// if all the remaining sessions still have correct scripts.
assert.equal(absent.length, 8)
assert.equal(ids.size, 556)
for (const bundle of groups.values()) await rebuild(bundle)
console.log(
  'reproduced',
  ids.size - absent.length,
  'sessions,',
  groups.size,
  'builds,',
  new Set([...groups.values()].map((v) => v.info.script)).size,
  'scripts',
)
console.log('no original script digest', absent)
