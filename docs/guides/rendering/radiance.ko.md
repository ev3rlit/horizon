# Virtualized Radiance로 두 창의 밝기와 거울 반사 비교하기

같은 크기의 창 두 개 중 하나만 켭니다. 멀리서 두 창을 함께 보는 센서와 한쪽 창만 비추는 거울은 같은 발광장을 서로 다르게 읽습니다. [관측 선언](../../../examples/rendering/radiance-band/scene.ts)과 [조작부](../../../examples/rendering/radiance-band/viewer.ts)를 에디터와 독립 실행에서 함께 씁니다.

## 장치에서 관측하기
<!-- everlight {"key":"observe","keywords":["virtualized radiance","directional light field","band","WebGPU","WebGL 2"],"exampleRefs":["rendering/radiance-band"],"apiRefs":["@everlight/rendering/radiance#compileFieldScene","@everlight/rendering/radiance#bandPass"]} -->

루트에서 `npm run demo:graphics`를 실행해 [독립 화면](http://127.0.0.1:5198/rendering/radiance-band/)을 엽니다. 에디터는 `npm run dev --prefix packages/editor`로 실행해 [같은 예제](http://127.0.0.1:5743/?sample=radiance-band)를 선택합니다. WebGL 2를 쓰려면 주소의 쿼리에 `api=webgl2`를 추가합니다.

| 조작 | 왼쪽 창 | 오른쪽 창 | 먼 시점 | 벽 | 거울 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 원복 | 10 | 0 | 5 | 3.7614 | 10 |
| 점등 위치 교체 | 0 | 10 | 5 | 3.7614 | 0 |
| 원복 후 왼쪽 가림막 | 0 | 0 | 0 | 0 | 0 |
| 정전 | 0 | 0 | 0 | 0 | 0 |

벽은 복사조도 W/m², 나머지는 500~600 nm 대역 복사휘도 W/(m²·sr)입니다. 각 창 막대는 현재 보이는 방향의 값입니다. 가림막을 치면 발광 원본은 켜져 있어도 이 방향이 어두워집니다. [결과와 측정 범위](../../features/virtualized-radiance/device-03.ko.md)를 참고합니다.

## 선언과 관측 바꾸기
<!-- everlight {"key":"plan","keywords":["irradiance","adaptive sampling","error budget","field transport"],"apiRefs":["@everlight/rendering/radiance#fieldTransport","@everlight/rendering/radiance#bandExecution","@everlight/rendering/radiance#fieldStream"]} -->

[장면 파일](../../../examples/rendering/radiance-band/scene.ts)의 `observe`로 발광량과 차폐를 한 판에 고정합니다. 같은 폴더에서 다음처럼 거울과 벽을 비교할 수 있습니다.

```ts
import { bandExecution, fieldTransport } from '@everlight/rendering/radiance'
import { observe, queries } from './scene'

const frame = observe({ left: 10, right: 0, blocked: false }, 1)
try {
  const wall = frame.evaluate(queries[3])
  const mirror = fieldTransport(frame).evaluate(queries[4])
  const plan = bandExecution(frame, queries[4])
  const choice = plan.run({
    accuracy: { unit: 'W/(m^2*sr)', max: 0 },
    budget: { deviceBytes: 0 },
    routes: [{ method: 'group' }, { method: 'full' }],
  })
  console.log(wall.value, mirror.value, choice.status)
} finally {
  frame.release()
}
```

계산법의 후보를 정해도 관측의 단위와 방향은 유지됩니다. 이 거울은 두 창의 평균을 쓸 수 없어 개별 계산이 필요합니다. 사용할 수 있는 후보가 없으면 `unresolved`입니다. `frame.atLeast`는 집계 오차 범위에 문턱이 있으면 같은 판에서 개별 계산으로 다시 판정합니다. [두 전시장의 외부 공급자 교체 시험](../../../packages/rendering/tests/radiance/field-program.test.ts)에서 절차를 확인할 수 있습니다.

연속 편집은 `fieldStream`의 `advance`, `submit`, `publish` 순서로 진행합니다. 새 판을 열면 이전 판의 준비된 방향 응답과 재사용 표본이 만료됩니다. 비동기 장치 출력을 소비하기 직전에 제출한 판으로 `guard`를 호출합니다. [P0~P4 실행 기록](../../features/virtualized-radiance/progress-03.ko.md)에서 각 경로의 오차와 제한을 확인합니다.
