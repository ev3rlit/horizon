import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { json, sha } from '../sequence/store.mjs'

const load = (name) =>
  readFile(join('examples/studio/scripts/finder', name), 'utf8').then((s) => s.replaceAll('\r\n', '\n'))

export async function build(data) {
  const out = process.env.OUT ?? 'artifacts/finder'
  const { version, engine, views, photos, worlds } = data
  const style = await load('page.css')
  const code = (await load('image.mjs')).replace(/^export /gm, '') + '\n' + (await load('page.js'))
  const policy = 'sha256-' + createHash('sha256').update(code).digest('base64')
  const html = (await load('page.html'))
    .replace('FINDER_SCRIPT', policy)
    .replace('/*STYLE*/', () => style)
    .replace(/\s*\/\*CODE\*\/\s*/, () => code)
    .replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
  const report = {
    version,
    engine,
    html: sha(html),
    bytes: Buffer.byteLength(html),
    photos: photos.map(({ serial, sha256 }) => ({ serial, sha256 })),
    worlds: worlds.map((w) => ({ name: w.name, hash: sha(json(w)) })),
    views: views.map(({ image, lab, ...info }) => ({ ...info, lab: sha(json(lab)) })),
  }
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'everlight-finder.ko.html'), html)
  await writeFile(join(out, 'results.json'), json(report))
  console.log(
    'Offline view finder',
    report.bytes,
    'bytes',
    views.length,
    'views and',
    photos.length,
    'photos',
  )
}
