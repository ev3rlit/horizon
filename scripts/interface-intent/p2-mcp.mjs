// P2 01 · Report the local stdio boundary without adding a game adapter.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { scoutSpec } from '../../examples/interface-intent/scout.ts'
import { shopInterface } from '../../examples/interface-intent/shop.ts'
import { openCounter, shopDocument, value } from '../../examples/interface-intent/shop-network.ts'
import project from '../../examples/multi-world-runtime/room.runtime.json' with { type: 'json' }
import requests from '../../examples/multi-world-runtime/room.requests.json' with { type: 'json' }

// This is an unsent Network v1 action, independent of the delegated order R1.
function buyRequest() {
  const counter = openCounter()
  try {
    return value(counter.ada.act('buy', 2))
  } finally {
    counter.close()
  }
}

const calls = [
  ['validateRoom', 'validate', { project }],
  ['runScoutInterface', 'run', { project: scoutSpec }],
  ['runShopInterface', 'run', { project: shopInterface }],
  ['runShopNetwork', 'run', { project: shopDocument }],
  ['beforeRun', 'observe'],
  ['runRoom', 'run', { project }],
  ['observeAda', 'observe', { subject: 'Ada' }],
  ['observeBo', 'observe', { subject: 'Bo' }],
  ['executeBuy', 'execute', { operation: buyRequest() }],
  ...requests.map(({ verb, ...args }) => [verb, verb, args]),
  ['close', 'close'],
  ['afterClose', 'observe'],
]

const input = [
  {
    method: 'initialize',
    id: 'init',
    params: {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'interface-intent', version: '1' },
    },
  },
  { method: 'notifications/initialized' },
  { method: 'tools/list', id: 'tools' },
  ...calls.map(([id, verb, args = {}]) => ({
    id,
    method: 'tools/call',
    params: { name: 'everlight.' + verb, arguments: args },
  })),
]
  .map((message) => JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  .join('')

function world({ handle, steps, status }) {
  return { id: handle.id, steps, status }
}

function summarize({ id, result, error }) {
  if (error) return error.code
  if (id === 'init') return result.protocolVersion
  if (id === 'tools') return result.tools.map((tool) => tool.name)
  const reply = result.structuredContent
  if (!reply.ok) {
    const { code, path, context } = reply.error
    return { code, path, issue: context.issues?.[0]?.code }
  }
  const data = reply.value
  if (data.worlds) return { revision: data.revision, worlds: data.worlds.map(world) }
  if (id === 'query') return world(data)
  if (id === 'validateRoom') return { valid: data.valid }
  if (['execute', 'apply', 'close'].includes(id)) return data
  return { ok: true }
}

function probe(...flags) {
  const server = fileURLToPath(new URL('../runtime-mcp.mjs', import.meta.url))
  const output = execFileSync(process.execPath, [server, ...flags], { input, encoding: 'utf8' })
  const replies = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const ids = ['init', 'tools', ...calls.map(([id]) => id)]
  if (replies.length !== ids.length || replies.some(({ id }, i) => id !== ids[i]))
    throw new Error('Incomplete or out-of-order stdio replies')
  return Object.fromEntries(replies.map((reply) => [reply.id, summarize(reply)]))
}

console.log(JSON.stringify({ normal: probe(), readOnly: probe('--read-only') }, null, 2))
