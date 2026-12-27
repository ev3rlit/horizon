import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { journey, type Action, type Response } from './device-host.js'
import { png } from '../../packages/cinematic-production/src/codecs.js'
import { writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
const dir = resolve(import.meta.dirname, '../../docs/features/cinematic-engine/evidence/03-integrated')
mkdirSync(dir, { recursive: true })
const full = process.argv.includes('--full')
type Evidence = {
  frame: number
  pose: string
  tick: number
  cut: boolean
  delta: number
  sequence: number
  submission: number
  pixels: { hash: string; rgb?: string }
}
type Report = {
  evidence: Evidence[]
  input: (string | null)[]
  gameplay: { reply: Response; pixels: string; action: Action }[]
  completed: Response
  frames: number
  trajectory: {
    frame: number
    tick: number
    pose: import('../../packages/engine/src/camera/index.js').Pose
  }[]
  cutControl: { frame: number; max: number; p95: number }[]
}
const only = process.argv.find((a) => a.startsWith('--api='))?.slice(6)
if (only && only !== 'webgpu' && only !== 'webgl2')
  throw new Error('Expected --api=webgpu or --api=webgl2')
for (const api of ['webgpu', 'webgl2'] as const) {
  if (only && only !== api) continue
  const data = await withGpuPage(
    resolve(import.meta.dirname, 'device.entry.ts'),
    async (page, { browser }) => {
      let game: ReturnType<typeof journey>
      await page.exposeFunction('keyEdge', async (edge: 'down' | 'up', key = 'KeyW') =>
        page.keyboard[edge](key),
      )
      await page.exposeFunction('sendAction', (action: Action) => game.send(action))
      const run = async (paired: boolean) => {
        game = journey()
        try {
          const playback = await page.evaluate(
            ([api, full, paired]) =>
              (
                globalThis as unknown as {
                  exercise: (api: string, full: boolean, paired: boolean) => Promise<Report>
                }
              ).exercise(api, full, paired),
            [api, full, paired] as const,
          )
          return { ...playback, completed: game.finish() }
        } finally {
          game.close()
        }
      }
      const result = await run(true)
      await page.reload()
      const solo = await run(false)
      const compare = (r: Evidence) => [r.frame, r.sequence, r.tick, r.cut, r.delta, r.pose]
      assert.deepEqual(result.input, solo.input)
      assert.deepEqual(result.gameplay, solo.gameplay)
      assert.deepEqual(result.completed, solo.completed)
      assert.deepEqual(
        result.gameplay.map((row) => row.reply.tick),
        [7201, 7320, 7500],
      )
      assert.notEqual(result.gameplay[0].pixels, result.evidence.at(-1)!.pixels.hash)
      assert.equal(new Set(result.gameplay.map((row) => row.pixels)).size, 3)
      assert.deepEqual(result.evidence.map(compare), solo.evidence.map(compare))
      assert.deepEqual(result.trajectory, solo.trajectory)
      assert.deepEqual(result.cutControl, solo.cutControl)
      const differences: {
        frame: number
        soloHash: string
        mean: number
        p99: number
        max: number
        changed: number
        first: number
      }[] = []
      const sheet = new Uint8Array(4 * 232 * 4 * 100 * 3)
      for (const [index, row] of result.evidence.entries()) {
        const pixels = Buffer.from(row.pixels.rgb!, 'base64')
        assert.equal(pixels.length, 232 * 100 * 3)
        const ref = solo.evidence[index].pixels
        const baseline = Buffer.from(ref.rgb!, 'base64')
        assert.equal(baseline.length, pixels.length)
        if (row.pixels.hash !== ref.hash) {
          const diff = Uint8Array.from(pixels, (x, i) => Math.abs(x - baseline[i]))
          const first = diff.findIndex((x) => x > 0)
          diff.sort()
          differences.push({
            frame: row.frame,
            soloHash: ref.hash,
            first,
            changed: diff.length - diff.findIndex((x) => x > 0),
            mean: diff.reduce((a, b) => a + b, 0) / diff.length,
            p99: diff[Math.ceil(diff.length * 0.99) - 1],
            max: diff[diff.length - 1],
          })
        }
        for (let y = 0; y < 100; y++)
          sheet.set(
            pixels.subarray(y * 232 * 3, (y + 1) * 232 * 3),
            ((100 * Math.floor(index / 4) + y) * 4 + (index % 4)) * 232 * 3,
          )
        delete row.pixels.rgb
      }
      return {
        sheet,
        report: {
          ...result,
          soloFrames: solo.frames,
          soloMatches: solo.evidence.length - differences.length,
          differences,
          browser: browser.version(),
        },
      }
    },
  )
  const target = resolve(dir, api + (full ? '-play' : '-smoke'))
  writeFileSync(target + '.png', png(data.sheet, 928, 400))
  writeFileSync(target + '.json', JSON.stringify(data.report, null, 2) + '\n')
  console.log(api, JSON.stringify(data.report.differences))
  assert(
    data.report.differences.every((d) => d.p99 <= 1 && d.mean <= 0.25),
    'RGB8 limits',
  )
  if (full) {
    const { cutControl, trajectory } = data.report
    console.log(api, cutControl)
    assert.deepEqual(
      cutControl.map((c) => c.frame),
      [1080, 1081, 1082],
    )
    assert(
      cutControl[0].max <= 0.002 && cutControl.every((c) => c.p95 <= 0.02),
      'cold history reference',
    )
    const [a, b, c] = trajectory
    assert.deepEqual(
      trajectory.map((x) => x.tick),
      [6475, 6480, 6485, 7195, 7200],
    )
    const speed = Math.hypot(
      ...b.pose.position.map((v, i) => (2 * v - a.pose.position[i] - c.pose.position[i]) * 12),
    )
    const angle = (from: typeof a, to: typeof b) =>
      (Math.acos(
        Math.min(1, Math.abs(from.pose.rotation.reduce((n, v, i) => n + v * to.pose.rotation[i], 0))),
      ) *
        360) /
      Math.PI
    const spin = 12 * (angle(a, b) + angle(b, c))
    console.log(api, 'return', speed, spin)
    assert(speed <= 0.02 && spin <= 0.1, 'return velocity')
  }
  console.log(api, data.report.frames, data.report.soloMatches, data.report.input)
}
