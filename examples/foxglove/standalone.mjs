// Keep the regular Vite site and also produce a file:// playable, offline copy.
import { readFileSync, writeFileSync } from 'node:fs'
const root = new URL('../../artifacts/foxglove/', import.meta.url)
const read = (file) => readFileSync(new URL(file, root), 'utf8')
const page = read('index.html')
const script = page.match(/<script[^>]*src="([^"]+)"[^>]*><\/script>/)
const sheet = page.match(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/)
const notices =
  ['three', 'zod', '@fontsource-variable/inter']
    .map((pkg) =>
      readFileSync(new URL('../../node_modules/' + pkg + '/LICENSE', import.meta.url), 'utf8'),
    )
    .join('\n') +
  '\n' +
  readFileSync(
    new URL('../../src/engine/gameplay/abilities/UNICODE-LICENSE.txt', import.meta.url),
    'utf8',
  )
const html = page
  .replace(
    script[0],
    () => '<script type="module">' + read(script[1]).replace(/<\/script/gi, '<\\/script') + '</script>',
  )
  .replace(sheet[0], () => '<style>' + read(sheet[1]) + '</style>')
  .replace(
    '</body>',
    () =>
      '<template id="licenses">' +
      notices.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
      '</template></body>',
  )
if (/(?:href|src)="\.\/assets\/|url\(\.?\.?\//.test(html))
  throw Error('External assets remain in offline build')
writeFileSync(new URL('Foxglove.html', root), html)
