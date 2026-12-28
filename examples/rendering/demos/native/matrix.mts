// No browser, asset downloads or GPU pixels. Exercise every opening declaration and native output.
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import type { LinkedProgram } from '../../../../packages/rendering/src/shader/types'
import { compilePlan } from '../../../../packages/rendering/src/compile'
import { linkProgram } from '../../../../packages/rendering/src/shader/link'
import { standardMaterial } from '../../../../packages/rendering/src/features/material'
import { drawn } from '../../../../packages/rendering/tests/gpu/geometry.world'
import { runnerImport } from 'vite'
import { createRenderer } from '@everlight/rendering/host'
import { createRecordingDevice } from '@everlight/rendering/device'
import { catalogue, code, demos } from '../gallery'
import { player } from '../player'
import { explore } from '../walk'
import config from '../../../passage/vite.config'
const { module: film } = await runnerImport<typeof import('../../../passage/scene')>(
  resolve('examples/passage/scene.ts'),
  { configFile: false, resolve: config.resolve },
)
const results = []
const validate = process.argv.includes('--naga')
const seen = new Set<string>()
const dir = validate ? mkdtempSync(resolve(tmpdir(), 'everlight-programs-')) : null
function checkProgram(p: LinkedProgram) {
  if (!p.wgsl || !dir) return
  const source = p.wgsl.source.code
  const key = createHash('sha256').update(source).digest('hex')
  if (seen.has(key)) return
  const file = resolve(dir, key + '.wgsl')
  writeFileSync(file, source)
  const v = spawnSync('naga', [file], { encoding: 'utf8' })
  if (v.status !== 0) throw Error(p.label + ' ' + file + ' ' + (v.stderr || v.error || v.stdout))
  seen.add(key)
  unlinkSync(file)
}
if (validate) {
  const dev = createRecordingDevice({ compute: true })
  try {
    const plan = compilePlan(
      drawn({ virtual: true, virtualRaster: true, occlusion: true }, standardMaterial()),
      dev.capabilities,
    )
    for (const pass of plan.passes)
      pass.programs.forEach((_, i) => checkProgram(linkProgram(pass, i, plan, 'wgsl')))
  } finally {
    dev.dispose()
  }
}
for (const compute of [true, false])
  for (const height of [1080, 2160])
    for (const { id } of catalogue) {
      const width = (height * 16) / 9
      const device = createRecordingDevice({ compute })
      if (validate && compute) {
        const pipeline = device.createPipeline.bind(device)
        device.createPipeline = (d) => {
          checkProgram(d.program)
          return pipeline(d)
        }
      }
      const size = [width, height] as const
      const expected = [id === 4 ? width / 2 : width, height]
      const row = { id: code(id), compute, width, height }
      try {
        const demo = demos.find((d) => d.id === id)
        let report
        if (demo) {
          const step = explore(demo)
          const stage = player(device, size, undefined, true)
          try {
            const input = { dt: 1 / 60, time: 1 / 60, keys: new Set<string>() }
            const first = await stage.frame(step(input), input.time, input.dt)
            if (id === 4) assert.equal(first.cameras?.length, 2)
            if (id === 7)
              await stage
                .frame(step({ ...input, time: 2 / 60, action: demo.actions[1] }), 2 / 60, input.dt)
                .then((r) => assert.deepEqual(r.size, expected))
            report = first.report
          } finally {
            stage.close()
          }
        } else {
          assert.equal(id, 13)
          const prod = film.production()
          const renderer = createRenderer({
            device,
            modules: [prod.module],
            execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
          })
          try {
            const view = await renderer.view({
              id: 'intro',
              document: film.plan,
              world: film.world,
              camera: prod.lens(0),
              size,
            })
            view.render({ time: 0, delta: 0 })
            report = view.inspect()
          } finally {
            renderer.dispose()
          }
        }
        assert.deepEqual(report.renderSize, expected)
        assert.deepEqual(report.outputSize, expected)
        assert.ok(report.work && report.work.submission > 0)
        results.push({
          ...row,
          render: report.renderSize,
          output: report.outputSize,
          counters: report.work.counts,
          plan: report.work.plan,
        })
      } catch (e) {
        results.push({ ...row, error: String(e) })
        console.error(row, e)
      } finally {
        device.dispose()
      }
    }
writeFileSync(process.argv[2], JSON.stringify(results, null, 2) + '\n')
console.log('Recorded', results.length, 'errors', results.filter((r) => 'error' in r).length)
if (dir) {
  console.log('Unique validated WGSL programs', seen.size)
}
assert.equal(results.length, 80)
assert.ok(results.every((r) => !('error' in r)))

if (dir) rmdirSync(dir)
