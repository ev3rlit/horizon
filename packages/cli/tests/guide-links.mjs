import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

// The shipped guides use local inline links to files and simple headings.
// Ignore the code examples. The consumer executes those independently.
export async function guideLinks(root) {
  const guides = new Map()
  let links = 0
  for (const name of ['README.md', 'guides/commands.ko.md', 'guides/sdk.ko.md']) {
    const file = resolve(root, name)
    const prose = (await readFile(file, 'utf8')).replace(/^```[^\n]*\n[\s\S]*?^```$/gm, '')
    const anchors = new Set(
      [...prose.matchAll(/^#{1,6} (.+)$/gm)].map(([, title]) =>
        title
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '')
          .replaceAll(' ', '-'),
      ),
    )
    guides.set(file, { prose, anchors })
  }
  for (const [file, { prose }] of guides) {
    for (const [, href] of prose.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
      if (/^https?:\/\//.test(href)) continue
      const [name, anchor] = href.split('#')
      const path = name ? resolve(dirname(file), decodeURIComponent(name)) : file
      const local = relative(root, path)
      const context = relative(root, file) + ' → ' + href
      assert.ok(!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep), context)
      assert.ok((await stat(path)).isFile(), context)
      if (anchor) assert.ok(guides.get(path)?.anchors.has(decodeURIComponent(anchor)), context)
      links++
    }
  }
  assert.ok(links > 0)
  return links
}
