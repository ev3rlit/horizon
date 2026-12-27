/** Verify that opt-in probes still emit the pipeline and frame records
 * of the accepted image runs. No browser, device clocks or pixel readback. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { build, type Plugin } from 'esbuild'
import { selection, sourceFor } from '../builds'
import { inputs } from './cost-plan'
import { sources } from './option-cost'

const policy = '93222a41dfacaa93aa347fb995053612d5fe2f22'
const checks = [
  ['survey', 'stones', 5, sources.stoneCosts.B.revision],
  ['approach', 'reprojected', 168, inputs.B.revision],
  ['sky', null, 54, sources.skyCosts.B.revision],
  ['combined', 'down', 48, policy],
  ['combined', 'up', 96, policy],
] as const
type Spec = (typeof checks)[number]

async function link([scene, option, n]: Spec, plugin: Plugin) {
  const arg = option ? ',' + JSON.stringify(option) : ''
  const result = await build({
    stdin: {
      loader: 'ts',
      resolveDir: resolve('examples/rendering/graphics/recovery'),
      contents: `import { traceView } from './relink-view'
        import { ${scene} as open } from './${scene}'
        await traceView(d => open(d${arg}),${n})`,
    },
    bundle: true,
    write: false,
    tsconfig: 'examples/rendering/tsconfig.json',
    format: 'esm',
    platform: 'browser',
    external: ['node:crypto'],
    plugins: [plugin],
  })
  assert.deepEqual(result.warnings, [])
  const text = execFileSync(process.execPath, ['--input-type=module', '-'], {
    encoding: 'utf8',
    input: result.outputFiles[0].text,
  })
  const runs = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    runs.map((r) => r.compute),
    [true, false],
  )
  for (const { frames, programs } of runs) {
    assert(programs.length > 0)
    assert.equal(frames.length, n)
    assert.equal(new Set(frames).size, n)
  }
  return runs
}

for (const spec of checks) {
  const [scene, option, n, revision] = spec
  const slope = scene === 'survey'
  const { plugin, info } = slope ? sourceFor('projected', 180) : sourceFor('baseline', 180, revision)
  assert.equal(info.revision, revision)
  const measured = await link(spec, plugin)
  const current = await link(spec, {
    name: 'current-probe',
    setup(build) {
      if (slope)
        build.onResolve({ filter: /^@everlight\/rendering\/material$/ }, ({ importer }) => {
          const path = selection('projected', importer)
          return path ? { path } : undefined
        })
    },
  })
  assert.deepEqual(current, measured, scene + ' ' + option)
  console.log(scene, option ?? '', n, ...current.map((r) => r.programs.length))
}
