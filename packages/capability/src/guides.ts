import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { compare } from './extract.js'
import type { GuideEntry } from './schema.js'
import { portable } from './workspace.js'

const FOLDER = 'docs/guides'
/** Reports about one world or experiment. They do not teach the engine. */
const REPORTS = ['studies']

/** Split every guide at its headings, so a reader can open one part. */
export function collectGuides(root: string, published: ReadonlySet<string>): GuideEntry[] {
  const folder = join(root, FOLDER)
  if (!existsSync(folder)) return []
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(portable)
    .filter((path) => path.endsWith('.md') && !/(^|\/)README\.md$/.test(path))
    .filter((path) => !REPORTS.includes(path.split('/')[0]))
    .sort(compare)
  const contents = join(folder, 'README.md')
  const order = existsSync(contents) ? readingOrder(readFileSync(contents, 'utf8')) : new Map()
  const place = (path: string) => [...order.keys()].indexOf(path) >>> 0
  return paths
    .sort((a, b) => place(a) - place(b))
    .map((path) => {
      const file = join(folder, path)
      const id = path.replace(/(\.\w+)?\.md$/, '')
      return {
        id,
        topic: order.get(path) ?? id.split('/')[0],
        file: portable(relative(root, file)),
        ...parseGuide(readFileSync(file, 'utf8'), id, published),
      }
    })
}
/** The table of contents already groups and orders the guides for readers. */
function readingOrder(contents: string) {
  const order = new Map<string, string>()
  let topic = ''
  for (const line of contents.split('\n')) {
    topic = /^## +(.+)/.exec(line)?.[1].trim() ?? topic
    for (const [, path] of line.matchAll(/\]\(([^)#:]+\.md)\)/g))
      if (topic && !order.has(path)) order.set(path, topic)
  }
  return order
}

export function parseGuide(
  source: string,
  fallback: string,
  published: ReadonlySet<string>,
): Pick<GuideEntry, 'title' | 'summary' | 'sections'> {
  const sections: { title: string; level: number; line: number; lines: string[] }[] = []
  let fence: string | undefined
  source.split(/\r?\n/).forEach((text, index) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1]
    if (mark && !fence) fence = mark
    // A fence closes with at least as many of the same mark and nothing else.
    else if (mark && fence && mark.startsWith(fence) && text.trim() === mark) fence = undefined
    const heading = !fence && /^(#{1,6})\s+(.+?)\s*#*$/.exec(text)
    if (heading)
      sections.push({ title: plain(heading[2]), level: heading[1].length, line: index + 1, lines: [] })
    else {
      if (!sections.length) sections.push({ title: fallback, level: 1, line: index + 1, lines: [] })
      sections.at(-1)!.lines.push(text)
    }
  })
  const imports = importsOf(source)
  const summary = sections
    .map(({ lines }) => lines.join('\n').replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1/gm, ''))
    .join('\n\n')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    // Links to neighbours, images and tables do not say what the guide is for.
    .find((part) => part && !/^([>|`!<]|[-*] |\[[^\]]*\]\([^)]*\)\s*(·|$))/.test(part))
  return {
    title: sections[0].title,
    ...(summary && { summary: plain(summary) }),
    sections: sections.map(({ lines, ...section }) => {
      const text = lines.join('\n').trim()
      const names = new Set(codeOf(text).match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g))
      const uses = [...names].flatMap((name) => {
        const [first, ...rest] = name.split('.')
        const from = imports.get(first)
        if (!from) return []
        // `s.duration` names a member when `s` is an imported namespace.
        const path = [from, ...rest].join(from.endsWith('#') ? '' : '.')
        return published.has(path) ? [path] : published.has(from) ? [from] : []
      })
      return { ...section, text, uses: [...new Set(uses)].sort(compare) }
    }),
  }
}

/** Local name → public path, from every import the guide shows. */
function importsOf(source: string) {
  const imports = new Map<string, string>()
  const statement = /import\s+(?:type\s+)?(?:\{([^}]*)\}|\*\s+as\s+([\w$]+))\s+from\s+['"]([^'"]+)['"]/g
  for (const [, names, namespace, module] of source.matchAll(statement)) {
    if (namespace) imports.set(namespace, module + '#')
    for (const item of names?.split(',') ?? []) {
      const [name, local = name] = item
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
      if (name) imports.set(local, `${module}#${name}`)
    }
  }
  return imports
}
const codeOf = (text: string) =>
  [...text.matchAll(/^(`{3,})[^\n]*\n([\s\S]*?)^\1|`([^`\n]+)`/gm)]
    .map(([, , block, inline]) => block ?? inline)
    .join('\n')
const plain = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
