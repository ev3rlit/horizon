import { fail } from './contracts.js'
import type { CastStep } from './program.js'

export type Branch = {
  start: number
  end: number
  join?: Fork
}

type Fork = {
  index: number
  mode: 'any' | 'all'
  parent: Branch
  children: Branch[]
  after: number
}

type Layout = {
  root: Branch
  enclosing: Branch[]
  forks: Map<number, Fork>
}

const layouts = new WeakMap<readonly CastStep[], Layout>()

/** A fork owns the next disjoint blocks of instructions. Link once per
 * frozen program. The static parent links never become save data. */
export function branches(steps: readonly CastStep[]): Layout {
  const linked = layouts.get(steps)
  if (linked) return linked
  const root: Branch = { start: 0, end: steps.length }
  const enclosing: Branch[] = []
  const forks = new Map<number, Fork>()
  function visit(parent: Branch, depth: number) {
    for (let index = parent.start; index < parent.end; index++) {
      enclosing[index] = parent
      const step = steps[index]
      if (step.op !== 'fork') continue
      if (depth >= 32) fail('ProgramDepth', 'steps.' + index)
      const fork: Fork = { index, mode: step.mode, parent, children: [], after: index + 1 }
      forks.set(index, fork)
      for (const [i, size] of step.lengths.entries()) {
        const end = fork.after + size
        if (end > parent.end) fail('InvalidBranch', 'steps.' + index + '.lengths.' + i)
        const child = { start: fork.after, end, join: fork }
        fork.children.push(child)
        visit(child, depth + 1)
        fork.after = end
      }
      index = fork.after - 1
    }
  }
  visit(root, 0)
  const plan = { root, enclosing, forks }
  if (Object.isFrozen(steps)) layouts.set(steps, plan)
  return plan
}

/** Only one instruction can be live in a sequential block. All unfinished
 * arms of a race must still exist. A join may have completed some arms. */
export function validateCursors(steps: readonly CastStep[], cursors: readonly number[]) {
  const { enclosing } = branches(steps)
  const active = new Map<Branch, number>()
  const races = new Map<Fork, Set<Branch>>()
  for (let cursor of cursors) {
    if (steps[cursor]?.op !== 'wait') fail('InvalidContinuation')
    let block = enclosing[cursor]
    for (;;) {
      const previous = active.get(block)
      if (previous !== undefined && previous !== cursor) fail('InvalidContinuation')
      active.set(block, cursor)
      const fork = block.join
      if (!fork) break
      if (fork.mode === 'any') {
        const arms = races.get(fork) ?? new Set<Branch>()
        arms.add(block)
        races.set(fork, arms)
      }
      block = fork.parent
      cursor = fork.index
    }
  }
  for (const [fork, arms] of races) if (arms.size !== fork.children.length) fail('InvalidContinuation')
}

/** A receipt from an unrelated or potentially losing arm is not in scope. */
export function dominates(outer: Branch, current: Branch) {
  for (let block: Branch | undefined = current; block; block = block.join?.parent)
    if (block === outer) return true
  return false
}
