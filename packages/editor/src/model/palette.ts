import { allGroups, allSheets, deckOf, type GroupView, type TabCommand } from './canvases'
import type { Desk } from './package'
import { catalog, registryFor, type Kind } from './registry'
import { refs } from './workspace'

const commands = [
  ['new', '새 캔버스', 'Alt N', 'new canvas'],
  ['copy', '캔버스 복제', '', 'duplicate'],
  ['right', '오른쪽으로 분할', 'Ctrl / ⌘ \\', 'split right'],
  ['below', '아래로 분할', 'Shift Ctrl / ⌘ \\', 'split down'],
  ['join', '모든 그룹 합치기', '', 'join merge'],
  ['maximize', '그룹 최대화', 'Alt Enter', 'maximize group'],
  ['fit', '전체 배치 맞춤', '0', 'zoom fit'],
  ['add', '현재 탭에 도구 추가', '', 'add tool'],
  ['explore', '공간 탐색과 북마크', 'Ctrl / ⌘ K', 'bookmark'],
  ['project', '프로젝트 메뉴', '', 'project'],
  ['help', '단축키', '?', 'help keyboard'],
] as const
type Task = (typeof commands)[number][0]
export type Jump =
  | { kind: 'tab'; id: string }
  | { kind: 'tool'; id: string }
  | { kind: 'open'; tool: Kind; version?: number }
  | { kind: 'command'; task: Task }
type Choice = {
  title: string
  detail: string
  hint?: string
  keywords: string
  action: Jump
  pending?: boolean
}

// Both the strip and the command picker move the current tab if there is
// another member. Otherwise they create a fresh page beside the current one.
export function splitCommand(desk: Desk, id: string, side: 'right' | 'bottom'): TabCommand {
  const group = allGroups(deckOf(desk)).find((g) => g.children[g.active].id === id)
  const next = group && (group.children[group.active + 1] ?? group.children[group.active - 1])
  return next ? { kind: 'move', id, to: next.id, side } : { kind: 'new', at: id, side }
}
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s._-]+/g, '')
function rank(row: Choice, q: string) {
  if (!q) return 0
  const title = normalize(row.title),
    words = normalize(row.keywords)
  if (title === q || words === q) return 0
  if (title.startsWith(q) || words.startsWith(q)) return 1
  if (title.includes(q) || words.includes(q)) return 2
  return normalize(row.detail).includes(q) ? 3 : -1
}
export function quickChoices(
  desk: Desk,
  input: string,
  title: (id: string) => string,
  pending: (id: string) => boolean,
  view: GroupView = 'all',
) {
  const actions = input.trimStart().startsWith('>')
  const q = normalize(actions ? input.trimStart().slice(1) : input)
  const rows: Choice[] = []
  const tree = deckOf(desk)
  if (actions) {
    for (const [task, name, hint, keywords] of commands) {
      if ((task === 'join' || task === 'maximize') && tree.kind !== 'split') continue
      if (task === 'maximize' && view === 'compact') continue
      if (task === 'maximize' && view === 'maximized') {
        rows.push({
          title: '그룹 복원',
          detail: '작업 공간',
          keywords: 'restore group',
          hint,
          action: { kind: 'command', task },
        })
        continue
      }
      rows.push({ title: name, detail: '작업 공간', keywords, hint, action: { kind: 'command', task } })
    }
    for (const { id: tool, title, version } of registryFor(desk.notes).all())
      rows.push({
        title: Object.hasOwn(catalog, tool) ? title : title + ' · v' + version,
        keywords: tool,
        detail: '새 탭에서 열기',
        action: { kind: 'open', tool, ...(!Object.hasOwn(catalog, tool) && { version }) },
      })
  } else {
    const groups = allGroups(tree)
    for (const [i, g] of groups.entries())
      for (const sheet of g.children) {
        const ids = refs(sheet.layout)
        rows.push({
          title: sheet.title,
          keywords: sheet.id,
          detail: '그룹 ' + (i + 1) + ' · ' + sheet.id,
          pending: ids.some(pending),
          action: { kind: 'tab', id: sheet.id },
        })
      }
    for (const sheet of allSheets(tree))
      for (const id of refs(sheet.layout)) {
        const tool = desk.workspace.objects.find((t) => t.id === id)!
        const kind = desk.notes.tools.find((t) => t.id === id)?.kind ?? tool.kind
        if ('ref' in sheet.layout && (!q || normalize(sheet.title) === q)) continue
        rows.push({
          title: title(id),
          detail: sheet.title + ' · ' + id,
          keywords: id + ' ' + kind,
          pending: pending(id),
          action: { kind: 'tool', id },
        })
      }
  }
  return rows
    .map((row) => ({ row, score: rank(row, q) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => a.score - b.score)
    .map((item) => item.row)
}
