// Reproduce B3 using followup/prepare.mjs first. The only edits made here
// surround an entire arm. Diagnostic-only bundles also retain the old probes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha } from '../verify.mjs'
import { inputId } from '../identity.mjs'
import { checkClock } from '../followup/evidence.mjs'
import { calibration, get, work as original } from '../followup/study.mjs'
import { clockGuard } from '../../02/measurement/model.mjs'
import {
  seed,
  slots,
  knownHistory,
  registration,
  archive,
  data,
  hash,
  work,
  read,
  baseline,
  build,
  root,
  sources,
} from './schedule.mjs'

export function adapt(js, trace) {
  const normal = /await arm\((side\d*)\);/g
  const diagnostic =
    /const chosen = cfg\.kind === "sync" \? "B" : "A";\s+globalThis\.aaProbe\.open\((side\d*), chosen\);/g
  const matcher = trace ? diagnostic : normal
  assert.equal([...js.matchAll(matcher)].length, 1, 'unexpected pair boundary')
  if (trace) {
    assert.equal(js.split('globalThis.aaProbe.close();').length, 2)
    return js
      .replace(matcher, 'const chosen = $1; globalThis.aaProbe.open($1,chosen);')
      .replace('globalThis.aaProbe.close();', 'await globalThis.aaProbe.close();')
  }
  return js.replace(matcher, 'await globalThis.aaProbe.measure($1,arm);')
}
export function compile() {
  const doc = read(join(archive, 'followup/bundles.json'))
  const bundles = {}
  for (const family of ['meter', 'world', 'execution']) {
    for (const trace of [false, true]) {
      const name = (trace ? 'aa-' : '') + family + '-node'
      const dest = join(work, name)
      mkdirSync(dest, { recursive: true })
      const hashes = {}
      for (const [part, digest] of Object.entries(doc[name].hashes)) {
        const src = join(original, name, part + '.mjs')
        assert.equal(hash(src), digest, name + '/' + part)
        const before = readFileSync(src, 'utf8')
        const out = part === 'main' ? adapt(before, trace) : before
        const file = join(dest, part + '.mjs')
        writeFileSync(file, out)
        hashes[part] = sha(out)
        assert.equal(hash(file), hashes[part])
      }
      assert.notEqual(hashes.main, doc[name].hashes.main)
      assert.equal(hashes.worker, doc[name].hashes.worker)
      bundles[name] = { original: doc[name].hashes, hashes }
    }
  }
  return bundles
}
if (import.meta.main) {
  const mode = process.argv[2]
  assert(['--build', '--seal', '--check'].includes(mode))
  assert(!existsSync(join(work, '../active.lock')))
  assert.equal(inputId(root), build.tree)
  assert.equal(hash(join(root, 'package-lock.json')), baseline.lockfile.sha256)
  execFileSync(process.execPath, [join(archive, 'build.mjs'), '--verify'], { stdio: 'inherit' })
  const bundles = compile()
  console.log('Verified and adapted', Object.keys(bundles).length, 'B3 Node bundles')
  if (mode !== '--build') {
    const old = get(calibration)
    assert.equal(checkClock(old), false)
    const ns = (xs) => xs.map((x) => Math.round(1000 * x))
    const ticks = ns(old.consecutive)
    const web = {
      chrome: old.meta.chrome,
      source: hash(calibration),
      minimumNs: Math.min(...ticks.filter((t) => t > 0)),
      guard: clockGuard({ consecutive: ticks, empty: ns(old.empty) }),
    }
    assert.equal(web.guard, null)
    assert.equal(web.minimumNs, 5000)
    const doc = {
      version: 2,
      seed,
      algorithm: 'sha256(seed/domain/stage/block/id/role) ordered ascending, first hex parity',
      sources: sources(),
      web,
      bundles,
      history: knownHistory(),
      slots,
    }
    if (mode === '--seal') {
      assert(!existsSync(data))
      writeFileSync(registration, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx', flush: true })
    }
    assert.deepEqual(read(registration), doc)
    console.log('registration', hash(registration), 'slots', slots.length, 'web held')
  }
}
