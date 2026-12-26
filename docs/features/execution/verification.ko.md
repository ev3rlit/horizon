# 현재 주기 계산과 화면 갱신 재현

[구현 제안](proposal.ko.md) · [공동 인수 조건](development.ko.md) · [렌더링의 기존 네 실험](../rendering/v2/verification.ko.md)

기준은 `650648b0`이다. 아래 실험은 현재 게임 규칙과 렌더 그래프를 따로 실행한다. 제안한 Execution 연결부와 실제 GPU 실행은 검증 대상에 들어 있지 않다.

## 1. 기존 회귀 검사

저장소 루트에서 아래 여섯 파일을 실행해 **51개 통과, 실패·건너뜀 0개**를 확인했다. 렌더링 v2의 기존 검사와 일부 중복된다.

```sh
node --import tsx --test \
  tests/composition-frequency.test.ts \
  tests/multi-world-clock.test.ts \
  tests/multi-world-scheduler.test.ts \
  tests/composition-semantics.test.ts \
  tests/operation-execution.test.ts \
  packages/rendering/tests/schedule.test.ts
```

## 2. 같은 8 Hz가 다르게 동작하는 이유

게임은 첫 100 ms 동안 120·60·10·8 Hz 규칙을 각각 12·6·1·0회 실행한다. 8 Hz 규칙은 125 ms에 1회가 된다. 반면 화면은 시각 0에 읽을 하늘이 필요하다. 대기 기능의 기본값과 같은 8 Hz·4분할·보간을 작은 이미지 그래프에 적용하고 프레임당 예산을 1로 설정했다. `webgpu`는 테스트용 장치 역량 데이터다.

| 프레임 | 시간(ms) | 선택한 주기 번호 | 진행한 부분 수 | 읽을 수 있는 마지막 완성 프레임 |
| --- | ---: | ---: | ---: | ---: |
| 1 | 0 | 0 | 0 | 1 |
| 2 | 125 | 1 | 1 | 1 |
| 3 | 140 | 1 | 2 | 1 |
| 4 | 160 | 1 | 3 | 1 |
| 5 | 175 | 1 | 0 | 5 |
| 6 | 500 | 4 | 1 | 5 |

진행 수 0은 진행 중인 부분이 없다는 뜻이다. 첫 프레임에는 예산을 넘어 전체를 준비했고, 5번째 프레임에 두 번째 결과가 완성됐다. 500 ms에는 누락한 2·3번 구간을 재생하지 않고 4번부터 시작했다. 아래 검사의 실행 결과는 `PASS`다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { compileGame, component, entity, frequency, game, increment, ref, when }
  from './packages/engine/src/composition/index.ts'
import { compilePlan, createSchedule, cycle, extent, scheduleFrame, update }
  from './packages/rendering/src/index.ts'
import { color, documentOf, image, read, show, webgpu, write }
  from './packages/rendering/tests/graph-fixtures.ts'

for (const [hz, expected] of [[120, 12], [60, 6], [10, 1], [8, 0]]) {
  const run = compileGame(game(entity('Clock', component('hits', 0),
    when(frequency(hz), increment('hits', 1))))).create()
  for (const [t, count] of [[0.1, expected], [0.125, Math.floor(hz / 8)], [1, hz]]) {
    run.advanceTo(t)
    assert.equal(run.read(ref('Clock', 'hits')), count)
  }
}
const graph = documentOf(
  color('sky', { size: extent.fixed(64, 64) }), color('out'),
  cycle('sky.update', { update: update.frequency(8), parts: 4, interpolate: true }),
  image('sky.make', { cycle: 'sky.update', writes: [write('sky')] }),
  image('use', { reads: [read('sky', { blend: true })], writes: [write('out')] }),
  show('out'))
let state = createSchedule(compilePlan(graph, webgpu))
let last = 0
const trace = [0, 0.125, 0.14, 0.16, 0.175, 0.5].map((time, i) => {
  state = scheduleFrame(state, { sizes: { render: [320, 200], output: [640, 400] },
    time, delta: time - last, frame: i + 1, budget: 1 }).state
  last = time
  const s = state.cycles['sky.update']
  return [s.tick, s.part, s.completed.frame]
})
assert.deepEqual(trace, [
  [0, 0, 1], [1, 1, 1], [1, 2, 1], [1, 3, 1], [1, 0, 5], [4, 1, 5],
])
console.log('PASS')
JS
```

이 표는 스케줄러가 계산한 상태다. 제출 실패, 실제 픽셀, 장치 실행 시간은 [렌더링의 별도 검증](../rendering/v2/development.ko.md)에서 다룬다.
