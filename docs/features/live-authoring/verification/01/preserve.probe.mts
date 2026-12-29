// LC09: A change to the shared layout can move the cab with no edit to the cab control.
import assert from 'node:assert/strict'
import { err, issue, ok } from 'everlight-engine/result'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import { projectDigest } from 'everlight-engine/authoring'
import { value, problem } from '../../../../../tests/support/operation.ts'
import { original } from './fixtures.ts'

const plan = value(compileModelProject(original))
const modulePath = 'design.json'
const text = (path: string) => original.files.find((f) => f.path === path)!.text
const design = JSON.parse(text(modulePath))
const fields = design.functions.layout.result.operation.value.fields
const originalEnd = fields.cabEnd
fields.cabEnd = { op: 'add', args: [originalEnd, 20] }
const changed = JSON.stringify(design)
const before = original.digests[modulePath]
const root = text(original.entry).replace(before, projectDigest(changed))
assert.notEqual(root, text(original.entry))
const changes = [
  { path: modulePath, beforeDigest: before, text: changed },
  { path: original.entry, beforeDigest: original.digests[original.entry], text: root },
]

for (const preserve of [false, true]) {
  const scope = { id: 'talus', generation: preserve ? 2 : 1 }
  const doc = value(
    openModelProject(plan, {
      scope,
      ...(preserve
        ? {
            validateCandidate: ({ dimensions }) =>
              dimensions.cabEnd === 960 ? ok(undefined) : err(issue('fixture.cabEnd')),
          }
        : {}),
    }),
  )
  try {
    value(doc.edit({ bedLength: 1870 }))
    const previous = doc.read()
    assert.equal(previous.model.dimensions.cabEnd, 960)
    // Changing only the revision still leaves a file based on the wrong source.
    const stale = await doc.stageSource({ scope, revision: previous.revision, changes })
    assert.equal(problem(stale).code, 'model.project.conflict')
    assert.equal(doc.read().source.digest, previous.source.digest)
    const { files, entry, digests } = doc.read().source
    const currentRoot = files.find((f) => f.path === entry)!.text
    const task = await doc.stageSource({
      scope,
      revision: previous.revision,
      changes: [
        changes[0],
        {
          path: entry,
          beforeDigest: digests[entry],
          text: currentRoot.replace(before, projectDigest(changed)),
        },
      ],
    })
    const result = task.ok ? task.value.complete() : task
    if (preserve) assert.equal(problem(result).code, 'fixture.cabEnd')
    else value(result)
    const current = doc.read()
    assert.equal(current.values.cabLength, 2210)
    assert.equal(current.values.bedLength, 1870)
    assert.equal(current.model.dimensions.cabEnd, preserve ? 960 : 980)
    assert.equal(current.revision, preserve ? 1 : 2)
    assert.equal(current.source.digest === previous.source.digest, preserve)
    console.log(
      JSON.stringify({
        preserve,
        cabLength: current.values.cabLength,
        cabEnd: current.model.dimensions.cabEnd,
        revision: current.revision,
        status: result.ok ? 'accepted' : result.error.code,
      }),
    )
  } finally {
    doc.dispose()
  }
}
