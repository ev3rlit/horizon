// Characterize the boundary between the open source, editor fields and scheduled view input.
// The assertions describe the existing host. No browser, file writes or user input are involved.
import assert from 'node:assert/strict'
import {
  loadPickup,
  projectTruck,
} from '../../../../../examples/procedural-modeling/pickup/declarative.ts'
import { ProjectEdits } from '../../../../../examples/procedural-modeling/pickup/project-edits.ts'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { value } from '../../../../../tests/support/operation.ts'

const plan = await loadPickup()
for (const path of ['document', 'editor']) {
  const sent: number[] = []
  const edits = new ProjectEdits(
    projectTruck(plan),
    (r) => sent.push(r.values.bedLength),
    (message) => assert.fail(message),
  )
  const snapshot = () => ({
    revision: edits.state.revision,
    document: edits.state.values.bedLength,
    fields: edits.current.bedLength,
    exported: value(readModelProjectSync({ packageText: edits.serialize() })).root.values.bedLength,
    depth: edits.state.values.bedDepth,
    sent: [...sent],
  })
  try {
    assert.equal(edits.current.bedLength, 1580)
    if (path === 'document') value(edits.model.document.edit({ bedLength: 1780 }))
    else assert.equal(edits.number('bedLength', 1780), true)
    const first = snapshot()
    assert.deepEqual(first, {
      revision: 1,
      document: 1780,
      fields: path === 'editor' ? 1780 : 1580,
      exported: 1780,
      depth: 510,
      sent: path === 'editor' ? [1780] : [],
    })
    assert.equal(edits.number('bedDepth', 515), true)
    const next = snapshot()
    const length = path === 'editor' ? 1780 : 1580
    assert.deepEqual(next, {
      revision: 2,
      document: length,
      fields: length,
      exported: length,
      depth: 515,
      sent: [...first.sent, length],
    })
    console.log(JSON.stringify({ path, first, next }))
  } finally {
    edits.model.dispose()
  }
}
