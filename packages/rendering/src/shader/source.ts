import type { Source, SourceLine } from './types'

/** Collects lines of code together with the place each one came from. */
export function writer() {
  const code: string[] = []
  const lines: (SourceLine | null)[] = []
  return {
    /** Adds text that may span several lines, all from the same place. */
    add(text: string, from: SourceLine | null = null) {
      for (const line of text.split('\n')) {
        code.push(line)
        lines.push(from)
      }
    },
    /** Adds text that was copied from consecutive lines of its origin. */
    copy(text: string, origin: string, first: number) {
      text.split('\n').forEach((line, i) => {
        code.push(line)
        lines.push({ origin, line: Math.max(1, first + i) })
      })
    },
    finish: (): Source => ({ code: `${code.join('\n')}\n`, lines }),
  }
}
export type Writer = ReturnType<typeof writer>
