import { z } from 'zod'
import {
  audioControl,
  audioGraph,
  audioStages,
  audioParameter,
  bus,
  compileAudioGraphResult,
  control,
  gain,
  looping,
  lowpass,
  mix,
  pan,
  quantity,
  range,
  speaker,
  type AudioStage,
} from './core-audio-graph.js'
import { controlAccess, controlUses } from './audio-members.js'
import { EngineFault } from './core.js'
import { passThrough } from './contracts.js'
import { readOperand } from './input.js'
import { elapsed } from './program.js'
import { inputFile, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { id, range: limits } = audioControl.shape
const { unit, min, max } = limits.shape
const mode = z.enum(['gain', 'pan', 'lowpass'])
const modes = { normalized: 'gain', ratio: 'pan', Hz: 'lowpass' } as const satisfies Record<
  z.output<typeof unit>,
  AudioStage['kind']
>

// Unit, range and tick checks belong to the graph compiler. Validate a single
// reachable stage without allocating a device or requiring any recording.
function checkStage(stage: AudioStage, origin: 'value' | 'control' | 'with') {
  const checked = compileAudioGraphResult(
    audioGraph('Audition', bus('signal', looping('source'), stage), speaker('out', mix('signal'))),
  )
  if (!checked.ok) {
    const { error } = checked
    const [parts, b, stages, s, value, ...rest] = error.path
    if (parts !== 'parts' || b !== 0 || stages !== 'stages' || s !== 0 || value !== 'value')
      throw new EngineFault(error)
    const path =
      origin === 'with' ? rest : ['arguments', origin === 'control' ? (rest.at(-1) ?? 'unit') : 'value']
    throw new EngineFault({ ...error, path })
  }
  return stage
}

function fixed(kind: AudioStage['kind'], value: number, resonanceDb?: number) {
  switch (kind) {
    case 'gain':
      return gain(value)
    case 'pan':
      return pan(value)
    case 'lowpass':
      return lowpass(quantity('Hz', value), resonanceDb)
  }
}
function bound(kind: AudioStage['kind'], value: unknown, resonanceDb = 0) {
  const parsed = audioParameter.parse(value)
  return audioStages.element.parse(
    kind === 'lowpass' ? { kind, value: parsed, resonanceDb } : { kind, value: parsed },
  )
}

export const audioKnobs: Resource = {
  kind: 'audio-control',
  aliases: ['audio-controls'],
  identifier: id,
  summary: 'A named audio parameter with a unit, bounds and response time',
  schemas: { 'audio-control': audioControl },
  identifiers: controlAccess.identifiers,
  operations: [
    ...controlAccess.operations,
    controlUses,
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Declare a bounded control, supplying both frequency bounds for Hz',
      args: z.strictObject({
        unit,
        min: min.describe('Lower limit (default 0 for normalized or -1 for ratio)').optional(),
        max: max.describe('Upper limit (default 1 for normalized or ratio)').optional(),
        tau: text
          .describe('Response time constant in seconds or as a duration (default immediate)')
          .optional(),
        passThrough,
      }),
      conditions: [{ when: 'unit', is: 'Hz', then: { require: ['min', 'max'] } }],
      result: audioControl,
      run({ command }, args) {
        const limits = range(args.unit, args.min ?? (args.unit === 'ratio' ? -1 : 0), args.max ?? 1)
        const value = control(
          command.resource.id!,
          limits,
          args.tau ? elapsed(args.tau, undefined, ['arguments', 'tau']) : undefined,
        )
        checkStage(bound(modes[args.unit], value), 'control')
        return value
      },
    }),
  ],
}

export const audioEffects: Resource = {
  kind: 'audio-stage',
  aliases: ['audio-stages'],
  summary: 'A gain, stereo pan or low-pass filter stage',
  schemas: { 'audio-stage': audioStages.element, 'audio-parameter': audioParameter },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { with: ['filesystem'] },
      summary: 'Set a fixed value or bind a measure or audio control to an audio stage',
      args: z.strictObject({
        mode,
        value: z.number().describe('Level (0 to 1), pan (-1 to 1) or frequency (Hz)').optional(),
        with: inputFile('A measure or audio control declaration (- for stdin)').optional(),
        resonanceDb: z.number().describe('Filter resonance in dB (default 0)').optional(),
        passThrough,
      }),
      conditions: [
        { when: 'mode', then: { oneOf: ['value', 'with'] } },
        { when: 'mode', is: 'lowpass', otherwise: { exclude: ['resonanceDb'] } },
      ],
      result: audioStages.element,
      async run({ env }, args) {
        if (!args.with) return checkStage(fixed(args.mode, args.value!, args.resonanceDb), 'value')
        const doc = await readOperand(env, args.with, 'with')
        return doc.interpret((input) => checkStage(bound(args.mode, input, args.resonanceDb), 'with'))
      },
    }),
  ],
}
