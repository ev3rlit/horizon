// Local reading room for the sealed observations. Never regenerate pixels or
// send them to an external viewer. The three strips are the measured files.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { frameNames, pictures } from './archive.mjs'
import { index, ids } from './prior.mjs'
import { log, receipt, bytesOf } from './evidence.mjs'
import { hash } from '../improvement/reference.mjs'
import { patternCard } from './geometry.mjs'
import { review } from './review.mjs'

const local = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const families = new Map(
  local('../families.ko.md')
    .split('\n')
    .filter((line) => /^\| F\d\d \|/.test(line))
    .map((line) => line.split('|').map((v) => v.trim()))
    .filter((row) => row.length === 10)
    .map((row) => [row[1], { name: row[3], cue: row[8] }]),
)
assert.equal(families.size, 47)
const score = ({ emss, status, scores, reasons }) => ({ emss, status, scores, reasons })
export function cards(detail, high, bands, patterns, features) {
  return detail.map((item, i) => {
    const { id, group, family, roles, geometry, choice, p90, source, width, height } = item
    assert.match(id, /^[a-z0-9_-]+$/)
    const r = high[i],
      b = bands[i]
    assert.equal(id, r.id)
    assert.equal(id, b.id)
    assert.ok(families.has(family))
    const axis = (k) => {
      const h = item.channel[k]
      if (!h) return null
      return {
        tv: [h.before.tv, h.after.tv],
        rms: h.rms,
        values: [b.source, ...b.samples].map((sample) => sample[k]),
      }
    }
    const spec = choice?.params
    return {
      id,
      family,
      group,
      roles,
      geometry,
      ...families.get(family),
      width,
      height,
      span: r.extentM,
      images: frameNames(r),
      pattern: patterns && patternCard(patterns[i], features.get(id)),
      p90: [p90, ...item.native.map((v) => v.p90)],
      changed: item.changed,
      passedAll: [item.native, item.webgl, item.cpu].every((pair) => pair[1].status === 'pass'),
      missingMask: source.missingMask,
      missingHeight: !source.channels['height.png'],
      negative: source.negativeZ,
      native: item.native.map(score),
      gl: item.webgl.map(score),
      cpu: item.cpu.map(score),
      luma: axis('luma'),
      normal: axis('normal'),
      inputs: spec && [spec.lumaDetail, spec.lumaSizeM, spec.normalDepthM, spec.normalSizeM],
      selection: spec && choice.stage + '/' + choice.recipe,
    }
  })
}

// A typical improvement among specimens with a newly detected, correct
// course count. Explicit links can still open any specimen, including losses.
export function representative(entries) {
  const gain = (v) => v.native[1].emss - v.native[0].emss
  const ranked = entries
    .filter((v) => v.changed && v.native.every((r) => Number.isFinite(r.emss)) && gain(v) > 0)
    .sort((a, b) => gain(a) - gain(b) || a.id.localeCompare(b.id, 'en'))
  const restored = ranked.filter((v) => v.pattern?.counts?.[0] === false && v.pattern.counts[1])
  const strong = restored.filter((v) => v.passedAll)
  const pool = strong.length ? strong : restored.length ? restored : ranked
  return (pool[Math.floor((pool.length - 1) / 2)] ?? entries[0]).id
}

export function html(entries, revision) {
  const template = local('gallery.html')
  const data = JSON.stringify({ entries, revision, opening: representative(entries) }).replaceAll(
    '<',
    '\\u003c',
  )
  assert.equal(template.split('<!-- observed -->').length, 2)
  return template.replace('<!-- observed -->', () => data)
}

export function gallery(folder, mode) {
  const { certificates, summary } = receipt('report.json')
  for (const name of [
    'selection.jsonl',
    'grid-observations.jsonl.gz',
    'coarse.jsonl.gz',
    'bands-observations.jsonl.gz',
    'after.json',
    'patterns.jsonl.gz',
    'features.jsonl.gz',
  ]) {
    assert.equal(hash(bytesOf(name)), certificates[name].sha256, name)
  }
  const high = log('grid-observations.jsonl.gz')
  const low = index(log('coarse.jsonl.gz'))
  const bands = log('bands-observations.jsonl.gz')
  const manifest = receipt('after.json')
  const chosen = index(log('selection.jsonl'))
  assert.equal(manifest.revision, summary.revision)
  assert.deepEqual(
    high.map((r) => r.id),
    ids,
  )
  const detail = review(high, low, bands, index(manifest.signatures), chosen)
  const listing = cards(detail, high, bands, log('patterns.jsonl.gz'), index(log('features.jsonl.gz')))
  assert.equal(listing.filter((x) => x.pattern?.courses).length, 223)
  const dir = join(folder, 'inspection')
  const dest = join(dir, 'index.html')
  pictures(join(dir, 'gpu'), high)
  const contents = html(listing, summary.revision)
  if (mode === 'build') writeFileSync(dest, contents)
  else assert.equal(mode, 'check')
  const pin = hash(contents)
  assert.equal(hash(readFileSync(dest)), pin)
  return { materials: listing.length, changed: listing.filter((r) => r.changed).length, pin }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [folder, mode] = process.argv.slice(2)
  console.log(gallery(folder, mode))
}
