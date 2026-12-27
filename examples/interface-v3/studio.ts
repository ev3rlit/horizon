import { installCatalogue } from './catalogue.js'
import { ui, type Definition, type UISession, type Fields } from 'everlight-engine/ui'
import { editDocument, restore, type Bundle } from 'everlight-engine/ui/authoring'
import { same } from './util.js'
import type { Result } from 'everlight-engine/result'
import { mountDOM } from '@everlight/game-ui/dom'
import { layoutFrame, forwardInput } from '@everlight/game-ui/portable'
import { day, night } from '@everlight/foundation'
import { workspace, catalog, sample, releases } from './fleet.js'
import { replay, relay } from './relay.js'
function ok<T>(r: Result<T>) {
  if (!r.ok) throw Error(r.error.code + ' ' + r.error.path.join('/'))
  return r.value
}
const $ = (key: string) => document.getElementById(key)!
const input = (key: string) => $(key) as HTMLInputElement
const notify = (text: string) => {
  $('notice').textContent = text
}
const studio = ok(
  editDocument(workspace, {
    catalog,
    allowed: (c) => c.scope === 'placement' && c.path[0] === 'placements',
  }),
)
let serial = 0,
  selected = 'A'
const id = () => String(++serial)
const current = () => studio.read().source
const preview = structuredClone(sample)
const theme = () => (input('theme').value === 'day' ? day : night)
function inspect(target: string) {
  selected = target
  for (const key of ['left', 'right', 'hud', 'world'])
    $(key).parentElement!.classList.toggle('selected', target === (key === 'right' ? 'B' : 'A'))
  $('selection').textContent = '차량 ' + selected
  const { current, max } = selected === 'A' ? preview.a : preview.b
  $('origin').textContent =
    'fleet / ' +
    target +
    ' / durability.current · ' +
    current +
    ' ÷ ' +
    max +
    ' = ' +
    Math.round((current / max) * 100) +
    '%'
}
const views = ['left', 'right', 'hud', 'world'].map((key) => {
  const container = $(key)
  let session: UISession
  const dom = mountDOM(container, {
    onEvent: (action, event) => {
      ok(forwardInput(session, action, event))
    },
  })
  const draw = () => {
    const width = Number(current().placements?.find((p) => p.key === key)?.overrides?.width)
    const w = Math.min(width, container.clientWidth)
    if (w > 0 && session.read()) {
      const frame = layoutFrame(session.read(), w, 108)
      dom.update(frame)
      const meter = frame.items.find((item) => item.role === 'meter')
      if (meter)
        container.parentElement!.querySelector('output')!.textContent =
          String(meter.value) +
          ' / ' +
          meter.max +
          ' · ' +
          Math.round((Number(meter.value) / Number(meter.max)) * 100) +
          '%'
    }
  }
  function prepare(d: Definition) {
    const source = d.placements!.find((p) => p.key === key)!
    if (
      !source ||
      !Number.isInteger(source.overrides?.width) ||
      Number(source.overrides?.width) < 80 ||
      Number(source.overrides?.width) > 640
    )
      throw Error('ui.width')
    const plan = ok(ui.compile(d, catalog))
    const ready = ok(
      plan.prepare(
        {
          inputs: preview,
          context: theme(),
          emit: (_, a) => {
            if (key === 'right' && input('pin').checked) {
              notify('차량 B · 비교 창에 고정')
              return
            }
            inspect(String(a.id))
          },
        },
        { placement: key },
      ),
    )
    return {
      commit() {
        const next = ok(ready.commit())
        dom.invalidate()
        const focused = container.contains(document.activeElement)
        session?.dispose()
        session = next
        session.subscribe(draw)
        draw()
        if (focused) container.querySelector('button')?.focus()
      },
      discard: ready.discard,
    }
  }
  prepare(current()).commit()
  studio.follow(key, (next) => {
    const get = (d: Definition) => d.placements?.find((p) => p.key === key)
    if (same(get(current()), get(next.source))) return { commit() {}, discard() {} }
    return prepare(next.source)
  })
  new ResizeObserver(draw).observe(container)
  return {
    update() {
      ok(session.update(preview, theme()))
    },
    key,
  }
})
function refresh() {
  const d = current()
  $('revision').textContent = '판본 ' + studio.read().revision + ' · 4개 배치'
  input('source').value = ok(ui.write(d, 'json'))
  const width = String(d.placements!.find((p) => p.key === 'world')!.overrides!.width)
  const select = $('width') as HTMLSelectElement
  if (![...select.options].some((o) => o.value === width)) select.add(new Option(width + ' px', width))
  select.value = width
  $('approve').hidden = true
  $('difference').textContent = ''
  input('display').value = d.placements![0].use.ref!.pkg === 'fleet' ? 'ticks' : 'bar'
}
const propose = studio.reviewer((_, c) => c.scope === 'placement' && c.path[0] === 'placements')
function change(placements: Definition['placements'], review = false) {
  if (
    !placements ||
    placements.length !== 4 ||
    placements.some(
      (p, i) => p.key !== workspace.placements![i].key || p.target !== workspace.placements![i].target,
    )
  )
    throw Error('네 배치의 순서와 대상은 유지해야 합니다')
  $('approve').hidden = true
  $('difference').textContent = ''
  for (const p of placements) {
    const width = p.overrides?.width
    if (typeof width !== 'number' || !Number.isInteger(width) || width < 80 || width > 640)
      throw Error(p.key + ' · 너비는 80~640 사이의 정수여야 합니다.')
  }
  const before = current().placements!
  if (same(placements, before)) {
    notify('변경 사항이 없습니다')
    return
  }
  const request = ok(
    propose({
      commandId: id(),
      document: current().id,
      baseRevision: studio.read().revision,
      scope: 'placement',
      path: ['placements'],
      before,
      after: placements,
    }),
  )
  if (review) {
    const diff = ok(request.read('diff'))
    $('difference').textContent =
      '기준 판본 ' +
      diff.baseRevision +
      ' · ' +
      placements
        .filter((p, i) => !same(p, before[i]))
        .map((p) => p.key)
        .join(', ') +
      ' 변경\n' +
      JSON.stringify(diff.after, null, 2)
    $('approve').hidden = false
    $('approve').onclick = () => {
      try {
        ok(ok(request.approve())())
        refresh()
        notify('검토한 변경 적용됨')
      } catch (e) {
        notify(e instanceof Error ? e.message : '변경 실패')
      }
    }
    return
  }
  const r = ok(ok(request.approve())())
  refresh()
  notify(r.failedViews.length ? '표시 복구 필요 · ' + r.failedViews.join(', ') : '변경 적용됨')
}
function bind(key: string, fn: () => void, event = 'click') {
  $(key).addEventListener(event, () => {
    try {
      fn()
    } catch (e) {
      notify(e instanceof Error ? e.message : '변경 실패')
    }
  })
}
bind(
  'width',
  () =>
    change(
      current().placements!.map((p) =>
        p.key === 'world' ? { ...p, overrides: { width: Number(input('width').value) } } : p,
      ),
    ),
  'change',
)
bind(
  'display',
  () =>
    change(
      current().placements!.map((p) => ({
        ...p,
        use: {
          ...p.use,
          ref:
            input('display').value === 'ticks'
              ? ui.ref('fleet', 'segmentedStatus', 1)
              : ui.ref('everlight', 'durability', 1),
        },
      })),
    ),
  'change',
)
bind('undo', () => {
  ok(studio.undo(id()))
  refresh()
  notify('실행 취소')
})
bind('redo', () => {
  ok(studio.redo(id()))
  refresh()
  notify('다시 실행')
})
input('source').addEventListener('input', () => {
  $('approve').hidden = true
  $('approve').onclick = null
  $('difference').textContent = ''
})
bind('apply', () => {
  const d = ok(ui.read(input('source').value, 'json'))
  if (!same({ ...d, placements: current().placements }, current()))
    throw Error('배치만 편집할 수 있습니다')
  change(d.placements, true)
})
bind(
  'theme',
  () => {
    document.body.classList.toggle('night', theme() === night)
    views.forEach((v) => v.update())
  },
  'change',
)
function update() {
  preview.a.current = Number(input('amount').value)
  $('number').textContent = preview.a.current + '%'
  views.forEach((v) => {
    if (v.key !== 'right') v.update()
  })
  inspect(selected)
}
bind('amount', update, 'input')
bind('damage', () => {
  input('amount').value = '40'
  update()
})
const lock = (d: Definition) => ({
  catalog: { ...catalog, project: [d] },
  releases: { ...releases, project: '1' },
})
const bundle = () => JSON.stringify(ok(ui.pack([ui.ref('project', 'workspace', 1)], lock(current()))))
bind('save', () => {
  localStorage.setItem('fleet.v1', bundle())
  notify('이 브라우저에 저장됨')
})
function loadBundle(text: string | null) {
  if (!text) throw Error('저장한 작업 공간이 없습니다')
  const saved: Bundle = JSON.parse(text)
  const d = ok(ui.normalize(saved.catalog.project[0]))
  if (!same({ ...d, placements: current().placements }, current())) throw Error('작업 공간이 다릅니다')
  change(ok(restore(saved, lock(d))).catalog.project[0].placements)
  notify('저장한 배치 복원됨')
}
bind('restore', () => loadBundle(localStorage.getItem('fleet.v1')))
input('import').addEventListener('change', async () => {
  const file = input('import').files?.[0]
  if (!file) return
  try {
    loadBundle(await file.text())
  } catch (e) {
    notify(e instanceof Error ? e.message : '읽기 실패')
  }
  input('import').value = ''
})
bind('export', () => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([bundle()], { type: 'application/json' }))
  a.download = 'fleet.ui.bundle.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
})
const records = [
  75,
  40,
  ...Array.from({ length: 98 }, (_, i) => Math.round(54 + 19 * Math.sin(i / 7) + 7 * Math.cos(i / 4))),
]
function compare(args: Fields) {
  const a = Number(args.start),
    b = Number(args.end)
  const ctx = ($('chart') as HTMLCanvasElement).getContext('2d')!
  ctx.clearRect(0, 0, 456, 156)
  ctx.fillStyle = '#efe9e2'
  ctx.fillRect(a * 4.6, 0, (b - a) * 4.6, 156)
  ctx.beginPath()
  records.forEach((v, i) => ctx.lineTo(i * 4.6, 150 - v * 1.7))
  ctx.strokeStyle = '#9e5021'
  ctx.lineWidth = 3
  ctx.stroke()
  $('delta').textContent = records[a] + ' → ' + records[b] + '   /   Δ ' + (records[b] - records[a])
}
const initial = { record: 'lap', revision: 1, start: 0, end: 1 }
const editor = ok(
  ok(
    ok(ui.compile(replay, relay)).prepare({ inputs: initial, emit: (_, args) => compare(args) }),
  ).commit(),
)
const area = $('interval')
const interval = mountDOM(area, {
  onEvent: (action, event) => {
    ok(forwardInput(editor, action, event))
  },
})
const redraw = () => {
  const width = area.clientWidth
  if (width > 0) interval.update(layoutFrame(editor.read(), width, 218))
}
editor.subscribe(redraw)
new ResizeObserver(redraw).observe(area)
redraw()
compare(initial)
refresh()
update()

installCatalogue()
