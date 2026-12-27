#!/usr/bin/env node
// One isolated declaration session or one host-bound Interface channel per
// stdio connection. Neither mode exposes filesystem or network operations.
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { declarationReader } from 'everlight-engine/authoring'
import { attempt, EngineFault } from 'everlight-engine/result'
import { z } from 'zod'
import manifest from '../package.json' with { type: 'json' }

const protocolVersion = '2025-11-25'
const flags = process.argv.slice(2)
if (flags.some((flag) => flag !== '--read-only' && flag !== '--interface')) {
  console.error('Usage: everlight-mcp [--interface] [--read-only]')
  process.exit(2)
}
const readOnly = flags.includes('--read-only')
const player = flags.includes('--interface')
// A restricted player always has priority over a locally attached authoring channel.
const attached = !player && process.connected && process.env.EVERLIGHT_INTERFACE_CHANNEL === '1'
const tools = new Map()
let session
function register(name, description, validator, read, invoke) {
  if (readOnly && !read) return
  const spec = {
    name: 'everlight.' + name,
    description,
    inputSchema: validator.toJSONSchema({ io: 'input' }),
    annotations: { readOnlyHint: read, openWorldHint: false },
  }
  tools.set(spec.name, { spec, invoke })
}

// A player-only process can never open a declaration session. Do not
// initialize its compiler, schema catalog or test runner during authentication.
const runtime = player ? undefined : await import('everlight-engine/runtime')
if (runtime) {
  const [{ runTests }, { standardSchemas }] = await Promise.all([
    import('everlight-engine/testing'),
    import('everlight-engine/schemas'),
  ])
  const document = z
    .record(z.string(), z.unknown())
    .describe('Inline declaration object. See everlight.get_schema for the full contract.')
  const project = { project: document }
  function tool(name, description, properties, read, invoke) {
    const validator = z.strictObject(properties)
    register(name, description, validator, read, (input) =>
      attempt(
        () => {
          // Check the envelope but pass the original JSON through the same data
          // guard as the SDK, including keys a record parser can silently drop.
          const args = input ?? {}
          validator.parse(args)
          return invoke(args)
        },
        'runtime',
        'runtime.tool',
      ),
    )
  }
  tool(
    'get_schema',
    'Read a declaration schema from the installed registry.',
    {
      id: z.enum(standardSchemas.entries.map((entry) => entry.id)),
    },
    true,
    ({ id }) => {
      const result = standardSchemas.json(id)
      if (!result.ok) throw Error(result.error.code)
      return result.value
    },
  )
  tool(
    'validate',
    'Check structure, references and route contracts without starting a world.',
    project,
    true,
    ({ project }) => {
      const { hash } = runtime.compile(project)
      return { valid: true, hash }
    },
  )
  tool(
    'compile',
    'Normalize a project and return its dependency graph and hash.',
    project,
    true,
    ({ project }) => runtime.compile(project),
  )
  tool(
    'analyze',
    'Check an operation against the initial project and describe the reads and writes.',
    { ...project, operation: document },
    true,
    ({ project, operation }) => runtime.analyze(project, operation),
  )
  tool(
    'explain',
    'Explain definitions and references, optionally by ID.',
    { ...project, id: z.string().optional() },
    true,
    ({ project, id }) => runtime.explain(project, id),
  )
  tool(
    'diff',
    'Compare two normalized projects.',
    { before: document, after: document },
    true,
    ({ before, after }) => runtime.diff(before, after),
  )
  tool(
    'run_tests',
    'Run cases in isolated sessions and return a test report. The active project is unchanged.',
    { suite: document, id: z.string().optional() },
    false,
    ({ suite, id }) => runTests(suite, { id }),
  )
  tool(
    'run',
    'Start a project. Close the current session before starting another.',
    project,
    false,
    ({ project }) => {
      if (session) throw Error('Session already running')
      session = runtime.run(project)
      return runtime.observe(session)
    },
  )
  tool('close', 'Release the current session and all snapshot slots.', {}, false, () => {
    if (session) runtime.close(session)
    session = undefined
    return { closed: true }
  })
  for (const [verb, args, description, read] of [
    ['apply', { change: document }, 'Apply managed state or a revision-pinned patch.', false],
    ['execute', { operation: document }, 'Execute a one-shot operation program.', false],
    ['query', { query: document }, 'Read a world, declaration or snapshot slot.', true],
    ['observe', {}, 'Read a consistent frame of the active session.', true],
  ]) {
    if (readOnly) continue // This process cannot own a live session.
    tool(verb, description, args, read, (input) => {
      const result = runtime.dispatch(session, { verb, ...input })
      if (!result.ok) throw new EngineFault(result.error)
      return result.value
    })
  }
}

// Only public codes cross this connection. Never copy a diagnostic, raw
// argument, observed state or nested cause into either MCP representation.
function interfaceError(code) {
  const kind = code === 'interface.unavailable' ? 'failure' : 'rejection'
  const phase = code === 'interface.argument' ? 'validation' : 'runtime'
  return { ok: false, error: { kind, code, phase, path: [], context: {} } }
}

function exchange(request) {
  const unavailable = interfaceError('interface.unavailable')
  if (!process.connected) return unavailable
  // The stdio loop awaits one response before reading the next request.
  // Losing this channel cannot open a new session or replay a write.
  return new Promise((resolve) => {
    function finish(result) {
      process.off('message', receive)
      process.off('disconnect', disconnected)
      resolve(result)
    }
    function disconnected() {
      finish(unavailable)
    }
    function receive(result) {
      if (result?.ok === true && Object.hasOwn(result, 'value'))
        return finish({ ok: true, value: result.value })
      const code = result?.error?.code
      const known = ['interface.denied', 'interface.conflict', 'interface.stale', 'interface.argument']
      finish(result?.ok === false && known.includes(code) ? interfaceError(code) : unavailable)
    }
    process.once('message', receive)
    process.once('disconnect', disconnected)
    process.send(request, (error) => {
      if (error) disconnected()
    })
  })
}

if (player) {
  function expose(op, description, fields, read) {
    const schema = z.strictObject(fields)
    const validator =
      op === 'read'
        ? schema
            .refine((args) => !(args.ref && args.events))
            .meta({ not: { required: ['ref', 'events'] } })
        : schema
    register('interface_' + op, description, validator, read, (input) => {
      const parsed = validator.safeParse(input)
      if (!parsed.success) return interfaceError('interface.argument')
      return exchange({ op, ...parsed.data, readOnly })
    })
  }
  const id = z.string().min(1).describe('A visible id returned by interface_list.')
  const ref = z.string().min(1).describe('An existing request reference in refs for this id.')
  expose(
    'list',
    'Start here. List visible ids, existing refs and permissions. Use interface_read next. Read-only connections can only list and read.',
    {},
    true,
  )
  expose(
    'read',
    'Read the current observation, action inputs, units, effects and basis. Alternatively pass ref for the original result or events for history, never both. Reading does not submit, settle or acknowledge.',
    { id, ref: ref.optional(), events: z.literal(true).optional() },
    true,
  )
  expose(
    'run',
    'Submit one new direct action when canSubmit is true. Reuse identical arguments for a retry. Check status for the outcome. For an existing order use interface_read with ref.',
    {
      id,
      basis: z.string().min(1).describe('The observation basis from interface_read.'),
      inputId: z
        .string()
        .regex(/^in-.+/)
        .describe('New input id starting with in-, never an order ref.'),
      action: z.string().min(1).describe('A key in the actions of the current observation.'),
      value: z.int().describe('An explicit integer within the action input range, in its unit.'),
    },
    false,
  )
  expose(
    'resolve',
    'Explicitly reconcile an existing receipt only when canResolve is true. This may settle reserved cost. It never submits another order.',
    { id, ref },
    false,
  )
}

if (attached) {
  const { interfaceOperations, exchangeInterface } = await import('./runtime-interface.mjs')
  for (const { kind, verb, op, summary, shape } of interfaceOperations) {
    const name = verb + '_' + kind.replaceAll('-', '_')
    const schema = z.strictObject(shape)
    register(name, summary, schema, verb === 'get', (args) => {
      const parsed = schema.safeParse(args)
      if (!parsed.success) return { ok: false, error: { code: 'schema.invalid' } }
      return exchangeInterface(op, parsed.data, readOnly)
    })
  }
}

let phase = 'new'
const messages = declarationReader((value) => value)
async function reply(line) {
  let message
  const error = (code, message, id = null) => ({ jsonrpc: '2.0', id, error: { code, message } })
  if (Buffer.byteLength(line) > 4 * 1024 * 1024) return error(-32600, 'Request too large')
  try {
    message = messages.json(line)
  } catch {
    return error(-32700, 'Parse error')
  }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
    return error(-32600, 'Invalid Request')
  const { method, params = {}, id } = message
  if (id === undefined) {
    if (method === 'notifications/initialized' && phase === 'negotiated') phase = 'ready'
    return
  }
  if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(-32600, 'Invalid request ID')
  const respond = (result) => ({ jsonrpc: '2.0', id, result })
  if (method === 'ping') return respond({})
  if (method === 'initialize' && phase === 'new') {
    if (typeof params?.protocolVersion !== 'string' || !params.capabilities || !params.clientInfo)
      return error(-32602, 'Missing initialization parameters', id)
    phase = 'negotiated'
    return respond({
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: manifest.name, version: manifest.version },
    })
  }
  if (phase !== 'ready') return error(-32600, 'Not initialized', id)
  if (method === 'tools/list') return respond({ tools: [...tools.values()].map((t) => t.spec) })
  if (method !== 'tools/call') return error(-32601, 'Method not found', id)
  const entry = tools.get(params?.name)
  if (!entry) return error(-32602, 'Unknown tool', id)
  const result = await entry.invoke(params.arguments === undefined ? {} : params.arguments)
  return respond({
    isError: !result.ok,
    structuredContent: result,
    content: [{ type: 'text', text: JSON.stringify(result) }],
  })
}
try {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    const response = await reply(line)
    if (response && !process.stdout.write(JSON.stringify(response) + '\n'))
      await once(process.stdout, 'drain')
  }
} finally {
  if (session) runtime.close(session)
  if (attached && process.connected) process.disconnect()
}
