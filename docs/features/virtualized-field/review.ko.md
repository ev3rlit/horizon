# Virtualized Field System · 아키텍처와 구현 리뷰

2027-01-01 · **첫 검토**　[피처 개요](README.md) · [개정 제안서](proposal.ko.md) · [검산과 재현](verification.ko.md) · [권장 순서](#direction)

> 이 리뷰는 [첨부 원문](original.ko.txt)을 검토한 기록이다. 권고를 반영한 [여섯 도메인의 역할](proposal.ko.md#domains), [개발 순서](proposal.ko.md#s27)와 [검증 기준](proposal.ko.md#acceptance)은 개정 제안서를 기준으로 한다.

**원본을 누가 바꿀 수 있는지, 다른 도메인이 어떤 조건으로 읽을 수 있는지를 먼저 설계할 가치가 있다.** 예를 들어 모래 1 kg 중 100 g이 떠올랐다면 지표에 900 g, 공중에 100 g이 남는다. 같은 먼지를 입자와 안개로 동시에 그려도 전체는 1 kg이다. 반대로 카메라가 돌아선 뒤 30 g이 가라앉으면 다음 관측에서는 지표 930 g과 공중 70 g을 읽어야 한다. 이 두 전환을 구분하는 것이 [원문 §7](proposal.ko.md#s7)의 구체화와 [§10](proposal.ko.md#s10)의 보존을 함께 만족시키는 출발점이다.

[설계 헌법 제14장과 제15장](../../../rules/constitution/README.md)에 비추면 관측에 따라 표현을 바꾸고 도메인별 해법을 열어 둔 방향은 타당하다. [§4](proposal.ko.md#s4)의 Entity·Collection·Field 구분은 저작자가 세계를 이해하는 데 유용하다. 코어에 세 번째 저장소나 실행기를 두는 결정은 유보한다. 동일한 입자 집합도 개별 이력으로 조회할 때와 구역의 밀도로 적분할 때 필요한 정보가 다르다.

<a id="inventory"></a>

## 1. 무엇이 이미 동작하는가

공식 CLI에서 `world/field#1` 가이드와 `everlight-engine/field`, `everlight-engine/execution`, `@everlight/rendering/representation`의 공개 항목을 확인하고 소스와 시험을 대조했다. 아래는 현재 코드의 범위다. 인접 피처의 설계안은 [별도로 구분했다](#domains).

| 제안의 기능 | 현재 경로와 재사용할 부분 | 남는 차이 |
| --- | --- | --- |
| 위치별 질의와 합성 | [XZ 격자와 표면](../../../packages/engine/src/field/index.ts#L13)은 단위·좌표·보간·가장자리와 일괄 읽기를 지원한다. [연산 연결](../../../packages/engine/src/field/operations.ts#L12)로 위치를 계산해 높이와 법선을 읽는다. [식생 배치 시험](../../../tests/operation-domains.test.ts#L179)이 실제 합성 사례다. | 이 경로가 받는 위치는 XZ다. 방향·시간 구간·부피의 의미를 점 샘플 하나에 숨길 수 없다. |
| 3D 스칼라장·벡터장 | [VolumeField와 Flow](../../../packages/engine/src/field/volume.ts#L10)는 격자·단위·버전·시각이 맞는 벡터 성분을 결합한다. [공개 연산](../../../packages/engine/src/field/volume.ts#L351)에 삼선형 샘플링, 미분, 이류, 적분, 좌표 변환, 거리, 노이즈가 있다. | 조밀한 배열을 읽는 CPU 구현이다. 격자 전체를 순회하는 연산이 있고 시각 검사는 읽을 때 시각을 제공해야 적용된다. 희소 저장·지연 평가·시간 진행은 개별 연결이 필요하다. |
| 선언 그래프와 실행 코드 생성 | 렌더링의 [SpatialField](../../../packages/rendering/src/features/field/node.ts#L11)는 지면·체적의 1~4채널 식을 데이터로 보관한다. [CPU 평가](../../../packages/rendering/src/features/field/evaluate.ts#L70), [셰이더 생성](../../../packages/rendering/src/features/field/source.ts#L212), [수정 영역 전파](../../../packages/rendering/src/features/field/raster.ts#L173)가 있다. | 순수한 공간식을 계산하는 경로다. 물리 상태 변경, 보존량 교환, 장치 간 동일한 오차 보장은 추가 검증이 필요하다. |
| 관측과 표현 선택 | [관측 고정](../../../packages/engine/src/observation/index.ts#L44)은 권한·세대·버전·시각을 확인한다. [요구와 제공 조건 비교](../../../packages/engine/src/observation/match.ts#L46), [표현 계획](../../../packages/rendering/src/representation/planner.ts#L215), [스트리밍](../../../packages/rendering/src/representation/stream.ts#L54)으로 손실·비용·상주 상태를 다룬다. | 오차의 단위, 대상 구간과 상한을 증명하는 방법은 도메인이 제공해야 한다. 추정치의 사용은 소비자가 허용해야 한다. |
| 시간·작업·월드 | [Execution 연결](../../../packages/engine/src/execution/link.ts#L71)과 [확정 절차](../../../packages/engine/src/execution/bundle.ts#L51), [월드 소유 상태](../../../packages/engine/src/worlds/execution.ts#L20)에 의존성, 시각, 순수한 전이와 저장 경계가 있다. | 이벤트가 전달됐다는 사실만으로 두 소유자의 수량이 일치하지는 않는다. 장치에만 있는 배열을 월드의 JSON 저장 경로가 자동으로 복원해 주지도 않는다. |
| VFX와 통계 | [방출기의 레이어별 난수](../../../packages/engine/src/vfx/emitter.ts#L22), [시간에 따른 궤적](../../../packages/engine/src/vfx/frame.ts#L89), [면적·피복·기울기 통계](../../../packages/rendering/src/representation/statistics.ts#L17)를 재사용할 수 있다. | 방출기는 용량에 비례해 초기 속도를 할당한다. 통계는 같은 기준으로 측정한 중복 없는 구역을 합친다. 임의의 분포나 개체 이력 복원은 별도 문제다. |

**명칭도 먼저 구분해야 한다.** [루트의 호출 가능한 `field`](../../../packages/engine/src/public.ts#L43)는 이벤트 필드를 선언하며, [`operation.field`](../../../packages/engine/src/operation/index.ts#L39)는 행의 열을 읽는다. `everlight-engine/field` 모듈에서 직접 내보내는 `sample`은 단위식에 쓰인다. [검산](verification.ko.md#meaning)에서는 같은 모듈에서 `import { field } from 'everlight-engine/field'`로 3D 연산을 가져와 `field.sample`을 호출했다. 원문의 [필드 선언](proposal.ko.md#s5)과 [모래 선언](proposal.ko.md#s15)은 의사 코드다.

### 원문 §8의 연산 후보를 어떻게 다룰까

| [후보군](proposal.ko.md#s8) | 첫 검토에서의 처리 | 적용 조건 |
| --- | --- | --- |
| 생성·변환 | [`field.constant`, `field.blend`, `field.mask`, `field.warp`, `field.transform`](../../../packages/engine/src/field/volume.ts#L351)을 직접 재사용한다. | 격자와 단위, 좌표 역할 등 기존 전제에 맞는 3D 입력에 적용한다. |
| 위치별 산술·미분 | [`features.fields`의 산술과 이동](../../../packages/rendering/src/features/field/fields.ts#L137)을 합성한다. `features.fields.curvature`는 이미 XZ의 5점 라플라시안을 계산한다. | 3D 라플라시안과 구분한다. 같은 위치에서 중복되는 계산을 한 단계로 합치는 [기존 경로](../../../packages/rendering/src/features/field/node.ts#L137)를 우선한다. |
| 입자 집계·분포 | [`operation.collection.groupBy`로 구역별 수와 합을, `operation.collection.summarize`로 전체 합을 계산한다.](../../../packages/engine/src/operation/collection.ts#L289) | 셀 귀속, 가중치, 공간 크기로 나누는 규칙이 필요하다. 집계에서 버린 위치와 궤적은 복원할 수 없다. |
| 사용자 정의 함수 | [버전과 옵션을 저장하는 공급자](../../../packages/rendering/src/representation/contract.ts#L46)와 [연산자 등록](../../../packages/rendering/src/features/field/node.ts#L67) 방식을 먼저 비교한다. | 임의의 함수가 캡처한 외부 상태를 자동으로 직렬화하거나 GPU에서 실행할 수 있다고 가정하지 않는다. 입력·효과·지원 장치를 명시한다. |
| 이류·전달·축약 | `field.advect`로 값 이동을 계산하고, 표시용 축약은 기존 표현 계획에 맡긴다. | 보존량의 소유자가 바뀌면 별도 전이 규칙이 필요하다. 캐시 퇴출과 실제 물질 이전을 같은 동작으로 취급하지 않는다. |

<a id="semantics"></a>

## 2. 합성할 때 의미가 갈라지는 지점

### 같은 값과 단위라도 측정한 범위가 다르다

- **좌표와 미분**　[선형장 검산](verification.ko.md#meaning)에서 같은 점의 값은 둘 다 3이었다. 엔진 기울기는 [1, 2, 3], [렌더링 기울기](../../../packages/rendering/src/features/field/fields.ts#L252)는 수평 성분 [1, 3]이었다. 위치를 변환하는 규칙과 벡터·법선·기울기를 변환하는 규칙도 다르다. 축, 좌표 기준, 간격, 경계 밖 처리와 근사 방식을 알려야 두 계산을 서로 대체할 수 있다.
- **단위와 적분**　[기존 단위 표](../../../packages/engine/src/units/catalog.ts#L6)와 달리 3D 격자는 단위 문자열을 받는다. [부피 적분](../../../packages/engine/src/field/volume.ts#L210)은 단위 뒤에 `*m^3`을 붙인다. 물리량과 차원 검사를 공통으로 하고, 점의 밀도·셀 평균 밀도·셀 총량을 구분해야 한다. 먼지 질량 밀도(kg/m³)를 소광계수(1/m)로 바꾸려면 입자 성질에 따른 질량 소광계수(m²/kg) 같은 변환 근거가 필요하다. [기존 복셀 변환](../../../packages/rendering/src/representation/voxel.ts#L75)도 질량 밀도를 직접 받지 않는다.
- **분포와 재현**　[§6](proposal.ko.md#s6)의 위치별 확률분포는 전체 양이나 위치 사이의 상관관계를 결정하지 않는다. 정규화한 확률과 입자 수·질량을 따로 둔다. 위상공간 분포를 속도에 대해 적분한 값의 단위도 어떤 양을 분포시켰는지에 달렸다. 같은 개체가 다시 나타나야 한다면 표본 키와 이력이 필요하다. 평균·분산만 남긴 결과로 개체를 요청하면 손실을 보고한다.

### 표현을 바꿀 때는 소비자의 질문을 보존한다

[안개 검산](verification.ko.md#fog)에서 한 셀로 전체 1 m 구간의 투과율을 정확히 구했다. 벽이 0.5 m 앞에 있으면 해석값 0.778801이 0.606531로 바뀌어 가시성 기준 0.7을 통과하지 못한다. 같은 원본, 같은 셀, 같은 광선에서도 끝점이 달라지면 적합한 표현이 바뀐다.

관측에는 원본 버전, 좌표계, 시간 구간, 위치·영역·방향, 필요한 양과 허용 오차를 명시한다. 제공자는 실제 제공값, 잃은 정보, 상한 또는 추정 근거를 붙인다. 판정 범위가 문턱에 걸치면 정밀한 경로로 다시 읽고, 예산이 부족하면 미확정으로 돌려준다. [기존 관측 비교](../../../packages/engine/src/observation/match.ts#L46)를 그대로 활용할 수 있다. 캐시 키에는 원본과 계산 조건을 포함하고, 재사용 때마다 새 요청에 맞는지 검사한다.

### 상태를 바꿀 때는 전달한 양을 한 번만 센다

[이류 검산](verification.ko.md#transport)에서 격자 밖을 읽은 횟수는 0이었지만 밀도 적분값은 1 kg에서 0.5 kg으로 줄었다. [현재 구현](../../../packages/engine/src/field/volume.ts#L142)은 값을 역추적하고 적분 차이를 반환한다. 발산이 있는 속도장에서 이 값을 물질량으로 해석하면 보존 조건이 깨진다. 경계 처리와 내부 수송의 보존 여부는 따로 시험해야 한다.

물질을 실제로 옮길 때는 출발·도착 소유자, 물질 종류와 양, 시간 구간, 전달 식별자, 경계를 통과한 양과 외부 생성·소멸을 기록한다. 한쪽만 갱신되거나 재시도로 두 번 반영되는 일을 확정 전에 거부한다. 전체 합과 원천별 차감을 모두 검증한다. **같은 합계로 개별 원천의 중복과 누락을 숨길 수 있기 때문이다.** 표시용 입자 생성은 이 계산에서 제외한다.

[시계 검산](verification.ko.md#time)에서 같은 시계의 이벤트는 `windowOf`로 읽혔다. 별도 시계는 매핑한 외부 값의 `hold`만 연결됐고 이벤트 구간 읽기는 거절됐다. 따라서 첫 결합은 한 시계에 서로 다른 주기를 둔다. 속도나 온도의 최신값, 구간에 걸친 유량 적분, 이미 누적한 전달량을 구분한다. 예컨대 60 Hz에서 매번 1 g씩 발생한 6건은 10 Hz 소비자가 6 g으로 한 번만 받아야 한다. 되먹임은 이전 확정값을 읽거나 수렴 조건과 반복 상한이 있는 도메인 계산으로 묶는다.

<a id="domains"></a>

## 3. 인접 피처가 맡을 일과 실현 가능성

| 대상 | 재사용과 설계 경계 | 판단 |
| --- | --- | --- |
| 지형·식생 | [Copperbend의 실험](../virtualized-representation/copperbend-fields.ko.md)과 [생태 상태](../../../examples/rendering/copperbend/ecology.ts#L223)에는 수위와 토양, 하루 단위의 생육 변화, 표시용으로 양자화한 수분 정보가 있다. 계산에는 양자화 전 원본을 유지한다. | 기존 사례를 이용해 카메라와 표시 해상도가 생육을 바꾸지 않는지 검증하기 좋다. 이 사례만으로 생태 규칙을 코어에 올릴 근거는 부족하다. |
| 안개·광수송 | [복셀 구간 적분](../../../packages/rendering/src/representation/voxel.ts#L124)과 [안개 계산](../../../packages/rendering/src/features/fog/march.ts#L12)부터 비교한다. [Virtualized Radiance 설계](proposal.ko.md#radiance)가 방향·파장·산란을 소유한다. [GI 구현](../../../packages/rendering/src/lighting/policy.ts#L65)의 [측정 중단 기록](../virtualized-gi/v1/measurements.ko.md#L7)도 유지한다. | 소광을 관측하는 작은 문제는 지금 검산할 수 있다. 방향별 복사휘도와 다중 산란, 스펙트럼 복원에는 각각 기준 계산이 필요하다. |
| 물질·지형 변형 | [Matter 설계](proposal.ko.md#s15)는 분할한 양의 귀속과 이력 보존을 다룬다. [현행 접촉 타일](../../../packages/terrain-deformation/src/field.ts#L113)은 퇴출 시 배열을 재사용한다. [실험](verification.ko.md#meaning)에서 깊이 21.48 mm의 발자국이 사라졌다. | 국소 접촉 응답은 재사용한다. 늦게 돌아와도 남아야 하는 변화는 원본에 확정하고 타일을 재생성한다. 흙의 다짐과 질량 이동도 구별한다. |
| 물·바람·물리 | [수심에 따른 수평 흐름](../../../packages/rendering/src/features/water/flow.ts#L64), [침식과 퇴적](../../../packages/rendering/src/features/terrain/erosion.ts#L113), [천의 풍하중](../../../packages/cloth/src/wind.ts#L35)을 비교할 수 있다. 양방향 교환은 [환경 상호작용 설계](proposal.ko.md#s9)와 맞춘다. | 단방향 입력부터 연결하기 좋다. 비압축성 3D 유체, 입자와 격자의 양방향 교환, 입상체 접촉은 안정성·보존·수렴을 해법별로 입증해야 한다. |
| 오프라인·편집·복원 | 현재 [오프라인 재질 연결](../../../packages/rendering/src/offline/material.ts#L64)은 월드 공간 무차원 스칼라만 허용하고 해당 연결의 래스터 읽기는 거절한다. [Progressive](../../../packages/engine/src/progressive/types.ts#L41)와 [Metrics](../../../packages/engine/src/metrics/index.ts)는 변경 확정과 관측의 접점이다. | 먼저 해석해와 작은 CPU 기준 결과를 둔다. 편집기에서 같은 확정 시각의 원본·파생값·손실·비용을 나란히 보여 준다. 저장·분기 시 원본과 재생성 가능한 캐시의 경계를 명시한다. |

**규모 목표는 별도 검증이 필요하다.** [기존 VFX 상한과 비용 검산](verification.ko.md#particles)에서 한 계획은 16,384개까지 허용했다. 원문이 가정한 입자당 32 B로 논리적 10억 개 중 1%만 명시해도 상태 한 벌에 320 MB가 든다. 이때 나머지 99%의 분포 비용은 별도다. [WebGPU 장치 한도](../../../packages/rendering/src/device/webgpu/capabilities.ts#L115)와 [WebGL 2 경로](../../../packages/rendering/src/device/webgl2/context.ts#L162)가 다르므로 분할·압축·전송·대체 경로를 각각 측정한다. 우선 무상태 궤적과 충돌 이력을 갖는 입자를 나누고, 같은 관측 오차에서 활성 입자 수·셀 수·업로드량·최대 상주 바이트·프레임 시간 p95를 함께 보고한다.

<a id="related"></a>

### 검토에 사용한 인접 피처의 자료

아래는 검토 당시 작업 폴더에서 참고한 별도 피처 문서다. 각 경로는 `docs/features/`를 기준으로 한다. 개정안에서 적용한 내용은 가운데 열에서 확인할 수 있다.

| 피처 | 이 제안서에 반영한 범위 | 참고한 문서 |
| --- | --- | --- |
| Virtualized Radiance | [방향별 복사휘도와 기존 GI의 적용 범위](proposal.ko.md#radiance) | `virtualized-radiance/contract.ko.md`, `virtualized-radiance/virtualized-gi.ko.md` |
| Virtualized Multi-scale Matter | [원천별 귀속과 MICRO WORLD의 검증 범위](proposal.ko.md#s15) | `virtualized-multi-scale-matter/contract.ko.md`, `virtualized-multi-scale-matter/proposal.ko.md` |
| 조합형 물리 | [접촉과 구간별 충격량](proposal.ko.md#physics) | `composable-physics/progress.ko.md` |
| 환경 상호작용 | [단방향 입력과 양방향 교환](proposal.ko.md#s9) | `environment-interaction/v2/contract.ko.md` |

<a id="direction"></a>

## 4. 권장 개발 방향

[첨부 원문](original.ko.txt) §27의 **Phase 2에 있던 보존 의무와 소유권 판단을 [개정안의 P0](proposal.ko.md#s27)에서 다룬다.** 구체적인 유체·입상체 해법은 뒤에 둬도 된다. 표현을 지워도 되는지 결정하려면 원본과 파생물의 구분이 먼저 필요하다.

1. **기존 선언을 연결한다.** 원본 소유자와 버전, 정의역과 단위, 측정 범위, 시각과 유효 기간, 경계, 읽기와 쓰기 권한을 두 가지 사례로 명세한다. 순수한 계산은 [기존 연산](../../../packages/engine/src/operation/index.ts#L10)과 렌더링 그래프로, 변경은 Execution으로, 선택과 상주는 Observation과 Representation으로 보낸다. 원문 §8의 각 후보를 기존 호출, 기존 합성, 변환 필요, 표현 불가로 나누고 마지막 항목에만 새 연산을 검토한다.
2. **안개로 읽기 조건을 시험한다.** 같은 소광장을 해석식·CPU 격자·복셀로 읽는다. 가림 깊이와 관측 방향, 버전, 예산을 바꿔도 오차가 허용 범위 안이거나 명시적으로 판정을 유보해야 한다. Copperbend의 같은 날을 두 해상도로 읽어 생육 결과가 유지되는지도 본다.
3. **모래로 쓰기 조건을 시험한다.** 지표·부유·재퇴적의 합, 원천별 중복 여부, 틱 경계의 누락, 퇴출·재방문·저장 복원·월드 분기를 대조한다. 앞의 1 kg 예에서 표시 표현을 몇 번 바꿔도 최종 930 g과 70 g이 유지돼야 한다. 수치해에 허용할 오차는 별도로 정한다.
4. **같은 조건으로 실행 비용을 비교한다.** 고정 시드의 무상태 VFX, 보존형 수송, 유체 순으로 확장한다. 지원 장치마다 동일한 관측 조건에서 측정하고 지원하지 않는 경로는 이유를 남긴다. [원문 §26](proposal.ko.md#s26)의 여섯 데모와 대규모 실험은 후보로 유지한다.

### 다음 검토에서 확정할 증거

[개발 모드 규칙](../../../rules/development-mode/README.md)에 따라 위 순서는 피처 안의 의존 관계로 다룬다. 아래는 진행 시점의 제안이며 이번 검토에서 실행한 범위는 [기존 시험과 검산](verification.ko.md)까지다.

| 단계 | 다음 단계로 넘어갈 근거 |
| --- | --- |
| 01 Ultra 전체 분석 | 공개 경로와 실제 소비자를 대조하고, 안개와 모래에서 기존 합성으로 표현할 수 없는 조건을 반례로 확정한다. |
| 02 Max 통합 설계 | 전체 범위의 소유권, 변환·거부 규칙, 수치 오차, 기준 입력, 장치별 예산과 실패 기대값을 함께 정한다. |
| 03 Ultra 통합 구현 | 범위가 정해지면 한 요청에서 모든 페이즈를 구현·연결한다. 각 페이즈의 정상·거부·회귀 시험을 통과하고 실제 소비 경로와 통합한다. |
| 04 Persistent 측정과 개선 | 같은 장치·입력으로 기준과 후보를 각각 5회 재생한다. 02에서 정한 오차와 보존 조건을 매번 지키고 프레임 시간 p95의 중앙값과 최대 상주량이 예산 안이면 완료한다. 변경안은 합계 3개까지로 제안한다. 미달하면 미완료로 종료하고 결과와 재개 지점을 남긴다. |
| 05 Ultra 최종 교차 검증 | 통합본에서 원시 입력과 별도의 기준 계산으로 보존·판정·복원과 비용 결과를 다시 확인한다. 미실행 항목을 구분한다. |
