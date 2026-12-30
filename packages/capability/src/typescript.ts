/** The only module that may import the compiler API. It is published as
 * unstable, so a TypeScript upgrade should be repaired here. */
export { API, SignatureKind, SymbolFlags, TypeFlags } from 'typescript/unstable/sync'
export type {
  Checker,
  Program,
  Project,
  Signature,
  Snapshot,
  Symbol,
  Type,
} from 'typescript/unstable/sync'
export { version } from 'typescript'
export { SyntaxKind, NodeFlags } from 'typescript/unstable/ast'
export type { Node, SourceFile } from 'typescript/unstable/ast'

import { SyntaxKind, type Node, type SourceFile } from 'typescript/unstable/ast'
import { SymbolFlags, type Checker, type Symbol } from 'typescript/unstable/sync'

export function originalSymbol(checker: Checker, symbol: Symbol) {
  return symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}
/** Fields differ per node kind. Extraction only reads the ones it checks for. */
export type Fields = Node & Record<string, any>
export const fields = (node: Node) => node as Fields

/** Resolve an object export such as { offset } or { resize: offset } at its declaration. */
export function assignedSymbol(checker: Checker, node: Node) {
  const initializer = fields(node).initializer as Node | undefined
  const value =
    node.kind === SyntaxKind.ShorthandPropertyAssignment
      ? checker.getShorthandAssignmentValueSymbol(node)
      : node.kind === SyntaxKind.PropertyAssignment && initializer?.kind === SyntaxKind.Identifier
        ? checker.getSymbolAtLocation(initializer)
        : undefined
  return value && originalSymbol(checker, value)
}

export function lineOf(file: SourceFile, position: number) {
  let line = 1
  for (let at = file.text.indexOf('\n'); at >= 0 && at < position; at = file.text.indexOf('\n', at + 1))
    line++
  return line
}
/** Source text on one line. Comments inside a declaration are not part of its shape. */
export function compact(text: string) {
  return (
    text
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/(^|\s)\/\/[^\n]*/g, ' ')
      // Members and statements may be separated by line breaks alone.
      .replace(/([\w\])}'"`])[ \t]*\n\s*(?=[\w'"[])/g, '$1; ')
      .replace(/\s+/g, ' ')
      .replace(/([([]) /g, '$1')
      .replace(/,? ([)\]])/g, '$1')
      .replace(/, }/g, ' }')
      .trim()
  )
}
export function visit(node: Node, enter: (node: Node) => void) {
  enter(node)
  node.forEachChild((child) => visit(child, enter))
}
