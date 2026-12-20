import type { FileEntry } from '../host/project-host'

export type ExplorerState = { expanded: string[]; hidden: boolean; width: number }
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export function parents(file: string) {
  const folders: string[] = []
  while (file) {
    file = parentOf(file)
    folders.push(file)
  }
  return folders.reverse()
}
export const initialExplorer = (file: string): ExplorerState => ({
  expanded: parents(file),
  width: 258,
  hidden: false,
})
export function toggle(expanded: string[], folder: string) {
  return expanded.includes(folder) ? expanded.filter((path) => path !== folder) : [...expanded, folder]
}
export const explorerWidth = (value: number) => Math.max(205, Math.min(450, Math.round(value)))
export type TreeRow = FileEntry & {
  label: string
  level: number
  expanded?: boolean
  empty?: boolean
  context?: string
}

const byName = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })
function order(a: FileEntry, b: FileEntry) {
  return (
    Number(a.kind === 'file') - Number(b.kind === 'file') ||
    byName.compare(a.path, b.path) ||
    (a.path === b.path ? 0 : a.path < b.path ? -1 : 1)
  )
}
export function treeRows(
  name: string,
  entries: readonly FileEntry[],
  expanded: readonly string[],
  query: string,
): TreeRow[] {
  const search = query.normalize().trim().toLowerCase()
  const rows: TreeRow[] = []
  const children = new Map<string, FileEntry[]>()
  for (const item of entries) {
    const parent = parentOf(item.path)
    const list = children.get(parent) ?? []
    list.push(item)
    children.set(parent, list)
  }
  const open = new Set(expanded)
  function visit(entry: FileEntry, level: number) {
    const label = basename(entry.path) || name
    const row: TreeRow = { ...entry, label, level }
    rows.push(row)
    if (entry.kind !== 'folder' || entry.denied) return
    row.expanded = open.has(entry.path)
    const items = children.get(entry.path) ?? []
    row.empty = !items.length
    if (row.expanded) for (const child of items.sort(order)) visit(child, level + 1)
  }
  if (search) {
    for (const entry of entries
      .filter((e) => basename(e.path).normalize().toLowerCase().includes(search))
      .sort(order))
      rows.push({
        ...entry,
        label: basename(entry.path),
        context: parentOf(entry.path) || name,
        level: 1,
      })
  } else visit({ path: '', kind: 'folder' }, 1)
  return rows
}
type Intent = { focus: number } | { toggle: string } | { open: string } | { retry: string }
export function navigation(rows: TreeRow[], i: number, key: string): Intent | undefined {
  const row = rows[i]
  if (!row) return
  if (row.denied && ['ArrowRight', 'Enter', ' '].includes(key)) return { retry: row.path }
  switch (key) {
    case 'ArrowUp':
      return { focus: Math.max(0, i - 1) }
    case 'ArrowDown':
      return { focus: Math.min(rows.length - 1, i + 1) }
    case 'Home':
      return { focus: 0 }
    case 'End':
      return { focus: rows.length - 1 }
    case 'ArrowRight':
      if (row.kind === 'folder') {
        if (!row.expanded) return { toggle: row.path }
        if (!row.empty) return { focus: i + 1 }
      }
      break
    case 'ArrowLeft':
      if (row.expanded) return { toggle: row.path }
      if (row.level > 1) return { focus: rows.findIndex((e) => e.path === parentOf(row.path)) }
      break
    case 'Enter':
    case ' ':
      return row.kind === 'folder' ? { toggle: row.path } : { open: row.path }
  }
}

export function entryKind(path: string) {
  if (path === 'everlight.project.json') return '프로젝트 설정'
  if (/\.json$/i.test(path)) return 'JSON'
  if (/\.ya?ml$/i.test(path)) return 'YAML'
  return '파일'
}
