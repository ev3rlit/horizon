/** Browse both independently published sets through their public inputs. */
import { ui, type UISession, type Fields } from 'everlight-engine/ui'
import { mountDOM } from '@everlight/game-ui/dom'
import { layoutFrame, forwardInput } from '@everlight/game-ui/portable'
import { examples } from '@everlight/foundation/examples'
import { day, night } from '@everlight/foundation'
import { catalog } from './fleet.js'
import { relayTheme } from './relay.js'
import type { Result } from 'everlight-engine/result'

const ok = <T>(r: Result<T>) => {
  if (!r.ok) throw Error(r.error.code)
  return r.value
}
const entries = [
  ...examples.map((ex) => ({ pkg: 'everlight', id: ex.id, inputs: ex.inputs as Fields })),
  { pkg: 'everlight', id: 'valueInspector', inputs: { label: '밝기', confirmed: 40 } },
  { pkg: 'relay', id: 'indicator', inputs: { label: '주행 기록', ratio: 0.75 } },
  { pkg: 'relay', id: 'intervalEditor', inputs: { record: 'lap', revision: 1, start: 0, end: 1 } },
]
const hints: Record<string, string> = {
  slider: '방향키로 값을 조절하고 Escape로 초안을 취소합니다.',
  numeric: '숫자를 입력하고 Enter로 확정합니다.',
  select: '목록에서 언어를 선택합니다.',
  checkbox: 'Space로 선택합니다.',
  switch: 'Space로 켜고 끕니다.',
  textbox: '문자를 입력하고 확정합니다. 조합 중인 글자는 제출하지 않습니다.',
  intervalEditor:
    '끝 번호를 먼저 늘리고 구간 적용을 누르세요. 취소하면 시작과 끝이 초기값으로 돌아갑니다.',
  valueInspector: '값을 입력하고 Enter로 변경을 제안합니다.',
  indicator: '한 칸은 10%입니다. 마지막 칸의 채움은 남은 비율에 따라 달라집니다.',
}
export function installCatalogue() {
  const el = (key: string) => document.getElementById(key)!
  const modal = el('library') as HTMLDialogElement
  const picker = el('example') as HTMLSelectElement
  const palette = el('palette') as HTMLSelectElement
  const stage = el('demo')
  let session: UISession | undefined
  const dom = mountDOM(stage, {
    onEvent: (action, event) => {
      if (session) ok(forwardInput(session, action, event))
    },
  })
  for (const { pkg, id } of entries) picker.add(new Option(pkg + ' / ' + id, pkg + '/' + id))
  picker.value = 'everlight/meter'
  const draw = () => {
    const width = Math.min(stage.clientWidth - 56, 356)
    if (!session?.read() || !modal.open || width <= 0) return
    dom.update(layoutFrame(session.read(), width, picker.value === 'relay/intervalEditor' ? 260 : 44))
  }
  function show() {
    const { pkg, id, inputs } = entries[picker.selectedIndex]
    const doc = catalog[pkg as keyof typeof catalog].find((d) => d.id === id)!
    const theme =
      palette.value === 'night' ? night : palette.value === 'relay' ? { ...day, ...relayTheme } : day
    const plan = ok(ui.compile(doc, catalog))
    const opened = ok(
      plan.prepare({
        inputs,
        context: theme,
        emit(port, args) {
          el('event').textContent = port + ' ' + JSON.stringify(args)
        },
      }),
    )
    dom.invalidate()
    session?.dispose()
    session = ok(opened.commit())
    session.subscribe(draw)
    stage.style.background = theme.surface
    draw()
    const actions = Object.keys(doc.outputs ?? {})
    el('guide').textContent =
      hints[id] ??
      (actions.length
        ? 'Tab으로 이동하고 Enter로 실행합니다.'
        : '표시 전용입니다. 입력값과 활성 토큰을 확인하세요.')
    el('event').textContent = actions.length ? '출력 · ' + actions.join(', ') : '출력 없음'
    el('usage').textContent =
      'ui.use("sample", ui.ref("' +
      pkg +
      '", "' +
      id +
      '", ' +
      doc.version +
      '), ' +
      JSON.stringify(
        Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, ui.constant(v)])),
        null,
        2,
      ) +
      ')'
    el('definition').textContent = JSON.stringify(doc, null, 2)
    el('tokens').replaceChildren(
      ...Object.entries(theme).map(([name, value]) => {
        const row = document.createElement('span')
        if (String(value).startsWith('#')) {
          const swatch = document.createElement('i')
          swatch.style.background = String(value)
          row.append(swatch)
        }
        row.append(name + ' ' + value)
        return row
      }),
    )
  }
  el('browse').onclick = () => {
    modal.showModal()
    show()
  }
  el('closeLibrary').onclick = () => modal.close()
  modal.onclose = () => {
    dom.invalidate()
    session?.dispose()
    session = undefined
  }
  picker.onchange = show
  palette.onchange = show
  new ResizeObserver(draw).observe(stage)
}
