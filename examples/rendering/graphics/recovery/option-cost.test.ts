import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'esbuild'
import { sourceFor } from '../builds'
import { sources, timerPage, coverage } from './option-cost'
test('the quality probes use the captured renderer with the same encoder timer', async () => {
  const digests = new Set<string>()
  for (const kind of ['skyCosts', 'stoneCosts'] as const) {
    for (const key of ['A', 'B'] as const) {
      const { revision, version } = sources[kind][key]
      const { plugin, info } = sourceFor(
        version,
        180,
        version === 'baseline' ? revision : undefined,
        timerPage,
      )
      const built = await build({
        entryPoints: ['examples/rendering/graphics/option-page.ts'],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        tsconfig: 'examples/rendering/tsconfig.json',
        plugins: [plugin],
      })
      assert.equal(built.warnings.length, 0)
      assert.equal(info.revision, revision)
      assert.equal(info.timerPage, timerPage)
      const script = built.outputFiles[0].text
      assert(script.includes('optionTime') && script.includes('Incomplete encoder sequence'))
      if (kind === 'skyCosts') assert.equal(script.includes('let sky_uv ='), key === 'B')
      else assert.equal(script.includes('fn terrain_next_normal('), key === 'B')
      assert(info.script)
      digests.add(info.script)
    }
  }
  assert.equal(digests.size, 4)
})

function rows(n: number, count: number) {
  return Array.from({ length: n }, (_, seq) => ({
    seq,
    intervals: Array.from({ length: count }, (_, i) => ({
      submitMs: 1,
      idleMs: 2,
      timing: {
        submissions: [count * seq + i + 1],
        gpu: 1 as number | null,
        passes: [],
        missing: null,
        upload: 0,
      },
    })),
  }))
}
test('two 24-frame sky windows, two distinct intervals per station', () => {
  const sky = rows(54, 1)
  for (const i of [0, 1, 2, 3, 4, 5, 29, 30]) sky[i].intervals[0].timing.gpu = null
  assert.deepEqual(coverage('skyCosts', sky), [23, 23])
  sky[31].intervals[0].timing.gpu = null
  assert.throws(() => coverage('skyCosts', sky))
  const stones = rows(5, 2)
  assert.deepEqual(coverage('stoneCosts', stones), [5, 5])
  stones[3].intervals[1].timing.submissions = [7]
  assert.throws(() => coverage('stoneCosts', stones))
  stones[3].intervals[1].timing.submissions = [8]
  stones[2].intervals[0].timing.gpu = null
  assert.throws(() => coverage('stoneCosts', stones))
})
