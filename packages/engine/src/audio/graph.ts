import { executionOrder, DependencyCycle } from '../composition/graph.js'
import { expandParts, type EditStep } from '../composition/overrides.js'
import { checkTree, freeze } from '../declarations.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import { audioForms } from './forms.js'
import { graphError, parameters, response, type ControlSlot, type StagePlan } from './automation.js'
import {
  audioGraphSchema,
  type AudioGraph,
  type AudioPart,
  type AudioBus,
  type Speaker,
} from './routing.js'

type Input =
  | Readonly<Extract<AudioBus['input'], { kind: 'sampleSource' }>>
  | Readonly<{ kind: 'mix'; inputs: readonly number[] }>
export type BusPlan = Readonly<{
  id: string
  input: Input
  stages: readonly StagePlan[]
  source: SourcePath
}>
export type SpeakerPlan = Readonly<
  Omit<Speaker, 'kind' | 'input'> & { inputs: readonly number[]; source: SourcePath }
>
export type AudioGraphPlan = Readonly<{
  ir: AudioGraph
  buses: readonly BusPlan[]
  output: SpeakerPlan
  unused: readonly string[]
  controls: readonly ControlSlot[]
  assets: readonly string[]
  steps: readonly EditStep[]
  sample(input: Readonly<Record<string, number>>): Result<readonly number[]>
}>

/** Check every authored edge after edits, then lower only the ancestry of
 * the selected output. Reusing a recording never reuses its playhead. */
export function compileAudioGraph(source: unknown): AudioGraphPlan {
  checkTree(source)
  const ir = audioGraphSchema.parse(source) as AudioGraph
  const { active, steps } = expandParts<AudioPart, AudioBus | Speaker>('audio', ir.parts, audioForms)
  const graph = new Map<string, readonly string[]>()
  let sink: { item: Speaker; source: SourcePath } | undefined
  for (const { item, source } of active.values()) {
    if (item.kind === 'speaker') {
      if (sink) graphError('audio.output', [...source, 'id'], { previous: [...sink.source, 'id'] })
      sink = { item, source }
    }
    const links = item.input.kind === 'mix' ? item.input.inputs : []
    const seen = new Set<string>()
    for (const [i, id] of links.entries()) {
      const path = [...source, 'input', 'inputs', i]
      const parent = active.get(id)
      if (!parent) graphError('audio.input', path, { id })
      if (parent.item.kind === 'speaker') graphError('audio.terminal', path, { id })
      if (seen.has(id)) graphError('audio.repeat', path, { id })
      seen.add(id)
    }
    graph.set(item.id, links)
  }
  if (!sink) graphError('audio.output', ['parts'])
  let order: string[]
  try {
    order = executionOrder(graph)
  } catch (error) {
    if (!(error instanceof DependencyCycle)) throw error
    const { cycle } = error
    const path = active.get(cycle[0])!.source
    graphError('audio.cycle', [...path, 'input', 'inputs', graph.get(cycle[0])!.indexOf(cycle[1])], {
      cycle,
    })
  }
  const live = new Set(sink.item.input.inputs)
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i]
    if (live.has(id)) for (const key of graph.get(id)!) live.add(key)
  }
  const slots = new Map<string, number>()
  const assets = new Set<string>()
  const buses: BusPlan[] = []
  const unused: string[] = []
  const { controls, stage, sample } = parameters()
  const slot = (name: string) => slots.get(name)!
  for (const id of order) {
    const { item, source } = active.get(id)!
    if (item.kind === 'speaker') continue
    const enabled = live.has(id)
    const stages = item.stages.map((op, i) => stage(op, [...source, 'stages', i], enabled))
    if (!enabled) {
      unused.push(id)
      continue
    }
    const input =
      item.input.kind === 'mix'
        ? { kind: 'mix' as const, inputs: item.input.inputs.map(slot) }
        : item.input
    if (input.kind === 'sampleSource') assets.add(input.asset)
    slots.set(id, buses.length)
    buses.push({ id, input, stages, source })
  }
  const {
    item: { id, gain, input, attack, release },
    source: path,
  } = sink
  const output = {
    id,
    gain,
    inputs: input.inputs.map(slot),
    source: path,
    attack: response(attack, [...path, 'attack']),
    release: response(release, [...path, 'release']),
  }
  return freeze({ ir, buses, output, unused, controls, assets: [...assets], steps, sample })
}

export const compileAudioGraphResult = (source: unknown): Result<AudioGraphPlan> =>
  attempt(() => compileAudioGraph(source), 'compile', 'audio.invalid')
export const inspectAudioGraph = ({
  ir,
  buses,
  output,
  unused,
  controls,
  assets,
  steps,
}: AudioGraphPlan) => Object.freeze({ id: ir.id, buses, output, unused, controls, assets, steps })
