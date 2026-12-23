#!/usr/bin/env node
// One isolated declaration session per stdio connection. The transport has
// no filesystem, network, module loading or native extension operations.
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import * as runtime from 'everlight-engine/runtime'
import { declarationReader } from 'everlight-engine/authoring'
import { runTests } from 'everlight-engine/testing'
import { standardSchemas } from 'everlight-engine/schemas'
import { attempt, EngineFault } from 'everlight-engine/result'
import { z } from 'zod'
import manifest from '../package.json' with { type: 'json' }

const protocolVersion = '2025-11-25'
const flags = process.argv.slice(2)
if (flags.some((flag) => flag !== '--read-only')) {
  console.error('Usage: everlight-mcp [--read-only]')
  process.exit(2)
}
const readOnly = flags.includes('--read-only')
const document = z
  .record(z.string(), z.unknown())
  .describe('Inline declaration object. See everlight.get_schema for the full contract.')
const project = { project: document }
const tools = new Map()
let session
function tool(name, description, properties, read, invoke) {
  if (readOnly && !read) return
  const validator = z.strictObject(properties)
  const spec = {
    name: 'everlight.' + name,
    description,
    inputSchema: validator.toJSONSchema({ io: 'input' }),
    annotations: { readOnlyHint: read, openWorldHint: false },
  }
  tools.set(spec.name, {
    spec,
    invoke: (args) => {
      // Check the envelope but pass the original JSON through the same data
      // guard as the SDK, including keys a record parser can silently drop.
      validator.parse(args)
      return invoke(args)
    },
  })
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

let phase = 'new'
const messages = declarationReader((value) => value)
function reply(line) {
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
  const result = attempt(() => entry.invoke(params.arguments ?? {}), 'runtime', 'runtime.tool')
  return respond({
    isError: !result.ok,
    structuredContent: result,
    content: [{ type: 'text', text: JSON.stringify(result) }],
  })
}
try {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  for await (const line of lines) {
    const response = reply(line)
    if (response && !process.stdout.write(JSON.stringify(response) + '\n'))
      await once(process.stdout, 'drain')
  }
} finally {
  if (session) runtime.close(session)
}
