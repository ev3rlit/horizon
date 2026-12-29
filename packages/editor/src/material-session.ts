import { declarationReader } from '../../engine/src/authoring'
import { parseSource } from '@everlight/rendering'
import { functions, functionPalette } from '../../../examples/rendering/materials/recipes'
import { compileContexts, set } from '../../engine/src/context'
import { asIssue, EngineFault, type EngineIssue, type Result } from '../../engine/src/result'
import {
  createMaterialGraph,
  materialSourceInfo,
  restoreMaterial,
  type MaterialTile,
  type MaterialSourceInfo,
  type MaterialTool,
  type MaterialToolReport,
} from '@everlight/rendering/material'

type Preview = NonNullable<MaterialToolReport['preview']>
type Document = { source: unknown; finish: string }
type Frame = Document &
  MaterialSourceInfo & {
    preview: Preview
    tile?: MaterialTile
    renderDocument?: MaterialToolReport['renderDocument']
  }
export type MaterialEditorState = {
  current?: Frame
  previous?: Frame
  selected: string
  compare: boolean
  busy: boolean
  error?: EngineIssue
}
function savedGraph(source: unknown) {
  return source && typeof source === 'object' && 'kind' in source && source.kind === 'material.graph'
    ? createMaterialGraph({ source, functions, palette: functionPalette })
    : undefined
}
const reader = declarationReader((source) => savedGraph(source)?.save() ?? parseSource(source))
const plan = compileContexts({
  version: 1,
  inputs: [
    { id: 'material.selection', type: 'json', default: null },
    { id: 'material.compare', type: 'boolean', default: false },
  ],
})
function checked<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

/** Own one authoring session. Starting a request revokes older completions, including when parsing fails. */
export function createMaterialSession(tool: MaterialTool, resolution = 128) {
  const contexts = plan.create()
  const scope = contexts.open({ id: 'editor' })
  let job: AbortController | undefined
  let closed = false
  const listeners = new Set<() => void>()
  let state: MaterialEditorState = { selected: '', busy: false, compare: false }
  function publish(patch: Partial<MaterialEditorState>) {
    if (closed) return
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  function select(frame: Frame, name: string, compare: boolean) {
    const call = frame.calls.find((c) => c.as === name) ?? frame.calls[0]
    const selected = call.as
    scope.apply([
      set('material.selection', {
        document: frame.document,
        sourceDigest: frame.digest,
        finish: frame.finish,
        callPath: [selected],
        port: null,
        argumentPath: [],
      }),
      set('material.compare', compare),
    ])
    return { selected, compare }
  }
  async function prepare(load: (signal: AbortSignal) => Promise<Document>, keepPrevious: boolean) {
    if (closed) return
    job?.abort()
    const request = (job = new AbortController())
    const { signal } = request
    publish({ busy: true, error: undefined })
    try {
      const { source, finish } = await load(signal)
      if (signal.aborted) return
      const graph = savedGraph(source)?.read()
      if (graph && graph.finish !== finish) throw Error('요청한 마감과 저장한 마감이 다릅니다.')
      const summary = materialSourceInfo(graph?.source ?? source, finish)
      const info = graph ? { ...summary, digest: graph.digest } : summary
      // Only installed local frames are reusable. Never promote a failed or superseded candidate.
      const cached = [state.current, state.previous].find(
        (frame) => frame?.digest === info.digest && frame.finish === finish,
      )
      if (cached) {
        const next = { ...cached, source }
        publish({
          busy: false,
          current: next,
          previous: keepPrevious ? state.current : undefined,
          ...select(next, state.selected, false),
        })
        return
      }
      const result = checked(
        await tool({
          source,
          finish,
          action: 'bake',
          call: [],
          expectedDigest: info.digest,
          resolution,
          signal,
        }),
      )
      if (signal.aborted) return
      const preview = result.preview
      if (
        result.digest !== info.digest ||
        !preview ||
        preview.width < 1 ||
        preview.height < 1 ||
        preview.rgba.length !== 4 * preview.width * preview.height
      )
        throw Error('미리보기와 원본 판이 일치하지 않습니다.')
      const tile = result.planes && {
        x: 0,
        y: 0,
        width: preview.width,
        height: preview.height,
        planes: result.planes.map((p) => Float32Array.from(p)),
      }
      const next = { ...info, source, finish, preview, tile, renderDocument: result.renderDocument }
      publish({
        busy: false,
        current: next,
        previous: keepPrevious ? state.current : undefined,
        ...select(next, state.selected, false),
      })
    } catch (error) {
      if (!signal.aborted)
        publish({ busy: false, error: asIssue(error, 'validation', 'material.preview') })
    }
  }
  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    selection: () => scope.read('material.selection'),
    open(source: unknown, finish: string) {
      return prepare(async () => ({ source: structuredClone(source), finish }), false)
    },
    importFile(file: Pick<File, 'text' | 'name'>) {
      return prepare(async () => {
        const text = await file.text()
        const source = /\.ya?ml$/i.test(file.name) ? reader.yaml(text) : reader.json(text)
        const finish =
          source.kind === 'material.graph'
            ? source.finish
            : source.program.compose.find((c) => c.use === 'finish@1')?.options.id
        if (typeof finish !== 'string') throw Error('편집할 마감을 찾지 못했습니다.')
        return { source, finish }
      }, false)
    },
    choose(name: string) {
      if (!state.current || closed) return
      job?.abort()
      publish({ ...select(state.current, name, false), busy: false, error: undefined })
    },
    focus(field: string) {
      if (!state.current || closed) return
      const item = state.current.calls.find((c) => c.as === state.selected)
      if (!item || !Object.hasOwn(item.options, field)) return
      const { document, digest, finish } = state.current
      scope.apply([
        set('material.selection', {
          document,
          sourceDigest: digest,
          finish,
          callPath: [item.as],
          port: null,
          argumentPath: [field],
        }),
      ])
    },
    compare() {
      if (!state.previous || closed) return
      scope.apply([set('material.compare', !state.compare)])
      publish({ compare: scope.read('material.compare') === true })
    },
    edit(field: string, text: string) {
      const { current, selected } = state
      if (!current) return
      return prepare(async (signal) => {
        const { source, finish, digest } = current
        const value = JSON.parse(text)
        const result = checked(
          await tool({
            action: 'edit',
            source,
            finish,
            call: [selected],
            field,
            value,
            expectedDigest: digest,
            signal,
          }),
        )
        return { source: result.source, finish }
      }, true)
    },
    undo() {
      const prior = state.previous
      if (prior) return prepare(async () => prior, true)
    },
    dispose() {
      closed = true
      job?.abort()
      contexts.dispose()
      listeners.clear()
    },
  }
}

export const materialChannels = {
  color: '바탕색',
  normal: '노멀',
  roughness: '거칠기',
  metallic: '금속도',
  occlusion: '환경광 차폐',
  relief: '높이',
  wetness: '수분',
}
export type MaterialChannel = keyof typeof materialChannels

/** Use the renderer's material restoration rules so the inspector sees the same normal and intrinsic roughness. */
export function materialChannel(
  frame: Pick<Frame, 'tile' | 'preview'>,
  channel: MaterialChannel,
): Preview {
  const { preview, tile } = frame
  if (!tile || channel === 'color') return preview
  const rgba: number[] = []
  for (let i = 0; i < tile.width * tile.height; i++) {
    const sample = restoreMaterial(tile, i)
    const rgb =
      channel === 'normal' ? sample.normal.map((v) => v * 0.5 + 0.5) : Array(3).fill(sample[channel])
    rgba.push(...rgb.map((v) => Math.round(255 * Math.max(0, Math.min(1, v)))), 255)
  }
  return { width: preview.width, height: preview.height, rgba }
}
