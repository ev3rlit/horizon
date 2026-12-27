/** Lookups over the written guides. A section is `<guide>#<number>`. */
import { clip, page, rank, weigh, words, type Page } from './query.js'
import type { ApiIndex, GuideEntry } from './schema.js'

/** The guides are already in reading order. */
export function guideOverview(index: ApiIndex) {
  return [...new Set(index.guides.map(({ topic }) => topic))].map((topic) => ({
    topic,
    guides: Object.fromEntries(
      index.guides
        .filter((guide) => guide.topic === topic)
        .map(({ id, title, summary }) => [
          id,
          summary ? `${title}: ${clip(firstOf(summary), 160)}` : title,
        ]),
    ),
  }))
}
const firstOf = (text: string) => text.split(/(?<=[.!?])\s/)[0]

export function guideFind(index: ApiIndex, { query, ...range }: { query: string } & Page) {
  const terms = [...new Set(words(query.normalize('NFC')))]
  const candidates = index.guides.flatMap((guide: GuideEntry) =>
    guide.sections.flatMap((section, at) => {
      const scores = weigh(terms, [
        [section.title, 10],
        [section.links?.keywords.join(' ') ?? '', 8],
        [section.uses.join(' '), 6],
        [section.text, 4],
        [guide.title, 3],
        [guide.id, 3],
      ])
      return scores.some(Boolean) ? [{ guide, section, at, scores }] : []
    }),
  )
  const result = page(
    rank(candidates).sort((a, b) => b.score - a.score),
    range,
  )
  return {
    ...result,
    items: result.items.map(({ guide, section, at }) => {
      const excerpt = excerptOf(section.text, terms)
      return {
        id: `${guide.id}#${at + 1}`,
        guide: guide.title,
        section: section.title,
        ...(excerpt && { excerpt }),
      }
    }),
  }
}
/** The line that matches the most words, so a reader can judge the section. */
function excerptOf(text: string, terms: readonly string[]) {
  const lines = text
    .split('\n')
    .filter((line) => line.trim() && !/^\s*(`{3}|[-|: ]+$|\[.*\]\([^)]*\)$)/.test(line))
  const matched = (line: string) => weigh(terms, [[line, 1]]).reduce((sum, value) => sum + value, 0)
  const [best] = lines.map((line) => [line, matched(line)] as const).sort(([, a], [, b]) => b - a)
  return best && clip(best[0].trim(), 200)
}

/** Short enough to answer with the whole guide instead of its contents. */
const WHOLE = 14000

export function guideDescribe(index: ApiIndex, names: readonly string[]) {
  const missing: string[] = []
  const guides = names.flatMap((name) => {
    const [path, key, extra] = name.split('#')
    const guide = guideNamed(index, path)
    const at =
      key === undefined
        ? undefined
        : /^\d+$/.test(key)
          ? Number(key) - 1
          : guide?.sections.findIndex(({ links }) => links?.key === key)
    if (!guide || extra !== undefined || (at !== undefined && !guide.sections[at])) {
      missing.push(name)
      return []
    }
    const { id, title, file, sections } = guide
    const range = at === undefined ? sections : within(guide, at)
    const refs =
      index.schemaVersion === 3
        ? {
            links: range.flatMap(({ links }, offset) =>
              links?.key
                ? [
                    {
                      ref: id + '#' + links.key,
                      address: id + '#' + ((at ?? 0) + offset + 1),
                      apiRefs: [...new Set(links.mentions.map(({ api }) => api))].sort(),
                      exampleRefs: [...links.exampleRefs].sort(),
                    },
                  ]
                : [],
            ),
          }
        : {}
    if (at !== undefined) return [{ id: `${id}#${at + 1}`, title, file, text: markdown(range), ...refs }]
    const text = markdown(sections)
    if (text.length <= WHOLE) return [{ id, title, file, text, ...refs }]
    return [
      {
        id,
        title,
        file,
        text: sections[0].text,
        ...refs,
        sections: Object.fromEntries(
          sections.slice(1).map((section, position) => [`${id}#${position + 2}`, section.title]),
        ),
      },
    ]
  })
  return { guides, missing }
}
/** Accept `scene` for `presentation/scene` when only one guide ends so. */
function guideNamed(index: ApiIndex, name: string): GuideEntry | undefined {
  const exact = index.guides.find(({ id }) => id === name)
  const similar = index.guides.filter(({ id }) => id.endsWith('/' + name))
  return exact ?? (similar.length === 1 ? similar[0] : undefined)
}
/** A heading owns the deeper headings below it. */
function within({ sections }: GuideEntry, at: number) {
  const end = sections.findIndex(({ level }, other) => other > at && level <= sections[at].level)
  // The title owns the whole guide, so it stands for its introduction only.
  if (at === 0) return [sections[0]]
  return sections.slice(at, end < 0 ? undefined : end)
}
const markdown = (sections: GuideEntry['sections']) =>
  sections
    .map(({ level, title, text }) => `${'#'.repeat(level)} ${title}\n\n${text}`.trim())
    .join('\n\n')
