/**
 * Produce portable UI parts using the automatic JSX transform, without a renderer.
 * @module
 */
import type { Part } from './definition-types.js'
export namespace JSX {
  export type Element = Part
  export type IntrinsicAttributes = { key?: string }
  export type IntrinsicElements = {
    [K in 'group' | 'text' | 'control' | 'rect' | 'image' | 'icon']: Omit<Part, 'kind'> & { key: string }
  }
  export interface ElementChildrenAttribute {
    children: unknown
  }
}

type Props = Record<string, unknown>
/** Preserve lexical child order and return the same structure as a group. */
export function Fragment({ key = 'fragment', children = [] }: Props): Part {
  return {
    kind: 'group',
    key: String(key),
    children: (Array.isArray(children) ? children : [children]) as Part[],
  }
}
/** Restore the transform's separate key before calling author functions. */
export function jsx<P extends Props>(type: ((props: P) => Part) | string, props: P, key?: string): Part {
  const actual = key === undefined ? props : { ...props, key }
  if (typeof type === 'function') return type(actual)
  const { children, ...rest } = actual
  const name = typeof actual.key === 'string' ? actual.key : ''
  if (type === 'text' && children !== undefined)
    return { ...rest, key: name, kind: 'text', text: children }
  const list = children === undefined ? [] : Array.isArray(children) ? children : [children]
  return {
    ...rest,
    key: name,
    kind: type,
    ...(type === 'group' || list.length ? { children: list } : {}),
  }
}
export const jsxs = jsx
