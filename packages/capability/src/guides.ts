import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { compareKeys } from './canonical.js'
import { invalid } from './diagnostics.js'
import { inputPath } from './paths.js'
import { compareAt } from './references.js'
import { exampleId, slug, type CurrentGuide, type IndexDiagnostic } from './schema.js'
import { API, fields, lineOf, SyntaxKind as K, visit, type Node } from './typescript.js'
import { portable } from './workspace.js'

const directory = 'docs/guides'
const requiredExamples = {
  'rendering/shore#ground': ['rendering/terrain/valley', 'rendering/water/shore'],
  'rendering/shore#water': ['rendering/water/calm', 'rendering/sky/sunset', 'rendering/water/shore'],
  'rendering/shore#resolve': ['rendering/water/shore', 'passage'],
  'rendering/shore#inspect': ['rendering/water/shore'],
  'gameplay/gameplay#gather': ['deskwar/gather'],
}
const metadata = z.strictObject({
  key: slug,
  keywords: z.array(z.string().min(1)).default([]),
  exampleRefs: z.array(exampleId).default([]),
  apiRefs: z.array(z.string().min(1)).default([]),
})
const excerpt = z.strictObject({ file: z.string(), from: z.int().positive(), to: z.int().positive() })
const unique = (xs: string[]) => [...new Set(xs)].sort(compareKeys)
type Block = { source: string; line: number; column: number; section: number; inline?: boolean }
type Page = { guide: CurrentGuide; blocks: Block[] }

/** Split every guide at its headings, so a reader can open one part. */
export function collectGuides(
  api: API,
  root: string,
  published: Map<string, string>,
  diagnostics: IndexDiagnostic[],
  release: boolean,
): CurrentGuide[] {
  const folder = join(root, directory)
  if (!existsSync(folder)) {
    if (release) invalid(directory, 'Missing guides')
    return []
  }
  const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(portable)
    .filter((path) => path.endsWith('.md') && !/(^|\/)README\.md$/.test(path))
    .filter((path) => !path.startsWith('studies/'))
    .sort(compareKeys)
  const contents = join(folder, 'README.md')
  const order = existsSync(contents)
    ? readingOrder(readFileSync(contents, 'utf8'))
    : new Map<string, string>()
  const place = (path: string) => [...order.keys()].indexOf(path) >>> 0
  const seen = new Set<string>()
  const pages = paths
    .sort((a, b) => place(a) - place(b))
    .map((path) => {
      const file = directory + '/' + path
      const id = path.replace(/(\.\w+)?\.md$/, '')
      if (seen.has(id.toLowerCase())) invalid(file + ':1', 'Duplicate guide ' + id)
      seen.add(id.toLowerCase())
      const text = readFileSync(inputPath(root, file, directory, file), 'utf8')
      return splitGuide(root, text, file, id, order.get(path) ?? id.split('/')[0], published)
    })
  scanBlocks(api, pages, published, diagnostics)
  if (release) {
    const sections = new Map(
      pages.flatMap(({ guide }) =>
        guide.sections
          .filter((s) => s.links.key)
          .map((s) => [guide.id + '#' + s.links.key, { file: guide.file, section: s }] as const),
      ),
    )
    for (const [key, examples] of Object.entries(requiredExamples)) {
      const found = sections.get(key)
      if (!found) invalid(directory + ':1', 'Missing required section ' + key)
      for (const example of examples)
        if (!found.section.links.exampleRefs.includes(example))
          invalid(
            found.file + ':' + found.section.line,
            'Missing required example ' + example + ' in ' + key,
          )
    }
  }
  return pages.map((p) => p.guide)
}

/** Standalone parser for documentation experiments. */
export function parseGuide(source: string, id: string, published: ReadonlySet<string>) {
  const paths = new Map([...published].map((key) => [key, key]))
  const page = splitGuide(process.cwd(), source, directory + '/' + id + '.ko.md', id, id, paths)
  const api = new API({ cwd: process.cwd() })
  try {
    scanBlocks(api, [page], paths, [])
  } finally {
    api.close()
  }
  const { title, summary, sections } = page.guide
  return { title, ...(summary && { summary }), sections }
}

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

function splitGuide(
  root: string,
  source: string,
  file: string,
  id: string,
  topic: string,
  published: Map<string, string>,
): Page {
  const sections: CurrentGuide['sections'] = []
  const blocks: Block[] = []
  const lines = source.split(/\r?\n/)
  let fence: { mark: string; start: number; code: boolean } | undefined
  let quote: z.infer<typeof excerpt> | undefined
  let firstLine = true
  function start(title: string, level: number, line: number) {
    sections.push({
      title,
      level,
      line,
      text: '',
      uses: [],
      links: { keywords: [], exampleRefs: [], mentions: [] },
    })
    firstLine = true
  }
  lines.forEach((text, i) => {
    const line = i + 1
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1]
    if (!fence) {
      const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(text)
      if (quote && !mark) invalid(file + ':' + i, 'Expected excerpt fence')
      if (heading) return start(plain(heading[2]), heading[1].length, line)
      if (!sections.length) start(id, 1, line)
      const section = sections.at(-1)!
      const subject = file + ':' + line
      if (/^\s*<!--\s*(everlight|excerpt)\b/.test(text)) {
        const match = /^\s*<!--\s*(everlight|excerpt)\s+(.+?)\s*-->\s*$/.exec(text)
        if (!match) invalid(subject, 'Malformed metadata')
        let raw: unknown
        try {
          raw = JSON.parse(match[2])
        } catch {
          invalid(subject, 'Invalid JSON')
        }
        if (match[1] === 'excerpt') {
          const data = excerpt.safeParse(raw)
          if (!data.success) invalid(subject, 'Invalid excerpt ' + data.error.message)
          quote = data.data
        } else {
          if (!firstLine || section.links.key)
            invalid(subject, 'Place metadata immediately below the heading')
          const data = metadata.safeParse(raw)
          if (!data.success) invalid(subject, 'Invalid section metadata ' + data.error.message)
          const { key, keywords, exampleRefs, apiRefs } = data.data
          const mentions = unique(apiRefs).map((api) => {
            if (!published.has(api)) invalid(subject, 'Unknown API ' + api)
            return {
              api,
              basis: 'explicit' as const,
              at: { file, line, column: Math.max(1, text.indexOf(api) + 1) },
            }
          })
          section.links = { key, keywords: unique(keywords), exampleRefs: unique(exampleRefs), mentions }
        }
        firstLine = false
        return
      }
      if (text.trim()) firstLine = false
      if (mark) {
        const language = text.trim().slice(mark.length).trim().split(/\s+/)[0]
        fence = { mark, start: line, code: /^(?:[jt]sx?|typescript|javascript|)$/.test(language) }
      } else {
        for (const match of text.matchAll(/`([^`\n]+)`/g)) {
          const code = match[1]
          if (/^[\w$]+(?:\.[\w$]+)*(?:\(.*\))?$/.test(code))
            blocks.push({
              source: code,
              line,
              column: match.index + 2,
              section: sections.length - 1,
              inline: true,
            })
        }
      }
    } else if (mark && mark.startsWith(fence.mark) && text.trim() === mark) {
      const block = lines.slice(fence.start, i).join('\n')
      if (quote) {
        const { file: name, from, to } = quote
        const subject = file + ':' + (fence.start - 1)
        const selected = readFileSync(inputPath(root, name, 'examples', subject), 'utf8')
          .replace(/\r\n/g, '\n')
          .replace(/\n$/, '')
          .split('\n')
        if (from > to || to > selected.length || selected.slice(from - 1, to).join('\n') !== block)
          invalid(subject, `Excerpt mismatch ${name}:${from}-${to}`)
        quote = undefined
      }
      if (fence.code)
        blocks.push({ source: block, line: fence.start + 1, column: 1, section: sections.length - 1 })
      fence = undefined
    }
    sections.at(-1)!.text += text + '\n'
  })
  if (quote) invalid(file + ':' + lines.length, 'Unclosed excerpt')
  for (const section of sections) section.text = section.text.trim()
  const summary = sections
    .map(({ text }) => text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1/gm, ''))
    .join('\n\n')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .find((part) => part && !/^([>|`!<]|[-*] |\[[^\]]*\]\([^)]*\)\s*(·|$))/.test(part))
  return {
    guide: {
      file,
      id,
      topic,
      title: sections[0].title,
      ...(summary && { summary: plain(summary) }),
      sections,
    },
    blocks,
  }
}

function scanBlocks(
  api: API,
  pages: Page[],
  published: Map<string, string>,
  diagnostics: IndexDiagnostic[],
) {
  if (pages.some(({ blocks }) => blocks.some((block) => !block.inline)))
    scanImports(api, pages, published, diagnostics)
  // A guide can have explicit API references without any fenced code.
  for (const { guide } of pages)
    for (const { links, uses } of guide.sections) {
      links.mentions.sort((a, b) => compareKeys(a.api, b.api) || compareAt(a.at, b.at))
      uses.push(...unique(links.mentions.map((m) => m.api)))
    }
}

/** Parse each block as an independent TypeScript module. No imports are loaded
 * or executed. The compiler distinguishes bindings from uses, strings and keys. */
function scanImports(
  api: API,
  pages: Page[],
  published: Map<string, string>,
  diagnostics: IndexDiagnostic[],
) {
  const temp = mkdtempSync(join(tmpdir(), 'guide-code-'))
  const files = new Map<Block, string>()
  try {
    for (const page of pages)
      for (const block of page.blocks)
        if (!block.inline) {
          const file = join(temp, files.size + '.ts')
          files.set(block, file)
          // An excerpt may be a slice of an object literal.
          const code = /^\s*[\w$]+\s*:\s*\[/.test(block.source)
            ? '({\n' + block.source + '\n})'
            : block.source
          if (code !== block.source) block.line--
          writeFileSync(file, code + '\nexport {}')
        }
    const config = join(temp, 'tsconfig.json')
    writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: { noLib: true, noResolve: true, types: [] },
        include: ['*.ts'],
      }),
    )
    using snapshot = api.updateSnapshot({ openProjects: [config] })
    const project = snapshot.getProject(config)!
    for (const { guide, blocks } of pages) {
      const imports = new Map<string, Set<string>>()
      const firstImport = new Map<string, number>()
      const sources = new Map<Block, Map<string, string>>()
      const shadowed = new Set<string>()
      const binding = (node: Node) =>
        [
          K.VariableDeclaration,
          K.Parameter,
          K.FunctionDeclaration,
          K.ClassDeclaration,
          K.BindingElement,
        ].includes(node.kind)
      for (const block of blocks)
        if (!block.inline) {
          const file = project.program.getSourceFile(files.get(block)!)!
          const own = new Map<string, string>()
          sources.set(block, own)
          const add = (name: string, path: string) => {
            own.set(name, path)
            if (!firstImport.has(name)) firstImport.set(name, block.section)
            if (!imports.has(name)) imports.set(name, new Set())
            imports.get(name)!.add(path)
          }
          visit(file, (node) => {
            const n = fields(node)
            if (binding(n) && n.name?.text) shadowed.add(n.name.text)
            if (n.kind !== K.ImportDeclaration || !n.importClause) return
            const module = n.moduleSpecifier.text + '#'
            const names = n.importClause.namedBindings
            if (n.importClause.name) add(n.importClause.name.text, module + 'default')
            if (names?.kind === K.NamespaceImport) add(names.name.text, module)
            else
              for (const spec of names?.elements ?? [])
                add(spec.name.text, module + (spec.propertyName ?? spec.name).text)
          })
        }
      for (const block of blocks) {
        const section = guide.sections[block.section]
        const own = sources.get(block)
        const mention = (name: string, line: number, column: number) => {
          const [first, ...rest] = name.split('.')
          const all = imports.get(first)
          const from =
            own?.get(first) ??
            (all?.size === 1 && firstImport.get(first)! <= block.section && !shadowed.has(first)
              ? [...all][0]
              : undefined)
          if (!from) return
          const id = from + (rest.length && !from.endsWith('#') ? '.' : '') + rest.join('.')
          const api = published.get(id)
          if (!api || section.links.mentions.some((m) => published.get(m.api) === api)) return
          section.links.mentions.push({
            api: id,
            basis: 'import',
            at: { file: guide.file, line, column },
          })
        }
        if (block.inline) {
          mention(block.source.split('(')[0], block.line, block.column)
          continue
        }
        const file = project.program.getSourceFile(files.get(block)!)!
        if (section.links.key && project.program.getSyntacticDiagnostics(files.get(block)!).length)
          diagnostics.push({
            code: 'symbol',
            severity: 'warning',
            subject: guide.file + ':' + block.line,
            message: 'Incomplete guide code. Only unambiguous references are indexed.',
          })
        visit(file, (node) => {
          if (node.kind !== K.Identifier || !imports.has(fields(node).text)) return
          const parent = fields(node.parent)
          if (
            (parent.name === node && parent.kind !== K.ShorthandPropertyAssignment) ||
            [K.ImportSpecifier, K.NamespaceImport, K.ImportClause].includes(parent.kind)
          )
            return
          const symbol =
            parent.kind === K.ShorthandPropertyAssignment
              ? project.checker.getShorthandAssignmentValueSymbol(parent)
              : project.checker.getSymbolAtLocation(node)
          if (
            symbol?.declarations.some((d) => {
              const decl = d.resolve()
              return decl && binding(decl)
            })
          )
            return
          let top = node
          while (top.parent.kind === K.PropertyAccessExpression && fields(top.parent).expression === top)
            top = top.parent
          if (top.parent.kind === K.ElementAccessExpression) return
          const position = node.getStart(file)
          mention(
            top.getText().replace(/\s+/g, ''),
            block.line + lineOf(file, position) - 1,
            position - file.text.lastIndexOf('\n', position - 1),
          )
        })
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

const plain = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
