# Virtualized GI v1 통합 설계

[01 분석과 반례](analysis.ko.md#handoff) · [선언과 비교군](#authoring) · [Virtualized Representation 연결](#representation) · [표면과 일정](#surface) · [광량과 게시](#energy) · [판정](#measure) · [재현](#replay) · [03 인계](#implementation)

**02 Max · 2026-12-31.** 카메라가 다리 뒤의 벽을 처음 볼 때 직접광이 들어간 화면을 먼저 보여 준다. 그 벽의 앞면을 확인한 뒤 같은 월드의 다른 카메라와 조도를 공유한다. 검은 사막에서 세밀한 표본 하나가 도착하면 그 표본이 맡는 부분만 바꾼다. 나머지 면은 검증된 부모의 빛을 계속 받는다.

v1의 결정은 **월드의 표면 주소, 뷰가 요청한 면적, 장치가 완료한 빛을 서로 다른 수명으로 관리**하는 것이다. 기존 선언과 슬롯을 유지한다. [실행 가능한 입력](fixtures/02/)은 CPU 검산과 기록 장치용이다. 실제 구현과 실기에서 확인한 범위는 [03 진행 기록](progress.ko.md)에 구분했다.

| 01에서 실패한 가정 | v1에서 지킬 조건 | 독립적으로 확인하는 값 |
| --- | --- | --- |
| 한 스트림에 표시 다음 GI 요청을 넣어도 표시 페이지가 유지된다 | 같은 읽기 권한에 **별도 선택**을 둔다. 장치 완료 전에는 공용 할당을 회수하지 않는다 | [두 뷰와 늦은 페이지](fixtures/02/sources.mjs)에서 GI 대기·닫기 동안 표시값 2 유지, 권한 철회 후 읽기 거부 |
| 상자 적중이 실제 표면이다 | 주 화면의 첫 적중과 원본 면 대응을 사용한다. 후보를 다 본 뒤 16개를 고른다 | [거대 구조물](analysis.ko.md#lattice)의 기본 16셀은 2,433,109픽셀 중 2,267,054개가 범위 밖이다. 회전 상자만 쓰면 양수는 3,644개다 |
| 더 세밀한 셀이 한 개라도 생기면 전체를 바꾸면 된다 | 기준 지분을 먼저 정하고 같은 지분에서는 한 생산자만 읽는다 | [사막](evidence/01/lattice.json)의 (1293,457)에서 0.805108 → 0.084095. [검산](fixtures/02/energy.mjs)에서 부모·자식 유효 조합 256개 확인 |
| 확산 지지율 0이면 간접광 변화도 없다 | 확산·반사·화면 효과를 각각 제외하고 복원한다 | [01 분리 실험](analysis.ko.md#gpu)의 WebGPU 거대 구조물 3셀에서 16,510픽셀의 차이가 반사만으로 재현됐다 |
| 실행 요청과 게시 횟수로 V가 동작했음을 알 수 있다 | 요청, 실제 계획, 유효 읽기, 기여, 완료, 표시를 각각 증명한다 | [측정 검산](fixtures/02/metrics.mjs)에서 전 구간 대체는 `policy.incomplete`, 표시 증거 부재는 `display.unknown` |

<a id="authoring"></a>
## 1. 한 장면과 교체 가능한 조명 정책

[촬영 입력](../../../../examples/rendering/spatial-scan/hybrid-observations.ts)에서 얻은 `FixedFrame`을 한 번 고정한다. A01은 `offline.output(frame, offline.realtime())`의 원래 대기와 표시를 보존한다. A는 `lighting.direct()`, B는 `lighting.progressive()`를 쓴다. V와 B에는 같은 `lighting.horizon()`, `lighting.horizonExposure({ stops: 5.75 })`와 기존 표시용 `aerial()`을 적용한다. A·B·V의 광원·재질 바인딩, 직접 그림자, 하늘, 노출, 카메라, 절단, 변위, 크기는 [공통 투영기](../../../../packages/rendering/src/lighting/project.ts)에서 맞춘다. A의 화면 효과 차이는 따로 검사한다.

[policy.mts](fixtures/02/policy.mts)는 실제 `render.defineFeature`와 `render.parameter`로 후보를 만들고 기존 역할의 `build`를 재사용한다. `receivers`·`history`는 이 시험에서 빈 실행부를 갖는다. [frames.mts](fixtures/02/frames.mts)는 A01·A·B·V의 입력, V의 편집·원복과 R의 두 출력 계획을 확인한다. **이 문서를 실행한 B를 V로 보고할 수 없다.** 아래는 03에서 같은 합성으로 제공할 공개 표기다.

```ts
import { render, type Document } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as features from '@everlight/rendering/features'

const base = render.define('lighting.progressive', lighting.direct(), render.compose(
  lighting.volume(), lighting.capture(), lighting.visibility(),
  lighting.irradiance(), lighting.reflection(), lighting.refresh(),
))
const field = render.define('lighting.virtualized', base, render.compose(
  lighting.receivers({ source: 'visible', maxErrorM: 0.005 }),
  render.override(lighting.volume({ spacingM: 2, levels: 3, placement: 'surface' })),
  render.override(lighting.refresh({ targetMs: 2, maxAgeMs: 500, priority: 'uncovered' })),
  render.override(lighting.irradiance({ order: 2, reconstruction: 'surface' })),
  lighting.history({ maxLagTicks: 1 }),
))
const sum = render.define('study.sum', field, render.override(lighting.refresh({ priority: 'sum' })))
const current = render.define('study.current', sum, render.remove('lighting.history', 'feature'))
const restored = render.define('study.restored', render.parse(render.serialize(current)),
  lighting.history(), render.override(lighting.refresh({ priority: 'uncovered' })))

const finish = (p: Document) => render.define(p.id + '.proof', p,
  features.clusteredLights({ lights: 128, columns: 20, rows: 18, slices: 32 }),
  features.colorGrading({ exposure: -3.75, contrast: 1.24 }),
)
const survey = (id: string, p: Document) => finish(render.define(id, p,
  lighting.horizon(), lighting.horizonExposure({ stops: 5.75 })))
const policies = { A: finish(lighting.direct()), B: survey('survey.hybrid', base),
  V: survey('survey.virtual', restored) }
```

두 장면 모두 `lighting.projector().project(frame, policy, bindings)`와 `scan.rasterBindings(frame)`을 쓴다. 실제 뷰에서는 투영기 하나를 유지하고 종료 시 `dispose()`한다. R은 `observations.reference(view)`의 정지 계획에서 출발해 같은 원본과 카메라로 오프라인 경로를 사용한다. 이동은 해당 틱의 새 입력으로 계획한다. 시드 1306·1879 각각 256 SPP다. 래스터의 근사 광원을 R에 재삽입하지 않는다.

| 역할과 버전 | 입력과 의미 | 연결 시 판정 |
| --- | --- | --- |
| 기존 `lighting.progressive()`, `lighting.direct()` | 기존 인자만 쓰면 기존 버전과 직렬화 유지 | 편의 함수와 펼친 선언의 바이트·슬롯·선행 패스 비교. A01·A·B에는 새 관측 할당 0 |
| 신규 `lighting.receivers@1` | `visible`, 위치 오차 상한 0…0.005 m. 나머지 정확도는 아래 고정 규격 | 표면 주소와 수요. 각 요구 속성마다 작성자 한 명 |
| 확장 `lighting.volume@2` | `placement = grid \| surface`. 기본 간격 2 m, 3계층 | 주소와 배치만 소유. `surface`는 수신면 필수 |
| 확장 `lighting.refresh@2` | `priority = ordered \| sum \| uncovered`. 2 ms, 500 ms | 순서만 소유. 면적 순위에는 수신면 필수 |
| 확장 `lighting.irradiance@2` | `reconstruction = grid \| surface`, SH 차수 2 | `surface`는 표면 배치 필수. `probe.irradiance` 공급자 한 명 |
| 기존 `capture`·`visibility`·`reflection` | `capture`는 필수. `visibility`는 `moments` 또는 `distance`, `reflection`은 선택 | 가시성을 빼면 `lighting.support` 기본값 0으로 국소 확산을 끈다. 반사를 빼면 세 필터와 지역 정반사를 뺀다 |
| 신규 `lighting.history@1` | 직전 승인된 뷰 하나, `maxLagTicks = 1` tick | 제거하면 수요 힌트만 사라진다. 현재 표면의 지분·월드 셀·거리·광량은 동일 |

`lighting.virtualized()`는 `field`의 편의 함수다. 기존 ID별 정의에서 **새 인자가 있는 호출만** 버전 2 정의로 보낸다. 생략된 기존 인자는 기존 기본값을 쓴다. 중간 대조군은 동일한 버전 2 안에서 비교한다. 정책 선택과 무관한 장치, 시계, 세션, 권한, 작업 함수는 호스트가 관리한다. 새 코어 연산이나 장면별 분기는 없다.

**직렬화와 연결은 별도로 검사한다.** `render.parse` 후 원본의 정의 연결이 남는다고 가정하면 `render.withParameters`가 `render.definition`으로 실패한다. 공개 정의로 새 값만 만들고 `render.override`한다. 03은 `lighting.compose` 진입과 역직렬화된 계획의 컴파일 전 동일한 검사를 실행한다. 역할 ID·버전·매개변수 집합·단위·범위·참조와 실제 확장된 읽기·쓰기 선언의 일치를 검사하고, 필수 생산자 4종(volume, capture, irradiance, refresh)은 함께 요구한다. 잘못된 정의는 경로와 사유를 반환하고 직전 유효 계획을 유지한다.

- 기존 오류는 중복 `render.duplicate`, 누락 `render.lighting.role`, 범위 `render.parameter`다. 검산기의 `unit.*`, `version.*`, `placement.grid`는 03에 전달할 거부 사유다. `maxErrorM`의 단위를 ms로 바꾸면 구조 파싱 뒤 의미 검사에서 거부한다. m↔m², lx↔cd/m²도 같은 숫자로 바꿔 끼울 수 없다.
- [표시와 진단](../../../../packages/rendering/src/lighting/layers.ts)은 동일한 공급자에서 뽑은 조도·지지·기여 행을 읽는다. 컴파일러가 슬롯 서명·단위·정규화된 본문·의존 모듈·읽기 자원 버전·진단 출력의 대응을 묶어 증명한다. **이름만 바꾼 동등한 모듈**은 허용한다. 별도 구현은 같은 계산에서 진단을 내보내는 선언이 필요하다. 이름이 같아도 다른 식·다른 행·증명 누락이면 측정을 거부한다. [기존 검사에서 거부한 경우](evidence/01/composition.mjs)를 회귀 입력으로 쓴다.

<a id="surface"></a>
## 2. P0 · 월드 판과 수신면

### 표시와 GI를 같은 판에서 독립적으로 선택한다

1. 호스트가 확정된 입력에 `observation.authorize`와 `observation.pin`을 적용한다. `source, scope, generation, revision, at, producerClock, originRevision, frameOfReference`와 허용 필드·권한 수명을 고정한다. `representation.version(read)`의 `clock, origin, frame`은 뒤 세 필드에 대응한다. 시뮬레이션 틱과 제출 순번, 장치 완료 시각을 섞지 않는다.
2. `representation.compile`은 공급자·요구·영향 경로를 정적 선언당 한 번 구성한다. `observation.match`의 속성·손실·조건·단위·상한·지연을 통과한 경로에 `representation.plan`을 적용한다. 실제 읽기에는 `current`만 쓴다. `desired`와 `needs`는 준비 요청이다. 표시 선택을 먼저 승인하고 직접 경로를 제출한다. 읽을 자료가 모두 있으면 `representation.open`, 페이지가 필요하면 `representation.stream`을 쓴다.
3. 한 계획에서 소비자 전원을 기다리면 선택적인 GI가 표시를 막는다. 같은 스트림에서 요청을 교체하면 이전 페이지가 사라진다. 따라서 표시용 세션과 GI용 세션의 선택·유지 집합을 분리한다. 표시의 `prepare`를 GI가 덮지 않는다. GI는 속성·품질이 같은 두 뷰 요청을 묶어 `query`한다. 검색 상한 256을 기본으로 하고 `waiting`·`unsatisfied`·탐색 한도·비용 미상은 사유와 함께 보류한다. 독립적인 다음 묶음은 계속한다.
4. 소스 바이트, 디코딩 결과, 장치 페이지의 소유자는 호스트다. 같은 내용·형식·권한 범위·장치 세대에 대한 로드와 물리 할당만 합치고, 소비자별 읽기 임대는 따로 유지한다. `stream` 두 개가 자동으로 상주량을 공유한다고 가정하지 않는다. 페이지 도착은 대기 상태를 만들고 다음 경계에서 공개한다. 선택이 만료되면 논리 읽기는 즉시 중단하고 물리 회수는 이전 제출의 마지막 완료까지 늦춘다.
5. 같은 `read`여도 페이지 소유권이 바뀔 수 있다. **읽기 직전, 생산 완료, 게시 직전**에 권한과 현재 페이지·필드·세대를 각각 검사한다. 선택을 넘겨 장시간 작업할 때는 그 입력의 불변 스냅샷과 임대를 작업에 묶는다. 새 판에서 재사용하려면 현재 권한으로 동일한 의존 내용을 다시 증명한다. 지연된 결과의 판 번호를 바꿔서 채택할 수 없다.

[표현 시험](fixtures/02/sources.mjs)의 `voxel.display@1`은 표시 선택 수명을 관찰할 작은 입력이다. 같은 판에서 `mesh.intersect@1`은 면 0과 거리 2 m를, `voxel.integrate@1`은 투과율을 낼 수 있다. [01 광선 시험](evidence/01/representation.json)의 두께 2 m, 소광계수 ln 2 m⁻¹인 복셀의 투과율은 0.25다. 둘을 바꾸거나 권한이 없는 필드를 추가하면 거부한다.

| 공급 자료 | 허용하는 용도 | 요구하는 증명 |
| --- | --- | --- |
| 네이티브 깊이·기하 법선·피복·면 대응 | 현재 시야의 수요와 화면상 지분 | 동일한 제출·카메라·절단·변위·첫 적중. 화면 뒤 가림은 별도 검사 |
| 원본 또는 대응이 보증된 메시 | 위치, 양면 구분, 광선 교차, 장벽 판정 | 면 소유권과 재질·경계 일치. 빛은 광원·재질과 결합한 실제 캡처에서만 획득 |
| 점·서펠 | 후보 집계와 방향이 보장된 국소 근사 | 점만 있으면 위치 힌트. 서펠은 법선·유효 원판·오차가 필요한 범위를 덮어야 한다. 구멍 너머의 연결을 추론하지 않는다 |
| 복셀·밀도 | 보수적으로 빈 구간 건너뛰기, 한정된 구간의 투과율 | 길이 m, 소광계수 m⁻¹, 적분 구간 일치. 점유 미상은 통과 금지. 면 ID·조도 대체 불가 |
| 통계·이력 | 작업량과 후보 순서 | 평균이나 추정치는 경계·가림·현재 지지율을 확정하지 못한다 |

`representation.augment`는 같은 조건에서 빠진 속성만 더한다. 이미 있는 법선, 다른 기준계·절단을 거부한다. `representation.replace`는 원본 부분 집합의 합집합이 정확히 같고 각 부분의 소유자가 하나여야 한다. 중복·누락·범위 밖은 오류다. 준비·경계·재질 중 하나가 거짓이면 자식들을 함께 보류하고 여전히 유효한 부모만 남긴다. 이는 기하의 소유권 규칙이다. P3의 부모 보충은 기존 화면의 지분을 읽으며 기하를 겹쳐 그리지 않는다.

<a id="representation"></a>
### Virtualized Representation과 공동으로 실행하는 경계

[통합된 표현 모듈](../../../../packages/rendering/src/representation/index.ts)의 소비자로 GI를 연결한다. **표현 모듈은 요청한 정보를 보증하는 입력을 선택하고, 조명 캐시는 그 입력으로 완료한 빛을 관리한다.** 기하 페이지가 준비됐다는 사실로 조명 셀의 완료를 대신할 수 없다. 아래에서 기존 함수와 03에서 연결할 동작을 나눈다.

| 단계 | 이번에 통합된 경로 | GI가 추가로 보증할 것 |
| --- | --- | --- |
| P0 표시와 관측 | [표시 그룹](../../../../packages/rendering/src/integration/group.ts)이 `open → publish → prepare`에서 받은 선택을 제출에 연결한다. 호스트 모듈의 `representation.selected(context)`가 바로 그 선택을 읽는다 | 그 제출에서 나온 깊이·면·피복에만 대응 번호를 붙인다. GI의 `representation.query`는 표시 선택이나 이력을 전진시키지 않는다 |
| P1 후보와 비용 | [`representation.plan`](../../../../packages/rendering/src/representation/planner.ts)이 같은 요청 묶음 안의 페이지, 전환 중 공존하는 자료, 읽기·전송·작업 비용을 계산한다 | 적격 표현들에 대해 P1의 신규 지지 면적을 비교한다. 서로 다른 계획 사이의 물리 할당과 전송 중복은 공용 호스트에서 제거한다 |
| P2 주소와 대체 | [`augment`와 `replace`](../../../../packages/rendering/src/representation/composition.ts), [Copperbend의 인스턴스 페이지](../../../../examples/rendering/copperbend/selection.ts)를 따른다 | `instancePage`·`instanceBuffer`의 밀집 배치는 순서가 바뀔 수 있다. 인스턴스의 안정된 원본 ID를 레코드에 넣고 재배열 후에도 같은 주소로 찾아야 한다. 위치나 속성의 실제 변경은 새로 판정한다 |
| P3 복원 | [`points.display@1`, `surface.filter@1`, `voxel.display@1`](../../../../packages/rendering/src/representation/providers.ts)이 화면에 필요한 속성을 공급한다 | 화면 피복과 체적 투과를 조도 지지율로 승격하지 않는다. 원본 면 대응이 없는 대체 표현은 직접 표시를 유지하고 그 지분을 미확인으로 남긴다 |
| P4 의존과 게시 | `program.affected`, [`representation.published`](../../../../packages/rendering/src/representation/stream.ts), `query.valid()`로 변경된 경로·임대를 확인한다 | 면·광선 구간·미스 경로와 생산 티켓의 역참조를 유지한다. 생산 중 필요한 입력이 만료되면 게시 전에 `cache.cancel(ticket)`한다. 이미 완료한 셀은 현재 권한과 내용의 동등성을 다시 확인한다 |
| P5 제출과 메모리 | [`createBufferResidency`](../../../../packages/rendering/src/representation/residency.ts), [렌더러의 `residency` 옵션](../../../../packages/rendering/src/host/types.ts), [공통 전송 한도](../../../../packages/rendering/src/host/uploads.ts)를 재사용한다 | 동일 장치 세대의 페이지와 즉시 업로드는 같은 전송 한도를 쓴다. GI 전용 한도를 추가 발급하지 않는다. 조명 아틀라스와 CPU 복사본을 포함한 128 MiB 상한은 별도로 합산한다 |

**두 장면에서의 선택.** 거대 구조물의 다리가 멀어져 점군이나 대체 형상으로 표시돼도 얇은 난간 뒤 벽의 앞뒤는 원본 대응이 있는 메시로 확인한다. 검은 사막에서는 통계로 넓은 능선의 우선순위를 예상할 수 있지만 실제 배치는 변위가 적용된 첫 적중에 둔다. 밀도 자료가 있는 경로에만 복셀 투과율을 적용한다. 장면에 없는 점군·복셀·통계 파일은 요구하지 않는다.

[작은 숲의 네 질의](../../../../skills/everlight/scripts/grove.mjs)는 이 구분을 점검하는 공통 회귀 입력이다. 중심 광선의 거리 4 m, 점 ID `leaf`, 투과율 약 0.25, 피복률 0.75가 옆 광선에서는 각각 미적중·미선택·1·0.75다. 고정 면적의 피복률만으로 광선이 어디를 맞혔는지 결정할 수 없다. [서펠 질의](../../../../packages/rendering/src/representation/providers.ts)의 `surfaceHit`에도 원본 삼각형 `face`는 없다. 이 값을 요구하는 소비자에게는 별도 대응 증명이 필요하다.

**비용을 비교하는 순서.** `current`가 만족해야 할 정확도와 거리·속성 요구를 먼저 고정한다. [기존 선택 시험](../../../../packages/rendering/tests/representation-planner.test.ts)처럼 같은 측정 프로필의 CPU·GPU·준비 비용이 있는 후보만 자동 전환에 사용한다. `(기존 비용 − 새 비용) × 남은 사용 횟수 > 준비 비용`일 때만 전환한다. 예를 들어 0.2 ms 절감과 3 ms 준비 비용이면 15회에서 유지하고 16회에서 전환할 수 있다. 미측정은 기존 적격 경로 유지 또는 보류다. 표현 대안을 고르는 비용과 16개 조명 주소를 고르는 면적 점수는 별도로 기록한다.

**한 물리 페이지와 두 읽기 임대.** [실행 시험](fixtures/02/residency.mts)은 `voxel.display@1`과 `voxel.integrate@1`을 한 `representation.compile` 선언으로 묶는다. 표시와 좌우 GI 질의는 같은 두 칸의 밀도를 읽는다.

1. `representation.stream`에서 불러온 호스트 자료와 장치에 올라간 자료를 구분한다. 같은 장치·권한 등급·내용·출력·형식에 대해 표시와 GI가 각각 `owner.reserve`한다. 물리 비용은 `owner.reservationSize`의 정렬·패딩까지 센다. 새 할당을 예약하기 전에 공용 원장에서 여유를 확인하고 실패하면 부분 예약을 되돌린다.
2. 표시 그룹에서 여는 `begin(seq)`를 따른다. 단독 호출이면 호스트가 같은 제출 경계에 한 번 연다. `advance`는 남은 전송 한도 안에서만 호출한다. 장치 완료를 받은 **다음 경계**에 `publish`한다. 같은 경계에서 완료를 기다리는 방식은 주 화면 경로에서 금지한다. 시험의 `flush`는 이 순서를 재현하기 위한 대기다.
3. 소비자마다 `representation.published(owner, read, leases)`를 만든다. `pages[].ready=true`만으로 읽을 수 없다. 값이 같은 다른 `pin`도 기존 임대로는 거부한다. 페이지 집합이나 판이 바뀌면 기존 발행 시점의 임대 목록을 수정하지 않고 새 증명을 만든다. 기존 표시 제출은 완료까지 유지한다.
4. 임대의 논리적 `release`와 장치의 `complete`를 나눈다. `owner.submit`에서 받은 토큰은 해당 장치 작업의 실제 완료와 연결한다. GI 임대만 해제하면 그 질의가 즉시 만료되고 표시 선택은 유효하다. 마지막 화면 사용자가 닫혀도 제출이 남으면 회수 대기다. 장치 손실 시에는 기존 임대를 폐기한다.

| 기록 장치 시험 | 입력 | 실제 전송 합계 | 공유한 물리 버퍼 | 마지막 완료 뒤 점유 |
| --- | ---: | ---: | ---: | ---: |
| WGSL | 8 B | 8 B | 1개 | 0 B |
| GLSL | 8 B | 16 B | 1개 | 0 B |

두 결과의 차이는 GLSL 경로의 RGBA32UI 정렬이다. 시험은 기록 장치의 실제 버퍼 일치와 자료 읽기, 합성한 제출·예산 이벤트를 검사한다. `lighting.memoryBudget`에 같은 물리 할당으로 청구하는 연결은 시험 코드가 수행한다. **제품에서 남은 일**은 표시·GI·조명 작업을 실제 제출과 완료 통지에 연결하고 전체 동시 점유를 측정하는 것이다. [Copperbend의 전송 실험](../../virtualized-representation/meadow.ko.md)은 이 두 장면의 GI 성능 근거로 합산하지 않는다.

### 첫 적중에서 후보를 만든다

- [호스트](../../../../packages/rendering/src/host/index.ts)에서 별도 개발 중인 `depth.ts`의 깊이 승인 정보와 [불투명 표면 관측](../../../../packages/rendering/src/features/geometry/observation.ts)을 재사용한다. 후자는 인스턴스 번호와 거리를 제공하며 사용 가능한 카메라·LOD에 제약이 있다. V는 **실제 가시성 패스**의 깊이 승자에 32비트 대응 번호를 함께 쓴다. 0은 배경, 유효 번호는 1부터다. 원본 면 번호 0도 유효하다. 제출별 표에서 배치·원본 패치·면 방향·재질·절단·변위 판을 찾는다. 원본 대응은 정점 분리 또는 동일 패치 단위의 정수 속성으로 전달한다.
- WebGPU와 WebGL 2 모두 기존 깊이·법선·재질을 읽는다. 정수 출력이 부족하면 동일한 draw 목록·선택·카메라·알파 검사로 깊이 동등 비교 패스를 사용한다. 동점 승자를 증명하지 못하면 해당 픽셀은 미확인이다. 깊이 반전·뷰포트·지터를 포함한 **실제 표본 행렬**로 역투영한다. 비유한 값, 비양수 거리, 배경, 투명 혼합, 미확인 피복을 앵커로 쓰지 않는다.
- 원본의 위치·변위·LOD·양자화 합산 오차 상한 5 mm, 재투영 경계 오차 0.5 활성 픽셀, 기하 법선 차이 5° 이하다. 방향을 적용한 같은 쪽이어야 한다. 알파 절단 결과와 피복 마스크는 정확히 일치해야 한다. **현재 증명의 허용 지연은 0틱**이다. 추정·누락·판정선을 걸치는 오차 구간은 미확인이다. 렌더 결과의 유효 표면 분모는 별도로 구하므로 미확인도 분모에서 빠지지 않는다.
- 네이티브 화면을 16×16픽셀씩 처리한다. 가장자리 바깥은 마스킹한다. 원본 패치·방향·재질·절단을 공유하고 모든 쌍이 깊이 차이 0.04 m 이하, 법선 5° 이하인 경우만 한 그룹으로 묶는다. 픽셀 순서대로 최초 호환 그룹에 넣는다. 세 점의 인접 차이만으로 두 끝을 합치지 않는다. 각 그룹은 전체 256비트 마스크와 가장 작은 유효 픽셀의 위치·대응 번호·법선·깊이 요약을 가진다.
- 한 번에 뷰당 최대 **256타일 × 4그룹 × 64 B = 64 KiB**의 요약만 전달한다. 그룹당 4모서리 × 3계층, 최대 12,288개 주소 참조다. 64 B에는 마스크 32 B, 타일·대표 픽셀·대응 번호·깊이 범위·법선·개수와 상태 32 B를 쓴다. 카메라와 판은 묶음 헤더다. WebGPU는 작업 그룹과 비동기 복사, WebGL 2는 같은 규칙의 조각 패스와 두 출력 버퍼 교대·비동기 읽기를 사용한다. 주 화면의 전체 픽셀을 CPU로 왕복하지 않는다.
- 상한은 **요청 생성**에만 적용한다. 1타일에 256그룹이 있어도 다음 순번과 미처리 수를 유지한다. 그룹이 6개면 4개 다음에 나머지 2개를 먼저 본다. 타일은 가장 오래 미방문한 순서, 같은 시각은 행 우선이다. 새 입력에서 사라진 마스크는 버리고 재관측한다. 넘침·대기·영구 거부를 따로 기록한다. 카메라가 빨라 처리하지 못한 면의 기여는 0이다.

<a id="controls"></a>
## 3. P1~P3 · 16셀 대조군과 표면 주소

[선언 시험](fixtures/02/policy.mts)에서 각 인접 조건의 **바뀐 역할이 정확히 하나**인지 비교한다. B 원본의 5×5 상자 탐색, 처음 8개와 16개, 가상의 32개 결과는 [진단 기준](evidence/01/lattice.json)에 보존한다. 아래 실험에서 시작부터 B와 V를 통째로 바꾸면 세 효과를 분리할 수 없다.

| 비교 | 고정할 자료 | 유일한 변경 | 보고할 값 |
| --- | --- | --- | --- |
| P0 | A01·A·B와 같은 `FixedFrame`, 실제 첫 적중 분모 | 관측 켜기·끄기 | 누락, 면 대응, 타일 초과, 직접 표시와 조작 |
| P1 | 같은 수신면 원장, 기존 격자 중심·가중식, 비용·기한·16자리 | `refresh.priority`만 ordered → sum → uncovered | 선택 순서·보류 주소·신규 면적·예상 및 실측 비용 |
| P2 | P1에서 선택한 **동일 16개 논리 요청**·순서·간격·시간, 기존 앞면·거리·삼선형 복원식 | `volume.placement`만 grid → surface | 중심 이동 전후의 거리·앞뒤·장벽·양수·0.8 이상 분포. 위치별로 새로 캡처 |
| P3 | P2의 이동한 위치·면 분할·SH·거리·시간·완료 표와 읽기 행의 동일 스냅샷 | `irradiance.reconstruction`만 grid → surface | 기존 가중치와 새 `c`, 실제 선형 I, 각 지분의 출처. 추가 생산 0 |

원장에는 표면 주소마다 짝지은 격자 중심과 표면 기준점을 저장한다. 기존 격자 중심은 기준점이 속한 반열린 3차원 셀의 중심이다. 같은 격자 중심에 여러 요청이 대응하면 P1·P2의 대조 표본은 정렬 전 동일 중심당 안정된 대표 하나만 남기고 나머지는 별도 충돌로 센다. P2 이동 불가 자리는 빈 채로 유지한다. 16개 미만이면 실제 개수와 빈 자리를 공개한다. 실험 외 V의 월드 공유 기준은 표면 주소다.

**고정 평면 시험.** [독립 계산](fixtures/02/energy.mjs)은 `z=1.6 m`, 법선 +Z인 평면에 간격 2 m로 4×4개 주소를 두고 (4,4,1.6)에서 읽는다. 16개 격자 중심은 `z=1`이라 전부 뒤쪽이다. 새 위치는 `z=1.85`다. 각 주소에 같은 합성 조도를 유지하면 기존 식은 `(0 lx,0) → (8.5 lx,0.875)`, 같은 이동 행을 고정한 새 식은 `(8.5 lx,1)`이다. 이는 거리와 지분의 효과를 구분하는 검산이다. 두 장면의 조도 개선율은 실기에서 따로 측정한다.

### P1 · 모든 허용 후보에 점수를 매긴 뒤 자른다

`C(t,S)`는 뷰별 마스크 t에서 선택 집합 S가 지지할 것으로 예상하는 비율이다. 현재 완료한 유효 셀에서 시작한다. 겹친 픽셀·지분은 한 번만 센다. 미확인 경로는 확정 지지율에 들어가지 않는다.

```text
gain(j) = Σt |t| × max(0, C(t, S ∪ {j}) − C(t, S))
score(j) = gain(j) / remainingGpuMs(j)
```

`ordered`는 원래 열거 순번, `sum`은 이미 고른 집합을 빼기 전의 지지량 합이다. `uncovered`는 하나를 고를 때마다 영향받은 마스크의 점수만 갱신한다. 전체 허용 후보를 모은 뒤 고유 주소 최대 16개를 고른다. [고정 시험](fixtures/02/surface.mjs)은 앞 60픽셀을 똑같이 덮는 A·B, 1픽셀씩인 14개, 마지막에 새 30픽셀을 덮는 C다. 같은 비용이면 A 다음 C다. 세 방식이 덮는 고유 면적은 각각 **74, 103, 104픽셀**이다. 이는 합성 입력의 기대값이다.

같은 주소의 뷰별 기여를 분리한 채 생산 하나로 합친다. 임대와 기한을 위반하지 않는 범위에서 500 ms 이상 기다린 가시 무효 항목의 최초 요청 시각, 가장 오래 양보한 뷰, 새 노출·변경, 점수, 안정된 주소 순으로 정한다. 같은 요청의 재등장은 나이를 초기화하지 않는다. 한 뷰를 닫아도 다른 뷰의 기한을 보존한다. 비용은 미완료인 전송·캡처·투영·필터별 최근 유효 표본의 p95 합이다. 모르는 작업은 점수 경쟁에서 떼어 내고 별도 예산으로 한 단위를 측정한다.

### P2 · 카메라가 움직여도 같은 벽을 찾는다

```text
address = (world scope, generation, originRevision, frameOfReference,
           stable placement, original patch, side, chart revision, level, iu, iv)
s = spacingM × 2^level        // 기본 2, 4, 8 m
(iu, iv) = floor((u, v) / s)  // 음수도 내림. 경계는 작은 쪽 포함, 큰 쪽 제외
```

- 원본 연결 성분에 안정된 면 순서와 기준계로 국소 평면을 잡는다. 법선 5°·평면 잔차 5 mm, 재질, 절단, 연결 경계를 넘으면 분할한다. 기준 축은 기준 법선에 가장 덜 평행한 월드 축(X,Y,Z 순 동률)을 접평면에 투영해 정한다. 기준점은 해당 원본 패치의 고정 정점이다. LOD·카메라·임시 삼각형·장치 행이 기준을 바꾸지 않는다. 대응을 잃으면 새 주소를 발급한다.
- 모서리 기준점에서 원본 표면으로 되투영한 점을 `p`, 열린 쪽 기하 법선을 `n`이라 한다. 검증된 빈 거리 하한 `d`에 대해 `δ = min(s/8, d/4)`, 위치는 `p + δn`이다. `δ < 0.02 m`, 방향 미상, 장애물 관통, 패치 밖이면 거부한다. 열린 경로도 검사 반경 안에서 증명한 유한 하한을 쓴다. 2 m 간격에서 `d=1 m`면 0.25 m, 8 cm면 2 cm, 2 cm 틈은 거부다.
- 기준점부터 캡처까지와 캡처부터 맡을 영역까지의 경로를 증명한다. 이동 전후와 그 사이의 범위 및 그림자 영향까지 다시 검사한다. 반대쪽 격자 셀을 벽 너머로 운반하지 않는다. 새 위치는 빈 쓰기 행에서 시작한다. 국소 평면의 최대 지지 거리는 `√2 s`, 캡처 방사 거리 한도는 기존 `64s`다. 두 반경은 용도가 다르다.
- 움직임·기준계 변경·표면 분할 단절은 기존 판을 제외한다. 재질·광원 변경은 주소가 같아도 의존 판을 갱신한다. 자료가 부족하면 검증된 격자 대조군 또는 직접 경로를 명시하고 V 지지율로 세지 않는다.

<a id="energy"></a>
## 4. P3~P4 · 같은 면의 빛과 거리만 읽는다

### P3 · 미확인, 부분 지지, 암실

기준 계층부터 접평면 정사각형의 소수 좌표 `(u,v)`를 구한다. 모서리별 지분은 `[(1−u)(1−v), u(1−v), (1−u)v, uv]`다. 합은 1이며 면 밖인 모서리도 지분을 남긴다. 계층 선택과 분할은 **준비 상태를 읽기 전** 고정한다.

각 모서리에 자식 → 바로 위 부모 → 최상위 순으로 고유한 후보 사슬을 둔다. 상위 계층에서는 해당 위치에 가장 가까운 모서리를 쓰고 동률은 주소로 푼다. 해당 지분이 맡는 영역 전체가 같은 원본 패치·방향의 유효 반경 안에 있고 경계와 가시성을 증명할 때만 보충할 수 있다. 여러 지분이 같은 부모를 읽어도 각 지분은 한 번만 쓴다. 동일한 입력·분할·유효 부모를 유지하는 동안 새 자식이 도착해서 다른 지분의 지지가 내려가면 실패다. 퇴거·가림·판 변경은 별도 사유로 집계한다.

```text
qᵢ = 1  해당 지분에 유효한 첫 후보가 있음
     0  없음
c  = Σ bᵢ qᵢ
E  = (Σ bᵢ qᵢ Eᵢ) / c   (c > 0), 그 외 0
표면에 전달할 조도 = h × 화면 조도 + (1−h) × ((1−c) × 하늘 조도 + c × E)
```

`qᵢ`는 v1에서 이진 값이다. 세대·판·공개 완료·정확도·앞뒤·같은 면 연결·방향별 관측이 모두 필요하다. 법선은 기하 대응을 먼저 검사하고 실제 조도 평가는 표면의 셰이딩 법선으로 한다. 가시성 공급자가 없거나 16개 중 한 방향 표본이라도 미관측이면 그 구역은 사용할 수 없다. 실제로 측정한 검은 빛의 유효도는 유지한다. 경로가 벽을 통과하면 다른 면에서 빛을 가져올 수 없다. 물리적인 차폐·투과는 입사광에 반영한다. 타일 예측, 시간 이력, SH 계수 크기와 화면 효과는 `qᵢ`에 더하지 않는다.

| 고정 입력(각 ¼) | 조건부 E | c | 판정 |
| --- | ---: | ---: | --- |
| 전부 미관측 | 0 lx | 0 | 기본 하늘만 남는다 |
| 4·8 lx, 둘 누락 | 6 lx | 0.5 | 누락된 면적 ½ 유지 |
| 위 입력에 부모 12 lx가 빈 한 몫 보충 | 8 lx | 0.75 | 4 lx 자리에 겹친 부모 99 lx 무시 |
| 모두 유효한 0 lx | 0 lx | 1 | 지역 암실, 하늘 보충 없음 |

셋째 행에서 `h=0.25`, 화면 20 lx, 하늘 2 lx이면 9.875 lx다. [표면 슬롯](../../../../packages/rendering/src/features/lighting/shade.ts)에 `(E,c)`를 공급하고 `1/π`와 재질 응답은 표면에서 한 번 적용한다. 정반사는 `environment.probes`의 거칠기별 가중 휘도와 남은 하늘을 유지하고, 별도 가시성·상자·행을 확인한다. 확산 `c`로 반사를 끄지 않는다.

**기존 함수의 정보 한계.** `probe_irradiance(p,n)`만으로 겹친 면의 원본 ID를 구별할 수 없다. V의 화면용 공급자는 승인된 카메라로 p를 같은 픽셀에 재투영하고 깊이·방향과 대응 번호를 확인한다. 동점·화면 밖·얇은 재질의 검증 안 된 뒷면은 지지 0이다. 표면의 앞뒤와 무관한 위치 근접만으로 동일성을 허용하지 않는다. 캡처에서는 카메라 화면의 표를 참조하지 않는다. [기존 복원 코드](../../../../packages/rendering/src/lighting/projection.ts)의 B 식은 유지한다. V는 하나의 순수 계산에서 표시용 값과 진단용 지분·행을 함께 파생한다.

### P4 · 광량의 원천과 원자적 게시

1. 월드 공간 6면 각각 16×16의 선형 RGB 입사 휘도(cd/m²)와 방사 거리(m)를 기록한다. 카메라 노출·톤 매핑은 제외한다. [구면 기저](../../../../packages/rendering/src/features/lighting/sphere.ts)의 방향 순서와 입체각 가중치를 사용한다. 총 입체각 4π로 정규화하고 0·1·2차 대역에 각각 π, 2π/3, π/4의 코사인 적분을 한 번 적용한다. 조도 SH는 RGB 9개이며 음수 계수도 보존한다.
2. 면마다 4×4 거리 구역에 16개씩 모은다. `D=64s`, 저장값은 `mean(r)/D, mean(r²)/D², observed, open`이다. 읽을 때 m·m²로 복원한다. 끝까지 열린 광선은 거리 D와 열린 표식을 갖고 누락은 관측 수에 들어가지 않는다. 장벽을 넘지 않는다는 메시 또는 동등한 보수적 구간 증명이 우선한다. `distance`는 전부 열림 또는 `r ≤ μ+0.02 m`일 때만 허용한다. `moments`는 초과 시 `σ²=max(m₂−μ²,0.0004 m²)`, `p=σ²/(σ²+(r−μ)²)`를 계산한다. v1은 `p≥0.95`와 구간 증명이 함께 있을 때만 해당 후보를 허용한다. 모멘트로 미확인 공간을 열지 않는다. 임계값은 설계 입력이며 03의 벽 시험 대상이다.
3. V는 1회 반사까지만 생산한다. [기존 캡처](../../../../packages/rendering/src/lighting/policy.ts)가 이전 조도와 하늘을 섞는 지점을 분리한다. `lighting.compose`가 수신면을 연결한 계획에서 캡처용 모듈의 의존 목록과 본문을 함께 구성한다. B의 기존 모듈을 보존한다. V의 캡처에서는 이전 셀·쓰는 행·뷰 이력을 읽지 않는다. 열린 방향의 환경광은 지역 조도에 포함되고 기본 하늘은 `1−c`에만 남는다. 표면에서 반사된 태양과 광원의 응답을 담되 카메라가 직접 본 하늘·발광, 직접광은 다시 가산하지 않는다.
4. 같은 발광체와 근사 광원을 선언된 기여 원천으로 연결한다. 직접, 다른 표면을 거친 확산, 거울 방향의 반환을 경로별 한 번만 허용한다. 직접광용 프록시가 대표하는 발광체는 같은 직접 경로에서 제외한다. 동적 신호의 간접 응답을 분리할 수 있으면 단위 세기의 선형 응답을 현재 세기로 평가한다. 분리가 불가능하면 영향을 받은 빛을 즉시 무효화해 다시 캡처한다. `lighting.staticLocal`이나 장면 이름만으로 모든 광원을 일괄 재가산하지 않는다.
5. 한 셀은 **6면 + SH·거리 투영 1 + 선택한 반사 필터 3 = 10개**의 논리 단계다. 반사 제거 시 7개다. 필터의 입력도 같은 묶음이다. 공유 임시 큐브를 덮어쓸 수 없으므로 v1에서는 한 임시 세트에 한 생산자만 둔다. 병행하려면 별도 세트 전체를 먼저 예약한다. 여러 단계를 한 번에 제출해도 선행 자원·완료 검사는 유지한다.

| 시점과 소유자 | 검증과 효과 |
| --- | --- |
| 월드의 `lighting.cache` | `demand(view, addresses, nowMs)`로 뷰별 수요를 교체한다. `request` 한 건에 장치·세션·월드·형식·셀·슬롯·세대·의존 판·요청 번호·양 뱅크를 묶는다. 호스트가 관측 권한·페이지·위치·광량 의존 지문을 추가로 보관한다 |
| 장치 제출 | 16슬롯, 32행, `row=2×slot+bank`. 두 뱅크는 달라야 한다. 0…8열 SH, 9…104열 거리와 반사 필터의 행 번호를 대조한다. 제출한 읽기·쓰기는 `pin`하고 완료까지 고정한다. 미리 읽을 표에는 직전 게시 행만 넣는다 |
| 생산 완료 | 모든 면이 한 번씩, 유한한 SH 27성분·거리 구역 96개·관측 수·스케일·선언한 필터가 같은 티켓으로 끝나야 한다. 쓰기 완료 통지 후 `complete`한다. [현재 캐시](../../../../packages/rendering/src/lighting/cache.ts)의 면 비트만으로는 투영과 필터를 보증할 수 없다 |
| 다음 공용 경계 | 권한·페이지·판·기하·광원·요청·세대를 다시 검사한다. 실패 시 `cancel`하고, 쓰기 임대가 남으면 기다린다. `commit`으로 완료된 묶음만 한 번 바꾼 뒤 모든 뷰가 같은 읽기 표를 고정한다. 승인 전 원복 또는 장치 손실은 이전 콜백을 폐기한다 |

16개를 1단계씩 생산하면 160회다. 60 Hz의 2초는 120회라서 기존 한 제출 한 단계 제한으로 전부 새로 채울 수 없다. **수렴은 지지한 면적**으로 판정한다. v1은 허용량 내에서 여러 연속 단계를 예약하고 완료된 묶음만 게시한다. 행을 늘릴 때는 주소표, 타일 참조, 두 뱅크, 반사 텍스처와 진단 인덱스를 한 버전으로 바꿔야 한다. 17번째 주소를 0번으로 감아 쓰지 않는다.

<a id="lifetime"></a>
## 5. P4~P5 · 편집, 뷰 이력, 자원 예산

`program.affected(changedFields)` → 읽었던 페이지·공급 경로의 역참조 → 이동 전후를 잇는 전체 범위와 그림자·차폐 영역 → `lighting.impact` 순으로 계산한다. [기존 `lighting.intersecting`](../../../../packages/rendering/src/lighting/cache-edits.ts)은 격자 키 전용이다. 표면 주소에서는 같은 공간 교차 연산에 **실제 위치와 지지 영역**을 전달한다. 이전에 빗나간 광선도 포함한다. 경계를 증명할 수 없으면 해당 월드 전체에 적용한다.

| 변경 | 즉시 바꿀 것 | 재사용과 무효화 |
| --- | --- | --- |
| 시점·컷·창 크기 | 뷰 수요와 이력 | 같은 월드의 유효 셀 유지 |
| 거대 구조물 `gain` 1 → 0 → 1 | 고리와 근사 점광원 8개. 원본 키가 같아도 바인딩이 달라진다 | 거리 유지. 선형 응답이 보증된 항만 재평가하고 나머지 영향 광량·반사 제외 |
| 검은 사막 `sunSide` 1 → −1 → 1 | 태양과 직접 그림자 | 지형 거리 유지. 방향에 의존한 광량과 반사 전부 제외 |
| 근접 `seam` 6500 → 0 → 6500 | 발광 재질과 근사 점광원 8개 | 직접·반환 분리. 같은 원천의 선형 응답만 재사용. 꺼진 틈의 반사 잔류 검사 |
| 기하·알파·원본 대응 변경 | 이전 위치와 새 위치의 적중, 차폐와 미스 경로 | 영향 거리·빛·응답·반사 동시 제외. 미상은 전체 무효화 |

표의 장면 이름은 시험 입력이다. 구현은 기하·피복·재질·광원·응답의 **선언된 의존성**을 비교한다. `sourceKey` 단독으로 변경을 검출할 수 없다. 원복에도 새 요청 세대를 준다. 이전에 **완료한** 뱅크를 복원할 때만 권한·입력·위치·페이지 내용·의존 지문·형식·장치가 모두 같은지 확인한다. 중간 편집의 늦은 완료는 최초 값과 원복 값이 같아도 폐기한다.

**소유권.** 월드가 논리 주소와 의존 관계를, 장치가 물리 페이지·행·완료 통지를, 뷰가 카메라·크기·승인 순번·수요와 이력을 소유한다. 같은 장치와 월드의 두 뷰는 생산 한 건을 공유한다. 다른 장치에는 원본 내용만 재사용한다. 마지막 뷰 종료 시 미제출 작업을 취소하고 제출된 임대는 완료 뒤 회수한다. 장치 손실 시 `lose`로 세대를 바꾸고 새 장치는 직접 화면과 빈 주소표에서 시작한다.

**이력.** 승인되어 표시용으로 채택한 제출만 뷰 이력을 전진시킨다. 바로 전 틱의 동일 뷰·크기·기준계·면 방향·피복·패치에서 재투영 오차 0.5픽셀, 깊이 오차 5 mm, 법선 차이 5° 이내면 요청 우선순위에만 사용한다. 컷·크기 변경·새 노출·정책 전환·취소·순서 역전이면 폐기한다. 이력 제거가 월드 주소나 현재 읽기의 `c`를 바꾸면 실패다.

**일정.** 입력 확정 → 영향 셀 제외 → 유효 완료 게시 → 주 화면 표 고정 → 네이티브 표시 제출 → 남은 예산에서 관측 요약·표현 준비·조명 갱신 → 완료 통지 순이다. [기존 허용량](../../../../packages/rendering/src/lighting/cache-budget.ts)을 장치 전체에서 한 번 계산한다.

- 주 화면 완료 근거가 없거나 대기 제출 ≥2, 유효하지 않은 시간, 갱신 목표 0이면 신규 갱신 0건이다. 시간 여유는 `max(0, min(targetMs, 14 − mainMs))`, 기본 `targetMs=2`다. 최근 유효 60표본의 동종 작업 p95를 순서대로 차감한다. 뷰마다 2 ms를 새로 배정하지 않는다.
- 무측정 작업의 최초 예약은 0.25 ms 한 단위로 시작한다. 타이머가 없으면 관측한 이전 완료 지연을 보수적으로 쓰고 완료 한 건당 한 번, 최대 한 단위만 허용한다. 늦은 타이머가 두 번째 허가를 만들 수 없다. 이 추정은 실측 GPU 시간에 넣지 않는다. 과부하 해소 후 기다린 요청부터 재개한다.
- `lighting.memoryBudget(128 × 2²⁰)` 하나에 A 대비 추가된 CPU·GPU 할당을 함께 선점한다. 원본·디코딩·장치 복사본은 서로 다른 할당이다. 같은 할당의 여러 임대는 한 번만 센다. 교체 전후, 두 뱅크, 읽기 표, 임시 전송, 다중 뷰, 이력, 폐기 대기까지 포함한다. 1400×1960의 32비트 대응 번호 하나는 10,976,000 B다. 상한에 1 B를 더 요청하면 거부한다. 미임대·미사용 자료부터 회수하고 여전히 부족하면 GI를 보류한다. 화면 해상도를 줄이거나 임대 중인 자료를 덮어쓰지 않는다.

<a id="measure"></a>
## 6. P5 · 두 호스트와 원시 측정 계약

[독립 실행본](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)과 [에디터](../../../../packages/editor/src/main.tsx)는 동일한 투영기와 [뷰 호스트](../../../../packages/rendering/src/host/view.ts)를 사용한다. `A=direct, B=hybrid, V=virtual`을 명시적으로 매핑한다. `virtual`을 `hybrid`로 바꿔 전달하지 않는다. [현재 정책 검사](../../../../packages/rendering/src/lighting/metrics.ts)의 A·B 거부 조건을 보존한다. `?layers=1`로 첫 프레임부터 측정 경로를 쓰는 실행은 첫 조작 시간 근거에서 제외한다.

### 관측 원장

[원본 관측 파일](../../rendering/precomputed-lighting/fixtures/02/observations.json)의 크기·편집 값·시각·원본 키·뷰·경로 지문·영역을 재사용한다. `tower-fhd` 1080×1920, `basin-fhd` 1920×1080, `tower` 1280×1920, `basin` 2582×1080, `detail` 1400×1960이다. 정지 7.68초, 이동량 0이다. 이동은 `cold → revisit → edit → undo`마다 `i=0…719, time=i/60, travel=sin(π×time/12)`로 되감고 월드 캐시는 유지한다.

시간, 화면 증거, 광량 분해 실행을 분리한다. [metrics.mjs](fixtures/02/metrics.mjs)는 아래 정규화된 시간 행을 만드는 **합성 시험**이다. 03 수집기는 원본 시각·이벤트와 아래 행을 함께 저장하고, 실행본의 실제 계획과 제출 내역으로 외래 키를 역검증한다.

| 레코드 | 필수 필드와 단위 | 누락과 충돌 |
| --- | --- | --- |
| 구간 헤더 | `schema=1, run, device, build, host, api, trial, view, phase, requested, mode, clockHz, epoch`. 호스트 editor/standalone, API webgpu/webgl2, 회차 1…3, 실행 timing/display/layers. 장치 정보·전원·표시 배율·입력 지문과 원본 시계 변환을 run에 연결 | (실행, 호스트, API, 회차, 관측, 정책, 모드, 구간)별 헤더 하나. 중단된 구간을 이어 붙이지 않는다 |
| 프레임 | `i, time, travel, source, viewKey, path, epoch, native, grids`. grids는 visibility/depth/surface/lighting/composite/present별 활성 [폭, 높이] | 헤더당 인덱스 720개가 순서대로 한 번씩 있어야 한다. 입력으로 뷰 키를 다시 계산한다. 축소·희소 복원·프레임 생성은 실패 |
| 실행 사실 | `pathUsed, pipeline, reason, selection, receiverPass, resolvePass, passSubmit`. 권한·선택 판, 실제 실행 패스와 제출, 입력 주소표 판을 역참조 | 빈 캐시 첫 표시는 A. B·V 준비 중인 접두 구간만 A 허용. 지원 불가, 채택 뒤 예기치 않은 대체, V 패스 증명 부재를 분리한다. 전 구간 A는 V 실패 |
| 제출·완료·표시 | `accepted, submit, done, doneTick, present: {submit,id,tick} 또는 null`. 완료는 해당 장치 세대의 같은 제출에 연결. 원시 시각을 보관하고 검산 시 초당 3,000,000틱으로 정확히 환산 | 중복·역전·다른 세대·다른 제출은 거부. 고유 표시 증거가 비면 `display.unknown`. 콜백·큐 제출·완료 시각으로 빈칸을 채우지 않는다 |
| 비용·작업 | `mainMs, updateMs, bytes`. 미측정 시간은 null. 작업별 종류·의존·허용량·대기 사유·시작·끝·임대·물리 할당 ID는 별도 이벤트로 연결 | 한 프레임의 겹친 구간은 합집합, 메모리는 동시에 살아 있는 할당의 최고점이다. 완료 지연과 타이머를 구분한다 |
| 진단·참조 | 같은 시각의 독립 마스크, 지분·거부 사유, 확산/반사, 선형 성분과 전체. R은 `입력·시각·시드·타일 사각형·표본 [lo,hi)·작업 ID·계수·결과 지문` | 빠진 픽셀, 겹친 타일·표본, 다른 시드·시간·빛 조건을 거부한다. 각 픽셀의 두 시드 모두 정확히 [0,256)일 때만 독립 작업을 합친다 |

주 화면 제출, 첫 실제 V 계획, 수요, 허용, 완료, 게시, 연결, 양수 지지, 0.8 이상, I 변화의 **최초 시각과 개수**를 각각 보고한다. V가 실행되면서도 셀이 비어 있는 경우가 있다. 화면 채택과 실제 기여를 따로 판정한다. 지원 불가면 직접 화면은 계속 제공한다.

### 품질과 성능의 통과선

- **수렴.** 독립된 첫 적중과 알파 피복으로 유효 분모를 먼저 확정한다. 시간에 따른 곡선을 남기고 정지 후 실제 경과 2초 이내에 `c ≥ 0.8`인 픽셀 비율이 90% 이상이어야 한다. 2초 시점과 이후 하락도 남긴다. 틀린 판·부분 미완성·누락·이력만 있는 지분은 0, 분모 0은 미판정이다. CPU 중심 광선과 GPU 마스크의 해상도·적중 수 차이를 숨기지 않는다.
- **빛의 합.** 같은 읽기 표·카메라에서 셀 제외 → 확산만 → 반사만 → 둘 다 → 제외로 캡처한다. 두 제외 결과가 같아야 한다. 화면 효과 제거도 같은 조건으로 반복한다. [기존 `readLayers`](../../../../packages/rendering/src/lighting/layers.ts)의 직접광은 잔차로 계산된다. 03에서 발광·직접 보이는 하늘, 첫 표면의 직접광, 간접광 I, 전체를 **독립 출력**한다. 클램프 전 선형 RGB 각 성분의 합산 오차 ≤ `max(10⁻⁴, 0.001 × |전체|)`다. 분해 증명이 없으면 개선 미판정이다.
- **물리 시험.** 채널별 균일 하늘 `E=πL` 상대 오차 ≤2%. 단위 축 방향 광원의 SH 응답 `K(x)=1/4+x/2+5(3x²−1)/32`에서 x=1,0,−1일 때 1.0625, 0.09375, 0.0625이며 절대 오차 ≤0.02다. [2 cm 차단판](analysis.ko.md#gpu)은 중앙 64×64에서 160 cd 켜기·끄기의 닫힌 평균 절대 휘도 차이 ≤ 열린 차이의 5%다. 열어도 잡음 이내면 미판정이다. 기존 B의 열린 1.547122와 닫힌 0.00124323(moments)·0(distance)는 검산용이다.
- **오차.** [채택 기준](verification.ko.md#quality)에 따라 `Y=0.2126R+0.7152G+0.0722B`, `r=(Y₁+Y₂)/2`, `den=max(Σ|r|,0.01N)`, `err(X)=Σ|Yₓ−r|/den`, `noise=Σ|Y₁−Y₂|/den`이다. API별로 I의 `median(err(V)) ≤ 0.8 × median(err(A))`를 거대 구조물 bridge, 사막 shoulder와 detail.left의 두 값 평균에 따로 적용한다. 신호가 없거나 A가 모두 잡음 이내면 미판정이다. 다섯 전체 화면과 원본 9영역 각각에서 전체광과 I가 **두 상한** `max(err(A),noise)`와 `max(err(B),noise)`를 모두 만족해야 한다. 이동 전수 오류와 같은 시각 R이 있는 표본의 품질을 구분한다.
- **비용.** 독립 실행본은 정책마다 2 API × 5관측 × 3회 × 4구간 × 720 = 86,400행이다. 에디터는 별도 집계한다. 완료율 `719/(t₇₁₉−t₀) ≥ 60`과 간격 719개의 오름차순 684번째 ≤1/60초, 실제 고유 표시 ≥60 fps와 누락·반복 0건을 구분한다. 주 화면 GPU p95 ≤12 ms, 갱신 p95 ≤2 ms, 추가 최고점 ≤128 MiB다. 35개와 36개 지연 간격, 한 바이트 초과, 타이머 누락을 별도 검사한다.
- **조작.** 준비된 입력부터 첫 조작 가능 표시까지 A 대비 추가 1프레임 이내이며 열기부터의 절대 시간도 남긴다. 각 편집·원복마다 독립 입력 20회 이상, 직접광과 발광은 첫 변경 화면에서 반응하고 입력부터 표시까지 p95 ≤2프레임이다. GPU 작업은 한 장치에 한 건씩, 건당 90초 이내다. 미측정·미지원·미판정은 통과 수에서 제외한다.

<a id="replay"></a>
## 7. 02에서 실행한 검사와 소스 판

**분석 당시와 달라진 전제.** [01 당시](evidence/01/scope.json) `37c2b995`에는 조명, 다른 작업본에는 표현이 있었다. 작업 중 표현이 통합됐다. [02 재검사 시점](fixtures/02/scope.json)의 `main@974e4019`는 `4de59654`를 포함하며 두 모듈과 `observation.match`가 **같은 소스 루트**에 있다. 기존 호스트·깊이 관련 미커밋 파일과 소스 묶음별 지문도 함께 보존했다. 커밋 하나만으로 동일성을 판단하지 않는다.

| 확인 항목 | 02 결과 |
| --- | --- |
| 기존 시험 | 분리된 상태에서 조명·예제 67/67, 표현 76/76. 통합 후 주 작업본에서 한 명령으로 **143/143 통과** |
| 선언과 입력 | 두 기록 프로필에서 편의 함수·원본·왕복·역할별 단일 교체·제거·복원·슬롯과 패스 순서·단위 거부 통과. `tsc` 통과. 다섯 구도에서 A01·A·B·V 선언 입력과 편집·원복, 두 시드 계획 확인 |
| 선택과 수명 | 같은 루트의 `pin → match → plan → stream`과 `program.affected → lighting.impact` 검산 통과. 지연된 페이지 1회 로드, 두 뷰 공유, GI 닫기·게시 취소, 표시 유지 후 권한 철회 확인. 취소 연결은 시험 코드가 수행한다 |
| 독립 검산 | [표면 3건](fixtures/02/surface.mjs)·[배치·광량 7건](fixtures/02/energy.mjs)·[수명 6건](fixtures/02/lifetime.mjs)·[측정 4건](fixtures/02/metrics.mjs) **20/20 통과**. 실제 장치의 성능 수치로 쓸 수 없다 |
| 표현 공동 사용 | [버퍼 공유와 임대 시험](fixtures/02/residency.mts) 2/2 통과. 작은 숲 4질의와 Copperbend 관련 회귀 17/17 통과. 기존 20건과 별도 집계했다 |
| 01 재현 | [저장 자료 검사](evidence/01/check.mjs), 선언과 표현의 기존 거부, CPU 중심 광선의 두 장면과 네 조건, [기존 관측 원장](evidence/01/observations.json) 대조 통과. 정지 초기 10건과 선정한 이동 120건에 대한 기존 증거 범위만 확인했다 |
| 공개 색인 | 주 작업본 기본 색인 `6029f75e…`에서는 표현 조회가 `api.module`로 거부됐다. 같은 소스로 임시 생성한 `6c3c190c…`에서는 세 공개 모듈의 요구 함수가 모두 확인됐다. 제품 색인과 배포 산출물은 유지했다 |
| 실행본 동일성 | 통합 전 `check.mjs --bundle`은 일치했다. 통합 후 **01과 동일한 번들이라는 검사는 실패**했다. [새 검산](fixtures/02/build.mjs)에서 receiver와 split 양쪽 지문이 모두 바뀌었다. [두 쌍의 해시](fixtures/02/build.json)를 별도로 고정하고 재검사했다. 01의 실기 측정을 현 실행본의 측정으로 승계하지 않는다 |
| 문서와 형식 | `node --import tsx --test tests/docs.test.ts` 3/3 통과. v1의 상대 링크·앵커와 검산기 형식 검사 통과 |
| 미실행 | 새 V 셰이더·제품 호스트·실기·실제 표시·새 R 촬영 및 성능과 품질 판정은 03~05 범위다. 기존 자료의 검산으로 대체하지 않는다 |

아래는 저장소 루트, Node.js 22.16.0 기준이다. 01의 `--bundle`은 과거 번들 일치 여부를 판정한다. 02의 `build.mjs`는 저장된 01과 02 각각의 지문을 대조한다. 변경이 생기면 지문 차이를 조사하고 새 출력 경로에 기록한다.

```sh
p=docs/features/virtualized-gi/v1
d="$p/fixtures/02"
e="$p/evidence/01"
b=docs/features/rendering/precomputed-lighting
x=examples/rendering/spatial-scan
out=$(mktemp -d)

node_modules/.bin/tsc -p "$d" --pretty false
node --import tsx "$d/policy.mts"
node --import tsx "$d/frames.mts"
node --import tsx "$d/sources.mjs"
node --import tsx --test "$d/residency.mts"
node --import tsx skills/everlight/scripts/grove.mjs
node --import tsx --test --test-concurrency=2 tests/everlight-skill-representation.test.mjs examples/rendering/copperbend/*.test.ts
node --import tsx --test --test-concurrency=1 "$d"/{surface,energy,lifetime,metrics}.mjs
node --import tsx --test --test-concurrency=2 packages/rendering/tests/representation-*.test.ts packages/rendering/tests/hybrid-lighting/h*.test.ts "$x/trace-policy.test.ts"

node "$e/check.mjs"
# 과거 판정 재현용이다. V0에서는 아래 두 번째 명령을 사용한다.
# node --import tsx "$e/composition.mjs" | diff -u "$e/composition.json" -
node --import tsx "$e/composition.mjs" --v0 | diff -u "$p/evidence/03/composition.json" -
node --import tsx "$e/representation.mjs" | diff -u "$e/representation.json" -
node --import tsx "$e/lattice.mjs" | diff -u "$e/lattice.json" -
node --import tsx "$e/observations.mjs" artifacts/hybrid-lighting/04 | diff -u "$e/observations.json" -
node --import tsx "$b/fixtures/02/composition.mts" --require-units
node --import tsx "$b/fixtures/02/observations.mjs"
for name in light lifecycle gates; do node "$b/fixtures/02/$name.mjs"; done
node --import tsx "$b/evidence/03/reference.mjs" --observation tower
```

통합 뒤에는 [분석용 스크립트](evidence/01/scope.mjs)에 현재 루트를 지정해 `node "$e/scope.mjs" .`의 `main` 항목을 비교한다. 이번 연동 재검사(`b20102cd`)에서는 예전 별도 작업본이 사라졌다. 02 기록과 비교하면 `entry` 묶음의 지문은 달라졌고, 세 공개 모듈의 경로와 관측·표현·조명·실행·예제 입력 및 시험 소스의 지문은 일치했다. 외부 보관 필름이 없을 때는 해당 대조만 미실행으로 둔다. 소스에서 임시 색인을 만들어 기존 CLI와 비교할 때는 다음처럼 별도 디렉터리를 쓴다.

```sh
# 기본 색인의 조회 결과를 기록한다. 오래된 색인에서도 아래 독립 조회로 이어 간다.
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/representation || echo "Check the installed index against the fresh one"
node --import tsx packages/capability/src/main.ts --output "$out/api.json"
node "$d/build.mjs" "$out/api.json"
printf '%s\n' '{"name":"everlight-engine","exports":{"./api.json":"./api.json"}}' > "$out/package.json"
cli="$PWD/packages/cli/src/main.ts"
loader="$PWD/node_modules/tsx/dist/loader.mjs"
(
  cd "$out" || exit 1
  node --import "$loader" "$cli" get api --module @everlight/rendering/representation
  node --import "$loader" "$cli" describe api '@everlight/rendering/representation#published'
  node --import "$loader" "$cli" describe api '@everlight/rendering/representation#createBufferResidency'
  node --import "$loader" "$cli" describe api 'everlight-engine/observation#match'
  node --import "$loader" "$cli" describe api '@everlight/rendering/lighting#progressive'
)
```

<a id="implementation"></a>
## 8. 03 Ultra의 첫 작업과 단계별 인수

**시작점은 P0의 실제 수신면 연결이다.** 현재 소스와 [02 지문](fixtures/02/scope.json)을 확인하고 루트 공개 색인과 내보내기를 맞춘다. 이전 작업본에서 같은 구현을 다시 옮길 필요가 없다. [표현 선택](../../../../packages/rendering/src/representation/planner.ts)과 [조명 호스트](../../../../packages/rendering/src/lighting/host.ts)가 하나의 승인된 프레임과 권한을 소비하도록 연결한다. 기존 `render.order`의 패스 순서만으로 별도 주 화면 제출과 장치 완료까지 증명되지 않는다.

[공동 실행 경계](#representation)의 고정 시험을 먼저 재생한다. 03의 두 호스트에서 동일 물리 버퍼·서로 다른 임대·한 번의 전송을 실측한다. 더 낮은 정밀도의 표시로 바꾸거나 한 뷰를 닫아도 다른 뷰의 승인된 읽기를 보존하는지, 원본 면의 대응이 끊기면 기존 빛을 제외하는지 확인한다.

각 행에서 검산기와 **실제 제품 출력**을 비교한다. 정상·거부·회귀를 실행하고 실패 원인을 해결한 뒤 같은 [03 요청](prompt.ko.md#implementation) 안에서 다음 행으로 이어 간다. 공통 제품 시험은 **에디터와 독립 실행본 각각에서 WebGPU와 WebGL 2**로 반복한다.

| 단계와 책임 위치 | 정상 | 거부 | 기존 경로 회귀 |
| --- | --- | --- | --- |
| P0 · [선언](../../../../packages/rendering/src/lighting/policy.ts), [기하](../../../../packages/rendering/src/features/geometry/observation.ts), [세션](../../../../packages/rendering/src/representation/session.ts), [스트림](../../../../packages/rendering/src/representation/stream.ts) | 두 뷰의 같은 면, 자료 대기 중 직접 표시·조작, 다섯 입력 | 다른 판·권한·피복, 깊이 경계, 257번째 타일·5번째 그룹 보류 | 기능 제거 후 A01·A·B와 R 입력 그대로 |
| P1 · [수요](../../../../packages/rendering/src/lighting/cache-demand.ts), [일정](../../../../packages/rendering/src/lighting/cache-budget.ts) | 17번째 후보 C가 둘째, 같은 주소 생산 한 건 | 16개에서 조기 중단, 비용 0, 뷰 기아, 넘침 유실 | 원래 B 순서, [과부하 복구](../../../../packages/rendering/tests/hybrid-lighting/h6.test.ts) |
| P2 · [면 분할](../../../../packages/rendering/src/representation/composition.ts), 조명 호스트 | 다리 경계·능선·벽, 오차 이내 LOD 교체 | 관통·잘못된 방향·재질·소유 중복과 누락 | 동일 16자리에서 배치만 원복, 유효 부모 보존 |
| P3 · [투영](../../../../packages/rendering/src/lighting/projection.ts), [진단](../../../../packages/rendering/src/lighting/layers.ts) | 네 지지율·조도, 같은 공급자의 표시와 검사 | 분모 삭제·중복·이력 가산, 다른 행, 미증명 공급자 | B의 하락 두 사례를 그대로 재현, V의 동일 분할에선 지분 보존 |
| P4 · [캐시](../../../../packages/rendering/src/lighting/cache.ts), [편집 영향](../../../../packages/rendering/src/lighting/cache-edits.ts) | 균일 하늘·축·벽, 세 편집과 원복, 거리 재사용 | 누락 필터·면·중복·장치 완료 전·취소 후·원복 후 도착 | 반사와 확산 각각 제외, 두 제외 화면 동일, 유효한 완료 뱅크만 복원 |
| P5 · [공용 뷰](../../../../packages/rendering/src/host/view.ts), [측정기](../../../../packages/rendering/src/lighting/metrics.ts), [예제](../../../../examples/rendering/spatial-scan/project.tsx) | 열기 → 이동 → 편집 → 원복 → A·B·V → 닫기 → 재개 | 이력 누수·장치 손실·임대 만료·메모리 초과·대체 경로·반복 표시 | 기존 래스터, 하이브리드, 실시간·오프라인 추적, 공개 타입·CLI·가이드·빌드 |

[03의 시험](../../../../packages/rendering/tests/virtualized-gi/)과 [실행 방법](evidence/03/run.ko.md)을 함께 사용한다. [기존 실행기](../../rendering/precomputed-lighting/evidence/04/matrix.mjs)의 A·B 동작을 보존한다. 새 실행기의 한 명령은 한 호스트·한 API·한 관측·한 정책·한 모드·한 회차를 새 출력 경로에 기록한다.

```sh
node --import tsx packages/capability/src/main.ts
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#virtualized'
node --import tsx scripts/check-public-api.mjs
node --import tsx --test --test-concurrency=1 packages/rendering/tests/virtualized-gi/p*.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts "$x"/{aerial,trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p "$x/tsconfig.json"
node_modules/.bin/vite build --config "$x/vite.config.ts" --outDir "$out/standalone"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$out/editor"
node --import tsx "$p/evidence/03/run.mjs" --root "$out/standalone" --out "$out/check" --host standalone --api webgpu --observation tower --policy V --run 1 --layers
```

03에서 `progress.ko.md`와 `evidence/03/`에 단계별 명령·기대값·실제값·미실행 사유·실기·빌드 지문, 최초 통합본 V0와 [04의 비교 입력](development.ko.md#measure)을 남긴다. 제품 연결·거부 경로·판정기 누락은 03에서 해결한다. 04는 같은 조건의 A·B·V0를 먼저 확보한 뒤 가림과 편집 → 도달 범위와 광량 → 지연과 처리량 순으로 진행한다. 목표 충족 또는 기각·중단·원복 포함 누적 6개 변경안에서 멈춘다. 남은 미달은 명시하고 05가 원시 기록으로 별도 검증한다.
