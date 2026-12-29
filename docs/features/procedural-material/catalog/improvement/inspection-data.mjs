// Compact browser model for full-grid measurements. The portable edition
// carries the four CPU controls with all three lights and needs no server.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash, lines, read } from './reference.mjs'
import { frequency } from './impact.mjs'
import { inspectBands } from './bands-report.mjs'
function uri(path, type, expected) {
  const data = readFileSync(path)
  assert.equal(hash(data), expected)
  return 'data:image/' + type + ';base64,' + data.toString('base64')
}
export function book(folder, list, details, portable = false) {
  const removal = new Map(lines('negative-observations.jsonl').map((r) => [r.id, r]))
  const pins = new Map(lines('native-source.jsonl').map((row) => [row.id, row]))
  const cpu = new Map(details.map((d) => [d.id, d]))
  const full =
    existsSync(new URL('grid-observations.jsonl', import.meta.url)) && !portable
      ? lines('grid-observations.jsonl')
      : []
  const high = new Map(full.map((r) => [r.id, r]))
  const scales = new Map()
  if (full.length && existsSync(new URL('bands-observations.jsonl', import.meta.url))) {
    for (const row of lines('bands-observations.jsonl')) {
      const stored = high.get(row.id)
      inspectBands(row, stored)
      const data = [row.source, ...row.samples]
      scales.set(row.id, {
        pitch: row.extentM.map((m, i) => (m * 1000) / (i ? row.height : row.width)),
        luma: data.map((item) => item.luma),
        normal: row.source.normal ? data.map((item) => item.normal) : null,
      })
    }
    assert.equal(scales.size, 878)
  }
  const secondary = new Map(
    full.length ? lines('cpu-observations.jsonl').map((row) => [row.id, row]) : [],
  )
  if (full.length) assert.equal(secondary.size, 24)
  const cards = portable ? list.filter((c) => cpu.has(c.id)) : list
  if (full.length) assert.equal(high.size, 878)
  const detail = []
  for (const card of cards) {
    const id = card.id
    const base = cpu.get(id)
    const pin = pins.get(id)
    const row = high.get(id)
    const test = removal.get(id)
    if (test) {
      card.check = { primary: test.removed.split('.')[1].split('@')[0], without: test.measurement.emss }
    }
    if (portable) {
      const path = join(folder, id + '.png')
      card.image = uri(path, 'png', readFileSync(path + '.sha256', 'utf8').trim())
      const stored = read(join(folder, 'controls', id + '.json'))
      assert.equal(stored.transfer, 'checked')
      const packets = [stored.source, ...stored.samples]
      const imgs = ['original', 'before', 'after'].map((name, i) =>
        uri(join(folder, 'controls', id + '-' + name + '.webp'), 'webp', packets[i].images.webp),
      )
      const band = frequency(stored.samples[1])
      detail.push({ ...base, method: 'CPU', stacked: true, imgs, band })
      card.full = {
        status: base.samples[1].grade.status,
        score: base.samples[1].grade.emss,
        before: base.samples[0].grade.emss,
        band: band.cause,
      }
    } else {
      if (row) {
        const [a, b, c, d] = row.samples
        const convert = (p) => ({
          statistics: { angleDeg: [null, null, p.p90] },
          grade: { scores: p.scores, status: p.status, emss: p.emss },
        })
        const adjusted = Object.values(row.source.channels).some(([x, y]) => y !== row.height)
        const highDetail = {
          id,
          width: row.width,
          height: row.height,
          method: 'WebGPU',
          stacked: true,
          negativeZ: row.source.negativeZ,
          rawNormalStrength: row.source.rawNormalStrength,
          missingMask: row.source.missingMask,
          missingHeight: !row.source.channels['height.png'],
          channelRows: { height: row.height + Number(adjusted) },
          original: { statistics: { angleDeg: pin.profile.angles } },
          samples: [convert(a), convert(b)],
          gl: { before: c.emss, after: d.emss },
          band: frequency(b),
        }
        const checked = secondary.get(id)
        if (checked) {
          assert.deepEqual(checked.source, row.source)
          assert.equal(checked.observer, row.observer)
          assert.equal(checked.transfer, 'checked')
          if (base) {
            assert.deepEqual(
              checked.samples.map((x) => x.raw),
              base.samples.map((x) => x.raw),
            )
          }
        }
        const control =
          (base && checked ? { ...base, band: frequency(checked.samples[1]) } : base) ??
          (checked && {
            ...highDetail,
            method: 'CPU',
            gl: undefined,
            band: frequency(checked.samples[1]),
            imgs: ['original', 'before', 'after'].map((k) => 'controls/' + id + '-' + k + '.webp'),
            samples: checked.samples.map(convert),
          })
        detail.push({ ...highDetail, control, scales: scales.get(id) })
        card.full = { status: b.status, score: b.emss, before: a.emss, band: highDetail.band.cause }
      } else if (base) detail.push({ ...base, method: 'CPU' })
    }
  }
  return { cards, detail }
}
