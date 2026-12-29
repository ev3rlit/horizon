/** Compose the real TALUS project from groups and module declarations, without a playback clock. */
import { stringify } from 'yaml'
import asset from './talus.model.json' with { type: 'json' }
import {
  projectDigest,
  readModelProjectSync,
  setProjectValues,
  type ProjectSource,
} from '../../../packages/engine/src/modeling/project-source'
import { read } from './parameters'

const chassis = ['deck', 'frame', 'axle', 'suspension', 'wheel']
const cab = [...chassis, 'bonnet', 'side', 'frontDoor', 'rearDoor', 'cab', 'canopy']
const body = [...cab, 'quarter', 'inside', 'gate', 'bulkhead', 'tub']
const original = read(readModelProjectSync({ packageText: JSON.stringify(asset) }))
const groups = { chassis, cab, body, finish: original.root.groups.map((g) => g.id) }
export type Assembly = keyof typeof groups

const rootText = (source: ProjectSource) => source.files.find((f) => f.path === source.entry)!.text
const change = (source: ProjectSource, text: string) => ({
  path: source.entry,
  beforeDigest: source.digests[source.entry],
  text,
})

function assemble(source: ProjectSource, stage: Assembly) {
  const wanted = new Set(groups[stage])
  const file = rootText(source)
  const keep = new Set(source.root.groups.map((g) => g.id))
  const additional = original.root.groups.filter((g) => !keep.has(g.id) && wanted.has(g.id))
  // Inject only absent groups. Retain all existing groups and comments verbatim.
  const span = read(source.span(source.entry, ['groups']))
  const position = span.end.offset
  const insert = additional.length ? stringify(additional).trimEnd().replace(/^/gm, '  ') : ''
  return file.slice(0, position) + (insert ? '\n' + insert + '\n' : '') + file.slice(position)
}

/** Build the first real document. No hidden meshes are present in a partial assembly. */
export function talusProject(stage: Assembly = 'chassis', bedLength = 2080) {
  const source = read(setProjectValues(original, { bedLength }))
  const { entry, files } = source
  if (stage === 'finish') return { entry, files }
  const text = rootText(source)
  const wanted = new Set(groups[stage])
  const spans = source.root.groups.map((g, i) => ({
    id: g.id,
    ...read(source.span(entry, ['groups', i])),
  }))
  const starts = spans.map((s) => text.lastIndexOf('\n', s.start.offset) + 1)
  const result =
    text.slice(0, starts[0]) +
    spans.map((g, i) => (wanted.has(g.id) ? text.slice(starts[i], starts[i + 1]) : '')).join('')
  return { entry, files: files.map((f) => (f.path === entry ? { path: entry, text: result } : f)) }
}

/** Extend an open assembly using the latest source rather than a cached copy of the design. */
export function talusAssembly(source: ProjectSource, stage: Assembly) {
  return { changes: [change(source, assemble(source, stage))] }
}

/** Add a callable part and its two sites as one text-preserving module transaction. */
export function talusBars(source: ProjectSource) {
  const path = 'bars.json'
  const text =
    JSON.stringify(
      {
        kind: 'modeling.module',
        version: 1,
        id: 'bars',
        functions: {
          build: {
            inputs: { width: 'length.mm' },
            returns: 'prototype',
            result: {
              compose: [
                'parts',
                [
                  'make',
                  'pad',
                  'alloy',
                  ['list', 0, 0, 0],
                  ['list', ['-', '$width', 100], 50, 90],
                  6,
                  3,
                ],
              ],
            },
          },
        },
      },
      null,
      2,
    ) + '\n'
  const offset = (field: string, mm: number) => ({
    op: 'math.add',
    args: [{ get: ['dimensions', field] }, mm],
  })
  const group = {
    id: 'bedBars',
    title: '적재함 가로대',
    prototype: { call: 'bars.build', with: { width: { get: ['dimensions', 'bodyWidth'] } } },
    sites: [
      { site: ['front'], unit: 'mm', position: [0, offset('rail', 25), offset('start', 460)] },
      { site: ['rear'], unit: 'mm', position: [0, offset('rail', 25), offset('end', -240)] },
    ],
  }
  const segments = [
    { key: ['imports'], indent: 2, insert: { bars: './' + path } },
    { key: ['lock', 'modules'], indent: 4, insert: { [path]: projectDigest(text) } },
    { key: ['groups'], indent: 2, insert: [group] },
  ].map(({ key, insert, indent }) => ({
    at: read(source.span(source.entry, key)).end.offset,
    code: '\n' + stringify(insert).trimEnd().replace(/^/gm, ' '.repeat(indent)) + '\n',
  }))
  let root = rootText(source)
  for (const { at, code } of segments.sort((a, b) => b.at - a.at))
    root = root.slice(0, at) + code + root.slice(at)
  return { changes: [change(source, root), { op: 'add' as const, path, text }] }
}
