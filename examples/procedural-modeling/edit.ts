// npm run build:core && node --import tsx examples/procedural-modeling/edit.ts
import assert from 'node:assert/strict'
import { declarationSource, declarationWriter } from 'everlight-engine/authoring'
import { compileInspector, modelPartInspector } from 'everlight-engine/inspection'
import { inspectModel, openModelSession, openModelSource } from 'everlight-engine/modeling'
import { EngineFault, type Result } from 'everlight-engine/result'
import { armorSource, checkArmorLift } from './armor.js'

function read<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

const session = read(openModelSession(armorSource('edited', 8)))
try {
  const original = session.read()
  assert.equal(checkArmorLift(original.plan), undefined)
  const wide = read(
    session.edit({
      document: original.plan.source.id,
      revision: original.plan.revision,
      call: 'plate',
      field: 'width',
      value: 10,
    }),
  )
  const lowered = read(
    session.edit({
      document: wide.plan.source.id,
      revision: wide.plan.revision,
      call: 'lift',
      field: 'distance',
      value: 0.3,
    }),
  )
  const restored = read(session.undo(lowered.plan.revision))
  assert.deepEqual(restored.parts, wide.parts)
  const inspector = compileInspector(modelPartInspector())
  for (const model of [original, wide, lowered, restored]) {
    const { parts } = inspectModel(model)
    console.log('revision', model.plan.revision)
    for (const part of parts)
      console.log(
        read(inspector.read(part))
          .map((r) => r.value)
          .join(' / '),
      )
  }
  for (const format of ['json', 'yaml'] as const) {
    const text = read(declarationWriter(format)(restored.plan.source))
    const reopened = read(openModelSource(read(declarationSource(text, format).read())))
    assert.deepEqual(reopened.parts, wide.parts)
    const cap = reopened.selections.find((entry) => entry.output === 'cap')!
    console.log(format, JSON.stringify(cap.selection.faces[0].key))
  }
} finally {
  session.dispose()
}
