import {
  asIssue,
  causedBy,
  err,
  issue,
  ok,
  type EngineIssue,
  type Failure,
  type Result,
  type SourcePath,
} from '../result.js'
import type { AudioGraphPlan } from './graph.js'
import type { StagePlan } from './automation.js'

// A structural boundary keeps the portable core independent of lib.dom.
// The caller owns the context, buffers and destination. A connection owns
// every node it creates, even when initialisation fails partway through.
type Node = { connect(next: Node): unknown; disconnect(): void }
type Param = {
  value: number
  setValueAtTime(value: number, at: number): unknown
  setTargetAtTime(value: number, at: number, tau: number): unknown
}
type Master = Param & {
  cancelAndHoldAtTime(at: number): unknown
  linearRampToValueAtTime(value: number, at: number): unknown
}
type Source<Clip> = Node & {
  buffer: Clip | null
  loop: boolean
  start(at: number): void
  stop(at: number): void
}
export type AudioPort<Clip extends object> = {
  readonly currentTime: number
  readonly sampleRate: number
  readonly destination: Node
  createBufferSource(): Source<Clip>
  createGain(): Node & { readonly gain: Master }
  createBiquadFilter(): Node & { type: string; readonly frequency: Param; readonly Q: { value: number } }
  createStereoPanner(): Node & { readonly pan: Param }
}

type Setting = Exclude<StagePlan['value'], number>
type Binding = { param: Param; setting: Setting }
type Voice = Pick<Source<unknown>, 'start' | 'stop'>

function reject(code: string, path: SourcePath, context: Record<string, number | string> = {}) {
  return err(issue(code, { kind: 'rejection', phase: 'effect', path, context }))
}

function assets<Clip extends object>(
  plan: AudioGraphPlan,
  rate: number,
  recordings: Readonly<Record<string, Clip>>,
): Result<Map<string, Clip>> {
  if (!Number.isFinite(rate) || rate <= 0) return reject('audio.sampleRate', ['sampleRate'])
  const nyquist = rate / 2
  const clips = new Map<string, Clip>()
  for (const { input, source, stages } of plan.buses) {
    if (input.kind === 'sampleSource' && !clips.has(input.asset)) {
      const clip = recordings && Object.getOwnPropertyDescriptor(recordings, input.asset)?.value
      if (!clip || typeof clip !== 'object')
        return reject('audio.asset', [...source, 'input', 'asset'], { asset: input.asset })
      clips.set(input.asset, clip)
    }
    for (const [i, stage] of stages.entries()) {
      if (stage.kind !== 'lowpass') continue
      const max =
        typeof stage.value === 'number' ? stage.value : plan.controls[stage.value.slot].range.max
      if (max > nyquist)
        return reject('audio.frequency', [...source, 'stages', i, 'value'], { max, nyquist })
      if (!Number.isFinite(Math.fround(stage.resonanceDb)))
        return reject('audio.resonance', [...source, 'stages', i, 'resonanceDb'])
    }
  }
  return ok(clips)
}

export function device<Clip extends object>(port: AudioPort<Clip>) {
  const nodes: Node[] = []
  const voices: Voice[] = []
  let started = 0
  const bindings: Binding[] = []
  const own = <T extends Node>(node: T) => {
    nodes.push(node)
    return node
  }
  function bind(param: Param, value: StagePlan['value']) {
    if (typeof value === 'number') param.value = value
    else bindings.push({ param, setting: value })
  }
  function processor(stage: StagePlan) {
    switch (stage.kind) {
      case 'lowpass': {
        const filter = own(port.createBiquadFilter())
        filter.type = 'lowpass'
        filter.Q.value = stage.resonanceDb
        bind(filter.frequency, stage.value)
        return filter
      }
      case 'pan': {
        const panner = own(port.createStereoPanner())
        bind(panner.pan, stage.value)
        return panner
      }
      case 'gain': {
        const volume = own(port.createGain())
        bind(volume.gain, stage.value)
        return volume
      }
    }
  }
  function attach(plan: AudioGraphPlan, recordings: Readonly<Record<string, Clip>>) {
    const clips = assets(plan, port.sampleRate, recordings)
    if (!clips.ok) return clips
    const outputs: Node[] = []
    function sum(inputs: readonly number[]) {
      const mixer = own(port.createGain())
      mixer.gain.value = 1
      for (const index of inputs) outputs[index].connect(mixer)
      return mixer
    }
    for (const { input, stages } of plan.buses) {
      let tail: Node
      if (input.kind === 'sampleSource') {
        const node = own(port.createBufferSource())
        node.buffer = clips.value.get(input.asset)!
        node.loop = input.loop
        voices.push(node)
        tail = node
      } else tail = sum(input.inputs)
      for (const stage of stages) {
        const next = processor(stage)
        tail.connect(next)
        tail = next
      }
      outputs.push(tail)
    }
    const master = sum(plan.output.inputs)
    master.gain.value = 0
    master.connect(port.destination)
    return ok(master.gain)
  }
  function apply(values: readonly number[], at: number, immediate: boolean) {
    for (const {
      param,
      setting: { slot, tau },
    } of bindings) {
      if (immediate || !tau) param.setValueAtTime(values[slot], at)
      else param.setTargetAtTime(values[slot], at, tau)
    }
  }
  function start(at: number) {
    for (const voice of voices) {
      voice.start(at)
      started++
    }
  }
  function stop(at: number) {
    for (const voice of voices) voice.stop(at)
  }
  // A scheduled stop may be in the future. Closing early replaces it
  // with an immediate stop. Cleanup always visits every owned node.
  function dispose(operation: string, failure: { error: unknown }): Failure
  function dispose(operation: string): Result<void>
  function dispose(operation: string, failure?: { error: unknown }): Result<void> {
    let cleanupFailures = 0
    let first: EngineIssue | undefined
    function release(run: () => void) {
      try {
        run()
      } catch (error) {
        first ??= asIssue(error, 'effect', 'audio.host')
        cleanupFailures++
      }
    }
    const startedSources = started
    while (started > 0) {
      const voice = voices[--started]
      release(() => voice.stop(0))
    }
    while (nodes.length) {
      const node = nodes.pop()!
      release(() => node.disconnect())
    }
    voices.length = bindings.length = 0
    const cause = failure ? asIssue(failure.error, 'effect', 'audio.host') : first
    if (!cause) return ok(undefined)
    return err(
      causedBy(
        issue(failure ? 'audio.device' : 'audio.cleanup', {
          phase: 'effect',
          context: { operation, startedSources, cleanupFailures },
        }),
        cause,
      ),
    )
  }
  return { attach, apply, start, stop, dispose }
}
