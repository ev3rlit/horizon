// 02 설계 자료의 내부 일관성과 판정식만 검산한다. 실측과 제품 인수는 03 이후에 한다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const json = (name) => JSON.parse(read(name + '.json'))
const cases = json('cases')
const game = json('game')
const contract = read('../../contract.ko.md')
const plan = read('../../development.ko.md')
const measureSection = (text) => text.split('<a id="measure"></a>')[1].split('<a id=')[0]
const prompt = read('../../prompt.ko.md')
for (const section of [contract, plan, prompt].map(measureSection)) {
  for (const rule of [
    '012 / 120 / 201 / 210 / 102',
    '100 × (T1 / T0 − 1)',
    '100 × (T2 / T0 − 1)',
    '5%',
    '누적 최대 3개',
    '9회',
    '2ms',
    'ceil(8 × D초)',
    '250ms',
    '300ms',
    '125ms',
    'ceil(0.95 × n)',
  ])
    assert(section.includes(rule), rule)
}
for (const section of [contract, measureSection(plan), measureSection(prompt)]) {
  for (const rule of ['800×540', '1e-5', '1.0', '0.5%', '599쌍', '1.5', '16픽셀']) {
    assert(section.includes(rule), rule)
  }
}
const ids = Array.from({ length: 6 }, (_, p) => ['A', 'B', 'C'].map((k) => 'P' + p + '-' + k)).flat()
assert.deepEqual(
  cases.map((c) => c.id),
  ids,
)
assert.deepEqual(
  [...contract.matchAll(/^\| (P\d-[ABC]) \|/gm)].map((m) => m[1]),
  ids,
)
assert.deepEqual(
  [...plan.matchAll(/^- \*\*(P\d-[ABC])\*\*/gm)].map((m) => m[1]),
  ids,
)
for (const { input, expected, after, verify } of cases) {
  assert(Object.keys(input).length && Object.keys(expected).length && after.trim() && verify.trim())
}
const byId = Object.fromEntries(cases.map((c) => [c.id, c]))
const display = JSON.parse(contract.split('```json\n')[1].split('```')[0])
assert.equal(display.definition, byId['P0-A'].input.withDisplay)
const view = (id) => display.views.find((v) => v.id === id)
assert.deepEqual([view(display.defaultView).camera, view('inset').camera], byId['P0-A'].expected.battle)
const mutations = byId['P0-B']
assert.equal(mutations.input.eachMutation.length, 6)
assert.equal(mutations.expected.codes.length, 6)
for (const [i, change] of mutations.input.eachMutation.entries()) {
  const [key, value] = change.split('=')
  const path = key.replace(/\[(\d+)\]/g, '.$1')
  assert.equal(path, mutations.expected.paths[i])
  const original = path.split('.').reduce((o, k) => o[k], display)
  assert(original && original !== value)
}
const race = byId['P1-C']
assert.deepEqual(race.input.requests, ['A', 'B', 'A'])
for (const completions of [race.input.completed, race.input.assets]) {
  assert.equal(completions.at(-1), 1)
  assert.deepEqual(
    completions.filter((n) => n === race.input.requests.length),
    race.expected.shownBeforeRevoke,
  )
}
assert.equal(game.duel.find((v) => v.tick === 61).helm, byId['P2-C'].input.helm)
const { input, expected } = byId['P4-B']
assert.equal(input.seed, game.battle.input.seed)
assert.equal(input.action, game.battle.action)
const join = game.battle.checkpoints.find((v) => v.tick === input.join)
for (const key of ['missiles', 'fields', 'chilled']) assert.deepEqual(join[key], expected[key])
const { outcome, frame, damage } = game.battle.verdict
assert.deepEqual([outcome, frame, ...damage], byId['P4-C'].expected.verdict)
assert.deepEqual(game.cart, byId['P4-C'].expected.tilt)
const { frames } = byId['P4-A'].input
// 다섯 번째 입력 직전에 소유자가 2라운드를 공표한다. 패킷이 라운드를 바꿀 수 없다.
let sequence = 0,
  tick = 0
const accepted = []
for (const [i, [round, seq, t]] of frames.entries()) {
  if (i === 4) tick = 0
  if (round !== (i < 4 ? 1 : 2) || seq <= sequence || t < tick) continue
  accepted.push(i)
  sequence = seq
  tick = t
}
assert.deepEqual(accepted, byId['P4-A'].expected.accepted)
const { sampleBytes } = byId['P3-C'].input
assert.deepEqual(
  sampleBytes.map((size) => {
    const wire = JSON.stringify({ name: '한', padding: '' })
    const padded = wire.replace('""', '"' + 'x'.repeat(size - Buffer.byteLength(wire)) + '"')
    assert.equal(Buffer.byteLength(padded), size)
    return Buffer.byteLength(padded) <= 512 * 1024
  }),
  byId['P3-C'].expected.fileAccepted,
)
console.log(
  '18 design cases match the plan and contract. Source witnesses, sample order and UTF-8 limits agree.',
)

// 합성 시간의 중앙값과 반올림 전 합격선. 2개 조건은 비용만 보고한다.
const m = json('measurement')
assert.equal(m.kind, 'synthetic')
assert.equal(m.order.join(' / '), '012 / 120 / 201 / 210 / 102')
function medians(times) {
  assert.equal(times.length, 5)
  const buckets = [[], [], []]
  for (const [i, row] of times.entries()) {
    assert.equal(row.length, 3)
    row.forEach((v, j) => {
      assert(Number.isSafeInteger(v) && v > 0)
      buckets[m.order[i][j]].push(v)
    })
  }
  return buckets.map((values) => values.sort((a, b) => a - b)[2])
}
function inBudget([base, one]) {
  return 100n * (BigInt(one) - BigInt(base)) <= 5n * BigInt(base)
}
const result = medians(m.elapsedNs)
assert.deepEqual(result, m.expectedMedianNs)
assert(inBudget(result))
const slow = structuredClone(m.elapsedNs)
slow[3][1]++
assert(!inBudget(medians(slow)))
assert.throws(() => medians(m.elapsedNs.slice(1)))

// 두 구간의 합성 왕복 자료에서 최단 왕복만 선택한다. 오프셋은 상대 시각에 더한다.
const { endpointsUs, rttUs, offsetsUs } = m.calibration
function probes(host, offset) {
  return rttUs.map((rtt, i) => {
    const t = host + (i - 4) * 10000
    return [t - rtt / 2 - 50, t - offset - 50, t - offset + 50, t + rtt / 2 + 50]
  })
}
function best(rows) {
  assert.equal(rows.length, 9)
  return rows
    .map(([h0, r1, r2, h3]) => {
      const rtt = h3 - h0 - (r2 - r1)
      assert(r2 >= r1 && rtt >= 0)
      return { at: (r1 + r2) / 2, rtt, offset: (h0 - r1 + (h3 - r2)) / 2 }
    })
    .sort((a, b) => a.rtt - b.rtt)[0]
}
function clock(offsets) {
  const [a, b] = endpointsUs.map((host, i) => best(probes(host, offsets[i])))
  const error = Math.max(a.rtt, b.rtt) / 2 + Math.abs(a.offset - b.offset)
  return {
    error,
    host(t) {
      assert(t >= a.at && t <= b.at)
      return t + a.offset + ((b.offset - a.offset) * (t - a.at)) / (b.at - a.at)
    },
  }
}
const python = clock(offsetsUs.python),
  worker = clock(offsetsUs.worker),
  browser = clock(offsetsUs.browser)
const drift = clock([0, 1000])
assert.equal(drift.host((endpointsUs[0] + endpointsUs[1] - 1000) / 2), 2000000)
assert.throws(() => drift.host(0))
const broken = probes(10000, 0)
broken[3] = [1, 2, 9, 5]
assert.throws(() => best(broken))
function uncertainty(a, b) {
  assert(a.error + b.error <= 2000)
  return a.error + b.error
}
assert.throws(() => uncertainty(drift, browser))

// 한 실행·세션·배정·전투·구독·출력의 자료다. 다른 출력과 합쳐 세지 않는다.
function metrics(rows) {
  const [start, end] = m.windowUs.map((t) => python.host(t - offsetsUs.python[0]))
  const edge = uncertainty(python, browser)
  const latency = uncertainty(worker, browser)
  const seen = new Set()
  const times = [start],
    delays = []
  let previous = -Infinity
  for (const [seq, rawSource, rawVisible] of rows) {
    const source = worker.host(rawSource),
      visible = browser.host(rawVisible)
    if (source < start || visible >= end || seen.has(seq)) continue
    assert(source >= previous && visible >= times.at(-1) && source <= visible + latency)
    previous = source
    seen.add(seq)
    times.push(visible)
    delays.push(visible - source + latency)
  }
  const min = Math.ceil((8 * (end - start)) / 1e6)
  const count = delays.length
  assert(count > 0)
  times.push(end)
  const gaps = times
    .slice(1)
    .map((t, i) => t - times[i] + (i === 0 || i === count ? edge : uncertainty(browser, browser)))
  const first = gaps[0],
    maxGap = Math.max(...gaps)
  const p95 = delays.sort((a, b) => a - b)[Math.ceil(0.95 * count) - 1]
  return {
    min,
    count,
    first,
    maxGap,
    p95,
    ok: count >= min && first <= 250000 && maxGap <= 300000 && p95 <= 125000,
  }
}
const normal = metrics(m.frames)
assert.deepEqual(normal, { min: m.minDisplayed, count: 20, ...m.expectedUs, ok: true })
assert.deepEqual(
  metrics([[0, 1004999, 1000000], ...m.frames, m.frames.at(-1), [21, 2995000, 2997500]]),
  normal,
)
const late = structuredClone(m.frames)
late[18][1]--
assert.equal(metrics(late).p95, 125001)
assert(!metrics(late).ok)
const few = m.frames.filter(([seq]) => seq % 4 !== 0)
assert(!metrics(few).ok)
assert(metrics(m.frames.filter(([seq]) => seq % 4 !== 0 || seq === 16)).ok)
// 16건의 p95는 최댓값이다. 마지막 130ms 표본을 사용하면 표시량만 통과한다.
const tail = metrics([...few, m.frames.at(-1)])
assert.equal(tail.p95, 132000)
assert(!tail.ok)
// 공백과 대기 경계만 바꿀 때에는 가장 느린 표본을 뺀다.
const gap = structuredClone(m.frames.slice(0, -1))
gap.splice(6, 2)
gap[6][2] -= 2000
assert(metrics(gap).ok)
gap[6][2]++
assert(!metrics(gap).ok)
assert(metrics(m.frames.slice(0, -3)).maxGap > 300000)
const first = structuredClone(m.frames.slice(2, -1))
first[0][2] -= 2000
assert(metrics(first).ok)
first[0][2]++
assert(!metrics(first).ok)
assert.throws(() => metrics([]))
console.log('Synthetic boundary checks passed. One camera +5%, two +12%, p95 125 ms. No real 04 runs.')

// 단색 합성 RGB 200픽셀. 부호를 보존해 인접 프레임의 차이도 검산한다.
const flat = (value) => new Uint8Array(200 * 3).fill(value)
const delta = (a, b) => Array.from(a, (v, i) => v - b[i])
const meanAbs = (d) => d.reduce((s, v) => s + Math.abs(v), 0) / d.length
function changed(d) {
  let pixels = 0
  for (let i = 0; i < d.length; i += 3) {
    if (d.slice(i, i + 3).some((v) => Math.abs(v) > 8)) pixels++
  }
  return pixels
}
const matches = (d) => meanAbs(d) <= 1 && (changed(d) * 3) / d.length <= 0.005
const gray = flat(128)
assert(matches(delta(gray, flat(129))))
assert(!matches(delta(gray, flat(129).fill(130, 0, 1))))
const pixels = (n) => delta(gray, flat(128).fill(137, 0, n * 3))
assert(matches(pixels(1)))
assert(!matches(pixels(2)))
assert.equal(changed(delta(gray, flat(136))), 0)
const minPixels = byId['P5-B'].expected.sceneChangePixelsMin
assert.equal(minPixels, 16)
assert(changed(pixels(16)) >= minPixels && changed(pixels(15)) < minPixels)
const temporal = (n) => meanAbs(delta(delta(gray, gray), delta(flat(129).fill(128, 0, n), flat(127))))
assert.equal(temporal(300), 1.5)
assert(temporal(299) > 1.5)
const close = (a, b) => Math.abs(a - b) <= 1e-5
assert(close(0, 1e-5) && !close(0, 1.0001e-5) && !close(0, NaN))
console.log('Synthetic RGB, adjacent-frame, changed-area and matrix boundaries passed.')
