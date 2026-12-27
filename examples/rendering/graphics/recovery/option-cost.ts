import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../freeze'
import { limits } from '../guard'
import { driver } from '../profile'
import { session } from '../session'
import type { Api } from '../route'
import type { OptionCalls as Calls } from '../option-page'
import { visits } from './cost-plan'

export const timerPage = '716c00532cb4d21682d3503a72d31e7f142a780b'
export const sources = {
  skyCosts: {
    A: {
      path: 'stationary/sky',
      revision: '3b3c003c295f4ba39deb0111e583acae745038a1',
      version: 'baseline',
    },
    B: {
      path: 'stationary/skyLimited',
      revision: 'eb060c3056cab27cf8429111d29860a69d84ca45',
      version: 'baseline',
    },
  },
  stoneCosts: {
    A: { path: 'stones', revision: 'df3073bf77a80f2ca171c89cac4718fdf067a6c4', version: 'baseline' },
    B: {
      path: 'projected/stones',
      revision: 'eb145fed48d50811c02b3a2059417f444ad23549',
      version: 'projected',
    },
  },
} as const
type Stage = keyof typeof sources
type Row = Awaited<ReturnType<Calls['optionTime']>>

export function coverage(stage: Stage, rows: readonly Pick<Row, 'seq' | 'intervals'>[]) {
  const sky = stage === 'skyCosts'
  const count = sky ? 1 : 2
  const valid = [0, 0]
  assert.equal(rows.length, sky ? 54 : 5)
  for (const [seq, r] of rows.entries()) {
    assert.equal(r.seq, seq)
    assert.equal(r.intervals.length, count)
    for (const [i, { timing, submitMs, idleMs }] of r.intervals.entries()) {
      assert.deepEqual(timing.submissions, [count * seq + i + 1])
      assert(Number.isFinite(idleMs) && idleMs > 0 && submitMs >= 0 && submitMs <= idleMs)
      if (timing.gpu !== null) {
        assert(timing.missing === null && timing.gpu > 0 && timing.gpu <= idleMs + 0.35)
        if (!sky || seq >= 6) valid[sky ? Number(seq >= 30) : i]++
      }
    }
  }
  assert(
    valid.every((n) => n >= (sky ? 23 : 5)),
    'Insufficient valid intervals ' + valid,
  )
  return valid
}

type Metadata = {
  input: string
  api: string
  gpu: { adapter: unknown }
  browser: string
  stats: { textures: number; buffers: number }
}

export async function optionCosts(
  api: Api,
  stage: Stage,
  root: string,
  verify: (s: Metadata, input: string) => void,
) {
  const sky = stage === 'skyCosts'
  const scene = sky ? 'sky' : 'stones'
  const input = digest(
    readFileSync('examples/rendering/graphics/recovery/' + (sky ? 'sky' : 'survey') + '.ts'),
  )
  const dir = join(root, stage)
  if (existsSync(dir) && readdirSync(dir).some((v) => v.endsWith('.partial')))
    throw Error('Inspect incomplete option timing before any new device activity')
  const entries = sources[stage]
  function reference(key: 'A' | 'B') {
    const { path, revision, version } = entries[key]
    const ref = JSON.parse(readFileSync(join(root, path + '.json'), 'utf8'))
    verify(ref, input)
    assert.deepEqual(
      [ref.driver, ref.build.revision, ref.build.version, ref.data.rows.length],
      [driver.name, revision, version, sky ? 54 : 5],
    )
    assert.equal(sky ? ref.data.name : ref.data.mode, path.split('/').at(-1))
    return ref
  }
  const refs = { A: reference('A'), B: reference('B') }
  for (const visit of visits) {
    const key = visit.endsWith('A') ? 'A' : 'B'
    const { revision, version } = entries[key]
    const ref = refs[key]
    const path = join(dir, visit + '.json')
    const validation = version === 'baseline' ? revision : undefined
    const run = existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : await session(
          { api, height: 180, input, path, version, validation, timerPage, optionPage: true },
          async (call, record) => {
            await call('openOption', scene, limits.scene)
            const rows = []
            for (let seq = 0; seq < ref.data.rows.length; seq++) {
              const row = await call('optionTime', { scene, seq })
              record(row)
              rows.push(row)
            }
            return { visit, scene, ref: ref.id, rows, released: await call('closeOption') }
          },
        )
    verify(run, input)
    const { data, build } = run
    assert.deepEqual(
      [
        run.driver,
        build.revision,
        build.version,
        build.timerPage,
        data.visit,
        data.scene,
        data.ref,
        data.released.textures,
        data.released.buffers,
      ],
      [driver.name, revision, version, timerPage, visit, scene, ref.id, 0, 0],
    )
    for (const { intervals, ...frame } of data.rows) {
      const { captures, rgb, digest, ...original } = ref.data.rows[frame.seq]
      assert.deepEqual(frame, original)
    }
    const valid = coverage(stage, data.rows)
    console.log(api, scene, visit, valid, run.id)
  }
}
