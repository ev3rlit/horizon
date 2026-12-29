// Independent of the latency trials. Verify the complete detailed geometry against the
// pre-optimization source for every displayed revision, including undo and redo.
import assert from 'node:assert/strict'
import { projectOrigin, projectElement } from '../../../packages/engine/src/modeling/project-output.ts'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { readModelProjectSync } from 'everlight-engine/authoring'
import {
  talusProject,
  talusAssembly,
  talusBars,
} from '../../../examples/procedural-modeling/pickup/authoring.ts'
import { read } from '../../../examples/procedural-modeling/pickup/parameters.ts'
import {
  motorcycleProject,
  extendMotorcycle,
} from '../../../examples/procedural-modeling/motorcycle/design.ts'

function digest(value) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, part) =>
        ArrayBuffer.isView(part)
          ? [part.constructor.name, part.byteLength, createHash('sha256').update(part).digest('hex')]
          : part,
      ),
    )
    .digest('hex')
}
function fingerprint(input, { source, model }) {
  const { artifact, parts, addresses, values, dimensions, rebuilt } = model
  const { meshes, instances, losses } = artifact
  const geometry = digest(
    meshes.map((mesh) => {
      // The pick map lives outside the mesh, in the compiler's private ranges.
      const boundaries = []
      for (let i = 0; i < mesh.indices.length / 3; i++) {
        const element = projectElement(mesh, i)
        if (element?.triangle === 0) boundaries.push([i, element.key, projectOrigin(mesh, i)])
      }
      return digest([mesh, boundaries])
    }),
  )
  const placement = digest(
    instances.map(({ mesh, ...rest }) => ({ ...rest, mesh: meshes.indexOf(mesh) })),
  )
  const design = digest({ values, dimensions, parts: [...parts], addresses: [...addresses], losses })
  return { input, source: source.digest, geometry, placement, design, rebuilt }
}
const rows = []
async function series(snapshot, inputs, extend) {
  const source = read(readModelProjectSync(snapshot))
  const scope = { id: source.root.id, generation: 1 }
  const doc = read(openModelProject(read(compileModelProject(source)), { scope }))
  try {
    rows.push(fingerprint(scope.id, doc.read()))
    for (const input of inputs) {
      const { revision, source } = doc.read()
      if (typeof input === 'object') read(doc.edit(input))
      else if (input === 'undo' || input === 'redo') read(doc[input](revision))
      else read(read(await doc.stageSource({ scope, revision, ...extend(source, input) })).complete())
      assert.equal(doc.read().revision, revision + 1)
      rows.push(fingerprint(input, doc.read()))
    }
  } finally {
    doc.dispose()
  }
}
await series(
  talusProject(),
  [
    'cab',
    'body',
    ...Array.from({ length: 30 }, (_, i) => ({ bedLength: 2070 - 10 * i })),
    'finish',
    'bars',
  ],
  (source, name) => (name === 'bars' ? talusBars(source) : talusAssembly(source, name)),
)
await series(
  motorcycleProject(),
  [
    'frame',
    'engine',
    'body',
    'finish',
    { lampHeight: 880 },
    { saddleHeight: 815 },
    'undo',
    'undo',
    'redo',
    'redo',
  ],
  extendMotorcycle,
)
assert.equal(rows.length, 46)
if (process.argv[2]) {
  const reference = JSON.parse(await readFile(process.argv[2], 'utf8'))
  const output = ({ rebuilt, ...all }) => all
  assert.deepEqual(rows.map(output), reference.map(output))
}
console.log(JSON.stringify(rows, null, 2))
