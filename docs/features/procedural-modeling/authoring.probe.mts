// Reproduce the behavior of the existing engine. No model editor or GPU is required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Mesh, Triangle, Vector3 } from 'three'
import { z } from 'zod'
import { cli } from '../../../packages/cli/tests/process.ts'
import {
  declarationReader,
  declarationSource,
  declarationWriter,
} from '../../../packages/engine/src/authoring.ts'
import { equals, library, ref } from '../../../packages/engine/src/composition/index.ts'
import {
  compileInspector,
  inspector,
  readout,
  valueAt,
} from '../../../packages/engine/src/inspection/index.ts'
import { languageTools } from '../../../packages/engine/src/language/index.ts'
import {
  bakeModel,
  box,
  compileModel,
  compileModelResult,
  defineFeature,
  disc,
  model,
  rotate,
} from '../../../packages/engine/src/modeling/index.ts'
import {
  collection,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
} from '../../../packages/engine/src/operation/index.ts'
import { reviewer } from '../../../packages/engine/src/review.ts'
import {
  compileScene,
  compileSceneResult,
  geometry,
  mesh,
  pbr,
  scene,
} from '../../../packages/engine/src/scene/index.ts'
import {
  calculationTest,
  expect,
  runTests,
  stage,
  suite,
} from '../../../packages/engine/src/testing/index.ts'
import { tessellateShape } from '../../../packages/scene/src/modeling.ts'
import { mountScene } from '../../../packages/scene/src/scene.ts'
import { problem, value } from '../../../tests/support/operation.ts'

const plate = defineFeature(
  z.strictObject({ width: z.number().positive() }),
  ({ width }) => model(box([width, 0.4, 4])),
  { sourcePath: (path) => (path.join('/') === 'parts/0/size/0' ? ['width'] : undefined) },
)

test('CLI document types expose the 3D schema, while source linking takes another route', () => {
  const saved = new URL('../../schemas/model.schema.json', import.meta.url)
  assert.deepEqual(
    cli(['export', 'document-type', 'model']).value,
    JSON.parse(readFileSync(saved, 'utf8')),
  )
  const ring = JSON.stringify(model(disc({ radius: 1, innerRadius: 1 })))
  assert.equal(cli(['validate', 'document-type', 'model', '--input', '-'], 0, ring).value.valid, true)
  assert.equal(cli(['diagnose', 'source', '--stdin'], 0, ring).value.valid, false)
  assert.deepEqual(cli(['validate', 'source', '--stdin'], 1, ring).error.path, ['parts', 0, 'innerRadius'])
  // The source checker owns validation. The model resource now handles inspection and edits.
  assert.equal(cli(['validate', 'model', '--stdin'], 1, ring).error.code, 'command.unsupported')
  const file = 'docs/features/procedural-modeling/armor.source.json'
  const inspected = cli(['inspect', 'model', '--file', file]).value
  assert.equal(inspected.model.instances, 2)
  assert.ok(
    inspected.arguments.some(
      (arg: { call: string; field: string }) => arg.call === 'plate' && arg.field === 'width',
    ),
  )
})

test('a shared definition edit changes both plates, a slot override changes only port', () => {
  const assembly = (width: number, portWidth?: number) => {
    const pair = [
      mesh('port', portWidth === undefined ? 'panel' : 'variant', 'paint', { position: [-6, 0, 0] }),
      mesh('starboard', 'panel', 'paint', { position: [6, 0, 0] }),
    ]
    return scene(
      geometry('panel', plate({ width })),
      pbr('paint'),
      ...(portWidth === undefined
        ? pair
        : [geometry('variant', plate({ width: portWidth })), ...pair.reverse()]),
    )
  }
  const baseline = compileScene(assembly(8))
  const both = compileScene(assembly(10))
  const one = compileScene(assembly(8, 10))
  assert.deepEqual([baseline.slot('port'), one.slot('port')], [0, 1])
  const inspect = (plan: ReturnType<typeof compileScene>) => {
    const mounted = mountScene(plan)
    try {
      const buffers = ['port', 'starboard'].map((id) => {
        const obj = mounted.object(id)
        assert.ok(obj instanceof Mesh)
        return obj.geometry
      })
      const widths = buffers.map((buffer) => {
        buffer.computeBoundingBox()
        return buffer.boundingBox!.getSize(new Vector3()).x
      })
      return { widths, shared: buffers[0] === buffers[1] }
    } finally {
      mounted.dispose()
    }
  }
  assert.deepEqual(inspect(both), { widths: [10, 10], shared: true })
  assert.deepEqual(inspect(one), { widths: [10, 8], shared: false })
  assert.deepEqual(inspect(baseline), { widths: [8, 8], shared: true })
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(one.ir))
    const restored = declarationReader(compileScene)[format](text)
    assert.deepEqual(inspect(restored), inspect(one))
    const resource = restored.resources.find((row) => row.item.id === 'variant')!
    const path = [...resource.source, 'model', ...resource.model!.instances[0].source, 'size', 0]
    const span = value(declarationSource(text, format).span(path))
    assert.equal(text.slice(span.start.offset, span.end.offset), '10')
    assert.equal(text.includes('width'), false)
  }
})

test('existing operations can measure the upper surface of a baked box in model coordinates', () => {
  // This projection from position buffers to scalar rows is local to the experiment.
  const schema = { triangles: z.array(z.strictObject({ ny: z.number(), area: z.number() })) }
  const up = collection.filter(inputs(schema).triangles, compare.atLeast(field('ny'), 1 - 1e-6))
  const plan = value(
    compile(
      fields({
        count: collection.count(up),
        area: collection.sum(up, field<number>('area')),
      }),
      { inputs: schema },
    ),
  )
  function measure(angle: number) {
    const source = model(rotate(0, 0, angle, box([10, 4, 6])))
    const { position } = bakeModel(compileModel(source), tessellateShape)
    const point = (offset: number) => new Vector3().fromArray(position, offset)
    const triangles = []
    for (let i = 0; i < position.length; i += 9) {
      const t = new Triangle(point(i), point(i + 3), point(i + 6))
      triangles.push({ ny: t.getNormal(new Vector3()).y, area: t.getArea() })
    }
    assert.equal(triangles.length, 12)
    return value(execute(plan, { inputs: { triangles } }))
  }
  const initial = measure(0)
  const turned = measure(Math.PI / 2)
  assert.deepEqual([initial.count, turned.count], [2, 2])
  const check = (expected: number) =>
    runTests(
      suite(
        calculationTest(
          'upperArea',
          [
            { id: 'initial', inputs: { area: initial.area, expected: 60 } },
            { id: 'turned', inputs: { area: turned.area, expected } },
          ],
          [stage('measured', ref('area'))],
          expect(equals(ref('measured'), ref('expected'))),
        ),
      ),
    )
  assert.ok(check(24).passed)
  const wrong = check(60)
  assert.deepEqual(
    wrong.cases.map((row) => row.status),
    ['passed', 'failed'],
  )
  assert.equal(wrong.cases[1].failures[0].actual, 24)
})

test('model schema validation, the source reviewer and compiled diagnostics have different scopes', () => {
  const language = languageTools()
  for (const format of ['json', 'yaml'] as const) {
    for (const innerRadius of [0, 1]) {
      const ring = model(disc({ radius: 1, innerRadius }))
      const text = value(declarationWriter(format)(ring))
      const file = { name: 'ring.model.' + format, text, format }
      const review = reviewer().validate(file)
      assert.equal(review.ok, innerRadius === 0)
      assert.deepEqual(language.diagnostics(file), review.ok ? [] : review.locations)
      const result = compileModelResult(ring)
      if (innerRadius === 0) {
        assert.ok(result.ok)
        continue
      }
      const error = problem(result)
      assert.equal(error.code, 'model.radius')
      assert.ok(!review.ok)
      assert.equal(review.error.code, error.code)
      assert.deepEqual(review.error.path, error.path)
      const diagnostic = declarationSource(text, format).diagnose(error)[0]
      assert.equal(diagnostic.match, 'exact')
      assert.deepEqual(diagnostic.path, ['parts', 0, 'innerRadius'])
      assert.equal(text.slice(diagnostic.start.offset, diagnostic.end.offset), '1')
      const nested = scene(geometry('ring', ring))
      assert.deepEqual(problem(compileSceneResult(nested)).path, ['parts', 0, 'model', ...error.path])
    }
  }
})

test('a generic feature library keeps the recipe call editable beside its expanded model', () => {
  const recipes = library({ 'armor.panel@1': plate })
  assert.deepEqual(
    recipes.search('panel width').map((r) => r.use),
    ['armor.panel@1'],
  )
  const source = { version: 1, compose: [recipes.use('armor.panel@1', { width: 8 })] }
  const summary = compileInspector(
    inspector('plate', readout('width', '폭', valueAt('compose', 0, 'options', 'width'), ' m')),
  )
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(source))
    const doc = declarationSource(text, format)
    const saved = value(doc.read())
    assert.deepEqual(saved, source)
    const restored = library({ 'armor.panel@1': plate })
    let origins = 0
    const parts = restored.expand(saved, (call, part, project, offset, options) => {
      origins++
      assert.equal(part, 0)
      const path = project!(['parts', 0, 'size', 0], offset!, options)
      assert.ok(path)
      assert.deepEqual(path, ['width'])
      const span = value(doc.span(['compose', call, 'options', ...path]))
      assert.equal(text.slice(span.start.offset, span.end.offset), '8')
    })
    assert.equal(origins, 1)
    assert.deepEqual(compileModel(parts[0]).ir, plate({ width: 8 }))
    assert.equal(value(summary.read(saved))[0].value, '8 m')
    const changed = structuredClone(saved)
    changed.compose[0].options.width = 10
    assert.deepEqual(compileModel(restored.expand(changed)[0]).ir, plate({ width: 10 }))
    assert.equal(value(summary.read(changed))[0].value, '10 m')
    assert.equal(source.compose[0].options.width, 8)
    assert.equal(
      restored.expandResult({ version: 1, compose: [{ use: 'armor.panel@2', options: { width: 8 } }] })
        .ok,
      false,
    )
  }
})
