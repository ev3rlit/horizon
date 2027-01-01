/** Check feedback in the two Vite viewers and API resource lifetimes at recovery. */
import assert from 'node:assert/strict'
import { archive, apis, passes, checkGroup } from './archive'
import { median } from './measure'

const [folder, out] = process.argv.slice(2)
const raw = archive(
  folder,
  passes.flatMap((i) => [
    'screen-' + i + '.jsonl',
    'band-' + i + '.jsonl',
    ...apis.map((api) => 'recovery-' + api + '-' + i + '.json'),
  ]),
)
const combinations = ['editor', 'standalone'].flatMap((host) => apis.map((api) => ({ host, api })))
function read<T extends { host: string; api: string }>(file: string) {
  const data: T[] = raw
    .get(file)
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.equal(data.length, 4)
  return combinations.map(({ host, api }) => {
    const match = data.filter((row) => row.api === api && row.host === host)
    assert.equal(match.length, 1)
    return match[0]
  })
}
type Editor = {
  api: string
  host: string
  browser: string
  summary: {
    count: number
    inputToSubmit: { p95: number }
    inputToRead: { p95: number }
    inputToScreenshot: { p95: number }
  }[]
  rows: {
    frame: number
    submission: number
    revision: number
    bytes: number
    gpu: number[]
    rgb: number[]
    cpuMs: number
    readbackMs: number
    screenshotMs: number
    size: number[]
  }[]
}
const sessions = passes.map((i) => {
  const screen = read<Editor>('screen-' + i + '.jsonl')
  const band = read<{ api: string; host: string; revision: number; browser: string }>(
    'band-' + i + '.jsonl',
  )
  return screen
    .map(({ api, host, browser, summary, rows }, j) => {
      assert.equal(band[j].revision, 45)
      assert.equal(band[j].browser, browser)
      assert.equal(rows.length, 41)
      for (const [index, row] of rows.entries()) {
        assert.equal(row.revision, index + 1)
        assert.deepEqual(row.size, [1920, 1080])
        assert.equal(row.bytes, index ? 32 : 526776)
        assert.equal(row.frame, rows[0].frame + index)
        if (index) assert(row.submission > rows[index - 1].submission)
        assert.deepEqual(row.gpu, rows[index % 2].gpu)
        assert.deepEqual(row.rgb, rows[index % 2].rgb)
        assert(row.cpuMs >= 0 && row.readbackMs >= row.cpuMs && row.screenshotMs >= row.readbackMs)
        assert(Math.abs(row.gpu[0] + row.gpu[1] + row.gpu[2] - row.gpu[3]) < 1e-6)
        if (index) assert(Math.abs(row.rgb[0] - rows[index - 1].rgb[0]) > 32)
      }
      return [1, 0].map((parity, k) => {
        const steps = rows.filter((_, i) => i > 0 && i % 2 === parity)
        assert.equal(steps.length, 20)
        const p95 = (key: 'cpuMs' | 'readbackMs' | 'screenshotMs') =>
          steps.map((r) => r[key]).sort((a, b) => a - b)[18]
        const x = summary[k]
        assert.equal(x.count, steps.length)
        assert.equal(x.inputToSubmit.p95, p95('cpuMs'))
        assert.equal(x.inputToRead.p95, p95('readbackMs'))
        assert.equal(x.inputToScreenshot.p95, p95('screenshotMs'))
        return {
          api,
          host,
          action: parity ? 'swap' : 'restore',
          trial: i,
          submit95: p95('cpuMs'),
          read95: p95('readbackMs'),
          screenshot95: p95('screenshotMs'),
          display: 'display.unknown',
        }
      })
    })
    .flat()
})
type Recovery = {
  session: string
  api: string
  browser: string
  build: string
  trial: number
  checkpoints: {
    event: string
    values: Record<
      string,
      { created: number; released: number; invalidated: number; live: number; peak: number }
    >
  }[]
  screen: { max: number; leaks: number; invalid: string; bytes: number[]; first: Loss; second: Loss }
}
type Loss = {
  elapsedMs: number
  next: number
  previous: number
  renewed: boolean
  replaced: boolean
  callbacks: number
}
const recovery = apis.map((api) => {
  const rows: Recovery[] = passes.map((i) => JSON.parse(raw.get('recovery-' + api + '-' + i + '.json')))
  checkGroup(rows)
  const runs = rows.map((r) => {
    assert.equal(api, r.api)
    assert.equal(r.build, rows[0].build)
    const { first, second, max, leaks, invalid, bytes } = r.screen
    assert.equal(first.next, 2)
    assert.equal(second.next, 3)
    for (const incident of [first, second]) {
      assert(incident.renewed && incident.replaced && incident.elapsedMs > 0)
      assert.equal(incident.next, incident.previous + 1)
      assert.equal(incident.callbacks, incident.previous)
    }
    assert.equal(max, 0)
    assert.equal(leaks, 0)
    assert.equal(invalid, 'render.deviceLost')
    assert.deepEqual(bytes, [526776, 526776, 526776, 32])
    for (const snapshot of r.checkpoints)
      for (const c of Object.values(snapshot.values)) {
        assert.equal(c.created - c.released - c.invalidated, c.live)
        assert(c.live >= 0 && c.live <= c.peak)
      }
    const end = r.checkpoints.at(-1)!
    assert.equal(end.event, 'disposed')
    const live = (x: typeof end) => Object.values(x.values).map((c) => c.live)
    const scenes = r.checkpoints.filter((c) => c.event === 'beforeLoss' && c.values.Texture.live > 0)
    assert.equal(scenes.length, 2)
    assert.deepEqual(live(scenes[0]), live(scenes[1]))
    for (const x of scenes) {
      const after = r.checkpoints[r.checkpoints.indexOf(x) + 1]
      assert.equal(after.event, 'afterLoss')
      assert(live(after).every((n) => n === 0))
    }
    assert(live(end).every((n) => n === 0))
    return {
      trial: r.trial,
      firstMs: first.elapsedMs,
      secondMs: second.elapsedMs,
      remaining: Object.values(end.values).reduce((n, c) => n + c.live, 0),
    }
  })
  return {
    api,
    runs,
    first: median(runs.map((r) => r.firstMs)),
    second: median(runs.map((r) => r.secondMs)),
  }
})
raw.save(out)
console.log(JSON.stringify({ sessions, recovery }, null, 2))
