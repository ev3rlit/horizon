import type { Runtime } from '../../../packages/engine/src/runtime'
import type { EngineIssue } from '../../../packages/engine/src/result'
import { parseWorld } from '../../../packages/engine/src/world'
import { impact, health, shield } from '../../../works/impact'
import { overlay } from '../../../packages/game-ui/src/canvas'
import { impactVfx, space } from '../../../packages/engine/src/vfx'
import { contactLayer } from '../../../packages/game-ui/src/vfx'
import { presentationHost } from '../../../packages/game-ui/src/presentation'
import { gameRoot, Panel, Text, UIBoundary } from '../../../packages/game-ui/src/react'
import { ImpactHud, impactMessage } from '../../../works/impact-hud'

const initial = '표적 준비 · 방어막 켜짐'

export function attachUI(
  surface: HTMLCanvasElement,
  engine: Runtime,
  launch: URLSearchParams,
  onError: (error: EngineIssue) => void,
) {
  if (launch.has('replay')) throw Error('이 입력 기록은 날씨 UI에서 사용할 수 있습니다.')
  const link = impact.connect(engine)
  const view = overlay(surface, { game: impact.game, command, onError })
  const root = gameRoot(view.ui, { onError })
  const enabled = launch.get('vfx') !== 'off'
  const visuals = enabled
    ? contactLayer(
        surface,
        { space: space('Range', 'm'), verticalDegrees: 48, output: 'contact', effect: impactVfx() },
        onError,
      )
    : undefined
  let devices = presentationHost(onError, enabled)
  let epoch = 0,
    lastTime = 0,
    message = initial,
    warning = false,
    committed = '',
    stop: undefined | (() => void)
  function resetDevices() {
    devices.dispose()
    devices = presentationHost(onError, enabled)
  }
  function command(id: string) {
    const before = engine.recordingRevision
    const outcome = id === 'restart' ? engine.restartSimulation() : link.act(id)
    if (visuals && id !== 'restart' && engine.recordingRevision !== before) {
      const receipt = outcome.ok && typeof outcome.value !== 'number' ? outcome.value : undefined
      visuals.record(engine.clock.time, engine.world!.seed, receipt)
    }
    warning = !outcome.ok
    if (!outcome.ok) {
      const title = impactMessage(outcome.error.code)
      message = title ?? outcome.error.code
      if (title === undefined) onError(outcome.error)
    } else if (id === 'restart') {
      visuals?.reset()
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
      visuals?.reset()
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
    const shielded = engine.read(shield)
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
    const shown = view.ui.tryPresent(frame, engine)
    if (!shown.ok) onError(shown.error)
    visuals?.present(frame.t)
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
      visuals?.dispose()
      root.dispose()
      view.dispose()
    },
  }
}
