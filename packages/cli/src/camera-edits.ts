import { z } from 'zod'
import { declarationWriter, defineWorld, serializeWorld, type World } from './core.js'
import { authoredPose, cameraTrack } from './camera-frame.js'
import { cameraChange, cameraChoices, changedCamera, linkCamera } from './camera-authoring.js'
import { passThrough } from './contracts.js'
import { documents, edit, expectRevision, preview, publishDocument } from './documents.js'
import {
  comparisonInputs,
  decode,
  documentSource,
  located,
  readSource,
  readText,
  source,
  type SourceDocument,
} from './input.js'
import { identifier, reject, text, unwrap } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'
import { worldPath } from './world.js'

const pinned = z.strictObject({
  version: z.literal(1),
  kind: z.literal('camera-edit'),
  world: text,
  expectedRevision: identifier,
  camera: cameraTrack,
})
const delta = z.strictObject({
  at: cameraTrack.element.shape.at,
  before: authoredPose.nullable(),
  after: authoredPose.nullable(),
})
const report = z.strictObject({
  world: text,
  baseRevision: identifier,
  nextRevision: identifier,
  applied: z.boolean(),
  changes: z.array(delta),
  undo: pinned.optional(),
})
const dryRun = z.boolean().describe('Check the proposed camera change without committing').optional()

function byTime(keys: World['camera']) {
  return new Map(keys.map(({ at, ...pose }) => [at, pose]))
}

function diff(before: World['camera'], after: World['camera']) {
  const a = byTime(before),
    b = byTime(after)
  const times = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y)
  return times.flatMap((at) => {
    const left = a.get(at) ?? null,
      right = b.get(at) ?? null
    return JSON.stringify(left) === JSON.stringify(right) ? [] : [{ at, before: left, after: right }]
  })
}

// Unchanged cardinality lets us patch only the edited number tokens,
// even in mixed flow/block YAML, without touching comments on a key.
function updateNumbers(
  doc: SourceDocument,
  content: string,
  before: World['camera'],
  after: World['camera'],
) {
  const edits: { start: number; end: number; text: string }[] = []
  function change(path: (string | number)[], old: number, next: number) {
    if (old === next) return
    const { start, end } = unwrap(doc.span(path))
    edits.push({ start: start.offset, end: end.offset, text: String(next) })
  }
  for (const [i, key] of after.entries()) {
    for (const name of ['at', 'fov'] as const) change(['camera', i, name], before[i][name], key[name])
    for (const name of ['eye', 'target'] as const)
      key[name].forEach((value, axis) => change(['camera', i, name, axis], before[i][name][axis], value))
  }
  let offset = 0
  const parts: string[] = []
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    parts.push(content.slice(offset, start), text)
    offset = end
  }
  return parts.join('') + content.slice(offset)
}

// Use the engine's exact source range. Re-encoding the whole world would
// materialize defaults and remove unrelated comments in authored YAML.
function replaceTrack(doc: SourceDocument, content: string, keys: World['camera']) {
  const { start, end } = unwrap(doc.span(['camera']))
  const previous = content.slice(start.offset, end.offset)
  const block = previous.startsWith('-')
  const prefix = content.slice(0, start.offset)
  const indent = block
    ? ' '.repeat(start.column - 1)
    : prefix.slice(prefix.lastIndexOf('\n') + 1).match(/^[ \t]*/)![0]
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  // Flow collections in YAML accept JSON, including a world on one line.
  const track = unwrap(declarationWriter(block ? 'yaml' : 'json')(keys)).trimEnd()
  const body =
    block || previous.includes('\n')
      ? track.replaceAll('\n', newline + indent)
      : track.replace(/\n */g, '')
  return prefix + body + previous.slice(previous.trimEnd().length) + content.slice(end.offset)
}

async function stage(
  call: Call,
  input: ({ file?: string; world?: string } & z.output<typeof cameraChange>) | z.output<typeof pinned>,
) {
  const { env, command } = call
  const store = documents(env),
    files = comparisonInputs(env)
  const saved = 'kind' in input ? input : undefined
  const file = worldPath(input)
  if (file === '-') reject('input.file', ['arguments', 'file'], '변경 대상은 일반 파일이어야 합니다.')
  const content = await readText(files, file)
  const baseRevision = store.revision(content)
  const apply = ['set', 'apply'].includes(command.verb) && !command.arguments.dryRun
  expectRevision(command.context.expectedRevision, baseRevision, apply && !saved)
  if (saved) expectRevision(saved.expectedRevision, baseRevision, true)
  const doc = documentSource(content, file)
  const base = doc.interpret(defineWorld)
  const next =
    'kind' in input
      ? located(doc.diagnose, () => linkCamera(base, input.camera))
      : await changedCamera(files, doc, base, input)
  const changes = diff(base.camera, next.camera)
  let output = content
  if (changes.length) {
    output =
      base.camera.length === next.camera.length
        ? updateNumbers(doc, content, base.camera, next.camera)
        : replaceTrack(doc, content, next.camera)
    if (serializeWorld(defineWorld(decode(output, file))) !== serializeWorld(next))
      reject('world.roundTrip', ['camera'], '저장 후 월드가 일치하지 않습니다.')
  }
  const nextRevision = changes.length ? store.revision(output) : baseRevision
  const declaration = (expectedRevision: string, camera: World['camera']) =>
    pinned.parse({ version: 1, kind: 'camera-edit', world: file, expectedRevision, camera })
  const result = report.parse({
    world: file,
    baseRevision,
    nextRevision,
    changes,
    applied: apply && changes.length > 0,
    ...(changes.length > 0 && { undo: declaration(nextRevision, base.camera) }),
  })
  await publishDocument(store, file, baseRevision, output, result.applied)
  return command.arguments.passThrough ? declaration(baseRevision, next.camera) : result
}

const reviewing = { ...preview, revision: true }
export const cameraChanges = (['plan', 'diff', 'set', 'apply'] as const).map((verb) => {
  const write = verb === 'set' || verb === 'apply'
  return operation({
    ...(write ? edit : reviewing),
    verb,
    summary: write
      ? 'Commit a camera change with --expected-revision'
      : 'Check a camera change and compare keys by time',
    args: cameraChange.extend({
      file: text.describe('World file within the project').optional(),
      world: text.describe('World path or ID under worlds/').optional(),
      ...(verb === 'plan' ? { passThrough } : write ? { dryRun } : {}),
    }),
    conditions: [
      { when: 'world', then: { exclude: ['file'] }, otherwise: { require: ['file'] } },
      cameraChoices,
    ],
    result: verb === 'plan' ? z.union([report, pinned]) : report,
    run: stage,
  })
})

export const cameraEdit: Resource = {
  kind: 'camera-edit',
  summary: 'A complete camera path pinned to a single world revision',
  schemas: { 'camera-edit': pinned },
  operations: (['diff', 'apply'] as const).map((verb) =>
    operation({
      ...(verb === 'apply' ? edit : reviewing),
      verb,
      summary:
        verb === 'apply' ? 'Apply a checked camera plan or its inverse' : 'Preview a saved camera plan',
      args: z.strictObject({ ...source, ...(verb === 'apply' ? { dryRun } : {}) }),
      result: report,
      async run(call, args) {
        const doc = await readSource(call.env, args)
        return stage(call, doc.interpret(pinned.parse))
      },
    }),
  ),
}
