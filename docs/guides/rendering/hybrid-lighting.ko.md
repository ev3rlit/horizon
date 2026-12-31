# 같은 카메라에서 직접광과 런타임 하이브리드 조명 비교하기

거대 구조물에서 다리 아래를 보며 **A · 직접광**과 **B · 하이브리드**를 번갈아 선택합니다. 두 출력은 카메라, 하늘의 입사광과 태양 그림자를 공유합니다. B는 화면에 보이는 표면 주변에서 빛과 거리를 조금씩 수집합니다. 이 예제는 B에 대기와 발광 표현도 합성합니다. 조명의 물리량은 화면 효과를 적용하기 전의 선형 버퍼에서 비교합니다. 캐시가 비어 있어도 하늘과 직접광으로 먼저 그리므로 별도 조명 파일이나 베이크 작업 없이 카메라를 움직일 수 있습니다.

## 장면을 열고 한 가지 값 바꾸기
<!-- everlight {"key":"scene","keywords":["hybrid rendering","precomputed lighting","runtime cache","WebGPU","WebGL 2","spatial scan"]} -->

저장소 루트에서 `node_modules/.bin/vite -c examples/rendering/spatial-scan/vite.config.ts`를 실행하고 [구조물](http://127.0.0.1:5191/?quality=path&renderer=hybrid&observation=tower-fhd&api=webgpu)이나 [검은 사막](http://127.0.0.1:5191/?quality=path&renderer=hybrid&observation=basin-fhd&api=webgl2)을 엽니다. 에디터의 주소에서는 같은 쿼리에 `sample=spatial-scan`을 추가합니다. `renderer=direct`로 A를, [`renderer=virtual`](http://127.0.0.1:5191/?quality=path&renderer=virtual&observation=tower-fhd&api=webgpu)로 **V · 가상화 GI**를 요청합니다. V는 첫 화면을 A로 표시하고 셰이더와 표시 페이지가 준비되는 동안에도 조작을 받습니다.

| `observation` | 활성 화면 크기 | 바꿔 볼 것 |
| --- | --- | --- |
| `tower-fhd`, `tower` | 1080×1920, 1280×1920 | **스캔 끄기**로 고리와 난간의 피복이 함께 변하는지 봅니다. |
| `basin-fhd`, `basin` | 1920×1080, 2582×1080 | **해 반전**으로 바위 뒤의 그림자가 바뀌는지 봅니다. |
| `detail` | 1400×1960 | **틈 끄기**로 부유체 자체의 발광과 주변 면의 밝기를 구별합니다. |

**7.68초**를 누른 뒤 편집하고 **원복**합니다. 화면을 클릭하면 해당 위치의 검사 결과를 볼 수 있습니다. [관측 시계](../../../examples/rendering/spatial-scan/hybrid-observations.ts)는 이동할 때 `i / 60`초를 씁니다. 7.68초는 두 프레임 사이에 있으므로 정지 비교에서는 슬라이더 대신 전용 버튼을 사용합니다. [실시간 경로 추적](tracing.ko.md)의 첫 적중 설정과 이 선택기는 독립적입니다.

픽셀을 클릭하면 진단용 조명 출력을 연결합니다. 같은 관측에서 선형 RGB의 발광, 직접광, 간접광, 전체와 가장 큰 가중치의 셀을 봅니다. A·B의 직접광은 전체에서 발광과 간접광을 뺀 잔차입니다. V는 직접광을 독립적으로 다시 계산합니다. 게시된 이웃이 없으면 행 번호는 `-1`, 신뢰도는 0입니다. 진단을 켜면 추가 버퍼와 읽기 비용이 생기므로 성능은 새 세션의 [측정 실행기](../../features/rendering/precomputed-lighting/progress.ko.md#replay)에서 따로 측정합니다.

## 역할 하나만 바꿔 비교하기
<!-- everlight {"key":"policy","keywords":["lighting.progressive","lighting.direct","SH","spherical harmonics","irradiance","visibility","probe","reflection","lighting.refresh"]} -->

```ts
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'

export const baseline = lighting.direct()
export const hybrid = lighting.progressive()

const field = render.compose(
  lighting.volume({ spacingM: 2, levels: 3 }),
  lighting.capture({ source: 'raster' }),
  lighting.visibility({ mode: 'moments' }),
  lighting.irradiance({ order: 2 }),
)
export const expanded = render.define(
  'lighting.progressive',
  baseline,
  field,
  lighting.reflection({ faces: 1 }),
  lighting.refresh({ targetMs: 2, maxAgeMs: 500 }),
)
export const distance = render.define(
  'study.distance', expanded,
  render.override(lighting.visibility({ mode: 'distance' })),
)
export const off = render.define(
  'study.off', distance, render.remove('lighting.visibility', 'feature'),
)
export const restored = render.define(
  'study.restored', off, lighting.visibility({ mode: 'moments' }),
)

const daylight = render.compose(lighting.horizon(), lighting.horizonExposure({ stops: 5.75 }))
export const atrium = render.define('study.atrium', hybrid, daylight)
export const manual = render.define(
  'study.manual', atrium, render.remove('lighting.horizonExposure', 'feature'),
)
```

`expanded`는 `hybrid`를 펼친 문서입니다. `distance`는 평균 거리로만 가림을 판정합니다. 가시성 공급자를 제거한 `off`에서는 국소 확산 조도의 신뢰도가 0이 되어 하늘 조도를 사용합니다. 다시 추가할 때는 `restored`처럼 같은 역할을 합성합니다. 이미 있는 슬롯의 공급자를 바꿀 때만 `render.override`가 필요합니다.

`lighting.horizon()`은 카메라에 보이는 방향을 위와 아래로 나눠, 막힌 하늘을 주변 표면에서 되돌아오는 빛으로 근사합니다. 화면 밖의 가림은 알 수 없고 이 추정값은 월드 셀의 수렴률에 포함되지 않습니다. `lighting.horizonExposure()`는 위쪽 하늘이 닫힐수록 표시 노출을 최대 지정 EV만큼 더합니다. `manual`은 간접광을 유지하면서 노출 보상만 제거한 예입니다. 두 역할을 모두 제거할 때는 노출이 읽는 `horizon.bands`의 공급자도 함께 제거합니다.

[공간 스캔의 화면 합성](../../../examples/rendering/spatial-scan/aerial.ts)은 예제의 `aerial({ weathering: 1, haze: 1, scattering: 1 })`로 교체할 수 있습니다. 원본 크기의 발광 버퍼로 고리와 틈 주변의 번짐을 분리합니다. 재질 무늬는 월드에, 먼 구름과 능선은 시선 방향에 고정됩니다. 이 합성은 `lighting.horizon()`이 있는 문서에서 사용합니다. 원래 합성으로 돌아가려면 `render.remove('resolve.aerial', 'feature')`와 `bilinearResolve()`를 함께 합성합니다.

## 가상화 GI의 순위와 복원 방식 바꾸기
<!-- everlight {"key":"virtualized","keywords":["lighting.virtualized","lighting.receivers","lighting.history","lighting.volume","lighting.irradiance","Virtualized Representation"]} -->

V는 카메라에 보이는 불투명 표면에서 원본 삼각형을 찾아 조명을 요청합니다. 포착한 위치가 어느 면에 속하는지 확인할 수 없으면 하늘과 직접광을 유지합니다. 조명 한 건은 여섯 방향의 캡처, 거리와 SH 투영, 선택한 반사 필터가 모두 끝난 다음 경계에서 게시됩니다.

```ts
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'

export const virtual = lighting.virtualized()
export const sum = render.define(
  'test.sum', virtual, render.override(lighting.refresh({ priority: 'sum' })),
)
export const current = render.define(
  'test.current', sum, render.remove('lighting.history', 'feature'),
)
export const again = render.define(
  'test.again', current, lighting.history(),
  render.override(lighting.refresh({ priority: 'uncovered' })),
)
```

`sum`은 지지하는 면적의 합을 봅니다. `uncovered`는 이미 선택한 셀이 채운 몫을 다시 세지 않고, 추가로 덮는 면적을 남은 예상 비용으로 나눕니다. `current`는 직전 뷰의 우선순위 힌트를 제거합니다. 광량과 가시성은 현재 픽셀의 위치와 방향에서 다시 확인합니다. [선언 시험](../../../packages/rendering/tests/virtualized-gi/p0.test.ts)에서 같은 편의 함수를 펼친 형태와 잘못된 단위의 거부를 확인할 수 있습니다.

## 재생 중 같은 세션 사용하기
<!-- everlight {"key":"session","keywords":["lighting.projector","FixedFrame","render history","lighting cache","lighting.project","native resolution"]} -->

한 번만 변환할 때는 `lighting.project(frame, policy)`를 사용합니다. 재생 중에는 `lighting.projector()`를 한 번 만들고 같은 세션에서 관측과 정책을 전달합니다. 다음 함수는 호스트가 제공한 장치로 렌더러를 엽니다. [공간 스캔의 실제 실행 경로](../../../examples/rendering/spatial-scan/hybrid-renderer.ts)처럼 장면의 재질과 시점별 광원 입력을 `bindings`에 전달할 수 있습니다.

```ts
import * as lighting from '@everlight/rendering/lighting'
import type { FixedFrame } from '@everlight/rendering/offline'
import * as host from '@everlight/rendering/host'
import * as integration from '@everlight/rendering/integration'
import type { Device } from '@everlight/rendering/device'

export async function compare(device: Device, first: FixedFrame, bindings: lighting.Bindings = {}) {
  const session = lighting.projector()
  const policies = {
    direct: lighting.direct(), hybrid: lighting.progressive(), virtual: lighting.virtualized(),
  }
  const group = integration.createDisplayGroup()
  let seq = 0
  const initial = session.project(first, policies.direct, bindings)
  const renderer = host.createRenderer({
    device, modules: session.modules, residency: session.controller.residency(device),
    recoverResidency: session.controller.residency,
  })
  let scene = initial.scene
  let time = first.time
  const view = await renderer.view({ id: 'survey', ...scene, scale: [1, 1] })
  session.controller.begin(renderer.device, ++seq)
  view.render({ time: first.time, delta: 0 })
  return {
    async draw(frame: FixedFrame, output: keyof typeof policies, delta: number, values = bindings) {
      const next = session.project(frame, policies[output], values)
      const { camera, size, document, world } = next.scene
      await view.update({
        camera, size,
        ...(scene.world === world ? {} : { world }),
        ...(scene.document === document ? {} : { document }),
      })
      scene = next.scene
      session.controller.begin(renderer.device, ++seq)
      const input = { time: frame.time, delta, cut: frame.time < time }
      const selection = output === 'virtual'
        ? session.controller.select(renderer.device, world, seq, [view])
        : undefined
      if (selection) group.render({ seq, views: [view], selection, ...input })
      else view.render(input)
      time = frame.time
      if (output !== 'direct') session.controller.observe(view.inspect())
      return { scene: next.stats, cache: output !== 'direct' ? session.controller.inspect() : null }
    },
    dispose() {
      group.dispose()
      renderer.dispose()
      session.dispose()
    },
  }
}
```

`begin`은 같은 표시 묶음에서 한 번 호출합니다. 두 카메라라면 `select`와 `group.render` 양쪽에 같은 뷰 배열을 전달합니다. `select`가 반환한 선택은 그 제출에만 사용합니다. `session.controller.inspect()?.virtual`의 `selection`은 표시 페이지의 승인, `completed`는 장치 완료, `published`는 상위 캐시의 게시 횟수입니다. 실제 기여는 `lighting.layers({ hybrid: true, virtual: true })`를 합성한 별도 실행에서 `lighting.readConfidence(view)`로 확인합니다. [실기 관측 명령](../../features/virtualized-gi/v1/evidence/03/run.ko.md)으로 같은 조건을 재현할 수 있습니다.

호스트는 `delta`를 초 단위로 넘깁니다. 같은 정책을 유지한 채 노출을 바꿀 때는 변위 메시를 다시 만들 필요가 없습니다. 오브젝트 형상이나 피복, 캡처 조명이 바뀌면 영향을 받는 셀의 이전 결과를 배제해야 합니다. `lighting.Bindings.immediate`에는 캡처나 가림에 관여하지 않는 신호만 넣습니다.

## 조작감과 측정값 구분하기
<!-- everlight {"key":"measurement","keywords":["lighting budget","frame timing","GPU","confidence","memory","lighting.allowance"]} -->

`targetMs: 2`는 조명 갱신을 시작할 때의 목표 예산입니다. 대기열이 가득 차면 갱신을 보류합니다. `maxAgeMs: 500`은 오래 기다린 수요를 보고할 기준입니다. 멈춰 있는 유효한 장면을 500 ms마다 새로 계산하지 않습니다.

주 화면과 갱신을 분리한 GPU 시간이 있으면 그 주 화면 비용으로 잔여 시간을 계산합니다. 전체 시간만 수집할 수 있는 장치에서는 60개가 모이기 전까지 직전 완료 지연을 사용합니다. 한 번의 완료로 작은 작업 하나만 허용하며 첫 완료 전에는 갱신하지 않습니다. `view.inspect().metrics`의 `lighting.timerSamples`, `lighting.singleStep`, `lighting.admitted`로 사용한 표본 수, 단일 작업 제한 여부와 실제 허용 여부를 구분합니다. 전체 시간의 상한과 완료 지연은 개별 패스의 GPU 비용을 의미하지 않습니다.

셀 수요가 있는데 `lighting.admitted`가 계속 0이면 `session.controller.inspect()?.budget`을 확인합니다. 이 값은 해당 화면의 작업을 결정할 때 사용한 표본을 보존합니다. `reason`이 `foreground`이면 주 화면이 14 ms를 모두 썼고, `estimate`이면 잔여 시간(`availableMs`)보다 다음 작업의 예상 비용(`jobMs`)이 큽니다. `unmeasured`는 완료 표본 대기, `queue`는 제출 대기열 포화를 뜻합니다. `ready`는 비용 조건을 통과했다는 뜻입니다. 갱신할 셀이 없으면 이때도 작업을 제출하지 않습니다.

화질을 기록할 때만 주소에 `&layers=1`을 붙입니다. 이 모드에서는 A에 `lighting.layers({ hybrid: false })`, B에 `lighting.layers({ hybrid: true })`를 합성합니다. `await lighting.readConfidence(view)`는 표면 마스크와 픽셀별 신뢰도를, `await lighting.readLayers(view)`는 선형 RGB 총량과 발광·직접광·간접광을 반환합니다. A와 B의 직접광은 총량에서 발광과 간접광을 뺀 값입니다. 추가 버퍼와 읽기 비용이 들므로 프레임 속도를 잴 때는 이 옵션을 뺍니다.

검사 시에는 셀 요청·게시·폐기와 가장 오래 기다린 시간을 함께 봅니다. 캐시에 저장된 셀 수만으로 화면 전체의 수렴 여부를 판단할 수 없습니다. 화면을 제출한 시각, GPU 작업의 완료 통지, 실제 표시 시각도 구분합니다. 두 장치에서 네이티브 FHD 이상과 60 fps를 확인하는 방법은 [관측과 완료 판정](../../features/rendering/precomputed-lighting/contract.ko.md#gates), 두 시드의 256 SPP 결과와 비교하는 방법은 [화질과 수렴](../../features/rendering/precomputed-lighting/contract.ko.md#quality)을 따릅니다.
