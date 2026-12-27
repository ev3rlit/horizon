/** Small local index of the skill's decision notes. API facts stay in the engine CLI. */
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'

const here = resolve(import.meta.dirname, '../references')
const key = z.string().regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/)
const list = z.array(z.string().min(1)).default([])
const fields = z.strictObject({
  id: key,
  parent: key.optional(),
  kind: z.enum(['index', 'fundamental', 'pattern', 'guide', 'verification']),
  title: z.string().min(1),
  summary: z.string().min(1),
  keywords: list,
  related: list,
  guideRefs: list,
  exampleRefs: list,
  tests: list,
})
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const summary = ({ id, title, summary, kind, parent }) => ({ id, title, summary, kind, parent })

export function readNotes(dir = here) {
  const notes = new Map()
  for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()) {
    if (!file.endsWith('.md')) continue
    const data = readFileSync(join(dir, file), 'utf8').replaceAll('\r\n', '\n')
    const match = /^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(data)
    if (!match || !match[2].trim()) throw Error(file + ': missing frontmatter or body')
    let info
    try {
      info = fields.parse(parse(match[1]))
    } catch (e) {
      throw Error(file + ': ' + e.message)
    }
    const { id } = info
    if (notes.has(id)) throw Error(file + ': duplicate ' + id + ' in ' + notes.get(id).source)
    notes.set(id, { ...info, source: file, children: [], text: match[2].trim() })
  }
  for (const note of notes.values()) {
    for (const target of note.related)
      if (!notes.has(target)) throw Error(note.source + ': unknown reference ' + target)
    const seen = new Set([note.id])
    let cursor = note
    while (cursor.parent) {
      if (seen.has(cursor.parent)) throw Error(note.source + ': parent cycle at ' + cursor.parent)
      seen.add(cursor.parent)
      const parent = notes.get(cursor.parent)
      if (parent?.kind !== 'index') throw Error(cursor.source + ': invalid parent ' + cursor.parent)
      if (cursor === note) parent.children.push(note.id)
      cursor = parent
    }
    if (cursor.kind !== 'index') throw Error(note.source + ': missing parent')
  }
  for (const note of notes.values()) note.children.sort()
  return notes
}

export function lookup(notes, verb, term, depth = 1) {
  const all = [...notes.values()].sort(byId)
  if (verb === 'find' && term?.trim()) {
    const normalize = (s) => s.normalize('NFC').toLowerCase()
    const want = normalize(term.trim())
    const score = (n) =>
      [n.id, n.title, ...n.keywords, n.summary].reduce((best, value, i) => {
        const field = normalize(value)
        return Math.max(best, field === want ? (i < 2 ? 3 : 2) : field.includes(want) ? 1 : 0)
      }, 0)
    return all
      .filter(score)
      .sort((a, b) => score(b) - score(a) || byId(a, b))
      .map(summary)
  }
  if (term && !notes.has(term)) throw Error('Unknown note ' + term + '. Use find with a topic.')
  if (verb === 'describe' && term) return [notes.get(term)]
  if (verb !== 'get' || !Number.isSafeInteger(depth) || depth < 1)
    throw Error('Usage: get [id] [--depth N] | find <word> | describe <id>')
  const rows = []
  function add(note, remaining) {
    rows.push(summary(note))
    if (remaining > 1) for (const child of note.children) add(notes.get(child), remaining - 1)
  }
  for (const note of all) if (note.parent === term) add(note, depth)
  return rows
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const {
      positionals: [verb, term, ...extra],
      values,
    } = parseArgs({
      allowPositionals: true,
      options: { depth: { type: 'string' }, json: { type: 'boolean' } },
    })
    if (extra.length || (values.depth !== undefined && verb !== 'get'))
      throw Error('Unexpected note arguments')
    const rows = lookup(readNotes(), verb, term, Number(values.depth ?? 1))
    if (values.json) console.log(JSON.stringify(rows))
    else
      for (const row of rows) {
        console.log(row.id + '  ' + row.title + '  ' + row.summary)
        if (row.text) {
          console.log(row.text)
          for (const name of ['children', 'related', 'guideRefs', 'exampleRefs', 'tests'])
            if (row[name].length) console.log(name + '  ' + row[name].join(', '))
          console.log('source  references/' + row.source)
        }
      }
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
