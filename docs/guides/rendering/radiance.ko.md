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

## 방향별 수광면과 복구
<!-- everlight {"key":"screen","keywords":["radiance","directional","receiver","loss","recovery"],"apiRefs":["@everlight/rendering/radiance#planeScreenPass","@everlight/rendering/radiance#openFieldView","@everlight/rendering/radiance#opticalScreenPass"]} -->

[합성 입력](../../../packages/rendering/tests/gpu/radiance-screen.entry.ts)의 `lab()`은 대역과 시각이 고정된 Field 관측, 원천 타일, GI 수신면을 만듭니다. `planeScreenPass(source, tiles, screen)`의 `document`를 렌더 선언에 넣고 `host`를 렌더러 모듈에 추가합니다. `screen.band`가 관측 대역과 일치해야 합니다. 평행한 1 m² 패널만 다룹니다. 거울에 서로 다른 값이 비칠 수 있는 비균일 타일은 더 작게 나눠야 합니다.

```ts
const exposure = pass.expose({
  revision: 1, shift: 0, shutter: 0, shutterDepth: 0.4,
  gain: 1, gi: true, reverse: false,
})
view.render({ time: 0, delta: 1 / 60 })
const pixels = await view.capture(pass.output)
pass.guard(exposure)
```

`shift`와 `shutter`는 가로 위치, `shutterDepth`는 수광면에서 차폐판까지의 거리입니다. 모두 m 단위입니다. `reverse`는 좌우 점등 위치를 바꿉니다. 같은 판의 정지 관측은 다시 그리기만 합니다. 입력을 바꿀 때는 더 큰 `revision`을 전달합니다. 선형 출력 네 성분은 순서대로 직접 확산광, 간접 확산광, 정반사, 합계입니다. 네 값 모두 같은 대역의 W/(m²·sr)입니다. 합계는 알파가 아닙니다.

장치 교체를 지원하는 [두 창 예제](../../../examples/rendering/radiance-band/scene.ts)는 `openFieldView`에 새 장치를 여는 함수와 뷰 설정, 패스를 넘깁니다. `capture`가 돌려준 결과를 나중에 게시할 때도 `guard()`를 먼저 호출합니다. 원본 관측과 권한은 호출자가 해제하며 뷰와 렌더러, 장치의 정리는 세션의 `dispose()`가 담당합니다.

관측자와 수광면 사이에 균일한 매질이 있으면 `opticalScreenPass(frame, tiles, screen, layers)`에 가까운 순서로 구간을 지정합니다. 각 구간의 `source`는 같은 판의 독립된 소광 필드(m⁻¹), `distance`는 m, `incident`는 외부에서 들어오는 대역 복사휘도입니다. 이때 `clear`는 원래 표면 출력이고 `output`에는 투과한 표면광, 단일 산란광, 무차원 투과율, 최종 합계가 들어갑니다. 소등 중 외부 산란광까지 끄려면 외부 입사광도 0으로 새로 선언합니다.


## 이동하는 원천의 편집 경로 고르기
<!-- everlight {"key":"edit","keywords":["bandHierarchy","patch","replace","radiance edit","moving emitters","부분 갱신"],"apiRefs":["@everlight/rendering/radiance#bandHierarchy","@everlight/rendering/radiance#tiledBandHierarchy","@everlight/rendering/radiance#EditCosts"]} -->

창과 이동 광원을 같은 대역에 놓으면 한 프레임에 바뀌는 수가 달라집니다. `bandHierarchy`의 `planEdit`에 이번에 변경할 고유 원천 수와 같은 작업에서 측정한 비용을 줍니다. 새 판 전체를 한 번에 쓸지, 변경된 행만 계산할지 정한 다음에 필요한 자료만 만듭니다.

```ts
import type { BandElement, BandHierarchy, EditCosts } from '@everlight/rendering/radiance'

function publish(
  lights: BandHierarchy,
  changedIds: readonly number[],
  next: (id: number) => BandElement,
  measured?: EditCosts,
) {
  const { method, baseRevision } = lights.planEdit(changedIds.length, measured)
  if (method === 'replace') return lights.replace(next, baseRevision)
  const edits = changedIds.map((index) => ({ ...next(index), index }))
  return lights.update(edits, baseRevision)
}
```

- 같은 판을 읽는 순수 함수 `next`를 두 경로에서 공유합니다. `changedIds`에는 실제로 변한 원천의 ID를 한 번씩만 넣습니다. 전체를 재구성할 수 없다면 측정값을 생략하고 부분 편집을 씁니다. 임시 저장소 한도는 비용 자료를 제공할 때에만 검사합니다.
- `profile`은 장치, 실행본, 원천 배치, 편집과 관측 조건을 함께 식별합니다. 고정 경로의 자료 작성부터 상주 갱신과 첫 관측까지 잰 값을 `sample.patchMs`, `sample.replaceMs`로 줍니다. `sample.profile`, 전체 수, 변경 수가 다르거나 시간이 같으면 부분 갱신을 유지합니다. 별도의 프로필 보정 시간도 [측정 예](../../../packages/rendering/tools/radiance-04/motion.ts)처럼 기록합니다.
- `stageBytes`는 임시 숫자 저장소에 쓸 수 있는 바이트입니다. JS 객체와 원본 계층, GPU 메모리는 따로 확보합니다. 전체 교체가 빠르더라도 현재 계층 크기만큼 여유가 없으면 부분 갱신을 검토합니다. 부분 자료도 담을 수 없으면 거부합니다.
- `baseRevision`을 게시할 때 함께 넘깁니다. 그 사이 다른 판이 게시되면 최신 원본에서 변경을 다시 계산합니다. 성공한 뒤 기존 뷰의 `prepare`를 다시 호출합니다. 기하가 고정된 Field 페이지라면 `tiledBandHierarchy`의 `edit(change, measured)`가 실제 변경 수로 같은 정책을 적용합니다.
