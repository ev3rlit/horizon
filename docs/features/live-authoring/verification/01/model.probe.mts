// Reproducible in-memory counterexamples for LC03/04/06/07/09/10/11/12.
// Document commits and simulated presentation receipts only. No display, external chat or file writes.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { stringify } from 'yaml'
import {
  packModelProject,
  projectDigest,
  readModelProjectSync,
  type ProjectSource,
} from 'everlight-engine/authoring'
import { compileModelProject, openModelProject, type ProjectState } from 'everlight-engine/modeling'
import { value, problem } from '../../../../../tests/support/operation.ts'
import { bars, body, original, sourceFor } from './fixtures.ts'

const all = original.root.groups
const open = (source: ProjectSource, generation: number) =>
  value(openModelProject(value(compileModelProject(source)), { scope: { id: 'talus', generation } }))
const doc = open(sourceFor(body), 1)
const report: Record<string, unknown> = {}
const record = (event: string, data: unknown) => {
  report[event] = data
}
const rootText = (s: ProjectSource) => s.files.find((f) => f.path === s.entry)!.text
function replace(s: ProjectState, text: string) {
  const path = s.source.entry
  return {
    scope: s.scope,
    revision: s.revision,
    changes: [{ path, text, beforeDigest: s.source.digests[path] }],
  }
}
function inspect(s: ProjectState) {
  const rows = s.model.artifact.instances
  const beams = rows.filter((i) => s.model.parts.get(i.id)?.id === bars.id)
  if (beams.length === 2) assert.equal(beams[0].mesh === beams[1].mesh, true)
  const position = (id: string) => Math.round(rows.find((x) => x.id === id)!.matrix[11] * 1000)
  const L = s.values.bedLength
  const front = position('wheel_rubberFrontR'),
    rear = position('wheel_rubberRearR')
  const beamZ = beams.map((b) => position(b.id))
  assert.deepEqual([front, rear, s.values.cabLength], [-1650, L + 170, 2210])
  if (s.source.root.groups.length === 27) assert.deepEqual(beamZ, [1500, L + 800])
  return { groups: s.source.root.groups.length, placements: rows.length, L, front, rear, beamZ }
}
function reuse(before: ProjectState, after: ProjectState) {
  const map = new Map(before.model.artifact.instances.map((i) => [i.id, i]))
  const shared = after.model.artifact.instances.filter((i) => map.get(i.id)?.mesh === i.mesh)
  const moved = shared.filter((i) => i.matrix.some((v, k) => map.get(i.id)!.matrix[k] !== v))
  return {
    samePlan: before.plan === after.plan,
    sharedByPlacement: shared.length,
    movedOfShared: moved.length,
    rebuilt: after.model.rebuilt,
  }
}
const present = (frame: number, device = 1) =>
  doc.present({
    view: 'review',
    device,
    async submit(model) {
      return { value: model.artifact, confirmed: Promise.resolve(frame), release() {} }
    },
  })
try {
  const initial = doc.read()
  record('start', inspect(initial))
  assert.equal(inspect(initial).placements, 122)
  // A change of direction arrives before the finish operation returns.
  const finish = value(await doc.stageSource(replace(initial, rootText(sourceFor(all)))))
  const request = { subtractMm: 300 }
  value(finish.complete())
  const finished = doc.read()
  const finishFrame = value(await present(10))
  record('finish', { revision: finished.revision, ...inspect(finished), frame: finishFrame.frame })
  assert.equal(inspect(finished).placements, 198)
  const proposal = value(doc.propose('bedLength', finished.values.bedLength - request.subtractMm))
  value(value(doc.stage(proposal, { kind: 'detail' })).complete())
  const shorter = doc.read()
  const reuseValue = reuse(finished, shorter)
  assert.equal(shorter.values.bedLength, 1780)
  assert.deepEqual(
    [reuseValue.samePlan, reuseValue.sharedByPlacement, reuseValue.movedOfShared],
    [true, 183, 63],
  )
  record('valueEdit', { revision: shorter.revision, ...inspect(shorter), ...reuseValue })

  // Same final bytes through the file-watcher route, but a very different refresh boundary.
  const filesOnly = open(finished.source, 4)
  try {
    const before = filesOnly.read()
    const request = replace(before, rootText(shorter.source))
    value(value(await filesOnly.stageSource(request)).complete())
    const after = filesOnly.read()
    assert.equal(value(packModelProject(after.source)), value(packModelProject(shorter.source)))
    assert.deepEqual(inspect(after), inspect(shorter))
    const a = after.model.artifact,
      b = shorter.model.artifact
    assert.equal(a.meshes.length, b.meshes.length)
    for (const [i, mesh] of a.meshes.entries()) assert.ok(isDeepStrictEqual(mesh, b.meshes[i]), mesh.id)
    const instances = (artifact: typeof a) =>
      artifact.instances.map(({ mesh, ...placement }) => ({
        ...placement,
        mesh: artifact.meshes.indexOf(mesh),
      }))
    assert.deepEqual(instances(a), instances(b))
    const viaFile = reuse(before, after)
    record('sameEditViaFile', {
      ...viaFile,
      equalMeshes: a.meshes.length,
      equalInstances: a.instances.length,
    })
  } finally {
    filesOnly.dispose()
  }

  // Let a mock frame depend on an unresolved backend, then keep editing this same document.
  let started!: () => void,
    confirm!: (frame: number) => void,
    released = 0
  const submitted = new Promise<void>((resolve) => (started = resolve))
  const confirmed = new Promise<number>((resolve) => (confirm = resolve))
  const slow = doc.present({
    view: 'review',
    device: 1,
    async submit(model) {
      started()
      return {
        value: model.artifact,
        confirmed,
        release() {
          released++
        },
      }
    },
  })
  await submitted
  value(doc.edit({ bedLength: 1810 }))
  value(doc.edit({ bedLength: 1830 }))
  const latest = doc.read()
  const retained = value(doc.retain())
  const shown = retained.value.frame.revision
  retained.release()
  assert.equal(shown, finished.revision)
  const fast = value(await present(12))
  confirm(11)
  const stale = problem(await slow).code
  await new Promise((r) => setImmediate(r))
  assert.equal(released, 1)
  assert.equal(fast.revision, latest.revision)
  doc.invalidate('review', 1)
  const retired = problem(await present(13, 1)).code
  const resumed = value(await present(14, 2))
  record('mockOutput', {
    pending: shorter.revision,
    shownDuringWait: shown,
    latest: latest.revision,
    fast: fast.frame,
    stale,
    released,
    retired,
    recovered: [resumed.device, resumed.revision],
  })

  const invalid = problem(doc.edit({ bedLength: 1581 })).code
  const bad = { ...bars, prototype: { call: 'missing.form', with: {} } }
  const malformed = await doc.stageSource(
    replace(latest, stringify({ ...latest.source.root, groups: [...all, bad] })),
  )
  const invalidRef = malformed.ok ? problem(malformed.value.complete()).code : malformed.error.code
  const staleText = problem(await doc.stageSource(replace(initial, rootText(sourceFor(all))))).code
  assert.equal(doc.read().revision, latest.revision)
  assert.equal(doc.read().source.digest, latest.source.digest)
  record('rejections', { invalid, invalidRef, staleText, revision: latest.revision })

  const withBars = sourceFor([...all, bars], latest.values.bedLength)
  value(value(await doc.stageSource(replace(latest, rootText(withBars)))).complete())
  const changed = doc.read()
  assert.equal(inspect(changed).placements, 200)
  const shape = reuse(latest, changed)
  assert.equal(shape.samePlan, false)
  record('structure', { revision: changed.revision, ...inspect(changed), ...shape })
  const packed = value(packModelProject(changed.source))
  value(doc.undo(changed.revision))
  const restored = doc.read()
  assert.equal(restored.source.digest, latest.source.digest)
  value(doc.redo(restored.revision))
  assert.equal(value(packModelProject(doc.read().source)), packed)
  const reopened = open(value(readModelProjectSync({ packageText: packed })), 2)
  try {
    assert.deepEqual(inspect(reopened.read()), inspect(changed))
    value(reopened.edit({ bedLength: 1580 }))
    record('history', {
      undo: inspect(restored),
      redoSamePackage: true,
      reopenedAndEdited: inspect(reopened.read()),
    })
  } finally {
    reopened.dispose()
  }

  // A real module function with the same two placement rules. The cross section is bevelled.
  const file = 'rack.json'
  const text = JSON.stringify({
    kind: 'modeling.module',
    version: 1,
    id: 'rack',
    functions: {
      build: {
        inputs: { width: 'length.mm' },
        returns: 'prototype',
        result: {
          compose: [
            'parts',
            ['make', 'pad', 'alloy', ['list', 0, 0, 0], ['list', ['-', '$width', 100], 50, 90], 6, 3],
          ],
        },
      },
    },
  })
  const source = doc.read().source,
    root = source.root
  const group = {
    ...bars,
    prototype: { call: 'rack.build', with: { width: { get: ['dimensions', 'bodyWidth'] } } },
  }
  const entryText = stringify({
    ...root,
    imports: { ...root.imports, rack: './rack.json' },
    lock: { ...root.lock, modules: { ...root.lock.modules, [file]: projectDigest(text) } },
    groups: [...all, group],
  })
  const change = replace(doc.read(), entryText)
  change.changes.push({ path: file, text, beforeDigest: '' })
  const rejected = problem(await doc.stageSource(change)).code
  assert.equal(rejected, 'model.project.conflict')
  assert.equal(doc.read().source.digest, source.digest)
  const files = source.files.map((f) =>
    f.path === source.entry ? { path: f.path, text: entryText } : f,
  )
  const missing = problem(readModelProjectSync({ entry: source.entry, files })).code
  const incoming = value(
    readModelProjectSync({ entry: source.entry, files: [...files, { path: file, text }] }),
  )
  const restoredModule = value(readModelProjectSync({ packageText: value(packModelProject(incoming)) }))
  const other = open(restoredModule, 3)
  try {
    const first = inspect(other.read())
    assert.deepEqual(first, inspect(changed))
    value(other.edit({ bedLength: 1580 }))
    record('module', {
      existingDocument: rejected,
      missing,
      files: restoredModule.files.length,
      opened: first,
      edited: inspect(other.read()),
    })
  } finally {
    other.dispose()
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  doc.dispose()
}
