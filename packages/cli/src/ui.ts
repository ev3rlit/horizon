import { z } from 'zod'
import { defineWorld, evaluate, readUI, Screen, timeline, uiSchema } from './core.js'
import { inspectSession, reference } from './checkpoints.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { worldTime } from './headless.js'
import { checkOperands, readSource, readOperand, source, located } from './input.js'
import { overlaidSource, remapSource } from './locations.js'
import { sessionRef } from './journal.js'
import { entityId, play } from './program.js'
import { parse, reject, text, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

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
  world: text.describe('Frame source, required for session values (- for stdin)').optional(),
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

async function present(
  screen: Screen,
  env: Environment,
  args: z.output<typeof options>,
  session?: string,
) {
  if (session && (!args.world || args.at))
    reject(
      'context.session',
      ['context', 'session'],
      '세션을 사용할 때는 배경 월드만 지정하세요. 시각은 세션에서 읽습니다.',
    )
  if (!args.world) {
    if (args.at) reject('input.required', ['arguments', 'world'], '시각을 적용할 월드를 지정하세요.')
    return {}
  }
  const world = (await readOperand(env, args.world, 'world')).interpret(defineWorld)
  if (session) {
    if (world.simulation)
      reject('context.session', ['arguments', 'world'], '게임이 없는 배경 월드를 지정하세요.')
    return inspectSession(env, session, (run, doc, revision) => {
      const at = worldTime(world, String(run.time))
      const values = run.inspect().values
      screen.present(evaluate(world, at), values)
      return { at, values, session: reference(doc, revision) }
    })
  }
  const at = worldTime(world, args.at)
  const score = world.simulation
  const playback = score && score.enabled !== false ? timeline(score, world.seed) : undefined
  try {
    const frame = evaluate(world, at, undefined, playback)
    const values = playback?.inspect(frame.t).values
    screen.present(frame, values)
    return { at: frame.t, values }
  } finally {
    playback?.dispose()
  }
}
/** Commands are observations. Neither local handlers nor engine inputs are
 * installed on this private screen. */
async function inspect(
  env: Environment,
  session: string | undefined,
  args: z.output<typeof options>,
  actions?: string,
) {
  checkOperands(args, { world: args.world, actions })
  const tree = (await readSource(env, args)).interpret(readUI)
  const input = actions ? await readOperand(env, actions, 'actions') : undefined
  const sequence = input
    ? located(overlaidSource(input.diagnose, ['actions'], input.diagnose), () =>
        parse(inputs, input.value, ['actions']),
      )
    : []
  const commands: string[] = []
  const screen = new Screen({ command: (id) => commands.push(id) })
  try {
    screen.resize(args.width ?? 1280, args.height ?? 720, args.scale)
    screen.commit(tree)
    const { values, ...context } = await present(screen, env, args, session)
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
          if (context.at === undefined) missing.add(binding.path)
        } else {
          const key = binding.entity + '.' + binding.component
          if (!Object.hasOwn(values ?? {}, key)) missing.add(key)
        }
      }
      return { kind: node.kind, ...(node.id && { id: node.id }), ...layout }
    })
    return {
      ...context,
      items,
      unbound: [...missing],
      commands,
      handled,
      focused: screen.focused ?? null,
    }
  } finally {
    screen.clear()
  }
}

export const ui: Resource = {
  kind: 'ui',
  summary: 'Engine screen trees and logical input, without a graphics adapter',
  schemas: { ui: uiSchema, 'ui-actions': inputs },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check screen structure, controls and unique IDs',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([uiSchema, z.strictObject({ valid: z.literal(true), panels: z.int() })]),
      async run({ env }, args) {
        const tree = (await readSource(env, args)).interpret(readUI)
        return args.passThrough ? tree : { valid: true, panels: tree.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Combine two screen trees and check all IDs',
      args: z.strictObject({
        ...source,
        with: text.describe('Second screen file (- for stdin)'),
        passThrough,
      }),
      result: uiSchema,
      async run({ env }, args) {
        checkOperands(args, { with: args.with })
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
        actions: text.describe('UI key, pad and pointer input list (- for stdin)'),
      }),
      result: view,
      run: ({ env, command }, args) => inspect(env, command.context.session, args, args.actions),
    }),
  ],
}
