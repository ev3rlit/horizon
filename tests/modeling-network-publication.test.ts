import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  openModelDocument,
  workshopV4,
  inspectModelArguments,
  proposeModelEdit,
  evaluateModel,
  materializeModel,
  type ModelPresentation,
} from '../packages/engine/src/modeling/index.js'
import { ok, err, issue } from '../packages/engine/src/result.js'
import { value, problem } from './support/operation.js'

test('V3: failed assembly validation preserves the confirmed display and file, detail outranks a late preview', async (t) => {
  const source = JSON.parse(
    readFileSync(
      new URL(
        '../docs/features/procedural-modeling/verification/v3/design/joint.source.json',
        import.meta.url,
      ),
      'utf8',
    ),
  )
  const scope = { id: 'front', generation: 4 }
  const doc = value(
    openModelDocument(source, {
      scope,
      definitions: workshopV4,
      fileRevision: '1',
      validateCandidate(candidate) {
        return candidate.parts[0].solid.vertices.some((p) => p[0] < -1.015)
          ? err(issue('test.contact'))
          : ok(undefined)
      },
    }),
  )
  t.after(() => doc.dispose())
  const releases: number[] = []
  const frame = (quality: 'preview' | 'detail', displayRevision: number): ModelPresentation => ({
    view: 'side',
    device: 1,
    quality,
    displayRevision,
    async submit(model) {
      const view = value(evaluateModel(model.plan, undefined, { preview: quality === 'preview' }))
      const artifact = value(materializeModel(view.parts, displayRevision))
      return {
        value: artifact,
        confirmed: Promise.resolve(displayRevision),
        release() {
          releases.push(displayRevision)
        },
      }
    },
  })
  value(await doc.present(frame('preview', 20)))
  assert.equal(problem(await doc.present(frame('detail', 20))).code, 'model.staleDisplay')
  const detail = value(await doc.present(frame('detail', 21)))
  assert.equal(problem(await doc.present(frame('preview', 22))).code, 'model.staleDisplay')
  const before = doc.read()
  const delta = inspectModelArguments(before.model).find((a) => a.field === 'delta')!
  const request = proposeModelEdit(before.model.plan, scope, delta, [-0.02, 0, 0], '1')
  assert.equal(problem(value(doc.stage(request)).complete()).code, 'test.contact')
  const rejected = doc.read()
  assert.equal(rejected.model, before.model)
  assert.equal(rejected.view, detail)
  assert.equal(rejected.file, before.file)
  assert.equal(rejected.diagnostic?.code, 'test.contact')
  assert.deepEqual(releases, [20])
  doc.dispose()
  assert.deepEqual(releases, [20, 21])
})
