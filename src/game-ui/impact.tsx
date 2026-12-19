import type { Runtime } from '../engine/runtime'
import type { EngineIssue } from '../engine/result'
import { parseWorld } from '../engine/world'
import { impact, health, heat, shield } from '../plugins/impact'
import { overlay } from './canvas'
import { presentationHost } from './presentation'
import { gameRoot, Panel, Text, UIBoundary } from './react'
import { ImpactHud } from './impact-hud'

const titles = new Map([
  ['target.shielded', '방어막이 막았습니다'],
  ['target.depleted', '표적이 파괴되었습니다'],
  ['emitter.fault', '발사기 고장 · 냉각 필요'],
])
const initial = '표적 준비 · 방어막 켜짐'

export function attachUI(
  surface: HTMLCanvasElement,
  engine: Runtime,
  launch: URLSearchParams,
  onError: (error: EngineIssue) => void,
) {
  if (launch.has('replay')) throw Error('이 입력 기록은 날씨 UI에서 사용할 수 있습니다.')
  const link = impact.connect(engine)
  const view = overlay(surface, { command, onError })
  const root = gameRoot(view.ui, { onError })
  let devices = presentationHost(onError)
  let epoch = 0,
    lastTime = 0,
    message = initial,
    warning = false,
    committed = '',
    stop: undefined | (() => void)
  function resetDevices() {
    devices.dispose()
    devices = presentationHost(onError)
  }
  function command(id: string) {
    const outcome = id === 'restart' ? engine.restartSimulation() : link.act(id)
    warning = !outcome.ok
    if (!outcome.ok) {
      message = titles.get(outcome.error.code) ?? outcome.error.code
      if (!titles.has(outcome.error.code)) onError(outcome.error)
    } else if (id === 'restart') {
      resetDevices()
      message = initial
      lastTime = 0
    } else if (id === 'shield') {
      message = engine.read(shield) ? '방어막 켜짐' : '방어막 해제'
    } else if (id === 'cool') {
      message = '냉각 완료'
    } else {
      message = engine.read(health) === 0 ? '표적 파괴 · 훈련 완료' : '명중 · 체력 25 감소'
    }
    engine.draw()
  }
  const unsubscribe = engine.subscribeFrame(({ frame, generation }) => {
    if (epoch !== generation) {
      stop?.()
      resetDevices()
      stop = engine.subscribeOutput((output) => devices.present(impact.present([output])))
      epoch = generation
      lastTime = 0
      view.ui.clear()
      committed = ''
      message = initial
      warning = false
    } else if (frame.t < lastTime) {
      resetDevices()
      message = '기록 재생'
      warning = false
    }
    lastTime = frame.t
    const hp = engine.read(health),
      temperature = engine.read(heat),
      shielded = engine.read(shield)
    const signature = [message, warning, shielded].join('/')
    if (signature !== committed) {
      committed = signature
      root.render(
        <UIBoundary
          key={epoch}
          fallback={
            <Panel id="error">
              <Text value="훈련 표시 실패" />
            </Panel>
          }
        >
          <ImpactHud message={message} warning={warning} shielded={!!shielded} />
        </UIBoundary>,
      )
    }
    view.ui.present(frame, {
      'Beacon.health': hp,
      'Beacon.heat': temperature,
      'Beacon.shield': shielded,
    })
  }, onError)
  return {
    poll: view.poll,
    prepare(source: string) {
      const world = parseWorld(source)
      if (world.simulation?.enabled === false) throw Error('훈련을 시작하려면 시뮬레이션을 켜세요.')
      return JSON.stringify(impact.attach(world))
    },
    dispose() {
      stop?.()
      unsubscribe()
      devices.dispose()
      root.dispose()
      view.dispose()
    },
  }
}
