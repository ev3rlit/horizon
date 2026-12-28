import { build } from 'vite'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
const tracing = process.argv.includes('--pixels')
const code = readFileSync(new URL('probe.mjs', import.meta.url), 'utf8')
for (const [name, source] of [
  ['before', 'artifacts/v2/original'],
  ['after', '.'],
]) {
  const file = resolve(source, 'examples/rendering/demos/app.ts')
  const player = resolve(source, 'examples/rendering/demos/player.ts')
  let instrumented = false
  let injected = false
  await build({
    configFile: resolve(source, 'examples/rendering/demos/vite.config.ts'),
    plugins: [
      {
        name: 'paired-native',
        enforce: 'pre',
        transform(text, id) {
          if (tracing && id === player) {
            // Isolate retention and extra readbacks from the timed pair, including the old tree.
            const replace = (a, b) => {
              if (text.split(a).length !== 2) throw Error('Unexpected player layout: ' + a)
              text = text.replace(a, b)
            }
            replace("cycleOrder: 'dependency',", "retain:true, cycleOrder: 'dependency',")
            replace(
              'return { frame, show, close }',
              'return { frame, show, close, cameraView: () => views[0] }',
            )
            if (name === 'after') replace("trace: 'counters'", "trace: 'detail'")
            instrumented = true
            return text
          }
          if (id === file) {
            injected = true
            if (!tracing) return code
            const trace =
              name === 'after'
                ? "import {inspectPixels} from '@everlight/rendering/host'; const tracePixels = (v, points) => inspectPixels(v,points,{virtual:true})"
                : readFileSync(new URL('baseline-pixels.mjs', import.meta.url), 'utf8')
            if (!code.includes('  return {\n    gpu,') || !code.includes('warm, frames }) => {'))
              throw Error('Unexpected probe layout')
            return (
              trace +
              '\n' +
              code
                .replace('warm, frames }) => {', 'warm, frames, points }) => {')
                .replace('work: result.report.work,', '')
                .replace(
                  '  return {\n    gpu,',
                  '  return {\n    pixelTrace:await tracePixels(stage.cameraView(),points),\n    gpu,',
                )
            )
          }
        },
      },
    ],
    build: { outDir: resolve(tracing ? 'artifacts/v2/trace-build' : 'artifacts/v2/pair', name) },
  })
  if (!injected || (tracing && !instrumented)) throw Error('Missing measurement entry')
}
