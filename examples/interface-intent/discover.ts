import { createInterface } from 'node:readline'
import { openExample } from './live.js'
import { attachTools } from './transport.js'

// One parent, two pre-authenticated read-only clients. The outer selector belongs
// to the evaluator. The child tool never accepts a subject in its arguments.
const game = openExample({ potions: 0, loseReply: true })
game.delegate()
const clients = new Map(
  (['Ada', 'Bo'] as const).map((name) => {
    const c = game.connect(name, false)
    return [name, attachTools(c)]
  }),
)
const input = createInterface({ input: process.stdin, terminal: false })
try {
  for await (const line of input) {
    if (line === 'quit') break
    try {
      const [client, name, args] = JSON.parse(line)
      const tools = clients.get(client)
      if (!tools) throw Error()
      const result = name === 'tools/list' ? await tools.describe() : await tools.call(name, args ?? {})
      console.log(JSON.stringify({ input: [client, name, args ?? {}], result }))
    } catch {
      console.log(JSON.stringify({ error: 'invalid query' }))
    }
  }
} finally {
  input.close()
  await Promise.all([...clients.values()].map((c) => c.close()))
  game.close()
}
