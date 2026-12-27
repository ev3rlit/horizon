import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { parseArgs } from 'node:util'
import { inspect, fields } from './viewer.mjs'

// Only the chosen report is served. Paths from the request are never resolved on disk.
export async function openEditor(report, query = {}) {
  inspect(report, query)
  const pages = new Map([
    ['/', ['text/html', await readFile(new URL('./editor.html', import.meta.url))]],
    ['/viewer.mjs', ['text/javascript', await readFile(new URL('./viewer.mjs', import.meta.url))]],
    ['/report.json', ['application/json', JSON.stringify(report)]],
  ])
  const server = createServer((req, res) => {
    const item = pages.get(req.url.split('?')[0])
    if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + server.address().port || !item) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': item[0] + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(item[1])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const filters = new URLSearchParams(query).toString()
  return {
    server,
    url: 'http://127.0.0.1:' + server.address().port + '/' + (filters ? '?' + filters : ''),
  }
}

if (import.meta.main) {
  const {
    positionals,
    values: { serve, ...query },
  } = parseArgs({
    allowPositionals: true,
    options: {
      serve: { type: 'boolean' },
      ...Object.fromEntries(fields.map((k) => [k, { type: 'string' }])),
    },
  })
  if (positionals.length !== 1)
    throw Error(
      'node examples/training/inspect.mjs REPORT.json [--serve] ' +
        fields.map((k) => '[--' + k + ' VALUE]').join(' '),
    )
  const report = JSON.parse(await readFile(positionals[0], 'utf8'))
  if (serve) {
    const { server, url } = await openEditor(report, query)
    console.log(url)
    for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => server.close())
  } else console.log(JSON.stringify(inspect(report, query), null, 2))
}
