import { z } from 'zod'
import {
  audioBus,
  audioSpeaker,
  audioGraphSchema,
  audioParts,
  audioStages,
  audioGraphResult,
  mixInputs,
  compileAudioGraphResult,
  bus,
  mix,
  looping,
  sampleSource,
  speaker,
  replaceBus,
  removeBus,
  parseGraph,
  type AudioPart,
} from './core-audio-graph.js'
import { busAccess, speakerAccess } from './audio-members.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { editChoice, orderedEditor, orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed } from './program.js'
import { inputFile, text, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const id = audioGraphSchema.shape.id
const member = z.union([audioBus, audioSpeaker])
const operand = inputFile('A bus, speaker, graph, ordered list or explicit edit (- for stdin)')
const effects = inputFile('One stage or an ordered list of audio stages (- for stdin)')
const stages = orderedParts(audioStages.element, audioStages)
export const graphParts = orderedParts(audioParts.element, audioParts)

function compile(name: string, prefix: AudioPart[], parts: AudioPart[]) {
  const graph = unwrap(audioGraphResult(name, prefix, parts))
  return unwrap(compileAudioGraphResult(graph)).ir
}
const editor = orderedEditor({
  read: graphParts.read,
  compile,
  field: 'bus',
  replace: (doc) => replaceBus(doc.interpret(member.parse)),
  remove: removeBus,
})
export const graphRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Connect an ordered set of audio declarations and an optional final speaker',
    args: z.strictObject({
      with: operand,
      speaker: inputFile('A final speaker declaration (- for stdin)').optional(),
      passThrough,
    }),
    result: audioGraphSchema,
    async run({ env, command }, args) {
      const name = command.resource.id!
      if (!args.speaker) return editor.create(env, name, args.with)
      const files = comparisonInputs(env)
      const base = await readOperand(files, args.with, 'with')
      const prefix = graphParts.read(base)
      const extra = await readOperand(files, args.speaker, 'speaker')
      const output = extra.interpret(audioSpeaker.parse)
      return located(orderedOrigins('parts', base, prefix.length, true, extra), () =>
        compile(name, prefix, [output]),
      )
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Extend a graph, replace one bus or speaker, or remove an existing node',
    args: z.strictObject({
      ...source,
      passThrough,
      with: operand.optional(),
      replace: inputFile('Replacement bus or speaker with an existing name (- for stdin)').optional(),
      remove: id.optional(),
    }),
    conditions: editChoice,
    result: audioGraphSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      return editor.compose(files, args, doc, doc.interpret(parseGraph))
    },
  }),
]

export const audioBuses: Resource = {
  kind: 'audio-bus',
  aliases: ['audio-buses'],
  identifier: id,
  summary: 'A recording or an ordered sum of buses feeding a sequence of audio stages',
  schemas: { 'audio-bus': audioBus, 'audio-stages': stages.schema },
  identifiers: busAccess.identifiers,
  operations: [
    ...busAccess.operations,
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { with: ['filesystem'] },
      summary: 'Build a bus from a recording or upstream bus names, optionally adding processing stages',
      args: z.strictObject({
        asset: id.describe('Host recording ID').optional(),
        loop: z.boolean().describe('Loop the recording instead of playing once').optional(),
        inputs: mixInputs
          .meta({ description: 'Ordered JSON list of upstream bus IDs', examples: [['air', 'river']] })
          .optional(),
        with: effects.optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'asset',
          then: { exclude: ['inputs'] },
          otherwise: { require: ['inputs'], exclude: ['loop'] },
        },
      ],
      result: audioBus,
      async run({ env, command }, args) {
        const input = args.asset
          ? args.loop
            ? looping(args.asset)
            : sampleSource(args.asset)
          : mix(args.inputs!)
        const chain = args.with ? stages.read(await readOperand(env, args.with, 'with')) : []
        return bus(command.resource.id!, input, chain)
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append processing stages in order while keeping the same bus input',
      args: z.strictObject({ ...source, with: effects, passThrough }),
      result: audioBus,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = (await readSource(files, args)).interpret(audioBus.parse)
        const additions = stages.read(await readOperand(files, args.with, 'with'))
        return bus(base.id, base.input, base.stages, additions)
      },
    }),
  ],
}

export const audioSpeakers: Resource = {
  kind: 'audio-speaker',
  aliases: ['audio-speakers'],
  identifier: id,
  summary: 'The terminal mix, volume and entrance and exit durations of an audio graph',
  schemas: { 'audio-speaker': audioSpeaker },
  identifiers: speakerAccess.identifiers,
  operations: [
    ...speakerAccess.operations,
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Send an ordered list of buses to the output with optional attack and release',
      args: z.strictObject({
        inputs: mixInputs.meta({
          description: 'Ordered JSON list of bus IDs',
          examples: [['air', 'river']],
        }),
        gain: audioSpeaker.shape.gain.describe('Speaker volume from 0 to 1 (default 1)').optional(),
        attack: text.describe('Fade-in time in seconds or as a duration').optional(),
        release: text.describe('Default fade-out in seconds or as a duration').optional(),
        passThrough,
      }),
      result: audioSpeaker,
      run({ command }, args) {
        return speaker(
          command.resource.id!,
          mix(args.inputs),
          args.gain,
          args.attack ? elapsed(args.attack, undefined, ['arguments', 'attack']) : undefined,
          args.release ? elapsed(args.release, undefined, ['arguments', 'release']) : undefined,
        )
      },
    }),
  ],
}
