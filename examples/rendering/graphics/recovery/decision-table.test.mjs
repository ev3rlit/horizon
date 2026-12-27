import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = 'docs/features/graphics/v1/'
const { campaign } = JSON.parse(readFileSync(root + 'measurements/recovery/audit.json', 'utf8'))
const lines = readFileSync(root + 'recovery.ko.md', 'utf8').split('\n')
const table = (heading) => {
  const i = lines.findIndex((line) => line.startsWith('| ' + heading + ' |'))
  assert(i > 0, heading)
  const rows = []
  for (let j = i + 2; lines[j]?.startsWith('|'); j++)
    rows.push(
      lines[j]
        .slice(1, -1)
        .split('|')
        .map((v) => v.trim()),
    )
  return rows
}
const modes = {
  '원본 크기 공간 보간': 'native',
  '원본 크기 TAA': 'taa',
  '⅔ 공간 보간': 'spatial',
  '⅔ 시간축 복원': 'temporal',
}

test('the published selection table keeps the baseline for every failed cell', () => {
  const seen = []
  for (const [size, mode, gl, gpu] of table('출력')) {
    for (const [api, cell] of [
      ['webgl2', gl],
      ['webgpu', gpu],
    ]) {
      const id = [api, size.slice(0, -1), modes[mode]].join('-')
      const { baseline, tested, saved } = campaign.rows.find((r) => r.id === id)
      const chosen = tested.find((t) => t.pass)
      assert.equal(saved, chosen?.name ?? 'baseline')
      const suffix = chosen ? ' → ' + chosen.gpu95.toFixed(3) : ' 유지'
      assert.equal(cell, baseline.gpu95.toFixed(3) + suffix, id)
      seen.push(id)
    }
  }
  assert.deepEqual(seen.sort(), campaign.rows.map((r) => r.id).sort())
})

test('each stated deficit is measured against the fastest image-compatible candidate', () => {
  const pending = []
  for (const [name, threshold, candidate, measured, condition] of table('WebGPU 미달 설정')) {
    const id =
      'webgpu-' +
      name
        .replace('p ', '-')
        .replace('원본 TAA', 'taa')
        .replace('⅔ 공간', 'spatial')
        .replace('⅔ 시간축', 'temporal')
    const { baseline, tested } = campaign.rows.find((r) => r.id === id)
    const fastest = tested.filter((t) => t.image).sort((a, b) => a.gpu95 - b.gpu95)[0]
    const limit = 0.9 * baseline.gpu95
    assert.equal(tested.length, 2)
    assert(!fastest.pass)
    assert.deepEqual(
      [threshold, candidate, measured],
      [limit.toFixed(3), fastest.name, fastest.gpu95.toFixed(3)],
    )
    if (fastest.gpu95 > limit) {
      assert.equal(fastest.sensitivity.tenPercent, 0)
      assert.equal(condition, 'GPU p95 ' + (fastest.gpu95 - limit).toFixed(3) + ' ms 감소')
    } else {
      assert(fastest.orders.every((o) => o.idle50 > 0.95))
      const [ab, ba] = fastest.orders.map((o) => o.idle50.toFixed(4))
      assert(condition.includes('AB ' + ab + '·BA ' + ba))
    }
    pending.push(id)
  }
  assert.deepEqual(pending.sort(), [...campaign.pending].sort())
})
