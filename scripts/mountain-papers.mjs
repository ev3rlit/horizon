// Verify the survey against the editions actually read. A new revision,
// challenge page or partial download must not silently replace a paper.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { link, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'

const args = process.argv.slice(2)
assert.ok(
  args.every((v) => ['--fetch', '--verify'].includes(v)),
  'npm run papers:mountains -- [--fetch | --verify]',
)
const fetchMissing = args.includes('--fetch')
const dir = process.env.PAPER_CACHE ?? 'artifacts/geo/papers'
const pdf = join(dir, 'pdf')
const catalog = JSON.parse(await readFile('docs/references/mountain-pdfs.json', 'utf8'))
const guide = await readFile('docs/mountain-research.ko.md', 'utf8')
const bib = await readFile('docs/references/mountains.bib', 'utf8')
const items = [...catalog.papers, ...catalog.production]
const dois = [...catalog.papers.map((p) => p.doi), ...catalog.abstractOnly]
assert.equal(new Set(items.map((p) => p.id)).size, items.length)
assert.equal(new Set(items.map((p) => p.sha256)).size, items.length)
assert.equal(new Set(dois).size, dois.length)
assert.deepEqual([...bib.matchAll(/^\s*doi = \{([^}]+)\}/gm)].map((m) => m[1]).sort(), dois.sort())
for (const doi of dois) assert.ok(guide.includes('https://doi.org/' + doi), doi)
for (const item of items) {
  assert.match(item.id, /^[a-z][a-z0-9-]*$/)
  assert.match(item.sha256, /^[0-9a-f]{64}$/)
  assert.ok(Number.isSafeInteger(item.bytes) && item.bytes > 0)
  assert.equal(new URL(item.pdf).protocol, 'https:')
  assert.ok(item.page >= 1 && item.page <= item.pages && Number.isInteger(item.page))
  const bookmark = item.pdf + '#page=' + item.page
  if (item.doi)
    assert.ok(
      guide
        .split('\n')
        .some((line) => line.includes(bookmark) && line.includes('https://doi.org/' + item.doi)),
      item.id,
    )
  else assert.ok(guide.includes(bookmark), item.id)
}

async function verify(path, entry) {
  assert.equal((await stat(path)).size, entry.bytes, entry.id + ' · 파일 크기 불일치')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  assert.equal(hash.digest('hex'), entry.sha256, entry.id + ' · SHA-256 불일치')
}
async function download(path, entry) {
  const tmp = path + '.' + randomUUID() + '.part'
  try {
    await promisify(execFile)('curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--max-redirs',
      '6',
      '--retry',
      '1',
      '--connect-timeout',
      '15',
      '--max-time',
      '180',
      '--max-filesize',
      String(entry.bytes),
      '--output',
      tmp,
      entry.pdf,
    ])
    await verify(tmp, entry)
    await link(tmp, path)
  } finally {
    await unlink(tmp).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  }
}

await mkdir(pdf, { recursive: true })
const fromCache = (path) => relative(dir, path).split(sep).map(encodeURIComponent).join('/') + '/'
let local = guide
  .replaceAll('](mountains.ko.md)', '](' + fromCache('docs') + 'mountains.ko.md)')
  .replaceAll('](references/', '](' + fromCache('docs/references'))
  .replaceAll('](../scripts/', '](' + fromCache('scripts'))
let verified = 0,
  failed = 0
for (const item of items) {
  const path = join(pdf, item.id + '.pdf')
  try {
    try {
      await verify(path, item)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      if (!fetchMissing) continue
      await download(path, item)
    }
    verified++
    local = local.replaceAll('](' + item.pdf + '#page=', '](pdf/' + item.id + '.pdf#page=')
  } catch (e) {
    failed++
    console.error(item.id, e.message)
  }
}
const output = join(dir, 'reading.ko.md')
await writeFile(output, local)
console.log(
  output,
  '· DOI',
  dois.length,
  '· SHA-256',
  verified + '/' + items.length,
  '· 온라인 링크',
  items.length - verified,
)
if (failed || ((fetchMissing || args.includes('--verify')) && verified !== items.length))
  process.exitCode = 1
