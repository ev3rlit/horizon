import { z } from 'zod'
import { readUI, Screen, uiSchema, type GamePlan, type SourcePath } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Diagnose } from './input.js'
import { overlaidSource } from './locations.js'
import { inspectPlanSource } from './plan-source.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'

const game = inputFile('Link rotations to a game, playhead, world or snapshot (- for stdin)').optional()
async function plan(env: Environment, file?: string) {
  if (!file) return
  const input = await readOperand(env, file, 'game')
  return (await inspectPlanSource(env, {}, input)).plan
}

type Tree = ReturnType<typeof readUI>
function* nodes(
  tree: Tree,
  prefix: SourcePath = [],
): Generator<{ node: Tree[number]; path: SourcePath }> {
  for (const [index, node] of tree.entries()) {
    const path = [...prefix, index]
    yield { node, path }
    if ('children' in node) yield* nodes(node.children, [...path, 'children'])
  }
}
export async function iconIds({ file, env }: IdentifierQuery) {
  if (!file || file === '-') return []
  const tree = (await readSource(env, { file })).interpret(readUI)
  return Array.from(nodes(tree)).flatMap(({ node }) =>
    node.kind === 'icon' && node.id ? [node.id] : [],
  )
}

// The engine links every binding before it publishes a tree. There is no
// frame, renderer or input callback in this authoring check.
function link(tree: Tree, game: GamePlan | undefined, diagnose: Diagnose) {
  const screen = new Screen({ game })
  try {
    located(diagnose, () => unwrap(screen.tryCommit(tree)))
    return screen.tree
  } finally {
    screen.clear()
  }
}

export const validateUI = operation({
  ...readFile,
  verb: 'validate',
  summary: 'Check screen structure and optionally link icon rotations to a game',
  args: z.strictObject({ ...source, game, passThrough }),
  result: z.union([
    uiSchema,
    z.strictObject({ valid: z.literal(true), panels: z.int(), linked: z.literal(true).optional() }),
  ]),
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const input = await readSource(files, args)
    const tree = input.interpret(readUI)
    if (args.game) link(tree, await plan(files, args.game), input.diagnose)
    return args.passThrough
      ? tree
      : { valid: true, panels: tree.length, ...(args.game && { linked: true }) }
  },
})
export const connectIcon = operation({
  ...readFile,
  verb: 'connect',
  id: 'required',
  summary: 'Set a named icon rotation from an angular quantity or a published signal',
  args: z.strictObject({
    ...source,
    game,
    rotation: inputFile('Angle quantity or signal (- for stdin)'),
    motion: z.enum(['essential', 'decorative']).optional(),
    passThrough,
  }),
  result: uiSchema,
  async run({ env, command }, args) {
    const files = comparisonInputs(env)
    const input = await readSource(files, args)
    const tree = structuredClone(input.interpret(readUI))
    const id = command.resource.id!
    const target = Array.from(nodes(tree)).find(({ node }) => node.id === id)
    if (!target)
      reject('ui.missing', ['resource', 'id'], '화면에서 지정한 ID를 찾지 못했습니다.', { id })
    if (target.node.kind !== 'icon')
      reject('ui.icon', ['resource', 'id'], '회전할 아이콘을 지정하세요.', { id })
    const rotation = await readOperand(files, args.rotation, 'rotation')
    Object.assign(target.node, { rotation: rotation.value })
    if (args.motion) target.node.motion = args.motion
    const diagnose = overlaidSource(input.diagnose, [...target.path, 'rotation'], rotation.diagnose)
    return link(tree, await plan(files, args.game), diagnose)
  },
})
