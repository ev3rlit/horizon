import type { Direction } from '../../../../src/studio/history'
import type { Desk } from './package'

export function rememberLayout(current: Desk, past: Desk[], future: Desk[], direction?: Direction) {
  if (direction === 'undo') past.pop()
  if (direction === 'redo') future.pop()
  if (!direction) future.length = 0
  const stack = direction === 'undo' ? future : past
  stack.push(current)
  if (stack.length > 64) stack.shift()
}
