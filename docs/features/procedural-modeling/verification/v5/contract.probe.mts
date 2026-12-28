// Hand-lowered 02 contract vector, not a v5 loader.
// No TALUS code. The two documents under axles/ are test data.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { canonical } from '../../../../../packages/capability/src/canonical.ts'
import {
  declarationReader,
  declarationSource,
  declarationWriter,
} from '../../../../../packages/engine/src/authoring.ts'
import { rows } from '../../../../../packages/engine/src/composition/index.ts'
import {
  collection,
  compile,
  execute,
  fields,
  inputs,
  list,
  lookup,
  math,
  vector,
} from '../../../../../packages/engine/src/operation/index.ts'
import {
  modelSourceSchema,
  openModelSource,
  workshopV4,
  materializeModel,
} from '../../../../../packages/engine/src/modeling/index.ts'
import { value, problem } from '../../../../../tests/support/operation.ts'

const text = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const digest = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex')
const names = ['layout.yaml', 'project.yaml']
const files = names.map((path) => ({ path, text: text('axles/' + path) }))
const packageText =
  canonical({ kind: 'modeling.package', version: 1, entry: 'project.yaml', files }) + '\n'
const reader = declarationReader((doc) => doc)
const packet = z
  .object({ files: z.array(z.object({ path: z.string(), text: z.string() })) })
  .parse(reader.json(packageText))
assert.deepEqual(packet.files, files)
const [moduleFile, rootFile] = packet.files
const root = declarationSource(rootFile.text, 'yaml', rootFile.path)
const mod = declarationSource(moduleFile.text, 'yaml', moduleFile.path)
// Assert the exact inputs that the independent lowering below assumes.
const rootData = z
  .object({
    id: z.literal('axles'),
    seed: z.literal(42),
    library: z.literal(workshopV4.name),
    lock: z.object({
      vocabulary: z.literal('modeling.standard@1'),
      definitions: z.literal(workshopV4.contentId),
      modules: z.record(z.string(), z.string()),
    }),
    inputs: z.object({
      bedLength: z.object({
        type: z.literal('length.mm'),
        min: z.number(),
        max: z.number(),
        default: z.number(),
        step: z.number(),
      }),
    }),
    values: z.object({ bedLength: z.number() }),
    groups: z.tuple([
      z.object({
        id: z.literal('gauge'),
        prototype: z.object({
          solid: z.object({ compose: z.array(z.json()), output: z.literal('blank') }),
        }),
        sites: z.array(
          z.object({
            site: z.tuple([z.string()]),
            unit: z.literal('mm'),
            position: z.tuple([
              z.number(),
              z.literal(405),
              z.union([z.number(), z.object({ get: z.tuple([z.literal('bed'), z.literal('rear')]) })]),
            ]),
            scale: z.tuple([z.literal(-1), z.literal(1), z.literal(1)]).optional(),
          }),
        ),
      }),
    ]),
  })
  .parse(value(root.read()))
assert.ok(mod.read().ok)
assert.equal(rootData.lock.modules[moduleFile.path], digest(moduleFile.text))
assert.notEqual(rootData.lock.modules[moduleFile.path], digest(moduleFile.text + '# changed\n'))
assert.equal(modelSourceSchema.safeParse(value(root.read())).success, false)
const where = value(mod.span(['functions', 'stations', 'result', 'fields', 'rear', 'args', 1, 'unit']))
assert.equal(moduleFile.text.slice(where.start.offset, where.end.offset), 'mm')
const caller = value(root.span(['let', 'bed', 'call']))
assert.equal(rootFile.text.slice(caller.start.offset, caller.end.offset), 'layout.stations')

const { min, max, step } = rootData.inputs.bedLength
const schema = {
  bedLength: z
    .number()
    .int()
    .min(min)
    .max(max)
    .refine((n) => (n - min) % step === 0),
}
const { bedLength } = inputs(schema)
const end = rows.read<number>('end')
const stations = rows.letIn(
  'end',
  math.add(1040, bedLength),
  fields({
    rear: math.subtract(end, 870),
    tail: math.add(end, 98),
  }),
)
const plan = value(compile(stations, { inputs: schema }))
const restored = value(compile(JSON.parse(JSON.stringify(plan.document)), { inputs: schema }))
assert.equal(problem(compile(JSON.parse(JSON.stringify(plan.document)))).code, 'operation.input')
assert.equal(problem(execute(restored, { inputs: { bedLength: 1581 } })).code, 'schema.invalid')

// An unmodified workshop can place a shared solid from numeric rows.
// Use the public map constructor; never dispatch an op name supplied by YAML.
const siteType = z.object({ key: z.string(), x: z.number(), z: z.number(), sign: z.number() })
const placementInputs = { locations: z.array(siteType) }
const positions = collection.map(inputs(placementInputs).locations, (row) =>
  fields({
    site: list(lookup(row, 'key')),
    position: vector.vec3(
      math.divide(lookup(row, 'x'), 1000),
      0.405,
      math.divide(lookup(row, 'z'), 1000),
    ),
    scale: vector.vec3(lookup(row, 'sign'), 1, 1),
  }),
)
const operation = value(compile(positions, { inputs: placementInputs })).document
const [{ prototype, id, sites }] = rootData.groups
assert.deepEqual(
  sites.map((s) => s.site[0]),
  ['FrontR', 'FrontL', 'RearR', 'RearL'],
)
const samples = []
for (const length of [rootData.values.bedLength, 2080]) {
  const p = value(execute(restored, { inputs: { bedLength: length } })) as { rear: number; tail: number }
  assert.deepEqual(p, { rear: length + 170, tail: length + 1138 })
  const locations = sites.map(({ site: [key], position: [x, , station], scale }) => {
    const sign = scale?.[0] ?? 1
    const z = typeof station === 'number' ? station : p[station.get[1]]
    assert.equal(x, 800 * (key.endsWith('L') ? -1 : 1))
    assert.equal(sign, x / 800)
    assert.equal(z, key.startsWith('Rear') ? p.rear : -1650)
    return { key, x, z, sign }
  })
  const model = (rows: typeof locations) => ({
    kind: 'modeling.source',
    version: 1,
    id: rootData.id,
    library: rootData.library,
    seed: rootData.seed,
    unit: 'm',
    angle: 'rad',
    program: {
      version: 1,
      compose: [
        ...prototype.solid.compose,
        {
          use: 'part.instances@1',
          options: { id, input: prototype.solid.output, operation, bindings: { locations: rows } },
        },
      ],
    },
    outputs: [id],
  })
  const stored = reader.json(value(declarationWriter('json')(model(locations))))
  const solid = value(openModelSource(stored, workshopV4))
  const { meshes, instances } = value(materializeModel(solid.parts, 0))
  assert.equal(meshes.length, 1)
  assert.equal(instances.length, 4)
  for (const [i, m] of instances.entries()) {
    const { x, sign, z } = locations[i]
    assert.equal(m.mesh, meshes[0])
    assert.equal(m.matrix[0], sign)
    assert.deepEqual(m.matrix.slice(9), [x / 1000, 0.405, z / 1000])
  }
  const duplicate = problem(openModelSource(model([...locations, locations[0]]), workshopV4))
  assert.equal(duplicate.code, 'model.duplicateKey')
  samples.push({
    bedLength: length,
    ...p,
    matrices: instances.map((i) => i.matrix),
    duplicate: duplicate.code,
  })
}
// The same public row lookup also indexes an array. No new reverse primitive.
const profile = list(2.4, 2.54, 2.8, 4, 6, 10)
const reverse = collection.map(collection.range(0, 6), (i) => rows.lookup(profile, math.subtract(5, i)))
const reversed = value(execute(value(compile(reverse)), {}))
assert.deepEqual(reversed, [10, 6, 4, 2.8, 2.54, 2.4])
const expected = {
  packageHash: digest(packageText),
  where,
  caller,
  stations: plan.document,
  sites: operation,
  samples,
  reversed,
}
if (process.argv.includes('--package')) process.stdout.write(packageText)
else if (process.argv.includes('--expected')) console.log(JSON.stringify(expected, null, 2))
else {
  assert.equal(packageText, text('axles.model.json'))
  assert.deepEqual(expected, reader.json(text('expected.json')))
  console.log(
    '02 contract vector OK: 2 sources, 2 plans, 2 lengths, 4 sites, input/duplicate rejection, reverse lookup',
  )
}
