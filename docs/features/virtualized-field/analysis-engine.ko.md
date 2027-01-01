# Virtualized Field · 기존 엔진의 구현과 재사용 범위

[01 전체 분석](analysis.ko.md) · [§8 연산 대조](analysis-algebra.ko.md) · [도메인 경계](analysis-domains.ko.md) · [실행 비용](analysis-runtime.ko.md) · [검산](analysis-evidence.ko.md)

**판정 단위는 소비자가 요구하는 동작이다.** 같은 높이 질의도 정적 격자에서 읽을 때와 호스트에서 읽을 때 증분 계산 자격이 다르다. 같은 월드의 관측을 여러 번 읽는 권한과 두 월드의 상태를 함께 바꾸는 권한도 다르다. 아래에서는 각 경로가 어디까지 이 요구를 보장하는지 확인한다.

2027-01-01 작업 트리와 Node v22.16.0, 기준 커밋 `24a12e1f`. 소스 링크는 추적 파일의 조사 시점 줄을 가리킨다. 미커밋 자료에 의존하는 판단에는 **로컬 구현** 또는 **로컬 설계**와 저장소 기준 경로를 적었다. 설계 문서 안의 예시 호출과 인수 조건은 실행 근거에서 제외했다.

| 표시 | 판단 기준 |
|---|---|
| ① 직접 | 현재 계약의 입력·효과와 필요한 결과가 일치한다. |
| ② 합성 | 기존 선언과 함수의 조합으로 필요한 결과를 만든다. |
| ③ 확장 | 기존 계획·검증·상태 경계에 더 필요한 정보가 있다. |
| ④ 변환 | 두 도메인의 입력과 출력 사이에 물리량·좌표·해상도 등의 해석을 명시한다. |
| ⑤ 기본 연산 후보 | 기존 합성으로 보장할 수 없는 성질과 반례를 먼저 확인한다. |
| ⑥ 현행 미지원 | 해당 경로가 거부하거나 필요한 정보를 잃어 요구를 보장할 수 없다. |

<a id="discovery"></a>

## 1. 공식 진입점과 실제로 읽히는 값

[Everlight 스킬](../../../skills/everlight/SKILL.md)의 가이드·공개 API·예제 순으로 조사했다. 공식 CLI가 선택한 프로젝트 인덱스는 `dist/core/api.json`, 스키마 3, 해시 앞 12자리 `3c591742588d`였다. 이 인덱스에는 아직 추적되지 않은 `physics.compile`과 `metrics.define`도 있었다. 인덱스 노출, 현재 체크아웃에서 import 가능함, 커밋된 제품 지원을 따로 판정했다. 아래 명령은 저장소 루트에서 실행한다.

```sh
node --import tsx packages/cli/src/main.ts find guide field --limit 4
node --import tsx packages/cli/src/main.ts describe guide 'language/signals#8'
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/field
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/field#sampleField,everlight-engine/operation#compile,everlight-engine/execution#compileExecution,@everlight/rendering/representation#plan'
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/physics#compile,everlight-engine/metrics#define' --read-only
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/operation#compile'
```

- [루트의 `field`](../../../packages/engine/src/public.ts#L43)는 호출하면 이벤트 항목을 선언하고, 속성으로 공간 API를 노출한다. [`operation.field`](../../../packages/engine/src/operation/index.ts#L39)는 현재 행의 열을 읽는다. 두 이름만으로 공간 의존성을 찾아내면 오탐이 생긴다.
- [`everlight-engine/field`](../../../packages/engine/src/field/index.ts#L13)의 모듈 최상위 `sample`은 [측정식](../../../packages/engine/src/units/index.ts#L95)을 만든다. 같은 모듈에서 이름으로 가져온 [`field` 객체](../../../packages/engine/src/field/volume.ts#L351)의 `sample`은 3차원 값을 즉시 계산한다. 아래의 `field.sampleField`에서는 `field`가 모듈 별칭이다. AI가 합성할 때도 모듈·심벌 경로·인수 스키마·결과 종류까지 확인해야 한다.
- CLI에서 `sampleField`에 연결된 가이드·예제 참조는 비어 있었다. 실제로는 [숲 배치 시험](../../../tests/operation-domains.test.ts#L179)이 지표면 법선과 서식 적합도, 수위를 합성하며 영역 분할 전후의 나무 ID·높이·위치를 비교한다. `operation.compile`로 찾은 [기린의 바람](../../../examples/giraffe-spin/wind.ts#L25)은 연산 계획을 번들로 만들고 [호스 변형](../../../examples/procedural-morphing/hose.ts#L48)은 계산 결과와 재사용할 연산 문서를 구분한다. 모든 함수가 장치 코드로 바뀐다고 해석할 수 없다.

<a id="queries"></a>

## 2. P0 · 위치 질의, 합성, 컴파일

**Entity·Collection·Field를 한 상태에 대한 세 질문으로 읽을 근거가 있다.** [엔티티 선언과 생명주기](../../../packages/engine/src/declaration/entity.ts#L10)는 식별할 대상을 만든다. [엔티티 열 투영](../../../packages/engine/src/composition/entity-changes.ts#L12)은 스키마에 단위가 있으면 측정량을 만들고 [변경 추적](../../../packages/engine/src/composition/entity-changes.ts#L69)은 ID를 키로 행을 유지한다. [행의 필터·사상](../../../packages/engine/src/operation/collection.ts#L25)에서 그 행의 좌표로 공간값을 읽을 수 있다. 이 경로에서 동일한 대상은 ID로 찾거나 집합에 포함하거나 위치의 값을 묻는 데 쓰인다. [컴포넌트 배열과 맵](../../../packages/engine/src/collections.ts#L10)은 저장 형식의 선언이다. 세 관점을 모두 독립 저장소로 만들면 같은 이동을 세 곳에서 동기화하는 비용이 생긴다.

| 조사 경로 | 소스에서 확인한 동작 | 적용 범위와 거부 조건 |
|---|---|---|
| 2D Field와 ScalarField | [`scalarField` v1 스키마](../../../packages/engine/src/field/scalar.ts#L51)는 XZ 격자, 단위, 필터, 가장자리 규칙을 담는다. [인라인 한도](../../../packages/engine/src/field/scalar.ts#L14)는 65,536개 값이다. [`compileField`](../../../packages/engine/src/field/index.ts#L69)는 검증 후 격자를 준비하고 단점·일괄 읽기를 제공한다. | **①** 높이와 온도, 패치의 일괄 표본. **②** [표면 계획](../../../packages/engine/src/field/surface.ts#L127)으로 위치·법선. **⑥** Y에 따라 달라지는 밀도를 같은 XZ 키 하나에 저장하면 수직 구조를 잃는다. |
| 3D VolumeField와 Flow | [`scalar`](../../../packages/engine/src/field/volume.ts#L29)는 유한한 조밀 격자를 복사·동결한다. [`vector`](../../../packages/engine/src/field/volume.ts#L76)는 세 성분의 격자·단위·판·시계·표본 시각·만료 일치를 검사한다. [표본과 미분](../../../packages/engine/src/field/volume.ts#L298)은 삼선형 보간과 물리 좌표 미분을 수행한다. | **①** 동일 격자 벡터 연산. **③** 시각 인수가 빠진 호출과 생략 가능한 메타데이터만으로 최신성을 입증할 수 없다. **④** [`advect`](../../../packages/engine/src/field/volume.ts#L132)의 역추적과 적분 변화량 보고에서 보존형 물질 수송으로 넘어갈 때 면 유량·경계 출입이 추가로 필요하다. |
| Unit, Coordinate, Space, Transform | [2D 공간](../../../packages/engine/src/space.ts#L7)은 ID와 m·cm·km, [측정식](../../../packages/engine/src/units/index.ts#L80)은 절대 온도·차이·단위 변환을 표현한다. [공간 변환](../../../packages/engine/src/spatial/index.ts#L255)과 [3D 장 변환](../../../packages/engine/src/field/volume.ts#L263)은 좌표계와 값의 역할을 구별한다. | **①** 점·벡터·법선·기울기 변환. **④** 3D `unit`은 문자열이며 해당 장 변환은 양쪽 프레임에 m를 요구한다. [기울기](../../../packages/engine/src/field/volume.ts#L323)의 역전치 결과를 단위 법선으로 정규화하면 크기가 사라진다. **③** 좌표 크기 변화에 따른 부피당 양과 적분량의 구분도 별도로 검증해야 한다. |
| Signals와 시간 표본 | [센서 가이드](../../../docs/guides/language/signals.ko.md#L197)의 남쪽 좌표 환산, 온도 읽기, 켈빈 변환과 초당 4회 발행이 [`lookup` 변환](../../../packages/engine/src/signals/transform.ts#L203)에서 공간·범위 확인을 거쳐 `sampleAt`으로 이어진다. | **②** 변환한 좌표를 같은 시간 기준으로 읽는 신호 경로. **⑥** 일정 주기로 온도를 발행하는 동작만으로 그 사이 전달된 열량을 알 수 없다. |
| Composable Operation과 함수 합성 | [`lambda`·`invoke`·`partial`·`curry`](../../../packages/engine/src/operation/index.ts#L35)와 [선언 함수의 확장 및 위치 추적](../../../packages/engine/src/composition/function-link.ts#L320)을 활용한다. [`sampleField`](../../../packages/engine/src/field/operations.ts#L12)는 XZ를 피연산자로 받아 `Operation<number>`를 만든다. [버전 1 연산](../../../packages/engine/src/bundle/field.ts#L8)은 필드와 공간을 정적 옵션으로 묶어 컴파일할 때 검사한다. | **②** 표본 다음에 산술·필터·집계를 계속 합성한다. **④** 수치 연산으로 꺼낸 값의 단위는 측정식과 달리 결과 타입에 남지 않는다. **③** 이 정적 XZ 연산은 동적 3D 원본의 변경 의존성을 표현하지 않는다. |
| Collection과 집계 | [`groupBy`·`summarize`](../../../packages/engine/src/operation/collection.ts#L289)는 키와 측정식을 행 집계로 내린다. [증분 인덱스](../../../packages/engine/src/composition/materialized.ts#L148)는 가능한 투영을 고르고 [행별 기여와 그룹](../../../packages/engine/src/composition/materialized.ts#L324)을 변경 배치가 확정될 때 갱신한다. [측정량 합계](../../../packages/engine/src/operation/collection.ts#L21)는 행이 없을 때 단위가 없는 0이다. | **②** 셀별 질량 `Σm`과 운동량 `Σmv`를 구하고 질량이 양수인 셀에서 나누면 질량 가중 평균 속도가 된다. **⑥** 순서 의존 임의 [fold](../../../packages/engine/src/composition/materialized.ts#L204)는 이 인덱스에서 거부한다. [같은 집계의 내부 분포 변화](../../../tests/operation-opening.test.ts#L390)는 집계값 구독자를 깨우지 않을 수 있다. |
| Declarative IR과 컴파일러 | [세계 선언 컴파일러](../../../packages/engine/src/declaration/compiler.ts#L247)는 정규화한 게임을 동결하고 정의·장면의 의존 경로를 기록한다. [게임 컴파일러](../../../packages/engine/src/composition/game-compiler.ts#L39)는 표준 대수로 계획을 만들며 [번들 연결](../../../packages/engine/src/bundle/game.ts#L15)은 읽기·이벤트 권한을 제한한다. [Operation 연결기](../../../packages/engine/src/operation/plan.ts#L128)는 선언·출처·사용 지점을 보존하고 실행 계획을 고른다. | **①** 진단 위치와 선언/세션 분리. **③** 각 IR을 연결할 때 필드 원천·시공간·효과·판을 추적할 근거가 필요하다. 게임 IR에 이름이 들어 있다는 사실만으로 장치 프로그램이나 표본의 만료 규칙이 생기지 않는다. |
| Lazy Evaluation | [연산 컴파일](../../../packages/engine/src/operation/compile.ts#L8)은 실행 입력을 읽지 않는다. [입력별 인덱스](../../../packages/engine/src/operation/plan.ts#L239)는 필요할 때 만들며 `explain`도 자격 판정을 요청할 수 있다. [세션](../../../packages/engine/src/operation/session.ts#L121)은 변경 테이블 하나까지만 추적하고 [실행 결과](../../../packages/engine/src/operation/session.ts#L172)를 복제·동결한다. | **①** 한 세션의 결과 반복 읽기. **⑥** 모든 계산이 첫 `read`까지 지연되거나 다수 동적 테이블을 함께 증분 처리한다고 가정할 수 없다. **③** 여러 원천이 필요하다면 먼저 동일한 커밋에서 읽는 조건을 확인해야 한다. |

**인접한 Spatial Analysis와의 중복**　로컬 제안 `docs/features/spatial-analysis/proposal.ko.md:36–45,68–70`은 상태 소유자가 정한 판·좌표·권한에서 영역 선택과 통계·비교를 수행한다. [북쪽 영역 대조](analysis-evidence.ko.md#tests)에서 공개 표본과 하나의 면적 가중 집계를 재사용했다. 따라서 영역 통계와 분포 비교는 ②로 공유할 수 있다. 서로 다른 지표 좌표를 맞추는 일은 ④이며, 측정 결과에서 실제 물질량을 변경하려면 별도의 권한과 법칙이 필요하다. 로컬 검산은 공간 프로파일의 자동 변환까지 입증하지 않는다.

<a id="state"></a>

## 3. P1~P4 · 누가 어떤 판을 읽고 바꾸는가

### 한 번의 상태 변경을 따라가기

1. **① 실행 시점과 순서**　[`execution.compileExecution`](../../../packages/engine/src/execution/plan.ts#L16)이 선언과 레지스트리를 검증해 재사용 가능한 계획을 만든다. [의존 연결](../../../packages/engine/src/execution/link.ts#L71)이 계약 종류와 주기를 검사한다. [선택기](../../../packages/engine/src/execution/lane.ts#L248)의 `same`은 같은 시점, `hold`는 허용된 최신 값, `before`는 엄격히 앞선 값, `windowOf`는 이전 경계 초과·현재 경계 이하의 이벤트를 사용한다. **⑥** 다른 시계로 직접 연결할 때는 명시적 시간 매핑을 둔 외부 원천의 `hold`만 허용한다. 먼저 한 시계에 여러 주기를 두는 안을 비교할 이유다.
2. **② 한 소유자 안의 보존**　[실행 월드](../../../packages/engine/src/worlds/execution.ts#L181)는 작업 반환 상태를 순서대로 임시 상태에 반영하고 한 턴이 성공하면 확정한다. 실패 시 폐기 경로가 있으며 확정 뒤 관찰자 오류는 경고가 된다. 같은 월드 상태 안에서 출발 잔량과 도착량을 함께 계산할 수 있다. 출력에 붙은 `scope/source/clock/at/revision`은 전달 기록의 식별 근거다. **③** 실제 질량, 누적량의 차분, 재처리 여부와 출발·도착 잔량은 도메인 상태에서 대조해야 한다. [실행 요청 검증](../../../packages/engine/src/execution/lane.ts#L92)이 물질 수지를 검사하지는 않는다.
3. **① 같은 커밋 재사용**　[`bindWorldOperation`](../../../packages/engine/src/worlds/operation.ts#L9)은 월드 세대 하나에 연산을 연결한다. 같은 틱의 같은 커밋은 결과를 재사용하고, 동일 틱의 내용 충돌·과거 시각·추적 테이블 판 불일치를 거부한다. 소비자 수가 늘어도 한 바인딩에서 다시 계산할 필요가 없다. **③** 서로 다른 질의가 동일한 비싼 원본을 공유하려면 두 질의가 같은 판과 범위를 요구하는지 먼저 밝혀야 한다.
4. **① 관측 허가와 적합성**　[`observation.pin`](../../../packages/engine/src/observation/index.ts#L44)은 범위·세대·허가·시각으로 읽기를 고정한다. [`observation.match`](../../../packages/engine/src/observation/match.ts#L54)는 별도로 필수 정보의 누락과 손실, 조건, 지연, 한계 초과, 근거 부재와 추정값을 구별한다. **④** 같은 오차 수치라도 단위·관측량·영역·조건이 일치해야 한다. **⑥** 적합성 통과만으로 읽기 권한이나 쓰기 권한을 얻지 못한다.
5. **① 측정**　[Metrics 연결](../../../packages/engine/src/metrics/runtime.ts#L238)과 [시계열 평가](../../../packages/engine/src/metrics/runtime.ts#L102)는 틱에 따른 값·이벤트 발행과 자체 [저장](../../../packages/engine/src/metrics/runtime.ts#L184)을 지원한다. **②** 같은 커밋의 저장량 변화와 경계 유출입을 따로 측정해 잔차를 대조한다. **로컬 구현** `packages/engine/src/metrics/expression.ts:26`, `packages/engine/src/metrics/measurement-link.ts:37`은 측정식과 게임 선언 연결 근거다. 측정 기록은 원상 복원에 필요한 입자별 상태를 대신할 수 없다.

### 관측용 구체화와 실행 상태의 수명

| 경계 | 재사용할 경로 | 실패 조건과 나머지 판단 |
|---|---|---|
| Virtualized Representation | **①** [공급자와 요구](../../../packages/rendering/src/representation/contract.ts#L40)를 연결하고 [계획](../../../packages/rendering/src/representation/planner.ts#L215)이 고정된 관측의 유효성을 확인한다. [현재 제공할 선택과 목표 선택](../../../packages/rendering/src/representation/planner.ts#L334)을 나누고 [화면 없는 질의](../../../packages/rendering/src/representation/session.ts#L37)도 페이지 증거를 확인한다. | **②** 물리 질의용 읽기와 화면용 읽기가 같은 원본을 공유하더라도 각각의 손실 허용치를 적용한다. **⑥** 아직 읽을 수 없는 페이지를 빈 공간 또는 질량 0으로 간주하면 결정이 달라진다. |
| 스트리밍과 상주 | **①** [아카이브 스트림](../../../packages/rendering/src/representation/stream.ts#L54)과 [상주 예산](../../../packages/rendering/src/representation/residency.ts#L90)은 페이지를 관리한다. [발행·제출·해제](../../../packages/rendering/src/representation/residency.ts#L287)가 장치 자원 수명을 분리한다. [불변 자산](../../../packages/engine/src/continuous/resources.ts#L6)은 권한 범위·판·해석·바이트 수를 키에 둔다. | **③** 재생성 가능한 읽기 페이지와 마지막 수정본을 구분해야 한다. [지형 변형 타일](../../../packages/terrain-deformation/src/field.ts#L124)은 가장 오래된 수정을 퇴출하고 배열을 0으로 재사용한다. **⑥** 이 동작을 영속적인 재퇴적 상태에 그대로 적용하면 재방문 때 정보가 소실된다. |
| 비가시 영역과 영속성 | **①** [월드 청크](../../../packages/engine/src/streaming/session.ts#L45)는 휴면 중 로컬 시간이 멈춘다. [재진입·저장](../../../packages/engine/src/streaming/session.ts#L169)은 체크포인트로 복구하고 셀별로 저장한다. | **③** 계속 흐르는 바람이나 물질은 휴면 동안 경계 유량을 계속 계산하거나 재개 시 재현할 근거가 필요하다. **⑤ 조건부** [셀별 저장](../../../packages/engine/src/streaming/session.ts#L196)에서 출발 셀 저장만 성공하고 도착 셀이 실패하면 재시작 후 총량이 줄 수 있다. 단일 월드 턴이나 공통 판 복구로 해결할 수 있는 범위를 먼저 판별한다. |
| 다중 월드·분기·복원 | **①** [월드와 엔티티 세대](../../../packages/engine/src/worlds/instance.ts#L26), [분기와 복원 명령](../../../packages/engine/src/worlds/manager.ts#L194), [월드 복원 검사](../../../packages/engine/src/worlds/snapshot.ts#L168), [재생](../../../packages/engine/src/worlds/replay.ts#L98), [실행 월드의 새 세대 검사](../../../packages/engine/src/worlds/execution.ts#L138), [스케줄러 복원](../../../packages/engine/src/worlds/execution-scheduler.ts#L308)을 구분한다. | **②** [묶음 캡처와 복원](../../../packages/engine/src/execution/bundle.ts#L51)은 참여한 상태를 한 경계로 묶는 선례다. [다중 월드 시험](../../../tests/multi-world-execution-restore.test.ts#L30)은 세대·잔여 시간·회전 순서를 확인한다. **③** 미등록 외부 버퍼·미정산 유량·난수 진행 상태·이력은 별도로 캡처해야 한다. |
| Progressive IR | **①** [조립·계획](../../../packages/engine/src/progressive/plan.ts#L39), [수정 큐](../../../packages/engine/src/progressive/queue.ts#L62), [작업 준비·확정](../../../packages/engine/src/progressive/run.ts#L201)이 일괄 작업의 경계와 커서, 이력을 관리한다. [원자적 그룹과 누적 계산 시험](../../../tests/progressive.test.ts#L102)이 있다. | **②** 중간 중단을 허용하는 타일 준비·축약과 편집에 적용할 수 있다. **⑥** 작업 커서가 진행되었다고 물리 시간이 흐른 것으로 취급하거나 부분 계산을 확정 상태로 노출하면 경계 양쪽의 시각이 달라진다. |

**⑤가 아직 필요한지 판별하는 방법**　위의 두 셀 실패는 독립 저장의 반례다. 공통 소유자의 한 턴으로 표현하면 출발 1에서 0.25를 떼고 도착 0에 더한 상태를 함께 확정하거나 함께 폐기할 수 있다. 서로 다른 영속 소유자를 유지해야 한다면 같은 판에 참여하도록 복구하거나, 미도착 0.25의 귀속과 중복 처리 방지 이력을 남기는 기존 합성 가능성부터 조사해야 한다. 두 경로도 실패한다는 증거 없이 범용 이전 연산의 신설을 확정하기 어렵다.

<a id="render"></a>

## 4. P1·P3 · 렌더링 그래프와 도메인 사이의 변환

[`SpatialField`](../../../packages/rendering/src/features/field/node.ts#L6)는 지면·체적, 성분 수 1~4, 연산 ID, 자식과 직렬화 가능한 매개변수를 담는다. [`lowerField`](../../../packages/rendering/src/features/field/node.ts#L137)는 같은 부분식을 공유하되 `shift`·`drape`가 바꾼 평가 위치를 구분한다. [필드 레코드](../../../packages/rendering/src/ir/field-record.ts#L15)와 [연산자 계약](../../../packages/rendering/src/features/field/node.ts#L54)을 거쳐 [CPU 평가](../../../packages/rendering/src/features/field/evaluate.ts#L25)와 [WGSL 출력](../../../packages/rendering/src/features/field/declare.ts#L80)을 각각 구현한다. **①** 그래프의 공통 부분과 평가 위치를 추적하는 방식을 재사용할 수 있다. **③** 새 연산을 둘 경우 두 구현의 의미 일치와 버전·외부 입력 의존성을 검증해야 한다.

| 영역 | 재사용 근거와 한계 |
|---|---|
| 실시간과 오프라인 | **②** [선언·슬롯](../../../packages/rendering/src/features/field/declare.ts#L185), [래스터 영역 전파와 재사용](../../../packages/rendering/src/features/field/raster.ts#L177)을 활용한다. **④** [렌더 기울기와 곡률](../../../packages/rendering/src/features/field/fields.ts#L252)은 XZ 유한차분이므로 3D 미분을 요구하는 물리 입력에 직접 연결할 수 없다. **⑥** [오프라인 `linkFields`](../../../packages/rendering/src/offline/material.ts#L64)는 단일 공급자, 버전 1, `world`, 폭 1, 단위 `1`을 검사하고 래스터 읽기는 `op.unsupported`로 거부한다. 이는 이 연결기의 한계다. |
| Procedural Modeling과 Terrain | **①** [거리장 합성과 평가](../../../packages/engine/src/modeling/volume.ts#L69), [격자 표본](../../../packages/engine/src/modeling/volume.ts#L201), [등면 추출](../../../packages/engine/src/modeling/volume-surface.ts#L63)이 있다. **④** 형상 경계·거리와 물질 점유량은 측정 단위가 다르다. **②** [이동 지면 창](../../../packages/rendering/src/features/terrain/window.ts#L235)은 같은 틱의 두 격자를 함께 발행하되 접촉에는 원본 세부 격자를 쓴다. [Copperbend](../../../examples/rendering/copperbend/ecology.ts#L223)도 토양량으로 생태를 갱신하고, [화면용 수분](../../../examples/rendering/copperbend/ecology.ts#L257)을 4비트로 줄이며 [조회](../../../examples/rendering/copperbend/ecology.ts#L315)는 원래 토양량을 읽는다. |
| Particle과 VFX | **①** [VFX 스키마](../../../packages/engine/src/vfx/schema.ts#L11)와 [계획](../../../packages/engine/src/vfx/plan.ts#L85)은 활성 레이어의 입자 수 합을 16,384로 제한한다. [방출](../../../packages/engine/src/vfx/emitter.ts#L22)은 시드로 초기 배열을 만들고 [프레임](../../../packages/engine/src/vfx/frame.ts#L28)은 위치·속도·나이 등을 계산한다. **②** 표시 입자 표본의 선례다. **⑥** 이 경로에 임의 개수의 질량 보유 입자를 넣거나 프레임을 접촉 이력으로 복원할 수 없다. |
| Water와 지형 변화 | **①** [`balanceFlow`](../../../packages/rendering/src/features/water/flow.ts#L60)는 XZ 속도 두 채널과 깊이로 습윤 경계의 유량을 보정한다. [`waterErosion`](../../../packages/rendering/src/features/terrain/erosion.ts#L174)은 비·용해·침전과 네 방향 유출을 계산한다. **④** 이를 3D `Flow`나 kg 단위의 퇴적량으로 넘기려면 수심·셀 면적·성분 밀도·경계 조건이 필요하다. **③** 여러 주기의 소유권 정산은 따로 검증해야 한다. |
| Cloud | **①** [호스트](../../../packages/rendering/src/features/cloud/host.ts#L31)는 `weather.drift`가 주어지면 그 변위를 쓰고, 그 외에는 월드별 바람을 적분한다. [구름층](../../../packages/rendering/src/features/cloud/layer.ts#L138)과 [그림자](../../../packages/rendering/src/features/cloud/shadow.ts#L21), [해안 장면](../../../examples/rendering/water/shore.ts#L14)이 실제 연결 지점이다. **②** 시뮬레이션 소유 변위를 한 번만 발행하는 방식으로 합성할 수 있다. [풍속과 관측 빈도 시험](../../../packages/rendering/tests/cloud.test.ts#L196)은 응결·강수에 따른 질량 수지를 검증하지 않는다. |
| Fog와 Volumetric Field | **①** [안개 광선 적분](../../../packages/rendering/src/features/fog/march.ts#L89)은 장면 깊이를 읽는다. 별도로 [복셀 표본](../../../packages/rendering/src/representation/voxel.ts#L75)은 `1/m`·`m^-1` 소광장을 셀 중심에서 읽고 [광선 적분](../../../packages/rendering/src/representation/voxel.ts#L124)은 길이를 고려한다. **④** 질량 밀도에서 소광계수로의 변환은 광학 모델의 몫이다. [미관측 셀 시험](../../../packages/rendering/tests/representation-domains-voxel.test.ts#L9)처럼 점유·소광·불명은 구별해야 한다. 중심 표본만으로 셀 내부 변화의 상한을 얻을 수 없다. |
| 통계와 입자·격자 변환 | **①** [통계 타일의 추정·결합](../../../packages/rendering/src/representation/statistics.ts#L107)과 [순서가 있는 광선의 결합](../../../packages/rendering/src/representation/statistics.ts#L183)을 활용한다. **④** [`weight.fromField`](../../../packages/engine/src/weights/index.ts#L57)는 같은 공간·판·시계의 `ratio` 장을 이름이 붙은 점별 점수로 변환한다. **⑥** 점수나 축약 통계에서 입자 ID·경로·상관관계를 복구한다는 보장은 없다. |
| Virtualized GI | **②** [조명 정책](../../../packages/rendering/src/lighting/policy.ts#L65)은 기존 점진 조명에 수신면·갱신 우선순위·재구성·이력을 합성한다. [잘못된 직전 판과 장치 손실 시험](../../../packages/rendering/tests/virtualized-gi/p4-edits.test.ts#L105)은 무효화의 선례다. **③** 관측별 광수송의 오차와 시간 재사용을 구분해야 한다. [v1 측정 기록](../virtualized-gi/v1/measurements.ko.md#L7)은 인수 미완료로 종료됐다. |
| Virtualized Radiance와 Virtualized Multi-scale Matter | **로컬 설계** `docs/features/virtualized-radiance/contract.ko.md:13,25`의 관측 방향·셔터·요구량과 `docs/features/virtualized-multi-scale-matter/contract.ko.md:39,68`의 소유 판·성분·이력은 다른 책임이다. **③** 공통 읽기에서 조건과 원본 판을 보존하고 **④** 물질 상태를 방출·흡수·산란으로 바꾸는 곳을 구분한다. 위 GI와 복셀 경로만으로 두 설계의 완료를 판정할 수 없다. |
| Composable Physics | **①** [기존 컨트롤러 스키마](../../../packages/engine/src/physics/schema.ts#L101)는 지면 이동과 장애물을 다룬다. **로컬 구현** `packages/engine/src/physics/scene.ts:231`, `packages/engine/src/physics/program.ts:179,448`, `packages/engine/src/physics/program-step.ts:346,552`는 3D 장면·실행 계획·커밋·명령 처리 기록을 보여 준다. **②** 접촉 원인과 판을 전달의 근거로 활용한다. **④** 충격량에서 토사 이탈량을 정하는 규칙과 수신 확인은 별도다. |
| Environment Interaction | **①** [천의 바람 하중](../../../packages/cloth/src/wind.ts#L35)은 `Flow`를 받아 m/s·공간·시계를 확인한다. **로컬 설계** `docs/features/environment-interaction/v2/progress.ko.md:5,9`는 다음 틱으로 돌려줄 양과 후보 공동 확정을 다루며 구현 전으로 기록돼 있다. **③** 반작용과 미정산량을 명시해야 하며 한 방향의 하중 적용만으로 양방향 결합을 인증할 수 없다. |

<a id="devices"></a>

## 5. P4 · 장치에 따라 달라지는 실행 범위

| 경로 | 지금 적용할 수 있는 경계 |
|---|---|
| CPU | **①** [지형 실행 어댑터](../../../packages/rendering/src/features/field/execution.ts#L65)는 그래픽 장치 없이 표본을 만들고 결합한다. [렌더 필드의 CPU 래스터화](../../../packages/rendering/src/features/field/evaluate.ts#L96)도 있다. **⑥** CPU에서 실행 가능하다는 사실은 자동 SIMD 벡터화·입자 규모별 처리량을 증명하지 않는다. |
| Worker | **①** [실행 배치](../../../packages/engine/src/execution/batch.ts#L44)는 세션 분할과 준비 분할을 구분하며 준비 분할은 단일 세션, 최대 두 워커다. [워커 진입점](../../../packages/engine/src/execution/batch-worker.ts#L50)에도 같은 어댑터가 필요하다. [재생 평가](../../../packages/engine/src/worlds/pool.ts#L9)와 [상주 월드 세션](../../../packages/engine/src/worlds/resident-session.ts#L623)은 서로 다른 경로다. **③** 같은 격자의 이웃 쓰기·경계 교환·결정적 합산을 이 경로들이 자동으로 분할해 주지는 않는다. |
| WebGPU | **①** [장치 기능과 한도](../../../packages/rendering/src/device/webgpu/capabilities.ts#L89)가 compute·저장 버퍼·간접 명령을 보고한다. [점·표면 표본](../../../packages/rendering/src/representation/device.ts#L14)과 [밀도 표시](../../../packages/rendering/src/representation/device.ts#L85)는 실제 소비자다. **③** GPU가 유일한 원본을 보유할 때의 체크포인트와 장치 손실 복구는 이 표시 경로 밖에서 검증해야 한다. |
| WebGL 2 | **⑥** [기능 표현](../../../packages/rendering/src/device/webgl2/context.ts#L163)에서 읽기 버퍼가 텍스처 단위를 공유하고 쓰기용 저장 텍스처는 0이다. GPU가 작성한 간접 명령도 노출되지 않는다. **②** 지원되는 표시 경로와 CPU 계산을 조합할 수 있다. 같은 품질·처리량은 장치별 대조가 필요하다. |

<a id="probe"></a>

## 6. 대조 실험 · 값은 같은데 증분 경로가 갈리는 경우

저장소 루트에서 다음 코드를 실행한다. 표본은 `h(x,z) = x + 3z`의 네 꼭짓점이며 두 행의 높이 합은 2 + 4 = 6이다. 직접 넣은 격자와 동일 격자를 사용하는 지표면 포트를 비교한다.

```sh
node --import tsx --input-type=module <<'JS'
import { z } from 'zod'
import * as field from 'everlight-engine/field'
import * as operation from 'everlight-engine/operation'
import * as units from 'everlight-engine/units'

const site = field.space('site', 'm')
const a = field.axis(0, 1, 2)
const grid = field.lattice(site, a, a)
const inputs = { dust: z.array(z.object({ x: z.number(), z: z.number() })) }
const { dust } = operation.inputs(inputs)
const x = operation.field('x'), depth = operation.field('z')
const rows = [{ x: 0.5, z: 0.5 }, { x: 1, z: 1 }]
const checked = r => { if (!r.ok) throw r.error; return r.value }
for (const edge of ['reject', 'clamp', 'host']) {
  const f = field.scalarField(grid, 'm', [0, 1, 3, 4], { edge: edge === 'host' ? 'reject' : edge })
  const ports = edge === 'host'
    ? { ground: field.surfacePort(field.compileSurface(field.surface(f, units.quantity('m', 1)))) }
    : {}
  const height = edge === 'host'
    ? operation.lookup(operation.lookup(field.readSurface('ground', x, depth), 'position'), '1')
    : field.sampleField(f, { space: site, x, z: depth })
  const plan = checked(operation.compile(operation.collection.sum(dust, height), { inputs, ports }))
  let calls = 0
  const session = checked(plan.open({ inputs: { dust: () => { calls++; return rows } } }))
  console.log(edge, calls, session.read(), session.read(), calls, plan.explain().incremental.dust)
  session.dispose()
  const out = operation.execute(plan, { inputs: { dust: [{ x: 2, z: 1 }] } })
  console.log(out.ok ? out.value : out.error.code)
}
JS
```

| 경로 | 열자마자 입력 읽기 횟수 → 두 번 읽은 뒤 | 두 결과 | `explain().incremental.dust` | 외부점 (2, 1) |
|---|---|---|---|---|
| 정적 격자 reject | 1 → 1 | 6, 6 | 가능, 의존 열 x·z | `field.outside` |
| 정적 격자 clamp | 1 → 1 | 6, 6 | 가능, 의존 열 x·z | 4 |
| 호스트 표면 | 1 → 1 | 6, 6 | 불가, `Reads ground from the host` | `field.outside` |

[포트 연결](../../../packages/engine/src/field/operations.ts#L21)은 외부 읽기다. [계획의 검사](../../../packages/engine/src/operation/plan.ts#L170)와 [인덱스 자격 판정](../../../packages/engine/src/operation/plan.ts#L262)은 행이 그대로여도 호스트 값이 바뀔 수 있다는 점을 반영한다. 이 실험은 일반 입력 함수에서의 호출 수와 계획의 자격 판정을 측정했다. 실제 변경 배치의 속도 측정은 포함하지 않았다. **P0의 쟁점은 동적 장이 어떤 원천의 어느 판을 읽는지 선언으로 드러낼 수 있는가다.** 그래야 동일한 코드가 바뀌지 않은 행의 결과를 재사용해도 되는지 판정할 수 있다.

### 추가 반례 · 만료된 시점과 시점을 지정하지 않은 미분

```sh
node --import tsx --input-type=module <<'JS'
import { field } from 'everlight-engine/field'
const f = field.scalar({ space:'site', unit:'m', sampledAt:0, expiresAt:1,
  origin:[0,0,0], step:[1,1,1], size:[2,2,2], values:[0,1,2,3,3,4,5,6] })
const p = [0.5,0.5,0.5]
try { console.log(field.sample(f,p,2)) } catch(e) { console.log(e.message) }
console.log(field.sample(f,p),field.gradient(f,p))
JS
```

첫 호출은 `field.expired`, 뒤의 두 호출은 각각 3과 [1, 2, 3]을 돌려줬다. [시각 검사](../../../packages/engine/src/field/volume.ts#L112)는 주어진 시각만 비교하고 [미분](../../../packages/engine/src/field/volume.ts#L323)은 격자의 수치만 사용한다. 이 동작은 과거에 고정한 장의 수학적 질의에 유용하다. 현재 시점의 힘을 계산하는 소비자는 미분 전에 해당 판이 여전히 유효한지 검사해야 한다. [가중치 시험](../../../tests/motion-advanced-shape.test.ts#L389)이 시각·판·단위의 거부 조건을 명시한 선례다.

### 함께 실행한 회귀 시험

```sh
node --import tsx --test --test-concurrency=2 tests/operation-{domains,execution,opening,projection}.test.ts tests/multi-world-execution-restore.test.ts tests/progressive.test.ts packages/rendering/tests/{field-program,representation-domains-voxel,representation-session,cloud}.test.ts
node --import tsx --test --test-concurrency=2 tests/multi-world-{fork,workers,resident}.test.ts
```

첫 명령은 71개, 두 번째는 24개를 통과했다. 각각 실패·취소·건너뜀은 0개였다. [Node 워커 두 개와 직렬 결과 비교](../../../tests/multi-world-workers.test.ts#L45), [분기 격리](../../../tests/multi-world-fork.test.ts#L40), [상주 세션](../../../tests/multi-world-resident.test.ts#L7)도 포함한다. 이 명령에서는 브라우저 워커·실제 GPU·오프라인 이미지 일치 시험을 실행하지 않았다. Node 소스 경로를 검사하므로 해당 장치의 결과와 성능을 판정할 수 없다. 다른 검산과 중복되는 시험 수는 합산하지 않는다.
