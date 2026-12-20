import type { inspectField, inspectSurface } from '../field/index.js'
import type { Unit } from '../units/index.js'
import { inspector, labels, readout, valuesOf } from './schema.js'

const symbols = {
  'm/s2': 'm/s²',
  deg: '°',
  degC: '°C',
  deltaK: 'K 차이',
  normalized: '(정규화)',
} satisfies Partial<Record<Unit, string>>
export const unitLabel = (unit: Unit) => (symbols as Partial<Record<Unit, string>>)[unit] ?? unit

export function fieldInspector() {
  const at = valuesOf<ReturnType<typeof inspectField>>()
  const length = () => at('lattice', 'space', 'unit')
  const axis = (name: 'x' | 'z') => [
    at('lattice', name, 'min'),
    ' ~ ',
    at('lattice', name, 'max'),
    ' ',
    length(),
  ]
  return inspector(
    'Field',
    readout('frame', '좌표계', at('lattice', 'space', 'id'), ' · ', length()),
    readout('grid', '격자', at('lattice', 'x', 'count'), ' × ', at('lattice', 'z', 'count')),
    readout('east', 'X 범위', axis('x')),
    readout('south', 'Z 범위', axis('z')),
    readout(
      'bounds',
      '표본 범위',
      at('bounds', 'min'),
      ' ~ ',
      at('bounds', 'max'),
      ' ',
      labels(at('bounds', 'unit'), symbols),
    ),
    readout(
      'filter',
      '보간',
      labels(at('filter'), { linear: '쌍선형', nearest: '최근접', monotone: '단조 3차' }),
    ),
    readout('edge', '영역 밖', labels(at('edge'), { reject: '거부', clamp: '가장자리 값 사용' })),
  )
}
export function surfaceInspector() {
  const at = valuesOf<ReturnType<typeof inspectSurface>>()
  return inspector(
    'Surface',
    fieldInspector(),
    readout('radius', '표본 반경', at('radius', 'value'), ' ', at('radius', 'unit')),
  )
}
