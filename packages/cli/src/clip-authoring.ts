import { z } from 'zod'
import {
  channel,
  clip as newClip,
  clipSchema,
  compileClipResult,
  compileTrackResult,
  inspectClip,
  trackSchema,
  type ClipPlan,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
  type Source,
} from './input.js'
import { mapSources } from './locations.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'
import { clipSummary } from './track-contracts.js'

const rows = clipSchema.shape.channels
const entry = rows.element
const part = z.discriminatedUnion('kind', [entry, clipSchema])
const parts = z.array(part).nonempty()
const input = z.strictObject({ ...source, passThrough })

export async function prepareClip(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((value) => unwrap(compileClipResult(value)))
}

export function selectChannel(clip: ClipPlan['ir'], id: string, operand: 'id' | 'channel') {
  const row = clip.channels.find((c) => c.id === id)
  if (!row)
    reject(
      'channel.missing',
      operand === 'id' ? ['resource', 'id'] : ['arguments', 'channel'],
      '클립의 채널 이름을 확인하세요.',
      { id },
    )
  return row
}

export async function clipChannelNames({ env, file }: IdentifierQuery) {
  if (!file) return []
  return (await prepareClip(env, { file })).ir.channels.map(({ id }) => id)
}

export const channels: Resource = {
  kind: 'channel',
  aliases: ['channels'],
  identifier: entry.shape.id,
  summary: 'A named track in an animation clip',
  schemas: { channel: entry, 'clip-part': z.union([part, parts]) },
  identifiers: clipChannelNames,
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List the tracks in declaration order with modes, durations, key counts and bounds',
      args: input,
      result: clipSummary.shape.channels,
      async run({ env }, args) {
        return inspectClip(await prepareClip(env, args)).channels
      },
    }),
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      summary: 'Name a checked track for use in a clip',
      args: input,
      result: entry,
      async run({ env, command }, args) {
        const doc = await readSource(env, args)
        const plan = doc.interpret((value) => unwrap(compileTrackResult(value)))
        return channel(command.resource.id!, plan.ir)
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract a channel or its reusable track from a checked clip',
      args: input.extend({ emit: z.enum(['channel', 'track']).optional() }),
      result: z.union([entry, trackSchema]),
      async run({ env, command }, args) {
        const row = selectChannel((await prepareClip(env, args)).ir, command.resource.id!, 'id')
        return args.emit === 'track' ? row.track : row
      },
    }),
  ],
}

const operand = inputFile('Channel, clip or ordered list of either (- for stdin)')
const create = input.extend({ with: operand.optional() })
const compose = input.extend({ with: operand })

// Keep each wire track and its source together. They contain unlinked measure
// expressions until the engine checks the assembled clip in one pass.
function contributions(doc: SourceDocument, base = false) {
  const items = doc.interpret((data) => {
    if (base) return [clipSchema.parse(data)]
    return Array.isArray(data) ? parts.parse(data) : [part.parse(data)]
  })
  return items.flatMap((item, i) => {
    const prefix = Array.isArray(doc.value) ? [i] : []
    const diagnose = doc.diagnose
    return item.kind === 'clip'
      ? item.channels.map((row, j) => ({ row, diagnose, path: [...prefix, 'channels', j] }))
      : [{ row: item, diagnose, path: prefix }]
  })
}

async function assemble(env: Environment, args: z.output<typeof create>, base: boolean) {
  const files = comparisonInputs(env)
  const first = await readSource(files, args)
  const all = contributions(first, base)
  if (args.with) all.push(...contributions(await readOperand(files, args.with, 'with')))
  const diagnose = mapSources(first.diagnose, ([field, index, ...rest]) => {
    if (field !== 'channels') return
    // A length error names the array. Attribute it to the first excess row.
    const position = typeof index === 'number' ? index : z.toJSONSchema(rows).maxItems
    const origin = position === undefined ? undefined : all[position]
    if (!origin) return
    return { diagnose: origin.diagnose, path: [...origin.path, ...rest], ancestor: index === undefined }
  })
  const data = { ...newClip(), channels: all.map(({ row }) => row) }
  return located(diagnose, () => unwrap(compileClipResult(data)).ir)
}

export const clipRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Assemble channels and clips in order, optionally appending another document',
    args: create,
    result: clipSchema,
    run: ({ env }, args) => assemble(env, args, false),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append channels or clips to an existing clip without changing their tracks',
    args: compose,
    result: clipSchema,
    run: ({ env }, args) => assemble(env, args, true),
  }),
]
