import { z } from 'zod'
import {
  compileGame,
  defineWorld,
  evaluate,
  readUI,
  Screen,
  timeline,
  uiSchema,
  type Frame,
  type GamePlan,
} from './core.js'
import { inspectSession, reference } from './checkpoints.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { worldTime } from './camera-frame.js'
import { readSource, readOperand, source, located, comparisonInputs } from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import { sessionRef } from './journal.js'
import { entityId, play } from './program.js'
import { inputFile, parse, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { connectIcon, iconIds, validateUI } from './ui-authoring.js'

const flag = z.boolean().optional()
const inputs = z
  .array(
    z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('key'),
        code: z.enum([
          'Tab',
          'Escape',
          'Enter',
          'Space',
          'ArrowUp',
          'ArrowLeft',
          'ArrowDown',
          'ArrowRight',
        ]),
        reverse: flag,
      }),
      z.strictObject({ kind: z.literal('pad'), next: flag, previous: flag, accept: flag, back: flag }),
      z.strictObject({
        kind: z.literal('pointer'),
        action: z.enum(['down', 'up', 'move', 'cancel']),
        x: z.number(),
        y: z.number(),
        pointer: z.int().nonnegative().optional(),
      }),
    ]),
  )
  .max(4096)
const size = z.int().positive().max(32768).optional()
const options = z.strictObject({
  ...source,
  world: inputFile('Frame source, required for session values (- for stdin)').optional(),
  at: play.at,
  width: size,
  height: size,
  scale: z.number().positive().max(16).optional(),
})
const item = z.strictObject({
  kind: z.string(),
  id: entityId.optional(),
  rect: z.strictObject({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  text: z.string().optional(),
  ratio: z.number().optional(),
  radians: z.number().optional(),
  focused: flag,
  pressed: flag,
  hovered: flag,
})
const view = z.strictObject({
  items: z.array(item),
  commands: z.array(text),
  handled: z.array(z.boolean()),
  focused: entityId.nullable(),
  unbound: z.array(text),
  at: z.number().optional(),
  session: sessionRef.optional(),
})

type Picture = {
  frame: Frame
  values?: Readonly<Record<string, number>>
  session?: ReturnType<typeof reference>
}

// Bind the tree before starting the timeline. Capture state and frame at one
// position and dispose the private player even if evaluation fails.
async function withPicture<T>(
  env: Environment,
  args: z.output<typeof options>,
  session: string | undefined,
  show: (game?: GamePlan, sample?: () => Picture) => T,
) {
  if (session && (!args.world || args.at))
    reject(
      'context.session',
      ['context', 'session'],
      '세션을 사용할 때는 배경 월드만 지정하세요. 시각은 세션에서 읽습니다.',
    )
  if (!args.world) {
    if (args.at) reject('input.required', ['arguments', 'world'], '시각을 적용할 월드를 지정하세요.')
    return show()
  }
  const doc = await readOperand(env, args.world, 'world')
  const world = doc.interpret(defineWorld)
  if (session) {
    if (world.simulation)
      reject('context.session', ['arguments', 'world'], '게임이 없는 배경 월드를 지정하세요.')
    return inspectSession(env, session, (run, saved, revision) => {
      const at = worldTime(world, String(run.time))
      return show(compileGame(run.ir), () => ({
        frame: evaluate(world, at),
        values: run.inspect().values,
        session: reference(saved, revision),
      }))
    })
  }
  const at = worldTime(world, args.at)
  const score = world.simulation?.enabled === false ? undefined : world.simulation
  const plan = score && compileGame(score.game)
  return show(plan, () =>
    located(doc.diagnose, () => {
      const playback = score && timeline(score, world.seed)
      try {
        const frame = evaluate(world, at, undefined, playback)
        return { frame, values: playback?.inspect(frame.t).values }
      } finally {
        playback?.dispose()
      }
    }),
  )
}
/** Commands are observations. Neither local handlers nor engine inputs are
 * installed on this private screen. */
async function inspect(
  env: Environment,
  session: string | undefined,
  args: z.output<typeof options>,
  actions?: string,
) {
  const files = comparisonInputs(env)
  const doc = await readSource(files, args)
  const tree = doc.interpret(readUI)
  const input = actions ? await readOperand(files, actions, 'actions') : undefined
  const sequence = input
    ? located(overlaidSource(input.diagnose, ['actions'], input.diagnose), () =>
        parse(inputs, input.value, ['actions']),
      )
    : []
  return withPicture(files, args, session, (game, sample) => {
    const commands: string[] = []
    const screen = new Screen({ game, command: (id) => commands.push(id) })
    try {
      screen.resize(args.width ?? 1280, args.height ?? 720, args.scale)
      located(doc.diagnose, () => unwrap(screen.tryCommit(tree)))
      const picture = sample?.()
      if (picture) located(doc.diagnose, () => unwrap(screen.tryPresent(picture.frame, picture.values)))
      const handled = sequence.map((input) => {
        switch (input.kind) {
          case 'key':
            return screen.key(input.code, input.reverse)
          case 'pointer':
            return screen.pointer(input.action, input.x, input.y, input.pointer)
          case 'pad':
            return screen.pad(input)
        }
      })
      const missing = new Set<string>()
      const items = screen.items.map(({ node, ...layout }) => {
        if ((node.kind === 'text' || node.kind === 'progress') && typeof node.value === 'object') {
          const binding = node.value
          if (binding.kind === 'frame') {
            if (!picture) missing.add(binding.path)
          } else {
            const key = binding.entity + '.' + binding.component
            if (!Object.hasOwn(picture?.values ?? {}, key)) missing.add(key)
          }
        }
        return { kind: node.kind, ...(node.id && { id: node.id }), ...layout }
      })
      return {
        ...(picture && { at: picture.frame.t }),
        ...(picture?.session && { session: picture.session }),
        items,
        unbound: [...missing],
        commands,
        handled,
        focused: screen.focused ?? null,
      }
    } finally {
      screen.clear()
    }
  })
}

export const ui: Resource = {
  kind: 'ui',
  identifier: entityId,
  identifiers: iconIds,
  summary: 'Engine screen trees and logical input, without a graphics adapter',
  schemas: { ui: uiSchema, 'ui-actions': inputs },
  operations: [
    validateUI,
    connectIcon,
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Combine two screen trees and check all IDs',
      args: z.strictObject({
        ...source,
        with: inputFile('Second screen file (- for stdin)'),
        passThrough,
      }),
      result: uiSchema,
      async run({ env }, args) {
        const main = await readSource(env, args)
        const left = main.interpret(readUI)
        const next = await readOperand(env, args.with, 'with')
        const right = next.interpret(readUI)
        const diagnose = remapSource(main.diagnose, next.diagnose, ([index, ...path]) =>
          typeof index === 'number' && index >= left.length ? [index - left.length, ...path] : undefined,
        )
        return located(diagnose, () => readUI([...left, ...right]))
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      summary: 'Inspect UI layout, frame and state bindings',
      session: 'optional',
      args: options,
      result: view,
      run: ({ env, command }, args) => inspect(env, command.context.session, args),
    }),
    operation({
      ...runFile,
      verb: 'simulate',
      summary: 'Replay local input and observe button commands without dispatch',
      session: 'optional',
      args: options.extend({
        actions: inputFile('UI key, pad and pointer input list (- for stdin)'),
      }),
      result: view,
      run: ({ env, command }, args) => inspect(env, command.context.session, args, args.actions),
    }),
  ],
}
