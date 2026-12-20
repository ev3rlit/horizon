// HTML textareas expose LF-normalized UTF-16 offsets. They are local view
// coordinates, independent of the stored source language and document edits.
export type Reading = {
  start: number
  end: number
  direction: 'forward' | 'backward' | 'none'
  top: number
  left: number
}
export type TextView = { current: string; positions: Map<string, Reading> }
type Lines = { starts: number[]; length: number }
export function indexLines(value: string): Lines {
  const text = value.replace(/\r\n?/g, '\n')
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return { starts, length: text.length }
}
export function pointAt({ starts, length }: Lines, offset: number) {
  const at = Math.max(0, Math.min(offset, length))
  let start = 0,
    end = starts.length
  while (start + 1 < end) {
    const mid = (start + end) >>> 1
    if (starts[mid] <= at) start = mid
    else end = mid
  }
  return { line: start + 1, column: at - starts[start] + 1 }
}
export function offsetAt(index: Lines, value: string) {
  const match = /^(\d+)(?:\s*[:,]\s*(\d+))?$/.exec(value.trim())
  if (!match) return
  return offsetFor(index, { line: Number(match[1]), column: Number(match[2] ?? 1) })
}
export function offsetFor(
  { starts, length }: Lines,
  { line, column }: { line: number; column: number },
) {
  if (line < 1 || line > starts.length || column < 1) return
  const end = line < starts.length ? starts[line] - 1 : length
  const position = starts[line - 1] + column - 1
  if (position <= end) return position
}
export function windowLines(index: Lines, scroll: number, height: number, lineHeight: number) {
  return {
    first: Math.max(1, Math.floor(scroll / lineHeight)),
    last: Math.min(index.starts.length, Math.ceil((scroll + height) / lineHeight) + 2),
  }
}
