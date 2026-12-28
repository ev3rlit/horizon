import { bands, meadow } from './planting'
import source from './planting.ts?raw'
import type { controls } from './hud'

// An inspector edit is a view-local copy of one declaration. The level on
// disk is immutable. Both standalone and editor consume the same uniforms.
export function inspect(ui: ReturnType<typeof controls>['ui']) {
  const panel = document.createElement('aside')
  panel.id = 'plant-inspector'
  panel.ariaLabel = '식생 선언'
  const stage = document.getElementById('stage')!
  stage.append(panel)
  const field = document.createElement('select')
  const output = document.createElement('output')
  const input = document.createElement('input')
  const label = document.createElement('code')
  const original = document.createElement('pre')
  const reset = document.createElement('button')
  const actions = document.createElement('div')
  const open = document.createElement('button')
  open.textContent = 'ƒ'
  open.id = 'inspect'
  open.title = open.ariaLabel = '식생 선언 보기'
  open.ariaExpanded = 'true'
  open.onclick = () => {
    panel.hidden = !panel.hidden
    open.ariaExpanded = String(!panel.hidden)
  }
  document.getElementById('tools')!.before(open)
  const declarations = bands.filter((b) => b.from === 0)
  const names = { blades: '풀잎', ears: '이삭', forbs: '야생화', tufts: '풀 포기' }
  declarations.forEach((b) => field.add(new Option(names[b.id] + ' 높이', b.id)))
  field.add(new Option('바람 세기', 'wind'))
  field.ariaLabel = '편집할 선언'
  input.type = 'range'
  input.step = '.01'
  input.ariaLabel = '선언 값'
  reset.textContent = '원복'
  reset.type = 'button'
  reset.title = '선택한 선언 원복'
  function select() {
    const i = field.selectedIndex,
      b = declarations[i]
    const pattern = b ? "id: '" + b.id + "'" : 'export const meadow ='
    const line = source.split('\n').findIndex((row) => row.includes(pattern))
    label.textContent = 'planting.ts · ' + (line + 1) + '  /  ' + (b ? b.id + '.height' : 'meadow.wind')
    original.textContent = source.split('\n')[line]?.trim() ?? ''
    const value = b ? ui.heights[i] : ui.strength
    input.min = b ? '.12' : '0'
    input.max = b ? '1.22' : '2.5'
    input.value = String(value)
    output.value = value.toFixed(2) + (b ? ' m' : ' ×')
    reset.disabled = value === (b?.height ?? meadow.wind)
  }
  function edit(value: number) {
    const i = field.selectedIndex
    if (declarations[i]) ui.heights[i] = value
    else ui.strength = value
    ui.revision++
    select()
  }
  actions.append(input, output, reset)
  panel.append(field, label, original, actions)
  input.oninput = () => edit(input.valueAsNumber)
  field.onchange = select
  reset.onclick = () => edit(declarations[field.selectedIndex]?.height ?? meadow.wind)
  select()
}
