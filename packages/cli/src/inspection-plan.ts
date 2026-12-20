import { compileInspectorResult, type InspectorPlan } from './core-inspection.js'
import { readSource, type Source, type SourceDocument } from './input.js'
import { reject, unwrap, type Environment } from './protocol.js'
import type { IdentifierQuery } from './registry.js'

export function prepareInspection(doc: SourceDocument) {
  return doc.interpret((raw) => unwrap(compileInspectorResult(raw)))
}
export async function openInspection(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: prepareInspection(doc) }
}
export async function readoutNames({ env, file }: IdentifierQuery) {
  if (!file || file === '-') return []
  return (await openInspection(env, { file })).plan.rows.map((row) => row.id)
}

export function rowIndex(plan: InspectorPlan, id: string, path: string[]) {
  const index = plan.rows.findIndex((row) => row.id === id)
  if (index === -1) reject('readout.missing', path, '현재 검사 도구에 이 행이 없습니다.', { id })
  return index
}
