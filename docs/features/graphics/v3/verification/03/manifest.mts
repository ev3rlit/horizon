// Run from the worktree root with TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json.
// stdout only. The caller chooses where to store the snapshot.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { render } from '@everlight/rendering'
import { createRecordingDevice } from '@everlight/rendering/device'
import { withFarScene } from '@everlight/rendering/host'
import { camera, foundation } from '../../../../../../examples/rendering/valley/frame'
import { comparison } from '../../../../../../examples/rendering/valley/comparison'
import { valleyInputs } from '../../../../../../examples/rendering/valley/directory'
const digest = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const paths = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true }).flatMap((d) => {
    const p = root + '/' + d.name
    return d.isDirectory()
      ? paths(p)
      : d.isFile() && p.endsWith('.ts') && !p.endsWith('.test.ts')
        ? [p]
        : []
  })
const snap = (files: string[]) => {
  const items = files.sort().map((path) => {
    const file = readFileSync(path)
    return { path, bytes: file.length, sha256: digest(file) }
  })
  return { digest: digest(JSON.stringify(items)), items }
}
const tests = ['input', 'directory', 'replay', 'reference', 'frame', 'comparison'].map(
  (x) => 'examples/rendering/valley/' + x + '.ts',
)
const inputs = snap(tests)
const declarations = [comparison(camera, 'standard', 0, true), valleyInputs('standard')].map(
  (input, i) => {
    const doc = withFarScene(foundation(), input)
    return {
      id: i ? 'population' : 'outcrop',
      document: render.hash(doc),
      profiles: [true, false].map((compute) => {
        const device = createRecordingDevice({ compute })
        try {
          const plan = render.compile(doc, device.capabilities, input.execution)
          return {
            compute,
            plan: plan.hash,
            work: plan.work?.hash,
            passes: plan.passes.filter((p) => p.pass.id.startsWith('far.')).map((p) => p.pass.id),
          }
        } finally {
          device.dispose()
        }
      }),
    }
  },
)
const engine = snap(paths('packages/rendering/src/far'))
console.log(JSON.stringify({ inputs, engine, declarations }, null, 2))
