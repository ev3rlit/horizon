import { z } from 'zod'
import { declarationWriter, signalSchema, signalsSchema } from './core.js'
import { clipSchema, type ClipPlan } from './core-animation.js'
import { inletSchema, signal } from './core-signals.js'
import { prepareClip, selectChannel } from './clip-authoring.js'
import { appendSignal, portBinding } from './connection.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, source } from './input.js'
import { inputFile, reject, unwrap } from './protocol.js'
import { operation } from './registry.js'

const id = clipSchema.shape.channels.element.shape.id
const outputs = z.record(id, signalSchema)
const targets = z.record(id, inletSchema)
const bindings = signalsSchema.shape.bindings

export const clipSignalSchemas = { 'clip-signals': outputs, 'clip-targets': targets }
type Pipeline = z.output<typeof signalSchema>

function drive(plan: ClipPlan, time: Pipeline): Record<string, Pipeline> {
  const { range, space, clock, ref } = time.source
  if (!time.steps.length && range.unit === 's' && space === 'scalar') {
    const playhead = signal(ref, { ...range, unit: range.unit }, clock)
    return plan.signals(playhead)
  }
  // A transformed wire signal has no TypeScript unit witness. Keep the
  // original steps for the game linker to resolve, just like connect track.
  return Object.fromEntries(
    plan.ir.channels.map(({ id, track }) => [id, appendSignal(time, [{ kind: 'animate', track }])]),
  )
}

export const connectClip = operation({
  ...readFile,
  verb: 'connect',
  summary: 'Drive a clip from a playhead in seconds and optionally bind named inlets',
  args: z.strictObject({
    ...source,
    signal: inputFile('Shared playhead signal (- for stdin)'),
    channel: id.describe('Return one signal by channel name').optional(),
    targets: inputFile('Map of channel names to destination inlets (- for stdin)').optional(),
    sample: z.boolean().describe('Sample each selected signal on its destination clock').optional(),
    passThrough,
  }),
  conditions: [{ when: 'targets', then: { exclude: ['channel'] }, otherwise: { exclude: ['sample'] } }],
  result: z.union([signalSchema, outputs, bindings]),
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const plan = await prepareClip(files, args)
    const selected = args.channel && selectChannel(plan, args.channel, 'channel')
    const targetDoc = args.targets ? await readOperand(files, args.targets, 'targets') : undefined
    const inlets = targetDoc?.interpret((data) => {
      const map = targets.parse(data)
      const names = Object.keys(map)
      if (!names.length) reject('channel.empty', [], '연결할 채널과 입력 포트를 지정하세요.')
      const available = new Set(plan.ir.channels.map(({ id }) => id))
      for (const id of names)
        if (!available.has(id)) reject('channel.missing', [id], '클립의 채널 이름을 확인하세요.', { id })
      return map
    })
    const doc = await readOperand(files, args.signal, 'signal')
    const signals = drive(plan, doc.interpret(signalSchema.parse))
    if (selected) return doc.interpret(() => signalSchema.parse(signals[selected.id]))
    // Build shallow references first. Even a small input may exceed the
    // engine's export budget when its playhead is repeated for each track.
    const links = inlets
      ? plan.ir.channels
          .filter(({ id }) => Object.hasOwn(inlets, id))
          .map(({ id }) => portBinding(signals[id], inlets[id], args.sample))
      : undefined
    const value = links ?? signals
    unwrap(declarationWriter('json')(value))
    // All channels append the same number of steps. If that exceeds the
    // limit, select the supplied playhead's steps in the original source.
    doc.interpret(() => signalSchema.parse(links ? links[0].signal : signals[plan.ir.channels[0].id]))
    return value
  },
})
