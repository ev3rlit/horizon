import type { Runtime } from '../../../packages/engine/src/runtime'
import type { EngineIssue } from '../../../packages/engine/src/result'
import { overlay } from '../../../packages/game-ui/src/canvas'
import { gameRoot, Panel, Text, UIBoundary } from '../../../packages/game-ui/src/react'
import { WeatherHud } from '../../../works/weather-hud'
import sunbreak from '../../../works/sunbreak.replay.json' with { type: 'json' }

export function attachUI(
  surface: HTMLCanvasElement,
  engine: Runtime,
  launch: URLSearchParams,
  onError: (issue: EngineIssue) => void,
) {
  if (launch.get('ui') !== 'weather') throw Error('알 수 없는 게임 UI입니다.')
  const replay = launch.get('replay')
  if (replay && replay !== 'sunbreak') throw Error('등록되지 않은 입력 기록입니다.')
  const view = overlay(surface, { onError })
  const root = gameRoot(view.ui, { onError })
  let epoch = 0
  const unsubscribe = engine.subscribeFrame(({ frame, generation }) => {
    if (epoch !== generation) {
      epoch = generation
      view.ui.clear()
      root.render(
        <UIBoundary
          key={epoch}
          fallback={
            <Panel id="failure">
              <Text value="날씨 표시 실패" />
            </Panel>
          }
        >
          <WeatherHud />
        </UIBoundary>,
      )
    }
    view.ui.present(frame)
  }, onError)
  return {
    poll: view.poll,
    prepare(source: string, startup: boolean) {
      if (!startup || !replay) return source
      const document = JSON.parse(source)
      if (!document.simulation) throw Error('입력 기록을 적용할 실행 선언이 없습니다.')
      document.simulation.inputs = sunbreak
      return JSON.stringify(document)
    },
    dispose() {
      unsubscribe()
      root.dispose()
      view.dispose()
    },
  }
}
