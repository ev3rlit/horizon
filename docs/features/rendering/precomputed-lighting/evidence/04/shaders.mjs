// Link the exact declarations for both plans. Naga validates WGSL. Product Chrome compiles the GLSL.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { linkProgram } from '../../../../../../packages/rendering/src/shader/index.ts'
import { render } from '../../../../../../packages/rendering/src/index.ts'
import * as lighting from '../../../../../../packages/rendering/src/lighting/index.ts'
import { createRecordingDevice } from '../../../../../../packages/rendering/src/device/recording.ts'
import { aerial } from '../../../../../../examples/rendering/spatial-scan/aerial.ts'
import { lit } from '../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
const dir = process.argv[2]
if (!dir) throw Error('Supply an output directory for the linked programs')
fs.mkdirSync(dir, { recursive: true })
const hybrid = render.define(
  'project',
  lighting.progressive(),
  lighting.horizon(),
  lighting.horizonExposure({ stops: 5.75 }),
  lighting.layers({ hybrid: true }),
)
const doc = render.define('active', lighting.compose(lit('room'), hybrid), aerial())
for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute }),
    plan = render.compile(doc, device.capabilities)
  for (const row of plan.passes.filter((r) =>
    /^(horizon\.|lighting\.(ambient|layerIndirect)|toneMapping|survey|resolve)/.test(r.pass.id),
  ))
    for (let j = 0; j < row.programs.length; j++) {
      const out = linkProgram(row, j, plan, compute ? 'wgsl' : 'glsl'),
        file = dir + '/' + row.pass.id + '_' + j + (compute ? '.wgsl' : '.frag')
      fs.writeFileSync(file, compute ? out.wgsl.source.code : out.glsl.fragment.code)
      if (compute) {
        const r = spawnSync('naga', [file], { encoding: 'utf8' })
        if (r.status !== 0) {
          console.log(r.error?.message, r.stdout, r.stderr)
          process.exitCode = 1
        }
      }
      console.log(compute, row.pass.id, j)
    }
  device.dispose()
}
