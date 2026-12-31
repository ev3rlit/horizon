# Virtualized Global Illumination v1 · 보이는 표면에서 시작하는 간접조명

[피처 목록](../../README.md) · [01 전체 분석](analysis.ko.md) · [02 통합 설계](contract.ko.md) · [P0~P5 개발 계획](development.ko.md) · [모드별 프롬프트](prompt.ko.md) · [두 장면의 분석과 검증 기준](verification.ko.md) · [Virtualized Representation](../../virtualized-representation/proposal.ko.md) · [Precomputed Lighting & Hybrid Rendering](../../rendering/precomputed-lighting.ko.md)

**2026-12-31 · 독립 피처 제안.** 같은 장면을 열어 직접광으로 즉시 조작하고, 화면에 드러난 표면이 필요한 간접광을 요청하게 한다. 예를 들어 다리 너머로 처음 보이는 벽에 계산을 배정하고, 다른 카메라가 같은 벽을 보면 이미 구한 빛을 공유한다. 카메라가 바뀌어도 벽의 위치와 조명은 유지되고, 벽이 움직이면 예전 위치의 빛은 사라져야 한다.

저작자는 표면, 재질, 광원, 허용 오차와 갱신 정책을 선언한다. **어느 표면을 어떻게 관측할지**는 Virtualized Representation이, **어떤 빛을 계산하고 어디에 다시 쓸지**는 기존 하이브리드 조명이 맡는다. 두 시스템을 연결하는 단위는 같은 월드와 시각에 속한 **수신면**이다. 수신면은 현재 카메라에 보이는 물체 중 빛을 받을 수 있는 표면 조각을 뜻한다.

[저작 예시](#authoring) · [표현 선택](#representation) · [배치와 복원](#reconstruction) · [실행과 편집](#lifecycle) · [완료 조건](#acceptance)

## 1. 왜 셀 수를 늘리는 것만으로 부족한가

[기존 실기 기록](../../rendering/precomputed-lighting/evidence/cache/results.json)에서 거대 구조물은 주 화면 비용을 줄인 뒤 720프레임 중 671프레임에 완료 셀이 연결됐다. 그런데 같은 구도의 별도 WebGPU 선형 검사에서 조명 가중치가 양수인 표면은 **5.19%**였다. 프레임에 셀이 하나라도 연결됐다는 사실만으로 벽과 바닥 전체가 밝아졌다고 판단할 수 없다.

[같은 16셀을 놓고 비교한 계산](verification.ko.md#receivers)에서는 다음 차이가 났다. 셀은 모두 준비됐고 가시성은 1이라고 가정한 정지 구도다. 아래 비율은 표면 중 가중치가 양수인 비율이다.

| 셀을 고르는 방법 | 거대 구조물 | 검은 사막 |
| --- | ---: | ---: |
| 현재의 월드 축 경계 상자와 화면 중앙 우선 | 6.72% | 44.11% |
| 물체 회전만 반영 | 0.15% | 44.11% |
| 회전 반영 후 표면 기여도 순으로 선택 | 11.04% | 69.39% |

- **거리.** 구조물의 길이 140 m, 폭 0.15 m인 다리 부재 하나가 25개 탐색 방향 중 21개의 첫 경계 상자로 잡혔다. 중앙의 추정 거리는 10.54 m, 대응하는 픽셀의 첫 표면은 167.63 m다. [경계 상자 탐색](../../../../packages/rendering/src/lighting/cache-demand.ts)은 후보를 찾는 데 쓴다. 최종 수신면에는 실제 적중 근거가 필요하다.
- **배정.** 두 장면 모두 첫 두 방향에서 16개를 모두 소진한다. 거리만 정확해져도 먼 중앙의 작은 표면에 작업이 몰릴 수 있다. 아직 빛을 못 받은 표면이 얼마나 줄어드는지를 계산해야 한다.
- **복원.** [기존 보간](../../../../packages/rendering/src/lighting/projection.ts)은 법선 뒤의 셀을 버리고 가장 촘촘한 유효 계층 하나만 쓴다. [무한 격자 검산](../../rendering/precomputed-lighting/measurements.ko.md#격자-상한-검산)에서도 가장 유리한 계층을 허용할 때 신뢰도 0.8 이상인 비율은 구조물 44.76%, 사막 7.82%다. 수요 선정과 함께 표면의 어느 쪽에서 어떤 영역을 지지하는지도 바꿔야 한다.

따라서 v1의 첫 비교에서는 16개 제한을 유지한다. 관측, 우선순위, 보간의 효과를 분리한 다음에만 더 많은 페이지를 시험한다.

## 2. 기존 시스템이 맡는 일과 새로 연결할 일

| 경계 | 보존하는 기능 | v1에서 추가할 연결 |
| --- | --- | --- |
| 세계와 관측 | [고정 프레임](../../../../packages/rendering/src/offline/frame.ts), [월드 관측](../../../../packages/engine/src/observation/index.ts), [표현 계약](../../virtualized-representation/proposal.ko.md#contract) | 같은 월드 판·기준계·시각에서 가시 표면과 보조 질의를 묶고, 어떤 속성이 사라졌는지 확인한다. |
| 표현 선택 | 작업본의 `representation.compile`, `observation.match`, `representation.plan`과 [상주 계약](../../virtualized-representation/runtime.ko.md#residency) | 표시와 GI가 요구하는 정확도를 분리한다. 같은 페이지가 두 요구를 충족하면 한 번만 준비한다. |
| 조명 생산 | [정책과 슬롯](../../../../packages/rendering/src/lighting/policy.ts), [호스트](../../../../packages/rendering/src/lighting/host.ts), [셀과 두 저장 뱅크](../../../../packages/rendering/src/lighting/cache.ts) | 기존 캡처·거리·투영·반사 필터를 재사용한다. 논리 주소와 실제 행을 분리하고, 표면에서 얻은 요청을 기존 생산 대기열에 넣는다. |
| 조명 소비 | `probe.irradiance`, `environment.probes`, [표면의 반사 계산](../../../../packages/rendering/src/features/lighting/shade.ts), [선형 검사](../../../../packages/rendering/src/lighting/layers.ts) | 표면 연결성을 확인하고 계층별 책임을 합친다. 실제 표시와 검증이 같은 가중치 함수를 사용한다. |
| 저작과 실행 | [렌더 선언](../../../../packages/rendering/src/render.ts), [프로젝터](../../../../packages/rendering/src/lighting/project.ts), 에디터와 독립 실행본의 [공통 호스트](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts) | 같은 프레임에서 정책만 교체한다. 기존 호출과 기본 출력은 유지하고 새 정책은 명시적으로 선택한다. |

**02에서 확인한 경계.** [01 당시](analysis.ko.md#scope) 두 작업본에 나뉘어 있던 조명과 표현이 [주 작업본의 같은 소스 판](contract.ko.md#replay)에 들어왔다. 공통 판에서 두 모듈의 기존 시험을 확인했다. V의 실제 수신면, 셰이더, 공동 자원 관리와 제품 측정은 [03에서 구현한다](contract.ko.md#implementation). [Virtualized Representation의 연결 위치와 공유 페이지 시험](contract.ko.md#representation)은 주 화면과 GI가 같은 입력을 별도로 읽는 방법을 다룬다.

v1은 기존 하이브리드 경로에서 확산 간접광의 배치와 복원을 우선 다룬다. 거칠기별 정반사와 직접 그림자 경로는 유지한다. 패스 트레이서는 같은 입력의 기준 영상을 만든다. 별도 렌더러, 필수 조명 파일, 수동 프로브 배치, 사전 베이크, 숨은 예열을 도입하지 않는다.

<a id="authoring"></a>
## 3. 한 역할을 바꾸고 다시 합성하기

### 지금 실행되는 선언

아래 A와 B는 두 장면이 사용하는 [공통 정책](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)과 같다. `lighting.progressive()`는 `lighting.direct()` 위에 볼륨, 캡처, 가시성, 조도, 반사, 갱신을 올린다. 화면 연출은 이 묶음 바깥에서 선택한다.

```ts
import { render, type Document } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as features from '@everlight/rendering/features'

const shared = render.compose(
  features.clusteredLights({ lights: 128, columns: 20, rows: 18, slices: 32 }),
  features.colorGrading({ exposure: -3.75, contrast: 1.24 }),
)
const finish = (policy: Document) =>
  render.define(policy.id + '.proof', policy, shared)

const direct = finish(lighting.direct())
const hybrid = finish(render.define(
  'survey.hybrid',
  lighting.progressive(),
  lighting.horizon(),
  lighting.horizonExposure({ stops: 5.75 }),
))
const distance = render.define(
  'study.distance', hybrid,
  render.override(lighting.visibility({ mode: 'distance' })),
)
const off = render.define('study.off', distance, render.remove('lighting.visibility', 'feature'))
const restored = render.define('study.restored', off, lighting.visibility({ mode: 'moments' }))
```

`distance`는 평균 거리 검사만 선택한다. `off`에서는 `lighting.support`의 기본값 0이 국소 확산광 기여를 막는다. `restored`는 같은 역할과 매개변수를 돌려놓는다. 제거 후 다시 붙이면 선언 순서가 바뀔 수 있으므로 역할별 값과 패스 의존성으로 비교한다. 원래 순서를 유지하며 바꿀 때는 `render.override`를 쓴다.

### v1 저작안

다음은 **제안 코드**다. `lighting.virtualized()`를 공개한다면 아래 합성을 그대로 펼칠 수 있어야 한다. 새 선언은 `lighting.receivers`와 선택적인 `lighting.history`다. 배치·우선순위·복원은 이미 같은 책임을 가진 역할의 매개변수로 제안한다. 기존 인자를 생략했을 때의 동작은 유지한다.

```ts
// v1 제안. 앞의 shared, finish와 같은 표시 조건을 쓴다.
function virtualized() {
  return render.define(
    'lighting.virtualized',
    lighting.progressive(),
    render.compose(
      lighting.receivers({ source: 'visible' }),
      render.override(lighting.volume({ spacingM: 2, levels: 3, placement: 'surface' })),
      render.override(lighting.refresh({ targetMs: 2, maxAgeMs: 500, priority: 'uncovered' })),
      render.override(lighting.irradiance({ order: 2, reconstruction: 'surface' })),
      lighting.history({ maxLagTicks: 1 }),
    ),
  )
}

const field = virtualized()
const currentOnly = render.define(
  'study.current', field, render.remove('lighting.history', 'feature'),
)
const again = render.define('study.again', currentOnly, lighting.history({ maxLagTicks: 1 }))
const virtual = finish(render.define(
  'survey.virtual', again, lighting.horizon(), lighting.horizonExposure({ stops: 5.75 }),
))
```

- `render.defineFeature`와 `render.parameter`로 역할 ID, 값의 범위·단위와 기본값을 등록한다. `render.compose`로 묶은 값과 `render.define`의 결과는 다시 합성할 수 있다. 기본 정책과 외부 확장은 같은 슬롯·자원·선행 조건 검사를 거친다.
- `lighting.receivers`는 관측 요청과 수신면 목록을 낸다. `lighting.volume`이 표면 주소와 표본 위치를 정하고 `lighting.refresh`가 순서를 정한다. `lighting.irradiance`는 기존 슬롯 하나를 채운다. `lighting.history` 제거는 뷰별 재투영만 끈다. 월드의 완료 셀은 보존한다.
- 같은 ID에 서로 다른 정의를 암묵적으로 추가하거나, 표면 배치를 고른 채 수신면 공급자를 제거하거나, 필수 생산 묶음의 일부만 남기면 컴파일 전에 해당 경로를 지목한다. 현재 유효한 계획은 유지한다. 기존 격자로 되돌릴 때는 기존 B 정책을 그대로 선택할 수 있다.
- 저작 문서에는 역할과 버전, 값, 참조만 넣는다. 장치, 페이지 핸들, 타이머, 실행 함수는 호스트가 소유한다. `render.serialize`와 `render.parse`를 거친 뒤에도 선택 조건과 단위가 같아야 한다. [헌법 제15장](../../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 새 코어 연산은 제안하지 않는다.

### 두 장면에 쓰는 방법

[촬영 입력](../../../../examples/rendering/spatial-scan/hybrid-observations.ts)의 `playback`으로 같은 `FixedFrame`을 고정한다. 두 장면 모두 `lighting.projector()`의 `project(frame, policy, bindings)`를 유지하고, `policy`에 위의 `direct`, `hybrid`, `virtual` 중 하나를 준다. 예제의 `rasterBindings`가 재질과 즉시 바뀌는 값을 공급한다. 에디터와 독립 실행본은 같은 함수를 호출한다.

| 촬영 | 저작자가 바꾸는 값 | 공통 정책에서 관찰할 결과 |
| --- | --- | --- |
| 거대 구조물 | `gain` 1 → 0 → 1 | 고리와 현재 광원이 첫 화면에 반응한다. 다리 앞쪽과 뒤쪽 벽은 분리되며 고리의 잔상이 벽에 남지 않는다. |
| 검은 사막 | `sunSide` 1 → −1 → 1 | 태양과 그림자가 바뀐다. 예전 광원 방향의 간접광을 제외하고 그대로인 지형 표면은 재사용한다. |
| 검은 사막 근접 | `seam` 6500 → 0 → 6500 | 발광과 근거리 직접광이 함께 바뀐다. 반사된 틈의 빛은 유효한 응답에서 한 번만 계산한다. |

장면 이름, 파일명, 고유 물체 ID는 시험 입력에만 등장한다. 엔진은 선언된 광원·기하 의존성으로 위 동작을 구분한다.

<a id="representation"></a>
## 4. 필요한 표면과 가림 정보를 요청하는 법

조명 호스트가 `representation`의 소비자가 된다. 표시와 조명은 같은 시각에 확정된 월드 상태를 읽고 각자 필요한 속성을 요구한다. 예를 들어 안개를 통과하는 빛의 양을 아는 것과 빛이 닿는 벽의 면 번호를 아는 것은 서로 다른 요청이다.

### 가상 표현 작업본에서 확인한 예

```ts
import * as representation from '@everlight/rendering/representation'
import * as observation from 'everlight-engine/observation'

const program = representation.compile({
  version: 1,
  subject: 'receiver',
  offers: [
    { id: 'wall', use: 'mesh.intersect@1', from: ['brick', 'ray'], options: {} },
    { id: 'fog', use: 'voxel.integrate@1', from: ['density', 'ray'], options: { maxM: 2 } },
  ],
  demands: [
    { id: 'anchor', requires: ['surfaceHit', 'face'], maxLagTicks: 0 },
    { id: 'through', requires: ['transmission'], maxLagTicks: 0 },
  ],
}, {
  brick: { provides: ['brick'] },
  density: { provides: ['density'] },
  ray: { provides: ['ray'] },
}, representation.standard)

const anchor = representation.requirement(program.source.demands[0])
const choices = program.offers.map(offer => observation.match(anchor, offer.supply).ok)
const changed = program.affected(['brick'])
```

이 예제에서 `choices`는 `[true, false]`이고 `changed`는 `['wall']`이다. 벽의 원본을 바꾸면 안개의 투과율 계산은 그대로 쓸 수 있다. 이는 공급할 수 있는 **속성과 그 의존성**의 판정이다. 실제 벽 적중이나 2 m 구간의 투과율은 해당 관측과 준비된 데이터로 따로 평가한다. 벽의 법선·재질·좌표계까지 요구하는 GI는 면 번호를 같은 판의 원본 속성과 결합해야 한다.

| 자료 | GI에 공급할 수 있는 값 | 거부하거나 보류할 경우 |
| --- | --- | --- |
| 표시한 깊이와 표면 | 네이티브 픽셀의 첫 적중, 법선과 재질. 역투영해 이번 뷰의 수요를 구한다. | 배경·잘못된 깊이·화면 밖의 가림을 보이는 표면으로 간주하지 않는다. |
| Mesh | 정밀 교차와 면 ID. 얇은 벽·수평선 경계·시야 밖 가림을 확인한다. | 변위 절단이나 알파 피복이 다른 메시의 교차는 후보로만 쓴다. |
| Point Cloud와 Surfel | 표면 방향과 지지 반경이 있는 서펠로 같은 면의 표본을 묶는다. | 좌표만 있는 점에서 가림, 법선, 앞뒤 연결을 추정하지 않는다. |
| Voxel | 빈 구간이 증명되면 탐색을 줄인다. 소광계수가 있으면 해당 길이의 투과율을 구한다. | 점유만으로 소광계수를 만들지 않는다. 미도착·미측정은 미확인으로 남긴다. |
| Statistical Representation | 같은 면적·방향·대역·시점으로 집계한 피복과 변화량을 후보 정렬에 쓴다. | 통계만으로 깊이·개체 ID·그림자를 복원하거나 표면 연결을 확정하지 않는다. |

**연결 제안.** `lighting.projector`에 선택 인자로 표현 세션을 주입한다. 표시 그룹이 확정한 관측을 공유하거나, 단독 호스트가 같은 판에서 읽기 권한을 얻는다. `observation.pin`으로 고정한 판과 `FixedFrame`의 원본·절단·좌표 원점·시각 대응이 증명돼야 공유한다. `sourceKey` 하나를 권한 증명으로 사용하지 않는다.

1. `representation.compile`로 버전 있는 공급 호출을 조합하고 `observation.match`로 속성·오차·지연을 검사한다. 누락된 오차는 미확인이다. 다른 단위나 기준계는 명시한 변환만 허용한다.
2. `representation.plan`은 함께 요청한 소비자 전부에 대해 한 번에 선택한다. **주 화면의 필수 요청을 먼저 확정**하고 선택적인 GI에는 같은 관측과 남은 예산으로 별도 계획을 세운다. GI의 `current`만 이번에 읽고, `desired`와 `needs`는 준비에 쓴다. `waiting`·`unsatisfied`·`searchLimit`이면 주 화면을 유지하고 각각의 사유를 기록한다. 품질이 동등한 실측이 없으면 자동 비용 전환을 끈다.
3. 이미 준비된 입력은 `representation.open`으로, 페이지를 준비해야 하는 입력은 내부에 세션을 가진 `representation.stream`으로 연결한다. GPU에는 승인된 페이지와 뷰별 선택만 바인딩한다. 동기식 CPU 교차를 매 픽셀 호출하지 않는다. 제작 과정에서 브릭·복셀·서펠 파일을 요구하지 않는다.
4. 수신면 관측이 없으면 직접광과 기본 하늘을 즉시 표시한다. 선택 자료가 늦으면 증명된 범위만 사용하고 나머지의 신뢰도는 0이다. 연결 모듈 자체가 없으면 V의 미지원 사유와 실제 표시 경로를 보고한다.

**기존 합성 연산의 적용 범위.** 표면 ID를 유지한 채 법선이나 재질 속성을 추가할 때는 `representation.augment`로 중복 작성과 조건 충돌을 검사한다. 실제 값은 같은 원본에 대응하는지 따로 확인한다. 거친 메시의 한 구역을 세밀한 면들로 교체할 때는 `representation.replace`로 원본 면의 누락·중복, 경계와 재질 준비를 검사한다. 준비가 늦으면 유효한 부모를 남긴다. 여기서 보장한 면 분할을 다음 절의 조명 가중치와 구분한다. 면이 준비돼도 해당 면의 빛은 아직 없을 수 있다.

<a id="reconstruction"></a>
## 5. 같은 16셀로 먼저 검증할 세 가지 변경

### 5.1 화면에서 월드로 보낼 수요

현재 화면을 그리면서 기존 깊이와 표면 출력을 읽는다. 타일마다 보이는 픽셀 수, 깊이 범위, 표면 방향, 물체와 기하 판, 화면에 새로 드러난 면적을 요약한다. 깊이가 불연속이거나 법선이 마주 보는 두 면은 한 표본으로 합치지 않는다. 선택 자료는 지연된 힌트로만 사용하고 실제 빛을 읽을 때 현재 픽셀에서 가림과 판을 다시 검사한다.

수신면의 논리 주소는 **월드 범위와 기준계 × 안정된 표면 조각과 면 방향 × 계층 × 표면상의 좌표**다. 화면 좌표, 장치 슬롯과 일시적인 LOD 삼각형 순번은 주소에서 제외한다. 표면 대응이 끊기면 새 주소를 만들고 이전 자료의 사용을 중단한다. 관측 방향에 따른 자료만 방향 범위를 추가한다.

각 표면 조각에서 접평면 기준의 이웃을 먼저 정하고, 캡처 위치는 표면의 열린 쪽에 둔다. 이동 가능한 거리의 상한은 국소 간격과 반대편 장벽까지의 거리로 제한한다. 벽을 가로지르는 이동은 거부한다. 곡률이 높거나 모서리를 넘는 구역은 분할한다. 위치가 바뀐 캡처는 다른 판으로 재생산한다. 안정된 기준을 구하지 못하면 기존 격자의 검증된 부분만 사용한다.

### 5.2 어떤 요청부터 채울까

기존 [조명 대기열](../../../../packages/rendering/src/lighting/cache.ts)의 다중 뷰 순번과 기한을 유지한다. **후보 생성을 마치기 전에 16개를 채웠다고 멈추지 않는다.** 타일별로 중복 주소를 합치고, 제한된 후보 집합에서 이미 선택한 주소와 겹치는 기여를 차감한다.

```text
추가 면적(j) = Σ 타일 t의 유효 픽셀 수 × max(0, 예상 지지율(t, 선택 집합 ∪ j) − 현재 예상 지지율(t))
순위(j)      = 추가 면적(j) / 완료까지 남은 예상 GPU 시간(j)
```

순위는 같은 기한·입력 우선도에서만 비교한다. 첫 작업처럼 비용을 모르면 별도 보수적 표본을 얻는다. 비용 0을 가정하지 않는다. 오래 기다린 가시 무효 셀은 먼저 처리하고, 나머지는 새로 드러난 영역과 변화한 빛을 우선한다. 동률은 안정된 주소 순서로 정한다. 뷰별 점수는 따로 계산하고 같은 월드 작업은 한 번만 예약한다. 매 프레임 전체 화면을 CPU에서 다시 훑거나 타일마다 표현 계획을 조합 탐색하지 않는다.

### 5.3 수신면에 도달한 빛만 복원하기

기존 격자에서는 표면 뒤쪽 이웃의 가중치가 사라진다. v1은 같은 쪽에서 연결된 표면 위에 기준 표본을 정한다. 예를 들어 평면의 한 사각형에서 네 모서리가 맡는 면적을 **캐시가 준비되기 전에** 고정한다. 면 밖에 있거나 빠진 모서리도 원래 맡은 지분을 남긴다.

- 각 영역 `i`의 기준 가중치 `bᵢ ≥ 0`이며 총합은 1이다. 세밀한 표본이 유효하면 그 영역을 맡긴다. 더 큰 계층은 동일 면·가림·오차가 검증된 미충족 영역만 맡는다. 자식과 부모가 같은 영역을 두 번 채우지 않는다.
- `qᵢ`는 해당 영역에서 확보한 유효 지지율이다. 완료 묶음, 판, 연결성, 방향별 유효 표본과 허용 오차를 검사한다. 근거가 없으면 0이다. 실제로 측정한 차폐는 빛의 물리량에 반영한다. 검증된 어두운 표면도 유효할 수 있다.
- `c = Σ bᵢ qᵢ`, `E = Σ bᵢ qᵢ Eᵢ / c`로 제안한다. `c=0`이면 나누지 않고 지역 기여를 끈다. `E`는 조건부 조도(lx)이고 `c`는 무차원이다. `probe.irradiance`에는 `(E, c)`를 넘긴다. 기존 표면 계산이 남은 몫을 기본 하늘로 한 번만 채운다.
- 고정 면적 4개 중 2개만 유효하면 `c=0.5`다. 독립적으로 검증한 부모가 빈 1개를 온전히 보충하면 `0.75`다. 같은 영역의 이력을 더해도 값은 그대로다. 얇은 벽 뒤에서 가져온 값은 탈락한다.

새 식의 물리적인 가림과 유효도 분리는 [기존 방향별 거리 판정](../../../../packages/rendering/src/lighting/projection.ts)에 추가할 검증 대상이다. 기존 `lighting.readConfidence`와 새 계산을 같은 수신면에서 나란히 기록한다. 유효 이웃만으로 신뢰도 분모를 줄이거나 기존 계수의 이름만 바꿔 수렴을 주장하지 않는다. [독립 광량·빛샘 검사](verification.ko.md#quality)가 함께 통과해야 한다.

<a id="lifecycle"></a>
## 6. 한 프레임의 실행과 자원 수명

```text
t   월드 판과 카메라 확정 → 편집 영향 제외 → 완료된 주소표 고정
    네이티브 표면 + 직접광 + 유효한 월드 조명 → 주 화면 먼저 제출
    표면 수요 요약 → 중복 제거와 정렬 → 남은 예산으로 표현 준비와 조명 갱신
    비활성 행에 쓰기 → 필수 작업 완료 통지 → 판과 소유권 재검사
t+n 다음 유효한 프레임 경계에서 주소표 교체 → 새 표면에서 재검증 후 사용
```

### 무엇을 공유하는가

| 소유자 | 보관하는 값 | 공유와 해제 조건 |
| --- | --- | --- |
| 표현 세션 | 관측으로 읽을 수 있는 원본 페이지, 공급 경로, 장치 임대 | 표시와 조명이 동일 판·권한·형식의 페이지를 함께 참조할 수 있다. 참조가 끝나고 마지막 장치 작업이 완료돼야 회수한다. |
| 월드의 조명 캐시 | 논리 주소, 캡처 위치, 거리·조도·반사, 읽은 기하와 광원 의존성, 완료 세대 | 같은 월드에서만 공유한다. 장치가 다르면 물리 저장소와 완료 통지를 분리한다. 페이지 퇴거 후에도 의존 판과 권한이 유효한 완성값만 재사용한다. |
| 카메라 | 직전 변환·깊이·법선·표면 ID, 재투영 결과와 수요 | 성공적으로 제출한 뷰의 이력만 전진한다. 컷·크기 변경·가려졌다 나타난 면·판 불일치에는 버린다. 다른 뷰의 이력으로 채우지 않는다. |
| 장치 호스트 | 할당 ID, 실제 바이트, 제출 ID, 완료 통지, 시간 표본 | 같은 할당은 한 번만 센다. 표면 관측과 조명이 각각 전체 여유분을 사용하지 않도록 한곳에서 배정한다. |

표현 쪽의 상주 관리는 입력 자료를 준비한다. 조명 결과는 [기존 캐시](../../../../packages/rendering/src/lighting/cache.ts)가 게시한다. **주소표 한 항목은 논리 주소를 물리 슬롯·읽을 뱅크·세대에 연결한다.** 두 시스템은 서로의 임대 중인 페이지를 재사용하거나 임의로 퇴거시키지 않는다. 표시가 즉시 필요한 자료를 먼저 확보한다. 공간이 부족하면 선택적인 이력과 미사용 페이지부터 반납하고 신규 갱신을 보류한다. 회수 전 주소표 참조를 끊고, 세대가 다른 늦은 완료는 폐기한다.

[기존 호스트](../../../../packages/rendering/src/lighting/host.ts)에는 16셀, [투영](../../../../packages/rendering/src/lighting/projection.ts)에는 두 뱅크에 해당하는 32행과 범위 검사가 있다. 최초 비교는 이 크기로 고정한다. 확장 실험에서는 타일별 주소 목록, [셰이더의 참조 배열](../../../../packages/rendering/src/lighting/policy.ts), 아틀라스 크기·조회 범위, 반사 인덱스와 [검사 레이어의 대표 행](../../../../packages/rendering/src/lighting/layers.ts)을 한 계약으로 바꿔야 한다. 물리 슬롯을 재배치한 뒤에도 같은 표면의 값과 거부 사유가 같아야 한다.

### 빛과 거리의 경계

1. 한 캡처 위치에서 선형 입사 휘도(cd/m²)와 첫 적중 거리(m)를 6면으로 수집한다. 방향별 입체각을 정규화하고 코사인 적분을 한 번 적용해 2차 구면조화 함수(SH) 9계수와 방향별 거리의 1·2차 모멘트(m, m²)를 얻는다. 관측이 빠진 방향과 끝까지 열린 방향을 구분한다.
2. 각 면, 조도·거리 투영, 선언한 반사 필터까지 같은 판으로 완료될 때만 게시한다. 비유한 값, 범위 초과, 취소된 읽기 권한, 덮어쓴 세대는 게시하지 않는다. 이번 갱신 도중인 값을 같은 작업의 입사광으로 읽지 않는다. v1에서 재귀적인 다중 반사 갱신은 제외한다.
3. 직접 본 하늘과 자체 발광, 첫 표면의 직접광, 다른 표면을 거친 반사광을 따로 기록한다. 캡처에서 하늘로 열린 방향과 발광면에 바로 닿은 방향은 직접 항과 각각 한 번만 합성한다. 동적 광원의 현재 값은 즉시 반영한다. 같은 광원을 이미 직접 계산했다면 캐시에는 다른 면을 거친 응답만 허용한다.
4. [표면 셰이더](../../../../packages/rendering/src/features/lighting/shade.ts)는 화면에서 확인한 몫을 먼저 사용한다. 남은 확산 성분에만 `(1−c) × 하늘 조도 + c × 지역 조도`를 적용한다. 정반사는 `environment.probes`의 거칠기별 가중 결과와 남은 하늘을 유지한다. `lighting.horizon()`의 화면 효과와 재투영은 월드 셀의 수렴 점수에 넣지 않는다.

### 편집과 실패

현재 [조명 호스트](../../../../packages/rendering/src/lighting/host.ts)는 월드와 설정을 나타내는 값이 바뀌면 `pool.invalidate(undefined, …)`로 전체를 무효화한다. v1에서 이를 좁히는 순서는 다음과 같다.

1. `program.affected(변경 필드)`로 영향받은 공급 경로를 구한다. 앞의 `brick` 편집은 `wall` 경로를 읽었던 캡처에 영향을 준다. 빗나간 광선도 새 벽에 막힐 수 있으므로 첫 적중 목록만 쓰지 않는다.
2. 읽었던 페이지의 역참조와 이동·가림 범위에 걸친 주소를 합친다. 기존 격자의 `lighting.intersecting`은 격자 중심을 전제로 하므로 표면으로 이동한 표본에는 실제 캡처 위치와 영향 범위를 사용한다.
3. [기존 변경 영향 계산](../../../../packages/rendering/src/lighting/cache-edits.ts)의 `lighting.impact(cells, edits, readers)`로 거리·조명·발광 응답·반사별 재사용 여부를 구한다. 영향 범위를 증명하지 못하면 기존 전체 무효화 경로로 돌아간다.

- **카메라 이동**은 수요·이력만 바꾼다. 두 뷰가 한 셀을 요청하면 생산은 한 번이다. 한 뷰의 종료가 다른 뷰의 작업을 취소할 수 없다.
- **기하 이동·가림 변경**은 이전 위치부터 새 위치까지의 이동 범위와 그림자·반사 의존 영역에서 거리와 빛을 무효화한다. 조명 변경은 유효한 기하와 거리를 유지한다. 발광 계수만 바뀌면 선형 응답이 검증된 항만 현재 값으로 재결합한다.
- **원복**도 새 요청 세대다. 동일한 입력으로 돌아왔어도 예전 실행 중 작업은 게시하지 않는다. 별도로 보관한 완료값은 모든 의존성·기준계·권한을 대조한 뒤에만 연결한다.
- **장치 손실**은 그 장치의 임대와 주소표를 모두 해제한다. 복구 후 빈 캐시로 시작한다. 지원 형식 부족, 계측 불가, 예산 소진과 취소를 구분해서 보고한다. 직접 표시가 가능하면 조작을 유지한다.

### 실행 예산

WebGPU는 계산 패스로, WebGL 2는 서로 다른 읽기·쓰기 타깃을 쓰는 래스터 패스로 수요를 줄이는 방안을 먼저 시험한다. 결과는 제한된 크기로 비동기 전달한다. 화면 전체를 동기식으로 읽거나 대기하지 않는다. 전경 처리에 붙인 수요 추출 비용도 주 화면에 포함한다. 사용할 수 없는 경로는 사유와 대체 경로를 남긴다.

[기존 예산 판정](../../../../packages/rendering/src/lighting/cache-budget.ts)을 유지한다. 주 화면 비용은 유효한 최근 최대 60개 표본의 p95로 추정한다. 갱신에 쓸 시간은 `max(0, min(2, 14 − 주 화면 ms))`다. 큐에 2건 이상 남거나 완료 근거가 없으면 0건이다. 전체 시간만 측정되면 60개를 모은 뒤 상한으로 쓴다. 타이머 근거가 부족할 때는 직전 완료 지연에 따라 작은 작업을 한 번만 허용한다.

기존 반사 포함 경로는 셀당 6면 + 투영 1단계 + 필터 3단계다. 현재처럼 한 프레임에 한 단계라면 빈 16셀에 최소 160프레임이 든다. 60 Hz에서 2초는 120프레임이다. **첫 실험은 120프레임에 몇 개의 셀로 어느 면적까지 도달하는지 측정한다.** 이후 분리된 GPU 시간 근거가 있을 때만 같은 종류의 독립 작업을 한 제출에 묶는다. 개별 작업과 묶음의 실제 비용을 따로 재고, 부분 결과 게시나 시간 제한 완화는 허용하지 않는다.

<a id="acceptance"></a>
## 7. 무엇으로 채택을 결정하는가

[검증 기준](verification.ko.md#quality)은 세 질문을 따로 판정한다. 실제 표면에 도달했는가, 도달한 빛이 기준 영상에 가까워졌는가, 그 상태로 조작할 수 있는가. 화면이 밝아지거나 캐시 적중이 늘어도 뒤의 두 항목을 대체할 수 없다.

| 항목 | 목표 |
| --- | --- |
| 도달 범위 | 두 장면의 각 고정 관측에서 실제 정지 후 2초 이내 유효 표면의 90% 이상이 `c ≥ 0.8` |
| 광량과 가림 | 같은 입력의 래스터 A 대비 지정 영역의 간접광 오차 20% 이상 감소, 보호 영역과 얇은 벽 시험 통과 |
| 상호작용 | 빈 캐시로 즉시 표시·조작, 직접광·발광을 첫 변경 화면에 반영, 편집 지연 p95 2프레임 이내 |
| 실행 | 네이티브 FHD 이상, WebGPU와 WebGL 2 각각 60 fps 이상, 주 화면 GPU 12 ms·갱신 2 ms 목표, 추가 CPU·GPU 메모리 합계 최고 128 MiB 이내 |

[개발 모드](../../../../rules/development-mode/README.md)에 따라 01 Ultra에서 두 작업본을 같은 기준에서 대조하고, 02 Max에서 표면 대응·오차 상한·페이지 수명·검증 입력을 확정한다. 03 Ultra는 [P0~P5](verification.ko.md#gates)를 한 번에 구현하고 각 단계의 시험을 거쳐 통합본을 보존한다. 04 Persistent는 같은 조건의 기준 측정 후 미달만 개선한다. 전부 충족하면 즉시 종료한다. 기각·중단·원복을 포함해 v1 변경안 누적 6개를 쓰면 미달을 **미완료**로 남긴다. 05 Ultra에서 채택한 실행본과 원시 기록으로 독립 재현한다.

[01 Ultra 분석 결과](analysis.ko.md#handoff)를 반영한 [02 통합 설계](contract.ko.md)와 [검산 입력](fixtures/02/)으로 [03 통합본 V0](progress.ko.md)를 검증했다. [04 비교 측정](prompt.ko.md#measure)에서 남은 실기 조건을 확인한다. [단계별 완료 조건](development.ko.md#modes)에 따라 통합 동작과 성능·화질을 따로 검증한다.
