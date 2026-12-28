import { EngineFault } from './core-command.js'
import { z } from 'zod'
import {
  packModelProject,
  readModelProject,
  readProjectImports,
  projectLimits,
  type ProjectSource,
} from '../../engine/src/authoring.js'
import {
  compileModelProject,
  openModelProject,
  modelRequestSchema,
} from '../../engine/src/modeling/index.js'
import { sourceSpan } from './declaration-edits.js'
import { documents, edit, expectRevision, publishDocument } from './documents.js'
import { readOperand } from './input.js'
import {
  checkCancelled,
  reject,
  text,
  unwrap,
  type Documents,
  type DocumentStamp,
  type Environment,
} from './protocol.js'
import { operation } from './registry.js'

export const projectInfo = z.strictObject({
  kind: z.literal('modeling.project'),
  id: text,
  entry: text,
  digest: text,
  files: z.array(text),
  values: z.record(text, z.number()),
  limits: z.record(text, z.number()),
  groups: z.array(text),
  meshes: z.int(),
  instances: z.int(),
})
export const projectArgument = z.strictObject({
  field: text,
  call: text,
  label: text,
  value: z.number(),
  unit: text,
  min: z.number(),
  max: z.number(),
  step: z.number(),
  affects: z.array(text),
  source: sourceSpan,
})

function revision(store: Documents, reads: readonly DocumentStamp[]) {
  return store.revision(
    JSON.stringify(
      reads
        .map(({ file, identity, revision }) => [file, identity, revision])
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  )
}
async function open(env: Environment, file: string, expected?: string) {
  const store = documents(env)
  if (!store.snapshot)
    reject(
      'storage.unavailable',
      ['arguments', 'file'],
      '파일 정체성을 확인할 수 있는 호스트가 필요합니다.',
    )
  const snapshot = store.snapshot.bind(store)
  const root = await snapshot(file)
  if (expected && root.revision !== expected)
    reject('model.project.conflict', ['arguments', 'file'], '모델을 여는 동안 파일이 변경되었습니다.')
  const packed = file.endsWith('.json') && JSON.parse(root.text)?.kind === 'modeling.package'
  const reads: DocumentStamp[] = [root]
  let source: ProjectSource
  if (packed) source = unwrap(await readModelProject({ packageText: root.text }))
  else {
    const directory = file.slice(0, file.lastIndexOf('/') + 1)
    const entry = file.slice(directory.length)
    const files = [{ path: entry, text: root.text }]
    const pending = new Set([entry]),
      identities = new Set([root.identity])
    const encoder = new TextEncoder()
    let bytes = encoder.encode(root.text).length
    // Expand the transitive import set only. Do not scan unrelated files.
    for (const record of files) {
      for (const path of Object.values(unwrap(readProjectImports(record)))) {
        if (pending.has(path)) continue
        if (pending.size >= projectLimits.files)
          reject('model.project.limit', ['imports'], '파일 수 한도를 넘었습니다.')
        pending.add(path)
        checkCancelled(env.signal)
        const member = await snapshot(directory + path).catch((error) => {
          if (error instanceof EngineFault) throw error
          checkCancelled(env.signal)
          return reject('model.project.missing', ['imports'], '의존 파일을 확인하세요.', { file: path })
        })
        if (identities.has(member.identity))
          reject('model.project.path', ['imports'], '같은 파일을 두 경로로 열 수 없습니다.', {
            file: path,
          })
        identities.add(member.identity)
        if ((bytes += encoder.encode(member.text).length) > projectLimits.sourceBytes)
          reject('model.project.limit', ['imports'], '원본 묶음의 크기 한도를 넘었습니다.')
        reads.push(member)
        files.push({ path, text: member.text })
      }
    }
    source = unwrap(await readModelProject({ entry, files }))
  }
  const scope = { id: file, generation: 0 }
  const stamp = revision(store, reads)
  const plan = unwrap(compileModelProject(source))
  const doc = unwrap(openModelProject(plan, { scope, fileRevision: stamp }))
  const summary = () => {
    const { model, values, source } = doc.read()
    return {
      kind: 'modeling.project',
      id: source.root.id,
      entry: source.entry,
      digest: source.digest,
      files: source.files.map((f) => f.path),
      values,
      limits: source.limits,
      groups: source.root.groups.map((g) => g.id),
      meshes: model.artifact.meshes.length,
      instances: model.artifact.instances.length,
    }
  }
  const report = { scope, file, revision: stamp, contentId: plan.contentId }
  return { doc, packed, reads, summary, store, report, source }
}
export function isProject(input: unknown) {
  return (
    !!input &&
    typeof input === 'object' &&
    'kind' in input &&
    (input.kind === 'modeling.project' || input.kind === 'modeling.package')
  )
}
export async function inspectProject(
  env: Environment,
  args: { file: string; part?: string },
  base: string,
) {
  const { report, summary, doc, source } = await open(env, args.file, base)
  try {
    if (args.part !== undefined && !doc.read().model.parts.has(args.part))
      reject('model.selectionOwner', ['arguments', 'part'], '배치 ID를 확인하세요.')
    return {
      ...report,
      model: summary(),
      arguments: doc
        .inspect(args.part)
        .map(({ field, label, value, unit, min, max, step, affects }) => ({
          call: source.root.id,
          field,
          label,
          value,
          unit,
          min,
          max,
          step,
          affects,
          source: unwrap(source.span(source.entry, ['values', field])),
        })),
    }
  } finally {
    doc.dispose()
  }
}
export async function editProject(
  env: Environment,
  args: {
    file: string
    field?: string
    call?: string
    value?: unknown
    with?: string
    dryRun?: boolean
  },
  base: string,
  expected?: string,
) {
  const { file } = args
  const { report, summary, doc, source, reads, packed, store } = await open(env, file, base)
  try {
    const dryRun = !!args.dryRun
    expectRevision(expected, report.revision, !dryRun)
    const operand = args.with ? await readOperand(env, args.with, 'with') : undefined
    const requests = operand
      ? operand.interpret((raw) =>
          z
            .array(modelRequestSchema)
            .min(1)
            .max(1024)
            .parse(Array.isArray(raw) ? raw : [raw]),
        )
      : args.call === source.root.id && args.field && typeof args.value === 'number'
        ? [unwrap(doc.propose(args.field, args.value))]
        : reject('model.argument', ['arguments'], '프로젝트 ID와 입력 이름, 숫자 값을 확인하세요.')
    const locations = requests.map((req) =>
      unwrap(source.span(source.entry, ['values', req.edit.field])),
    )
    const change = unwrap(unwrap(doc.stage(requests)).complete())
    const state = doc.read()
    const next = packed
      ? unwrap(packModelProject(state.source))
      : state.source.files.find((f) => f.path === source.entry)!.text
    checkCancelled(env.signal)
    const nextRevision = store.revision(next)
    let savedRevision: string | undefined
    if (dryRun) {
      for (const read of reads) {
        const current = await store.snapshot!(read.file)
        if (current.identity !== read.identity || current.revision !== read.revision)
          reject('model.project.conflict', ['arguments', 'file'], '의존 파일이 변경되었습니다.', {
            file: read.file,
          })
      }
      await store.check(file, reads[0].revision, next)
    } else if (nextRevision === reads[0].revision) savedRevision = report.revision
    else
      savedRevision = unwrap(
        await doc.save(change.revision, report.revision, async (_, guard) => {
          if (!store.commitFrom)
            reject(
              'storage.unavailable',
              ['arguments', 'file'],
              '원본은 유지했습니다. 조건부 저장을 지원하는 호스트가 필요합니다.',
            )
          const receipt = await store.commitFrom(file, reads, next, guard)
          return revision(store, [receipt, ...reads.slice(1)])
        }),
      )
    return {
      ...report,
      model: summary(),
      dryRun,
      nextRevision,
      savedRevision,
      requests,
      locations,
      versions: {
        draft: change.request,
        evaluation: state.evaluation,
        view: null,
        file: doc.read().file?.evaluation ?? 0,
      },
    }
  } finally {
    doc.dispose()
  }
}
export const packProject = operation({
  ...edit,
  verb: 'pack',
  summary: 'Validate a model project and export its complete sources to a new JSON file',
  args: z.strictObject({
    file: text,
    output: text.describe('New .model.json destination'),
    dryRun: z.boolean().optional(),
  }),
  result: z.strictObject({
    file: text,
    revision: text,
    output: text,
    digest: text,
    bytes: z.int(),
    dryRun: z.boolean(),
  }),
  async run({ env, command }, { file, output, dryRun = false }) {
    if (!output.endsWith('.json'))
      reject('input.format', ['arguments', 'output'], 'JSON 파일 경로를 지정하세요.')
    const { source, report, doc, store } = await open(env, file)
    try {
      expectRevision(command.context.expectedRevision, report.revision, false)
      const data = unwrap(packModelProject(source))
      checkCancelled(env.signal)
      await publishDocument(store, output, null, data, !dryRun)
      return {
        file,
        output,
        dryRun,
        revision: report.revision,
        digest: source.digest,
        bytes: new TextEncoder().encode(data).length,
      }
    } finally {
      doc.dispose()
    }
  },
})
