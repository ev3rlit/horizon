import { parse } from 'yaml'
import {
  compileWorlds,
  manageWorlds,
  evaluateWorlds,
  diffWorlds,
  readWorldSnapshot,
  type WorldCommand,
  type WorldSnapshot,
  type WorldHandle,
} from 'everlight-engine/worlds'
import { webWorldPool } from 'everlight-engine/worlds/web'
import { assetHost } from './render.js'
import { connectHost } from './bridge.js'
import { el, mountViews, options, helms, setText, showTime, timecode } from './presentation.js'

const button = (name: string) => el<HTMLButtonElement>(name)
const dialog = (name: string) => el<HTMLDialogElement>(name)
const field = el('field')
let dismiss: number | undefined
function notice(text: string) {
  setText('notice', text)
  window.clearTimeout(dismiss)
  dismiss = window.setTimeout(() => setText('notice', ''), 3300)
}
async function main() {
  const source = await fetch(new URL('./project.yaml', import.meta.url))
  const plan = compileWorlds(parse(await source.text()))
  const resources = assetHost()
  const live = plan.create(resources.host)
  const manager = manageWorlds(live)
  const pool = webWorldPool(2, new URL('./world-worker.js', import.meta.url))
  const names = { battle: 'game', preview: 'preview', menu: 'ui' } as const
  const members = () => live.list()
  // A reused name alone never grants access to the sample's views or output handlers.
  function resolve(definition: string) {
    const handle = members().find((h) => h.id === names[definition as keyof typeof names])
    if (!handle) return
    const state = live.inspect(handle)
    return state.definition === definition && state.mode === 'live' ? handle : undefined
  }
  const game = () => resolve('battle')
  const preview = () => resolve('preview')
  const ui = () => resolve('menu')
  function routes() {
    for (const route of plan.ir.routes) {
      const from = resolve(route.from),
        to = resolve(route.to)
      if (
        from &&
        to &&
        !live
          .connections()
          .some((edge) => edge.route === route.id && edge.from === from && edge.to === to)
      )
        live.connect(route.id, from, to)
    }
  }
  let latest = '',
    ending = false,
    frameId = 0,
    previous = 0
  let checkpoint: WorldSnapshot | undefined
  let held: WorldHandle | undefined
  let evidence: unknown
  let observed: WorldHandle | undefined
  let observers = () => {}
  function observe() {
    const h = game()
    if (h === observed) return
    observers()
    observed = h
    if (!h) return
    observers = live.subscribe(h, ({ output }) => {
      if (output.name === 'equipped' || output.name === 'denied') {
        latest =
          output.name === 'denied'
            ? '장착 거절 · 소유권을 잃었습니다.'
            : helms[output.value] + ' 장착 완료'
        notice(latest)
      }
      if (output.name === 'victory') notice('승리 · 다음 기사가 도착합니다.')
    })
  }
  for (const [definition, name] of Object.entries(names)) live.instantiate(definition, name, 71)
  routes()
  observe()
  for (const h of members()) live.start(h)
  const views = mountViews(live, resources, notice, resolve)

  function changed(op: string) {
    if (!['create', 'restore', 'reset', 'fork', 'dispose'].includes(op)) return
    const old = observed
    observe()
    if (op === 'restore' || op === 'reset' || op === 'create') {
      routes()
      const h = game()
      if (h && old !== observed && live.inspect(h).mode === 'live' && live.inspect(h).pending === 0) {
        const equipped = live.inspect(h).values['Knight.helm']
        for (const target of [preview(), ui()])
          if (target && ['running', 'paused'].includes(live.inspect(target).status))
            live.post(target, 'sync', equipped)
      }
    }
    views.refresh()
  }
  function dispatch(command: WorldCommand) {
    const result = manager.dispatch(command, 'game')
    if (!result.ok) {
      notice(result.error.code)
      return
    }
    changed(command.op)
    return result.value
  }
  function post(target: WorldHandle | undefined, event: string, value = 1) {
    if (target) dispatch({ op: 'post', event, target, value })
  }
  function toggle() {
    const h = game()
    if (h) dispatch({ op: live.inspect(h).status === 'paused' ? 'resume' : 'pause', target: h })
  }
  button('pause-game').onclick = toggle
  button('attack').onclick = () => post(game(), 'attack')
  button('defend').onclick = () => post(game(), 'defend')
  options.forEach(
    (item, i) =>
      (item.onclick = () => {
        latest = ''
        post(ui(), 'choose', i + 1)
      }),
  )
  button('cancel').onclick = () => {
    latest = ''
    post(ui(), 'cancel')
  }
  button('confirm').onclick = () => {
    latest = ''
    post(preview(), 'confirm')
  }
  button('sell').onclick = () => {
    const h = preview()
    if (!h) return
    post(game(), 'sell', live.inspect(h).values['Knight.helm'])
    notice('소유권 포기 예약 · 재개하면 판정합니다.')
    button('sell').disabled = true
  }
  button('save-game').onclick = () => {
    const h = game()
    if (!h) return
    const result = dispatch({ op: 'snapshot', target: h, slot: 'turn' })
    if (!result) return
    checkpoint = readWorldSnapshot(result)
    notice(timecode(checkpoint.simulation.tick / 1e6) + ' 저장 완료')
  }
  button('restore-game').onclick = () => {
    const h = game()
    if (!checkpoint || !h) return
    if (dispatch({ op: 'restore', id: h.id, replace: h, source: checkpoint })) {
      latest = ''
      notice(timecode(checkpoint.simulation.tick / 1e6) + ' 전투 복원 완료')
    }
  }

  const modal = dialog('prediction')
  const metrics = dialog('metrics')
  for (const item of [modal, metrics]) item.querySelector('button')!.onclick = () => item.close()
  button('dismiss').onclick = () => modal.close()
  modal.onclose = () => {
    if (held && held === game() && live.inspect(held).status === 'paused')
      dispatch({ op: 'resume', target: held })
    held = undefined
  }
  let evaluation = 0
  button('forecast').onclick = async () => {
    const h = game()
    if (!checkpoint || !h || modal.open) return
    if (live.inspect(h).status === 'running') {
      dispatch({ op: 'pause', target: h })
      held = h
    }
    const before = live.snapshot(h),
      epoch = ++evaluation
    el('outcomes').replaceChildren()
    setText('source-time', '저장 시점 ' + timecode(checkpoint.simulation.tick / 1e6) + ' · 각 60단계')
    setText('prediction-state', '두 행동의 결과를 계산하고 있습니다.')
    modal.showModal()
    try {
      const report = await evaluateWorlds(
        plan,
        checkpoint,
        ['attack', 'defend'].map((id) => ({
          id,
          replay: { steps: 60, inputs: [{ step: 0, event: id }] },
        })),
        { pool },
      )
      if (ending || epoch !== evaluation || game() !== h || !modal.open) return
      const same = !diffWorlds(before, live.snapshot(h)).changes.length
      for (const [i, row] of report.results.entries()) {
        const summary = document.createElement('div')
        const label = document.createElement('strong'),
          hp = document.createElement('span'),
          source = document.createElement('small')
        label.textContent = i ? '방어' : '공격'
        hp.textContent =
          '내 체력 ' +
          row.inspection.values['Knight.hp'] +
          '  ·  상대 ' +
          row.inspection.values['Knight.foe']
        source.textContent =
          'Worker ' + report.runs[i].thread + '  /  ' + row.snapshot.clock.steps + ' ticks'
        summary.append(label, hp, source)
        el('outcomes').append(summary)
      }
      evidence = {
        originalUnchanged: same,
        runs: report.runs,
        elapsedMs: report.elapsedMs,
        requests: report.results.map((r) => r.requests),
      }
      setText(
        'prediction-state',
        same ? '원본의 시계와 전투 상태가 유지됐습니다.' : '비교 중 원본 상태가 변경됐습니다.',
      )
    } catch (error) {
      setText('prediction-state', '분기 평가 실패 · ' + String(error))
    }
  }
  function report() {
    return {
      simulation: manager.frame().worlds.map((w) => ({
        id: w.handle.id,
        time: w.time,
        steps: w.steps,
        status: w.status,
        profile: w.profile,
        values: w.values,
      })),
      stats: live.stats(),
      ...views.summary(),
      evaluation: evidence ?? null,
    }
  }
  button('diagnose').onclick = () => {
    el('report').textContent = JSON.stringify(report(), null, 2)
    metrics.showModal()
  }
  function shutdown() {
    if (ending) return
    ending = true
    cancelAnimationFrame(frameId)
    for (const handle of members()) {
      if (['paused', 'running'].includes(live.inspect(handle).status)) live.stop(handle)
    }
    views.dispose()
    live.close()
    bridge?.close()
    void pool.close()
    document.body.dataset.final = JSON.stringify({ stats: live.stats(), ...views.summary() })
  }
  button('finish').onclick = () => {
    shutdown()
    el('expedition').hidden = true
    el('gpu').hidden = true
    const restart = document.createElement('button')
    restart.className = 'primary'
    restart.textContent = '다시 시작'
    restart.onclick = () => location.reload()
    const panel = el('loading')
    panel.replaceChildren('전투를 종료하고 모든 월드를 해제했습니다.', restart)
    panel.hidden = false
  }
  addEventListener('keydown', (event) => {
    if (
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      ending ||
      modal.open ||
      metrics.open
    )
      return
    if (event.code === 'Space' && !document.activeElement?.matches('button:focus-visible')) {
      event.preventDefault()
      toggle()
    }
    if (event.code === 'KeyA') button('attack').click()
    if (event.code === 'KeyD') button('defend').click()
    if (event.code === 'Escape') button(el('equipment').hidden ? 'reopen' : 'hide-preview').click()
    if (['1', '2', '3'].includes(event.key)) options[Number(event.key) - 1].click()
  })
  function present() {
    const h = game(),
      p = preview(),
      menu = ui()
    const battle = h && live.inspect(h),
      mirror = p && live.inspect(p),
      rack = menu && live.inspect(menu)
    const paused = battle?.status === 'paused',
      active = battle?.status === 'running'
    const state = battle?.status ?? 'disposed'
    if (field.dataset.state !== state) {
      field.dataset.state = state
      const label = el('battle-status')
      label.replaceChildren(
        document.createElement('i'),
        paused ? '전투 정지' : active ? '전투 중' : '전투 종료',
      )
      setText('pause-label', paused ? '전투 재개' : '전투 정지')
      document.getElementById('pause-icon')!.setAttribute('href', paused ? '#play' : '#pause')
    }
    button('pause-game').disabled = !paused && !active
    button('attack').disabled = button('defend').disabled = !active
    button('save-game').disabled = !active && !paused
    button('restore-game').disabled = !checkpoint || !h
    button('forecast').disabled = !checkpoint || (!active && !paused)
    if (h && battle) {
      const locale = live.inspectContext('language', h).value
      setText('title', locale === 'en' ? 'Dawn Citadel' : locale === 'ja' ? '暁の砦' : '여명의 성채')
      showTime('battle-time', battle.time)
      for (const key of ['hp', 'foe']) {
        const value = Math.max(0, battle.values['Knight.' + key])
        setText(key, String(value) + ' / 100')
        const bar = el<HTMLMeterElement>(key + '-gauge')
        if (bar.value !== value) bar.value = value
      }
      setText('round', String(battle.values['Knight.round']) + '라운드')
      setText('wearing', '착용 중 · ' + helms[battle.values['Knight.helm']])
    }
    field.dataset.equipped = String(battle?.values['Knight.equipped'] ?? 0)
    field.dataset.rejected = String(battle?.values['Knight.rejected'] ?? 0)
    field.dataset.helm = String(battle?.values['Knight.helm'] ?? 0)
    if (!mirror || !p) return
    showTime('preview-time', mirror.time)
    const locale = live.inspectContext('language', p).value
    setText('preview-locale', locale === 'ja' ? '試着' : locale === 'en' ? 'Preview' : '미리보기')
    const waiting = mirror.values['Knight.waiting'] === 1
    const pending = waiting && paused
    const canEdit =
      rack?.status === 'running' && mirror.status === 'running' && !waiting && (active || paused)
    const selected = mirror.values['Knight.helm']
    const dirty = selected !== mirror.values['Knight.confirmed']
    for (const option of options) option.disabled = !canEdit
    button('cancel').disabled = !canEdit || !dirty
    button('confirm').disabled = !canEdit || !dirty || selected !== rack?.values['Rack.helm']
    button('sell').hidden = !pending
    if (!waiting) button('sell').disabled = false
    const message = waiting
      ? paused
        ? '재개 시 장착을 판정합니다.'
        : '장착 판정 중…'
      : latest || (dirty ? helms[selected] + ' 미리보기' : '착용할 투구를 선택하세요.')
    setText('message', message)
    el('portrait').dataset.helm = String(selected)
  }
  function tick(now: number, draw: boolean) {
    if (ending) return
    if (previous && now > previous) live.advance(Math.min(0.25, (now - previous) / 1000))
    previous = Math.max(previous, now)
    if (draw) {
      views.draw()
      present()
    }
    bridge?.publish(now)
  }
  const bridge = connectHost(
    manager,
    changed,
    () => tick(performance.now(), false),
    () => notice('로컬 연결 종료 · 이 탭에서 계속 진행합니다.'),
  )
  el('editor-link').hidden = !bridge
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) shutdown()
  })
  function frame(now: number) {
    if (ending) return
    tick(now, true)
    if (views.ready()) el('loading').hidden = true
    frameId = requestAnimationFrame(frame)
  }
  frameId = requestAnimationFrame(frame)
}
main().catch((error) => {
  el('loading').textContent = String(error)
  console.error(error)
})
