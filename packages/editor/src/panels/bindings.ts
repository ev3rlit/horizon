import { z } from 'zod'
import { measureResult } from '../../../engine/src/units'
import { type SourcePath } from '../../../engine/src/result'
import { reject } from '../model/edit'
import { key, label, type PanelDefinition, type Port } from './definition'

const endpoint = z.strictObject({ tool: label, port: key })
export const wireSchema = z.strictObject({ from: endpoint, to: endpoint, convert: label.optional() })
export type Wire = z.output<typeof wireSchema>
export const sameInput = (a: Wire['to'], b: Wire['to']) => a.tool === b.tool && a.port === b.port

export function transmit(value: number, source: Port, to: string) {
  if (source.type !== 'number') reject('binding.type', ['convert'], '숫자만 단위 변환할 수 있습니다.')
  const result = measureResult({
    kind: 'convert',
    source: { kind: 'quantity', unit: source.unit, value },
    to,
  })
  if (!result.ok)
    reject('binding.unit', ['convert'], '변환할 수 없는 단위입니다. ' + source.unit + ' → ' + to)
  return result.value.value
}
export function checkConnection(output: Port, input: Port, convert?: string, path: SourcePath = []) {
  if (output.type !== input.type)
    reject('binding.type', path, '서로 다른 타입입니다. ' + output.type + ' → ' + input.type)
  if (
    output.type === 'reference' &&
    (!output.contract || output.contract !== input.contract || convert !== undefined)
  )
    reject(
      'binding.contract',
      path,
      '같은 종류의 참조만 연결할 수 있습니다. ' + output.contract + ' → ' + input.contract,
    )
  if (output.clock !== input.clock)
    reject('binding.clock', path, '시간 기준이 다릅니다. ' + output.clock + ' → ' + input.clock)
  if ((convert ?? output.unit) !== input.unit)
    reject('binding.unit', path, '단위가 다릅니다. 명시적인 단위 변환을 선택하세요.')
  if (convert) transmit(1, output, convert)
}
export function validateWires(wires: Wire[], definition: (tool: string) => PanelDefinition | undefined) {
  const edges = new Map<string, string[]>()
  const inputs = new Set<string>()
  for (const [i, value] of wires.entries()) {
    const { from, to, convert } = wireSchema.parse(value)
    const path = ['bindings', i]
    const source = definition(from.tool)?.outputs.find((p) => p.id === from.port)
    const target = definition(to.tool)?.inputs.find((p) => p.id === to.port)
    if (!source || !target)
      reject(
        'binding.port',
        [...path, !source ? 'from' : 'to'],
        '출력과 입력의 방향, 도구 및 포트 ID를 확인하세요.',
      )
    checkConnection(source, target, convert, path)
    const name = to.tool + '/' + to.port
    if (inputs.has(name))
      reject('binding.duplicate', [...path, 'to'], '입력이 중복됩니다. 기존 연결을 먼저 해제하세요.')
    inputs.add(name)
    edges.set(from.tool, [...(edges.get(from.tool) ?? []), to.tool])
  }
  const done = new Set<string>(),
    visiting = new Set<string>()
  function visit(id: string) {
    if (visiting.has(id))
      reject(
        'binding.cycle',
        ['bindings', wires.findIndex((w) => w.to.tool === id)],
        '순환하는 연결입니다. ' + id,
      )
    if (done.has(id)) return
    visiting.add(id)
    for (const next of edges.get(id) ?? []) visit(next)
    visiting.delete(id)
    done.add(id)
  }
  for (const id of edges.keys()) visit(id)
}
export function remapWires(wires: Wire[], ids: Map<string, string>) {
  return wires.flatMap(({ from, to, ...rest }) => {
    const a = ids.get(from.tool),
      b = ids.get(to.tool)
    return a && b ? [{ from: { ...from, tool: a }, to: { ...to, tool: b }, ...rest }] : []
  })
}
