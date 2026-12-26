/** Answers questions about a rendering scene as structured data, on the command line and as an MCP
 * server on stdio. Both offer the same operations and return the same `Result` as JSON.
 *
 *   npm run render -- inspect memory --scene tests/gpu/foundation.scene.ts
 *   npm run render -- capture depth --scene tests/gpu/foundation.scene.ts --backend webgl2
 *   npm run render -- explain scene.color --scene tests/gpu/foundation.scene.ts --backend offline
 *   npm run render -- mcp
 */
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { err, issue, ok, type Result } from '../src/engine'
import { inspectTopics } from '../src/host'
import { fail } from '../src/ir/fault'
import { savePicture, unpack } from './images'
import { openSession, type Question } from './session'
import { faultOf, type Captured, type CaptureSummary } from './session.page'

const positive = z.int().positive()
const common = {
  scene: z
    .string()
    .min(1)
    .describe('A module whose default export is a RenderScene, or JSON/YAML data without a world.'),
  library: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Trusted module with a default RenderingLibrary and optional named ports and modules. Each offline binding needs an explicit host provider at the target ID.',
    ),
  backend: z
    .enum(['webgpu', 'webgl2', 'offline'])
    .default('webgpu')
    .describe('offline checks and plans without a GPU, so it has no pixels and no real times.'),
  frames: positive.max(10_000).default(30).describe('Frames to draw before the answer.'),
  size: z.tuple([positive, positive]).optional().describe('Output size in pixels.'),
}
const id = z.string().min(1)
const operations = {
  inspect: {
    description:
      'Reports the graph, passes, resources, capabilities, timings or memory of a scene that was drawn. Without a topic it reports all of them.',
    argument: 'topic',
    input: z.strictObject({ topic: z.enum(inspectTopics).optional(), ...common }),
    readOnly: true,
  },
  explain: {
    description:
      'Explains what a feature, pass, resource, slot, module, material, cycle, lever, debug view or input became in the compiled plan, and why.',
    argument: 'id',
    input: z.strictObject({ id, ...common }),
    readOnly: true,
  },
  capture: {
    description:
      'Saves the frame, a debug view or any texture as a PNG and reports the range of its values.',
    argument: 'id',
    input: z.strictObject({
      id: id.describe('frame, a debug view such as depth or motion, or the id of a texture.'),
      mip: z.int().nonnegative().optional(),
      layer: z.int().nonnegative().optional(),
      out: z.string().min(1).optional().describe('Path of the PNG.'),
      ...common,
    }),
    readOnly: false,
  },
} as const
type Operation = keyof typeof operations
export type SavedCapture = CaptureSummary &
  Readonly<{
    path: string
    /** Values that became black and white in the picture. */
    shown: readonly [number, number]
  }>

/** Runs one operation on given input and returns its Result. Nothing is thrown. */
export async function runOperation(name: Operation, input: unknown): Promise<Result<unknown>> {
  try {
    const parsed = operations[name].input.safeParse(input)
    if (!parsed.success)
      fail(
        'toolInput',
        parsed.error.issues[0].path as (string | number)[],
        z.prettifyError(parsed.error),
        { operation: name },
        'validation',
      )
    const { scene, backend, frames, size, library, ...rest } = parsed.data
    const session = await openSession(scene, {
      backend,
      frames,
      ...(size && { size }),
      ...(library && { library }),
      retain: name === 'capture',
    })
    let value: unknown
    try {
      const { out, ...asked } = rest as { out?: string }
      value = await session.ask({ ask: name, ...asked } as Question)
      if (name === 'capture') value = save(value as Captured, backend, out)
    } finally {
      await session.close()
    }
    return ok(value)
  } catch (error) {
    const fault = faultOf(error)
    if (fault) return err(fault)
    return err(
      issue('render.tool', {
        kind: 'failure',
        phase: 'runtime',
        path: [],
        message: error instanceof Error ? error.message : String(error),
        context: { operation: name },
      }),
    )
  }
}

function save({ summary, base64 }: Captured, backend: string, out?: string): SavedCapture {
  // A picture that is made for a screen is shown as it is. Anything else uses its own range.
  const plain = /unorm/.test(summary.format ?? '')
  const used = Math.min(3, summary.channels)
  const low = plain ? 0 : Math.min(...summary.minimum.slice(0, used))
  const high = plain ? 1 : Math.max(...summary.maximum.slice(0, used))
  const name = `${backend}-${summary.id.replace(/[^\w-]+/g, '-')}.png`
  const path = savePicture(
    out ?? fileURLToPath(new URL(`../../../artifacts/rendering/captures/${name}`, import.meta.url)),
    unpack({ ...summary, base64 }),
    ([r, g = r, b = summary.channels === 2 ? low : r]) =>
      [r, g, b].map((v) => (Number.isFinite(v) ? (v - low) / (high - low || 1) : 0)),
  )
  return { ...summary, path, shown: [low, high] }
}

const usage = `Usage: render <inspect [topic] | explain <id> | capture <id> | mcp> --scene <file>
  topics: ${inspectTopics.join(', ')}
  --backend webgpu|webgl2|offline  --frames 30  --size 1280x720
  offline authored JSON/YAML: --library <trusted-module.ts> (default library, named ports and modules for bindings)
  capture only: --out <file.png>  --mip 0  --layer 0`

async function commandLine(args: string[]): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: Object.fromEntries(
        ['scene', 'library', 'backend', 'frames', 'size', 'out', 'mip', 'layer'].map(
          (key) => [key, { type: 'string' }] as const,
        ),
      ),
    })
  } catch (error) {
    console.error(`${(error as Error).message}\n${usage}`)
    return 2
  }
  const [name, argument, ...more] = parsed.positionals
  if (name === 'mcp' && args.length === 1) {
    await serve()
    return 0
  }
  if (!Object.hasOwn(operations, name ?? '') || more.length) {
    console.error(usage)
    return 2
  }
  const input: Record<string, unknown> = { ...parsed.values }
  for (const key of ['frames', 'mip', 'layer']) if (key in input) input[key] = Number(input[key])
  if (input.size) input.size = String(input.size).split('x').map(Number)
  if (argument !== undefined) input[operations[name as Operation].argument] = argument
  const result = await runOperation(name as Operation, input)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  return result.ok ? 0 : 1
}

/** JSON-RPC over lines, the stdio transport of MCP. The operations run one after another, because
 * scenes that draw at the same time would spoil each other's times. */
async function serve(): Promise<void> {
  let phase: 'new' | 'negotiated' | 'ready' = 'new'
  const failure = (code: number, message: string, id: unknown = null) => ({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  })
  async function reply(line: string): Promise<object | undefined> {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return failure(-32700, 'Parse error')
    }
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return failure(-32600, 'Invalid Request')
    const { method, params, id } = message
    if (id === undefined) {
      if (method === 'notifications/initialized' && phase === 'negotiated') phase = 'ready'
      return
    }
    const respond = (result: object) => ({ jsonrpc: '2.0', id, result })
    if (method === 'ping') return respond({})
    if (method === 'initialize' && phase === 'new') {
      phase = 'negotiated'
      return respond({
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: '@everlight/rendering', version: '0.1.0' },
      })
    }
    if (phase !== 'ready') return failure(-32600, 'Not initialized', id)
    if (method === 'tools/list')
      return respond({
        tools: Object.entries(operations).map(([name, { description, input, readOnly }]) => ({
          name: `everlight.render_${name}`,
          description,
          inputSchema: z.toJSONSchema(input, { io: 'input' }),
          annotations: { readOnlyHint: readOnly, openWorldHint: false },
        })),
      })
    if (method !== 'tools/call') return failure(-32601, 'Method not found', id)
    const name = String(params?.name).replace(/^everlight\.render_/, '')
    if (`everlight.render_${name}` !== params?.name || !Object.hasOwn(operations, name))
      return failure(-32602, 'Unknown tool', id)
    const result = await runOperation(name as Operation, params.arguments ?? {})
    return respond({
      isError: !result.ok,
      structuredContent: result,
      content: [{ type: 'text', text: JSON.stringify(result) }],
    })
  }
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const response = await reply(line)
    if (response) process.stdout.write(`${JSON.stringify(response)}\n`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await commandLine(process.argv.slice(2))
