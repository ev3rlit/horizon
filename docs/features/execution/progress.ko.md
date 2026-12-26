# Execution과 렌더링 v2 공동 진행 기록

**최신 단계 · [05 Ultra 최종 교차 검증](#ultra-05)** · [04 Persistent 측정과 개선](#persistent-04) · [03 Ultra 공동 구현과 회귀 검사](#ultra-03) · [실행 가이드](../../guides/language/execution.ko.md) · [02 Max 결정](#max-02) · [공통 실행 계약](contract.ko.md)

[단계별 프롬프트](prompt.ko.md) · [공동 인수 조건](development.ko.md) · [추가 실험 원문과 출력](evidence.ko.md) · [렌더링 v2](../rendering/v2/README.md)

## 2026-12-26 · 01 Ultra 전체 시스템 분석 완료

**02 Max의 첫 질문은 “어느 시각까지의 입력으로 계산했고, 그 결과를 누가 언제부터 읽어도 되는가?”다.** 60 Hz 월드 안에서 120 Hz 타이머의 횟수는 맞았다. 그러나 두 기한 사이에 들어온 입력이 앞선 기한의 결과까지 바꿨다. 렌더링에서는 교체를 거부한 월드의 바람이 기존 화면의 다음 계산에 남았다. 두 사례 모두 실행 횟수만 검사하면 놓친다.

- **기준** — `main`에서 `650648b0`으로 시작해 **`31c3b7b8`에서 재검증**했다. Darwin arm64, Node.js 22.16.0, npm 10.9.2. 시작 시 스테이징된 변경은 없었다. 기존 AGENTS·헌법·결정 이력·색인 수정, 렌더링과 Composable Operation의 v1/v2 문서 이동, 미추적 Execution 설계 문서를 보존했다.
- **분석 중 변경** — 다른 작업의 [Composable Operation v2](../composable-operation/v2/progress.ko.md)가 합쳐졌다. 변경된 컴파일·변경 표 경로를 다시 읽고, 코어를 다시 빌드해 기존 검사와 반례를 재실행했다. 아래 소스 위치와 최종 수치는 `31c3b7b8` 기준이다.
- **이번 작업** — 시간·월드, 합성·값, 렌더링 세 경로를 병렬 조사하고 CPU와 모의 장치로 대조했다. `docs/features/execution/progress.ko.md`와 `docs/features/execution/evidence.ko.md`를 작성했다. 제품 코드, 기존 테스트, v1 기록은 수정하지 않았다.
- **판정 범위** — 기존 동작과 반례를 확인했다. 02의 계약 결정, 03의 구현, 04의 실기 측정, 05의 최종 검증은 미실행이다. [헌법 14.2절](../../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)은 확정 원칙이다. 아래 대안, [제안 API](proposal.ko.md)와 [렌더 연결](../rendering/v2/execution.ko.md)은 설계 검토 대상이다.

### 1. 영향이 큰 발견과 재현 위치

| 우선 검토할 항목 | 기대 또는 비교 기준 | 관측과 판정 |
| --- | --- | --- |
| [R3 · 거부된 교체](evidence.ko.md#R3) | 10 m/s로 3초에 30 m 이동했다. 같은 ID의 새 월드가 거부되면 4초에는 대조군과 같은 40 m여야 한다. | 20 m/s 후보에서 `render.missingInput`이 났지만 다음 값은 **10 m**였다. 사전 검사가 사용 중인 월드 상태를 바꾸는 **결함**이다. |
| [R3 · 뷰 순서](evidence.ko.md#R3) | 뷰 A는 1초, B는 2초를 읽는다. 두 호출 이후 바람을 바꾸고 A가 3초를 읽을 때 호출 순서와 무관해야 한다. | 풍속 2 m/s 유지 시 양쪽 6 m. 2 → 4 m/s 변경 시 A→B는 **8 m**, B→A는 **10 m**다. 누적 이동량의 **순서 의존성**을 확인했다. 정확한 전환 시각과 적분 기준은 별도로 정해야 한다. |
| [R1 · 문서 검사](evidence.ko.md#R1) | Document·Feature·Material을 검사한 뒤 다른 파서에 넣으면 객체를 복제해도 결과가 같아야 한다. | 같은 반환 객체는 잘못된 여섯 조합을 모두 통과했다. 복제본은 여섯 조합 모두 `render.schema`로 거부됐다. **검증 캐시 결함**이다. |
| [R1 · 필수 역량](evidence.ko.md#R1) | 기능의 기본 매개변수를 바꿔도 `needs: ['compute']`가 보존돼야 한다. | 원본과 인스턴스 편집은 컴퓨트 없는 장치에서 `render.unsupported`다. 정의를 편집하면 요구가 사라져 `default`가 선택되는 **결함**이다. `extend`로 추가한 `alt`에도 요구가 없었다. 새 구현에 공통 요구를 어디까지 전파할지는 v2의 계약 쟁점이다. |
| [R2 · 저장 후 편집](evidence.ko.md#R2) | Bloom 강도와 단계 수를 0.02·7에서 0.8·5로 바꿔 직접 전개한 계획과 비교한다. | 전개된 JSON의 매개변수만 바꾸면 해시는 달라져도 두 모의 계획 모두 **0.02·7**이다. 호출을 다시 전개하면 두 계획 모두 **0.8·5**다. 작성 정보와 실행 자료가 어긋나는 **편집 경로의 한계**다. |
| [W1 · 입력 귀속](evidence.ko.md#W1) | 시각을 보존하는 새 계약이라면 10,000 µs의 입력이 8,333 µs의 물리 결과를 바꾸지 않아야 한다. | 첫 두 물리 기한의 입력 누적값이 60 Hz 월드에서 **1·1**, 120 Hz에서 **0·1**이다. 현재 `post`는 스텝 입력이다. 타임스탬프 입력은 **미지원**이다. |
| [W2 · 종료와 확정](evidence.ko.md#W2) | 33,333 µs에서 종료 시 물리 4회, 판정 2회, 정기 AI 0회가 목표다. | 구독자 내부 `stop`은 `world.busy`로 거부돼 100 ms까지 진행한다. 두 스텝으로 제한한 뒤 정지하는 대조군만 목표 횟수를 얻었다. `fail`을 쓰면 두 번째 스텝의 출력까지 전달됐지만 확정 스텝은 1개다. **출력 알림과 정상 종료 경계가 다르다.** |
| [R4 · 두 뷰의 공유 진행](evidence.ko.md#R4) | 같은 표시 그룹의 두 뷰가 하나의 공유 결과를 읽는 정책이라면 뷰 수에 따라 바뀌는 시각을 검사해야 한다. | 월드 공유를 명시한 8 Hz·4분할 그래프가 한 뷰에서는 175 ms, 두 뷰에서는 140 ms에 완성된다. 140 ms에 두 뷰가 각각 `#3`과 `#2`를 읽었다. **그룹별 진행·게시 정책의 공백**이다. 기본 대기 자원이나 미완성 텍스처 노출을 입증한 결과는 아니다. |

### 2. 실제 실행 경로와 재사용할 부분

#### 시간과 월드

1. **선언과 컴파일** — [frequency](../../../packages/engine/src/composition/dsl.ts#L267) → [frequencyOf](../../../packages/engine/src/composition/frequency.ts#L15)에서 [정수 µs](../../../packages/engine/src/chrono/ticks.ts#L5)와 최소 1 ms 간격을 확인한다. [compileWorlds](../../../packages/engine/src/worlds/index.ts#L35) → [linkWorlds](../../../packages/engine/src/worlds/definition.ts#L75) → [compileWorldGame](../../../packages/engine/src/worlds/processors.ts#L28) → [compileGame](../../../packages/engine/src/composition/simulation.ts#L270) → [linkGame](../../../packages/engine/src/composition/plan.ts#L1680)이 월드 정책과 게임 규칙을 연결한다.
2. **진행** — [WorldRuntime.advance](../../../packages/engine/src/worlds/runtime.ts#L453) → [schedule](../../../packages/engine/src/worlds/scheduler.ts#L22) → [WorldClock](../../../packages/engine/src/worlds/clock.ts#L23)이 경과 시간과 확정 시각을 분리한다. 밀린 월드, 우선순위, ID 순으로 기회를 배분하고 완전한 스텝 사이에서 예산을 확인한다. [Instance.tick](../../../packages/engine/src/worlds/instance.ts#L173)은 받은 입력을 먼저 보내고 [advanceToTick](../../../packages/engine/src/composition/simulation.ts#L2507)으로 목표까지 내부 기한을 처리한 뒤 배치된 장면을 진행하고 시계를 확정한다. [내부 큐](../../../packages/engine/src/composition/schedule.ts#L49)는 같은 기한에 선언 순위를 사용하고 [take](../../../packages/engine/src/composition/schedule.ts#L286)는 나머지를 누적해 다음 기한을 구한다.
3. **입력·복원** — [post](../../../packages/engine/src/worlds/instance.ts#L137)와 [기록](../../../packages/engine/src/worlds/replay.ts#L57)은 스텝을 기준으로 한다. [스냅샷 검사](../../../packages/engine/src/worlds/snapshot.ts#L97)와 [복원](../../../packages/engine/src/worlds/instance.ts#L95)은 시계·대기열을 복원한다. [외부 프로세서와 사용자 대수의 저장 제한](../../../packages/engine/src/worlds/snapshot.ts#L61)은 유지해야 한다.
4. **관측과 실패** — [onEmit](../../../packages/engine/src/worlds/instance.ts#L65)은 스텝이 끝나기 전에도 전달된다. [재진입 검사](../../../packages/engine/src/worlds/runtime.ts#L40)와 [스텝 실패](../../../packages/engine/src/worlds/instance.ts#L159)를 구분해야 한다. W2의 `world.observer`는 진단에 기록됐고 `advance`의 실패 목록은 비었다.

[W1](evidence.ko.md#W1)에서 정지 중 1초를 보내고 JSON 복원한 뒤에도 누적 시각은 10,000 µs부터 이어졌다. `maxSteps:1` 뒤 누적 스텝·출력은 각각 2·6과 3·4였다. `advance(0)`으로 밀린 시간을 처리하면 양쪽 모두 100 ms에 **12·6·1회, 입력 1회**였다. 이 조건에서 중복이나 타이머 누락은 없었다. [W3](evidence.ko.md#W3)에서는 선언 순서를 뒤집자 100 ms의 동시 출력도 역순이 됐다. 1,001 Hz는 월드에서 허용되고 게임 규칙에서 `schedule.frequency`로 거부됐다. 공통 기한 계산을 추출하더라도 두 입력 규격의 차이를 보존해야 한다.

#### 합성과 값

1. **선언** — [library.expand](../../../packages/engine/src/composition/library.ts#L180)는 등록 키와 옵션을 해석해 호출·부분별 출처를 전달한다. [composeResult](../../../packages/engine/src/composition/parts.ts#L60)는 배열과 바깥 Result를 처리한다. [checkConnection](../../../packages/engine/src/composition/ports.ts#L46)은 방향·단위·범위·공간과 시계를 검사한다. [checkFlow](../../../packages/engine/src/composition/ports.ts#L30)는 문자열로만 지정한 대상 시계를 거부한다. [atTick](../../../packages/engine/src/signals/schema.ts#L196)과 [compileSignals](../../../packages/engine/src/signals/index.ts#L114)는 대상 주기별 ECS 규칙을 만든다. 뷰가 월드 판을 읽은 사실까지 이 함수들이 추적하지는 않는다.
2. **계산과 게시** — [compile → normalize → linkQuery](../../../packages/engine/src/operation/plan.ts#L111)로 얻은 계획을 [openSession](../../../packages/engine/src/operation/session.ts#L75)으로 연다. [V1](evidence.ko.md#V1)에서 `open` 직후 평가 1회, 두 번 읽은 뒤에도 1회다. 같은 값으로 갱신하면 2회·알림 0회다. 두 소비자가 각각 강제 갱신하면 4회·알림 1회가 된다. 현재 뷰가 자동으로 중복 호출한다는 증거는 없다.
3. **실패** — [refresh](../../../packages/engine/src/operation/session.ts#L248)에서 음수 제곱근은 `math.negativeRoot`를 반환하고 이전 값 3을 보존했다. 반면 [publish](../../../packages/engine/src/operation/session.ts#L170) 중 구독자가 던진 예외는 호출자에게 전파됐고 값은 이미 4였다. 후자에서 전체 계산이나 외부 효과를 재시도하면 중복 위험이 있다.
4. **증분 계산** — [한 세션이 직접 추적할 수 있는 변경 표는 하나](../../../packages/engine/src/operation/session.ts#L95)다. [표의 prepare → install → notify](../../../packages/engine/src/composition/change-set.ts#L197)를 재사용할 수 있다. [V2](evidence.ko.md#V2)에서 표 판 0→1→2, 합계 13→13→16, 알림 0→0→1, 전체 평가 수 0→0→0이었다. `subscribe`나 `evaluations`만으로 특정 판까지 처리가 끝났는지 판정할 수 없다.
5. **공간 자료** — [sampleField](../../../packages/engine/src/field/operations.ts#L12)는 기존 식으로 낮추고 [compileField](../../../packages/engine/src/field/index.ts#L68)는 읽기 계획을 제공한다. [V3](evidence.ko.md#V3)에서 `readMany`의 반환 객체는 동결됐지만 내부 배열은 수정 가능했다. 같은 참조를 받은 독자는 0을 보고 새 조회는 0.5였다. 공유할 경우 버퍼의 쓰기 권한과 수명을 별도로 정해야 한다.

**새로 합쳐진 Operation v2에서 참고할 경계 두 가지**

- [내부 linkedTables 실험](../../../packages/engine/src/operation/linked-tables.ts#L78)은 한 소유자가 원본 두 표와 결합 결과를 모두 준비하고 설치한 뒤 공동 판을 올리고 알린다. [구독자 예외 검사](../../../tests/operation-linked.test.ts#L155)에서는 뒤의 구독자도 설치된 값을 받는다. 여러 출력의 일괄 게시에 참고할 구현이다. 독립 소유의 표 두 개를 공개 세션에서 임의로 묶을 수 있다는 뜻은 아니다.
- [V4](evidence.ko.md#V4)에서 같은 합계·건수 계획에 숫자 틱 10을 주면 증분 실행, 항상 10을 돌려주는 함수를 주면 전체 실행이었다. 두 경우 모두 계획은 증분 가능으로 표시됐고 결과도 같았다. [세션을 여는 시점](../../../packages/engine/src/operation/plan.ts#L193)에 호스트의 시계 읽기를 보존하기 위한 차이다. Max는 시간 입력이 필요한 연산의 범위와 읽는 시점을 정해야 한다. 모든 세션에 시계 함수를 일괄 주입하면 이 최적화가 달라질 수 있다.

#### 렌더링

1. **작성과 검증** — [defineFeature](../../../packages/rendering/src/ir/feature.ts#L62)는 호출 즉시 구현을 만들고 원래 정의를 약한 참조로 연결한다. [withParameters](../../../packages/rendering/src/ir/feature.ts#L102)의 정의 변경 경로는 `needs`를 다시 전달하지 않는다. [feature](../../../packages/rendering/src/ir/compose.ts#L337)가 요구를 구현별로 합친 뒤 [extend](../../../packages/rendering/src/ir/compose.ts#L384)에서는 공통 요구의 출처를 알 수 없다. [check](../../../packages/rendering/src/ir/document.ts#L20)는 세 스키마가 같은 WeakSet을 사용한다. R1의 두 결함은 공통 실행기를 도입하기 전에도 독립적으로 고칠 수 있다.
2. **장치 계획** — [Bloom 전개](../../../packages/rendering/src/features/post/bloom.ts#L33) → [render.define](../../../packages/rendering/src/ir/compose.ts#L130) → [compilePlan](../../../packages/rendering/src/compile/plan.ts#L60) → [select](../../../packages/rendering/src/compile/select.ts#L38)와 [needsOf](../../../packages/rendering/src/ir/feature.ts#L196)가 구현을 고른다. R2에서 캐시 키가 달라져도 이전 패스가 남은 이유는 재전개가 없었기 때문이다. 또한 [섭씨 슬롯](../../../packages/rendering/src/features/common/environment.ts#L8)에 [켈빈을 그대로 읽는 기존 검사](../../../packages/rendering/tests/field.test.ts#L301)가 있다. 현재 슬롯의 설명과 셰이더 서명만으로 v2의 단위 계약을 보증할 수 없다.
3. **주기와 분할** — [update](../../../packages/rendering/src/ir/build.ts#L194) → [factsOf](../../../packages/rendering/src/compile/facts.ts#L95) → [scheduleFrame](../../../packages/rendering/src/compile/schedule.ts#L81) → [decide](../../../packages/rendering/src/compile/schedule.ts#L277)와 [isDue·spreadDemand](../../../packages/rendering/src/compile/schedule.ts#L365)가 선택한다. 프레임마다, 주기 변경, 값 변경, 읽기 수요, 최초 한 번의 다섯 조건을 유지한다. 첫 완성본, 진행 중인 부분, 외부 독자의 보류와 예산은 별도다. [단일 뷰 분할 검사](../../../packages/rendering/tests/schedule.test.ts#L139)에서 태양 입력이 1→2→3→4로 변해도 첫 값 1을 유지했고 마지막 부분에서만 외부 복사본이 바뀌었다.
4. **도메인별 차이** — [대기](../../../packages/rendering/src/features/atmosphere/index.ts#L197)는 8 Hz·4분할·보간을 기본으로 한다. 게임의 8 Hz는 첫 125 ms를 기다리지만 화면은 시각 0부터 결과를 준비한다. [수면 계산](../../../packages/rendering/src/features/water/host.ts#L22)은 선언이 같고 풍속 변화가 이전 크기의 5% 이내이면 기존 계산을 재사용한다. 입력의 판과 파도를 실제로 푼 판을 동일시하면 안 된다.
5. **호스트 상태** — [renderer.enterWorld](../../../packages/rendering/src/host/renderer.ts#L90)가 같은 월드 ID에 상태를 공유한다. [apply](../../../packages/rendering/src/host/view.ts#L401)는 교체 전에 [askInputs](../../../packages/rendering/src/host/view.ts#L268)를 시각 0으로 호출한다. 뷰 상태는 새로 만들지만 [월드 상태](../../../packages/rendering/src/host/context.ts#L113)는 기존 것을 쓴다. [cloudHost](../../../packages/rendering/src/features/cloud/host.ts#L16)가 검사 중 먼저 적분하므로 R3의 거부 이후 값은 `30 + 20 × (0 − 3) + 10 × (4 − 0) = 10` m다.
6. **공유와 제출** — [bring과 keep](../../../packages/rendering/src/host/shared.ts#L120)이 뷰 요청마다 공유 진척을 읽고 저장한다. R4는 [기존 단일 부분 공유 검사](../../../packages/rendering/tests/host.test.ts#L784)를 여러 부분으로 확장한 반례다. [크기 변경 시 재계획](../../../packages/rendering/src/host/view.ts#L512)은 같은 이전 상태에서 계산한다. [호스트 연산](../../../packages/rendering/src/host/view.ts#L590)은 제출 전 실행되고 [스케줄 채택](../../../packages/rendering/src/host/view.ts#L620)은 제출 후에 이루어진다. 일반 실패는 [저장소와 카메라를 초기화](../../../packages/rendering/src/host/view.ts#L455)한다.

[R5](evidence.ko.md#R5)의 정상·크기 변경·강제 제출 실패·재시도에서 계획 횟수는 각각 1·2·1·1회로 추정됐다. 성공 제출 누계는 1·2·2·3회, 마지막 채택 프레임은 0·1·1·2였다. 재계획으로 이중 채택되는 현상은 없었다. 단, `scene.upload`는 프레임 **0·1·2·2**에 호출됐다. 제출 전 작업이 반복된 사실과 외부 부수 효과가 실제로 중복 발생했다는 주장은 구분한다. 이 실험에서 GPU 완료를 측정하지 않았다.

### 3. Max가 결정할 쟁점

각 행은 선택지를 좁히기 위한 비교다. 01에서 공개 타입이나 정책을 확정하지 않았다.

| 순서와 소유권 경계 | 비교할 대안과 비용 | 판별할 시험 |
| --- | --- | --- |
| 1. 월드 입력과 기한 | 기존 `post`를 다음 스텝 입력으로 유지하고 시각 지정 경로를 별도로 두기 / 입력 자체를 공통 시간축에 배치하고 스텝 기록을 변환하기. 후자는 기존 재생·복원 자료에 영향을 준다. | W1에서 스텝 입력의 호환성과 시각 지정 입력의 인과성을 따로 확인한다. 같은 시각의 입력·타이머 순서와 늦게 온 입력 처리도 정한다. |
| 2. 실행 순서와 정상 종료 | 기존 스텝 내부에서 의존 순서와 종료점을 표현하기 / 공통 실행기가 독립 기한을 진행하고 월드는 확정 경계만 제공하기. 후자는 예산·저장·재생의 소유자가 바뀐다. | W2·W3의 선언 순서를 뒤집어도 명시한 물리 → 판정 → AI 의존 관계가 유지돼야 한다. 네 번째 물리 뒤 종료 시 4·2·0회와 종료 관측 1회를 요구한다. |
| 3. 결과를 공개할 시점 | 생산자가 성공한 입력 판과 값 변경을 구분해 통지하기 / 소비자가 지정 시각의 보존본을 조회하기. 전자는 중복 통지 방지, 후자는 이력과 해제 비용이 든다. | V1·V2에서 값 불변, 계산 거절, 게시 뒤 예외의 소비 위치를 각각 정한다. W2의 중간 출력은 월드 확정과 구분한다. |
| 4. 검증·누적 상태·버퍼 | 후보별 상태를 격리한 뒤 채택하기 / 누적값은 월드가 한 번 계산하고 렌더 검사에서는 읽기만 하기. 임의의 호스트 상태와 큰 격자의 복제 비용, 월드 없는 실행을 비교한다. | R3의 거부 후 40 m, 변속 시 순서 독립, V3의 독자 간 격리와 복원 전 세대의 늦은 완료 폐기를 함께 시험한다. |
| 5. 공유 주기와 제출 | 표시 그룹당 한 번 진행해 결과를 고정하기 / 뷰별 예산과 진행을 유지하고 공통 입력만 고정하기. 후자는 공유 출력 시점에 차이가 날 수 있다. | R4에서 공유 자원과 뷰 전용 자원을 구분하고 허용할 차이를 정한다. R5에서 재계획 두 번·제출 한 번, 실패 때 채택 0회와 재시도 가능한 작업을 구분한다. |
| 6. 작성 정보와 구현별 요구 | 호출 문서를 원본으로 보존하고 전개 시 공통 요구를 전달하기 / 기존 전개 자료에 재구성에 필요한 정보와 버전을 추가하기. 과거 자료에는 원래 정의가 없을 수 있다. | R1·R2에서 스키마 교차 거부, 정의·인스턴스 편집의 동등성, 대체 구현의 공통 조건과 개별 조건, 두 장치 계획의 일치를 검사한다. |

**근거상 배제할 접근**은 주파수 숫자만으로 게임과 화면의 실행 조건을 통일하는 방식, `subscribe` 횟수를 확정 판 번호로 쓰는 방식, 뷰마다 계산 세션을 갱신하는 방식, `scheduleFrame` 반환을 완료로 세는 방식이다. 각각 첫 실행과 주기 허용 범위, 같은 결과의 새 판, 중복 계산, 재계획과 제출 실패를 설명하지 못한다. 기존 월드 순회, 연산 세션, 렌더 그래프를 각각 유지하면서 어느 부분을 공통화할지는 위 시험으로 판별한다.

### 4. 검증 기록과 재실행

| 실행한 검사 | 이번 실행 결과 |
| --- | --- |
| [Execution의 여섯 테스트 파일과 독립 실험](verification.ko.md) | 51개 통과, 실패·건너뜀 0. 100 ms 및 125 ms·1초 횟수와 하늘 6프레임 검사 `PASS` |
| [렌더링 네 실험](../rendering/v2/verification.ko.md) | 코어 빌드 성공, 4개 통과. 호출 재전개, K 직결 거절과 280 K → 6.85 °C 변환, 습도 격자 6점 일치, 낮 장면 모의 계획 224·124패스에서 각각 강도 0.8·축소 5단계 |
| [렌더링 관련 회귀 검사](../rendering/v2/development.ko.md) | 시작 시 194개, 최종 223개 통과, 실패·건너뜀 0. 같은 `tests/operation*.test.ts` 패턴에 새 검사가 포함됐다. |
| 월드·저장·메시지·포크 검사 | 22개 통과, 실패·건너뜀 0 |
| 분할·공유·실패·구름 관련 선별 검사 | 8개 통과, 실패·건너뜀 0 |
| [추가 실험 12건](evidence.ko.md) | W1~W3, V1~V4, R1~R5를 개별 실행하고 문서에서 다시 추출해 관측값 일치를 확인했다. 결함을 재현한 건도 포함한다. |

검사 묶음은 일부 중복되므로 합산하지 않는다. 강제 실패는 실험 입력이다. 실제 GPU·밤 장면은 [중단 기록](../rendering/v1/progress.ko.md#gpu-멈춤)과 01의 분석 범위에 따라 실행하지 않았다. 전체 `npm test`, 패키지 전체 검사, 신규 API 통합, 실기 화면·성능 평가는 이번 결과에 포함되지 않는다.

**재현 방법** — 저장소 루트에서 실행한다. [추가 실험 실행기](evidence.ko.md)는 별도 Node 프로세스로 각 반례를 출력과 대조한다. 아래 명령은 기존 두 검증 문서의 셸 블록과 관련 회귀 검사를 실행한다.

```sh
python3 - <<'PY'
import re,subprocess,pathlib
for path in ['execution','rendering/v2']:
    doc=pathlib.Path('docs/features',path,'verification.ko.md').read_text()
    blocks=re.findall(r'^```sh\n(.*?)\n```$',doc,re.M|re.S)
    assert len(blocks)==(2 if path=='execution' else 1)
    for cmd in blocks:
        print(path,cmd.splitlines()[0],flush=True)
        subprocess.run(['bash','-ec',cmd],check=True)
PY

node --import tsx --test tests/operation*.test.ts \
  tests/composition-{ports,semantics,signals}.test.ts \
  packages/rendering/tests/{compose,contract,document,field,plan,schedule,host,post}.test.ts

node --import tsx --test tests/multi-world.test.ts tests/multi-world-snapshot.test.ts \
  tests/multi-world-messages.test.ts tests/multi-world-fork.test.ts

node --import tsx --test --test-name-pattern='cycle in parts|spread over frames|views of one world|frame that fails|wind carries|budget limits|parts per frame|levers change' \
  packages/rendering/tests/{schedule,host,cloud}.test.ts
```

### 5. 다음 세션

먼저 W1·W2·V2·R3·R4·R5를 대조해 **기한, 입력을 읽은 시각, 출력의 확정, 외부 통지, 화면 제출**의 각 소유자를 정한다. 그 경계를 바탕으로 정상·실패 입출력과 구현별 책임을 이 문서에 이어서 남긴다.

```text
docs/features/execution/prompt.ko.md의 공통 지침과 02를 실행해주세요. 분석 결과를 검토하고 두 피처가 공유할 최소 계약과 반례를 확정해주세요.
```

<a id="max-02"></a>

## 2026-12-26 · 02 Max 핵심 아키텍처 결정 완료

**Execution이 실행 시각과 읽을 판을 고정하고 각 소유자가 결과를 확정한다.** 03의 단일 기준은 [공통 실행 계약](contract.ko.md)과 [공개 타입 원문](contract.ko.md#types)이다. [헌법 14.2절](../../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)은 사용자가 정한 원칙이다. 다음 표의 시계 대응 범위, 확정 단위, 전환·재시도 방식은 02에서 선택한 구현 기준이다. 제품 코드는 아직 이 계약을 구현하지 않았다.

### 1. 결정과 계약

| 계약 | 소유자 | 통과 기준 |
| --- | --- | --- |
| 선언 → 불변 계획 → 세션 | 통합 담당이 타입을 정의하고 A가 구현 | `compileExecution → open → advance/complete → dispose`. 계획만 재사용한다. 실행 상태는 범위 ID·세대·인스턴스 경로로 분리한다. 외부에서는 그룹의 공개 포트만 연결한다. |
| 기한과 판 선택 | A | 고정 주기는 첫 양의 기한부터, 화면은 외부 요청부터 시작한다. 같은 시각은 의존 순서가 우선이다. [네 읽기 규칙](contract.ko.md#read)의 소비 위치는 성공한 소비자만 전진한다. |
| 실행 요청 → 준비 → 확정 | A가 티켓을 발급하고 B 또는 D가 설치 | 재시도는 같은 실행 번호와 고정 입력에 새 시도 번호를 쓴다. 준비·재계획·대기 중에는 게시 0회다. 부분 성공을 지우지 않는다. 관측자 예외로 다시 실행하지 않는다. |
| 세계와 입력 묶음 | B가 세계와 공급 자료를, D가 `WorldBinding`을 관리 | 세계 확정 뒤 공급자별 한 번 읽는다. 관련 숫자와 격자를 한 판으로 게시한다. 세계 42·입력 41·진행 중인 하늘 40을 구분한다. |
| 작성·전개·검사 | C | 호출과 옵션이 원본이다. 스키마별 검증, 공통·개별 요구 합성, 명시적 변환과 구현별 출력 동등성을 검사한다. |
| 표시 주기·제출·실제 완료 | D와 장치 백엔드 | [표시 그룹의 공유 작업](contract.ko.md#render)은 프레임당 한 번 진행한다. `scheduleFrame` 후보를 제출 성공 후 한 번 채택한다. GPU 완료는 별도 신호가 필요하다. |

[동일 반례로 비교한 대안](contract.ko.md) 중 주기와 장치 실행을 모두 중앙으로 옮기면 첫 실행·과부하·제출 경계를 코어에 중복 구현하게 된다. 완료 기록만 합치면 이미 잘못 읽은 입력과 두 번 진행한 공유 작업을 막지 못한다. 채택안은 판 보관과 표시 그룹 수집, 추가 제출 가능성이 비용이다. 실제 비용은 미측정이다.

### 2. 01의 재현 입력을 03의 기대값으로 바꾸기

두 번째 열은 `31c3b7b8`에서 재확인한 **관측값**, 마지막 열은 **03에서 증명할 조건**이다. 기존 동작을 보존하는 대조군과 새 경로를 구별한다.

| 재현 입력 | 현재 관측 | 03의 정상·실패 기대값 |
| --- | --- | --- |
| [게임과 하늘 8 Hz](verification.ko.md) | 게임 100 ms 0회, 125 ms 1회. 하늘은 첫 프레임에 완성 | 게임 500 ms 4회. 하늘 0·125·140·160·175·500 ms에서 구간 0·1·1·1·1·4, 진행 부분 0·1·2·3·0·1, 마지막 완성 프레임 1·1·1·1·5·5 |
| [W1](evidence.ko.md#W1) · 10 ms 입력 | 기존 `post`에서 60 Hz는 1·1, 120 Hz는 0·1 | 기존 재생은 유지. 새 시각 지정 입력이면 양쪽 0·1. 입력 시각과 기한이 같으면 입력 우선. 닫힌 과거에 추가하면 `execution.lateInput` |
| [W2](evidence.ko.md#W2) · 판정 중 종료 | 재진입 `world.busy`, 실패 시 두 번째 스텝 출력도 전달 | 33,333 µs 판정에서 정상 종료하면 4·2·0회, 종료 1회. 확정 전 실패하면 해당 단위의 외부 출력과 소비 전진 0회 |
| [W3](evidence.ko.md#W3) · 선언 역순 | 100 ms의 동시 출력 역전. 1,001 Hz는 월드만 허용 | 명시한 물리 → 판정 → AI 순서를 유지한다. 기존 두 주기 허용 범위도 각각 보존한다. |
| [V1](evidence.ko.md#V1) · 두 독자와 실패 | 열기와 두 읽기까지 평가 1회. 계산 실패 뒤 값 3, 구독자 예외 뒤 값 4 | 첫 게시 중복 평가 0회. 계산 실패는 이전 판 유지, 설치 후 예외는 4 유지·경고·재실행 0회 |
| [V2](evidence.ko.md#V2) · 합계 13 → 13 → 16 | 입력 판 0·1·2, 알림 누계 0·0·1 | 세 판 모두 처리 완료. 같은 판의 중복 신호에 재계산 0회. 같은 내용의 서로 다른 사건 두 건은 순서대로 두 건 |
| [V3](evidence.ko.md#V3) · 두 독자의 격자 | A의 변경 뒤 B는 0, 새 조회는 0.5 | A가 받은 배열을 바꿔도 B와 새 조회는 0.5. 판 유실은 `execution.historyLost` |
| [V4](evidence.ko.md#V4) · 틱 10 | 숫자는 증분, 콜백은 전체 실행 | 시간 의존성이 없는 같은 집계는 숫자 경로와 동일하게 증분 유지. 시간 의존식은 고정한 판의 시각에서 비교 |
| [R1](evidence.ko.md#R1) · 파서와 정의 편집 | 잘못된 6개 조합 통과. 정의 편집·확장으로 `compute` 유실 | 같은 객체와 복제본 모두 교차 6건 `render.schema`. 공통 `compute`가 필요하면 편집과 확장 후에도 미지원 장치에서 `render.unsupported` |
| [R2](evidence.ko.md#R2) · Bloom | 전개 자료만 편집하면 0.02·7, 재전개하면 0.8·5 | 강도만 편집하면 0.8·7, 단계만 편집하면 0.02·5, 둘 다 편집하면 0.8·5. 새 프로세스에서 TS·JSON·YAML과 두 역량을 대조 |
| [R3](evidence.ko.md#R3) · 거부된 교체와 바람 | 교체 거절 뒤 10 m, 변속 시 뷰 순서에 따라 8·10 m | 거부 뒤 40 m. 새 입력 기록에서 2초에 2 → 4 m/s로 전환하면 3초에 두 순서 모두 8 m. 일정한 2 m/s 대조군은 6 m |
| [R4](evidence.ko.md#R4) · 월드 공유 4분할 | 1뷰 누적 그리기 1·2·3·4·5, 2뷰 1·3·5·5·5 | 1뷰와 2뷰 모두 1·2·3·4·5. 두 뷰 모두 0~160 ms에는 첫 완성본을, 175 ms에는 새 완성본을 읽는다. |
| [R5](evidence.ko.md#R5) · 재계획·거절·재시도 | 성공 제출 누계 1·2·2·3, 업로드 호출 프레임 0·1·2·2 | 후보 1·2·1·1회에서 채택 증가량 1·1·0·1, 최종 프레임 0·1·1·2. 제출 전 작업 반복이 외부 효과를 늘리지 않는다. 완료 신호 전 GPU 완료 0회 |

**경계에 추가할 실패 시험**

- 그룹을 두 번 넣으면 지역 참조가 분리된다. 중복 ID·비공개 참조·즉시 순환·경쟁 쓰기·시계 대응 누락·60 → 120 Hz `same`은 실행 전에 거부한다. 초기값이 있는 `before`로 되먹임을 끊으면 통과한다. 다른 세대의 공급자나 동일 저장소 별칭은 `open`에서 다시 확인한다.
- 첫 판정은 접촉 2개와 공격 1개를 읽는다. 실패 뒤 재시도도 2·1개, 성공 뒤 다음 판정의 공격은 0개다. 같은 시각·같은 요청 재전달, 복원 전 완료, 이전 시도의 늦은 성공에서 추가 효과는 0개다.
- 예산 0이면 일반 기한은 보류한다. 최초 하늘은 분할 예산 0에서도 완성한다. 표시 그룹에서 A 다음 B만 실패하면 공유 작업과 A를 다시 실행하지 않는다. 첫 뷰 뒤 새 판이 도착해도 두 뷰의 게시 판은 일치한다.

### 3. 03의 작업 소유권과 합류 순서

| 단독 편집 담당 | 경로와 책임 |
| --- | --- |
| 통합 | `packages/engine/src/execution/{types,index}.ts`, 양쪽 공개 진입점·`package.json`·빌드 설정, `packages/rendering/src/engine.ts`, `packages/rendering/src/integration/{index,types}.ts`와 양측이 공유할 연결 타입, `examples/` 공동 예제, 가이드와 이 기록 |
| A | `packages/engine/src/execution/`의 나머지 파일, `chrono/`와 `composition/frequency.ts`의 공통 시간 계산, `tests/execution-*.test.ts` |
| B | `packages/engine/src/worlds/`와 월드별 Operation·Field 공급자, 저장·복원, `tests/multi-world*.test.ts` 및 공급자 시험 |
| C | `packages/rendering/src/ir/`, `compile/{select,inputs,plan}.ts`, 의미·슬롯과 절차적 Field 전개, `tests/{document,contract,compose,plan,field,post}.test.ts`(렌더 패키지 기준) |
| D | `packages/rendering/src/compile/schedule.ts`, `host/`, `integration/`에서 `index.ts`·`types.ts`를 제외한 구현, 구름·물 호스트, `tests/{schedule,host,cloud,water,integration}.test.ts`(렌더 패키지 기준) |

1. **E0·0**. 통합 담당이 [한 벌의 타입](contract.ko.md#types)과 위 입력·출력 자료를 먼저 고정한다. A·B는 기존 기한과 월드 기록, D는 다섯 갱신 이유와 보류·예산을 저장한다. C는 R1의 두 결함을 각각 실패 시험으로 고정한 뒤 수정한다.
2. **E1·A**. A의 독립 실행과 C의 호출 재전개를 병렬로 진행한다. [계량기](contract.ko.md#reuse)와 수동 전투, D의 소형 하늘 그래프를 연결한다. 100 ms 한 번·1 ms씩·불규칙 분할은 12·6·1회다. 8,332·8,333·16,666·16,667 µs에서 물리 0·1·1·2회, 판정 0·0·0·1회다.
3. **E2·B**. A·B의 사건과 판, C·D의 포트와 시간 대응을 연결한다. 280 K 직결은 `unit.mismatch`, 명시적 변환은 약 6.85 °C다. 다른 좌표·잘못된 축·시계와 필수 출력 불일치는 거부한다. 같은 기록을 양쪽 판정에 주되 비교 경로의 구독·실행·예산·제출은 0회다. 첫 차이의 요청·시각·판·이유를 남기고 기존 경로를 유지한다.
4. **E3·C**. B의 원본 판과 D의 게시·표시 그룹에 C의 검증된 격자를 연결한다. 한 기록으로 두 월드, A만·A→B·B→A, 헤드리스·24·60·144 fps와 500 ms 누락을 비교한다. 10 ms에 1초 정지 후 다음 물리까지 6,667 µs다. [격자 6점과 허용 오차](../rendering/v2/development.ko.md), 바람 이동량, 확정 사건, 실패·장치 손실·마지막 해제 뒤 잔여 구독과 자원 0개를 검사한다.
5. **E4·D**. 버전이 있는 저장·복원과 재생, 미지원 상태 거절, 절차적 Field 0.2 → 0.8의 CPU·셰이더 일치, CLI·MCP 출처와 실행 이유를 검증한다. 통합 담당이 공개 API·가이드를 갱신하고 [03과 05의 회귀 검사](prompt.ko.md#ultra-implementation)를 실행한다.

### 4. 이번 실행과 다음 세션

- **기준과 범위** — `main`, `31c3b7b8`, Darwin arm64, Node.js 22.16.0, npm 10.9.2, TypeScript 7.0.2. 기존 미커밋 헌법·이력·색인, 렌더링 v1 이동, 미추적 Execution·렌더링 v2·벤치마크 문서를 보존했다. 스테이징된 변경은 없었다. 02에서 `docs/features/execution/{contract.ko.md,progress.ko.md,README.md}`와 `docs/features/rendering/v2/README.md`만 작성·갱신했다.
- **재실행** — 루트에서 위 01의 4절 셸 명령과 [추가 실험 실행기](evidence.ko.md)를 순서대로 실행했다. `npm run build:core` 성공. 검사 묶음별 51·223·22·8개 통과, 실패·건너뜀 0개다. 중복이 있어 합산하지 않는다. 기존 시간·하늘 실험과 렌더링 네 실험 통과, W1~W3·V1~V4·R1~R5의 **수정 전 출력 12건 모두 일치**다.
- **02 추가 검사** — [독립 예제와 재실행 명령](contract.ko.md#reuse)에서 문서 타입과 거부 예제 4개, 기존 8 Hz 연산과 두 구간 합계 13·13을 확인했다. 첫 검사기는 설치된 TypeScript에서 `ModuleKind`를 읽지 못해 저장소의 `tsc` 명령으로 교체한 뒤 통과했다. 변경 문서 4개의 내부 링크·위치, 코드 블록, 표와 03 시작 문장을 확인했고 `git diff --check`도 통과했다.
- **남은 검증** — 구현·신규 통합 시험·전체 회귀는 03에 남아 있다. 실제 GPU와 밤 장면은 [멈춤 기록](../rendering/v1/progress.ko.md#gpu-멈춤)과 현재 단계의 범위에 따라 실행하지 않았다. 소비자 지연에 따른 보존량, 후보 격리 비용, 공유 작업 제출 비용과 화면 품질은 측정 전이다.

**다음 시작점은 E0·0의 타입과 첫 실패 시험이다.** 03은 아래의 명시적인 재개 요청으로 시작한다.

```text
docs/features/execution/prompt.ko.md의 공통 지침과 03을 실행해주세요. Execution E0~E4와 렌더링 v2 0~D 범위의 개발을 재개합니다. 독립 작업은 병렬로 구현하고 공동 예제와 회귀 검사까지 완료해주세요.
```

<a id="ultra-03"></a>

## 2026-12-26 · 03 Ultra 공동 구현과 회귀 검사

**같은 전투를 두 월드에서 재생했다.** 화면을 끄거나 표시 속도와 카메라 순서를 바꿔도 월드별 60개 확정본의 시각·상태·사건이 모두 일치했다. CPU와 기록 장치에서 확인했다. 실기 화면과 비용은 04의 측정 대상이다.

### 1. 기준과 범위

- 사용자 요청으로 [공동 개발을 재개](../../records/history.ko.md#렌더링)했다. E0~E4와 0~D, 실행 가이드, 공개 진입점, 공동 예제와 회귀 검사가 범위다. v1 P3·P4 전체와 Studio 이관은 진행하지 않았다.
- `main`의 `31c3b7b8`에서 시작했다. 기존 미커밋 지침·헌법·이력·색인, 렌더링 v1 이동과 미추적 v2·Execution·벤치마크·연산 문서를 보존했다. 작업 도중 별도 작업의 `d4dc70e0`과 `708aa0f9`가 반영됐다. 지침 경로는 [헌법](../../../rules/constitution/README.md)과 [개발 모드](../../../rules/development-mode/README.md)로 이동했다. 멀티 월드 시뮬레이션 제안 변경은 별도 작업이다. 이 작업에서 브랜치 전환, 스테이징, 커밋, 푸시는 하지 않았다.
- Darwin arm64, 최초 Node.js 22.16.0·npm 10.9.2, 최종 Node.js 24.18.0·npm 11.16.0, TypeScript 7.0.2. 수정에 앞서 01의 4절과 [추가 실험](evidence.ko.md)의 셸 명령, [02의 독립 예제](contract.ko.md#reuse)를 다시 실행했다. 기존 검사 묶음 51·223·22·8개, 실행 시간·하늘 및 렌더 실험 4개, 수정 전 관측 12건과 거부 예제 4개를 확인했다. 기존 반례의 출력은 당시 코드의 비교 자료다.
- **구현 선택**. 기존 게임의 `post`와 타이머는 유지하고 새 전투가 실행 계획을 명시적으로 선택한다. 같은 규칙을 양쪽에서 실행하지 않는다. `nextDue`는 기한만 조회한다. 세션은 정수 µs와 판 번호를 고정하고 도메인이 실제 값과 효과를 소유한다. 렌더러에는 외부 프레임 요청 하나만 연결했다. 다섯 주기 판단과 자원 관리는 기존 렌더 그래프에 둔다. 주기, 첫 화면, 분할 완료를 타이머 하나로 처리하면 최초 8 Hz 결과와 분할 중인 판을 구별할 수 없다.

### 2. 병렬 구현과 합류 지점

| 범위 | 구현과 수정 경로 | 확인한 동작 |
| --- | --- | --- |
| A · Execution | [공통 주기 계산](../../../packages/engine/src/chrono/frequency.ts), [기존 주기](../../../packages/engine/src/composition/frequency.ts), [선언과 공개 타입](../../../packages/engine/src/execution/types.ts), [연결](../../../packages/engine/src/execution/link.ts), [실행](../../../packages/engine/src/execution/lane.ts), [저장](../../../packages/engine/src/execution/snapshot.ts) | `compileExecution`이 그룹·포트·시계·쓰기·순환을 검사한다. `plan.open`은 세대별로 기한, 사건, 변경, 외부 요청과 미결 시도를 소유한다. `same`·`before`·`hold`·`windowOf` 선택과 실패 시 읽기 위치를 [독립 시험](../../../tests/execution-clock.test.ts)으로 검증했다. |
| B · 월드와 연산 | [월드](../../../packages/engine/src/worlds/execution.ts), [순회](../../../packages/engine/src/worlds/execution-scheduler.ts), [Operation](../../../packages/engine/src/worlds/operation.ts), [Field와 게시](../../../packages/rendering/src/integration/binding.ts) | 기존 `WorldClock`·`schedule`을 이용해 순회 기회마다 한 시각을 처리한다. 순수 작업을 준비한 뒤 한 번 설치한다. 관측자 오류는 경고로 남긴다. 세대당 연산 세션 하나를 열고 표의 판을 검사한다. 숫자와 격자를 함께 게시한다. |
| C · 작성 문서 | [호출 전개·편집](../../../packages/rendering/src/ir/source.ts), [의미 검사](../../../packages/rendering/src/ir/semantics.ts), [입력](../../../packages/rendering/src/compile/inputs.ts), [구현 선택](../../../packages/rendering/src/compile/select.ts), [Field 원본](../../../packages/rendering/src/features/field/source.ts) | 기존 합성 라이브러리와 `render.define`으로 전개한다. 스키마 캐시 분리, 공통 요구 보존, 호출 출처, 실제 유니폼 폭과 필수 출력, 마지막 유효 편집, CPU와 셰이더의 공통 선언을 검사했다. |
| D · 표시와 도구 | [주기 판정](../../../packages/rendering/src/compile/schedule.ts), [View](../../../packages/rendering/src/host/view.ts), [공유 그룹](../../../packages/rendering/src/integration/group.ts), [표시 세션](../../../packages/rendering/src/integration/presentation.ts), [도구](../../../packages/rendering/tools/session.page.ts) | 수요를 모아 공유 작업을 한 번 제출한다. 채택 뒤에만 관측하고 확실히 거절된 뷰만 재시도한다. 구름과 물은 후보 상태를 격리한다. 오프라인 CLI·MCP가 같은 원본 위치와 실행 이유를 읽는다. |
| 통합 | [엔진 진입점](../../../packages/engine/src/execution/index.ts), [렌더 연결](../../../packages/rendering/src/integration/index.ts), 양쪽 package.json과 tsconfig, [예제](../../../examples/rendering/execution/compare.ts), [가이드](../../guides/language/execution.ko.md) | `everlight-engine/execution`, `everlight-engine/worlds`, `@everlight/rendering/integration`으로 연결했다. 기존 `Document` 실행은 유지한다. |

### 3. 고정 입력과 인수 결과

[전투 기록](../../../examples/rendering/execution/battle.ts)의 `tape`는 시드 17, 공격 10,000 µs, 바람 변경 250,000 µs, 끝 500,000 µs다. 현재 전투에는 난수 소비가 없다. 동쪽은 풍속 2 → 4 m/s와 습도 0.8, 서쪽은 −1 m/s와 0.1이다. [하늘](../../../examples/rendering/execution/sky.ts)은 16×16, 고정 카메라에서 시작한다. 동쪽에 두 뷰, 서쪽에 한 뷰를 열고 단일 뷰 조건에서는 양쪽에 하나씩 연다.

| 단계 | 독립 기대값 | 관측값과 근거 |
| --- | --- | --- |
| E0·0 | 기존 120 Hz 타이머와 새 기한이 1초간 일치한다. 다른 문서 종류와 공통 역량 위반은 거부한다. | 120개 기한이 모두 일치했다. 기한을 두 번 조회해도 준비·확정은 늘지 않았다. 수정 전 실패한 [스키마와 역량 3건](../../../packages/rendering/tests/source-contract.test.ts)이 통과했다. |
| E1·A | 100 ms 한 번, 1 ms씩, 불규칙 요청에서 12·6·1회. 마지막 순서는 물리 → 판정 → AI. | 3가지 모두 일치했다. 같은 요청의 추가 효과 0회. [새 프로세스](../../../packages/rendering/tests/source.test.ts)에서 Bloom 강도 0.02·0.8과 단계 7·5를 조합하고 JSON·YAML × 두 모의 역량을 TypeScript 기준과 대조했다. 유니폼·레버·밉·패스가 일치했다. |
| E2·B | 첫 판정에 접촉 2·공격 1, 이후 중복 0. 네 번째 물리 뒤 종료하면 물리·판정·AI·종료 4·2·0·1. | 일치했다. 첫 세 위치 1·2·4, 100 ms에서 22다. [갱신 조건 5종](../../../packages/rendering/tests/schedule.test.ts)의 결정 이유와 실제 쓰기를 한 실행에서 대조했다. 280 K 직결 거부, 명시적 변환 약 6.85 °C, 다른 공간·축·시계와 캐시 적중 시 폭 오류를 확인했다. |
| E3·C | 10 ms 정지 후 표시만 1초 진행하면 다음 물리까지 6,667 µs. 화면 조건에 무관하게 상태와 이동량이 같다. | 정지 중 카메라를 바꾸고 재개해도 6,667 µs가 남았다. 24·60·144 fps에서 시작 프레임을 포함해 13·31·73프레임, 500 ms 누락은 2프레임이다. 동·서 1.5 m와 −0.5 m, 표시한 월드마다 초기값 포함 61회 평가였다. 헤드리스는 표시 공급자를 열지 않는다. |
| E3·C | 하늘 8 Hz, 4분할, 첫 예산 0과 이후 1. 중간 결과를 노출하지 않는다. | 0·125·140·160·175·500 ms에 부분 위치 0·1·2·3·0·1, 마지막 완성 프레임 **1·1·1·1·5·5**. 단일·두 뷰·역순·컴퓨트 없는 기록 장치에서 일치했다. [그룹 시험](../../../packages/rendering/tests/group.test.ts)에서 수요 합집합, 예산 0, 장치 복구, 불확실한 제출의 재시도 금지를 확인했다. |
| E3·C | 입력 41을 고른 뒤 42가 게시돼도 B는 41을 쓴다. 재계획은 추가 채택을 일으키지 않는다. | [통합 시험](../../../packages/rendering/tests/integration.test.ts)에서 A 제출, B 거절, B 재시도까지 3회 시도했다. 다음 프레임에서만 42를 읽었다. 크기 변경과 실패를 포함한 별도 시험의 계획·제출 성공·채택은 5·3·3회였다. 재계획 시 채택 1회, 실패 시 0회다. |
| E3·C | 격자 6점의 CPU 오차 ≤ 10⁻¹², Raster 오차 ≤ 10⁻⁶. | `read`·`readMany`·`sampleRaster`가 모두 통과했다. 경계·필터·간격·크기 불일치와 외부 복사본 변조를 검사했다. 2×2 자원에 3×2 격자를 게시할 수 있었던 결함도 재현해 이전 판을 유지하도록 수정했다. |
| E4·D | 세대 변경 뒤 재생은 동일하고 외부 효과가 중복되지 않는다. 편집과 재시작에서 같은 값과 출처가 보인다. | [월드](../../../tests/multi-world-execution.test.ts)와 [스케줄러](../../../tests/multi-world-execution-scheduler.test.ts) 시험에서 정지·JSON 복원·거부·순회·해제와 표 합계 13·13·16을 확인했다. [절차적 Field](../../../packages/rendering/tests/field.test.ts)의 0.2 → 0.8 전개와 CPU·생성 모듈, [도구](../../../packages/rendering/tests/tools.test.ts)의 사용자 호출 저장·재개·오류 위치와 포트 검사가 통과했다. |

### 4. 실행 명령과 실패 이력

저장소 루트에서 Node.js 24로 실행한다. 기본 예제는 열 가지 조건을 모두 실행한다. `-- sky`, `-- reverse`, `-- gap`, `-- pause` 등은 헤드리스와 지정 조건만 대조한다.

```sh
npm run build:core
npm run check
node --import tsx packages/cli/src/main.ts describe guide execution
node --import tsx packages/cli/src/main.ts describe api compileExecution,openExecutionWorld,linkRendering,openPresentation
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,composition-frequency,multi-world-clock,multi-world-snapshot}.test.ts
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run sample:execution
npm test
git diff --check
```

- 코어 빌드와 타입 검사 세 종류가 통과했다. 공개 목록 83개 모듈·1,865개 함수, 가이드와 위 진입점 4개를 조회했다. 선별 검사 **57/57**, 루트 **2,001/2,001**, 별도 렌더링 패키지 **442/442**, 공동 예제 **10/10**이다. 최종 테스트의 실패·취소·건너뜀은 모두 0건이다. 선별 검사는 전체와 중복된다. `git diff --check`도 통과했다.
- 최초 `tsx` 실행은 제한된 로컬 IPC에서 `EPERM`으로 멈췄다. 전체 검사는 로컬 소켓이 허용된 환경에서 실행했다. Node 22에서는 워커가 TypeScript 진입점을 읽지 못해 루트 5건이 실패했다. Node 24에서 해당 5건을 선별 재실행한 뒤 전체를 재실행했다. 다른 세션에서 작성 중이던 시뮬레이션 문서의 링크 3개는 그 문서가 생성된 뒤 문서 검사와 전체 검사에서 통과했다.
- 공동 기록과 가이드 등 문서 5개의 링크·위치 235개, 표, 셸 구문, 04의 시작 문장을 확인했다. 벤치마크 쪽에서 문서를 추가하는 동안 색인 검사가 일시적으로 실패했다. 해당 작업에서 색인을 갱신한 뒤 `node --import tsx --test tests/docs.test.ts`의 3건이 통과했다. 이번 작업의 신규 TypeScript 파일과 렌더링 수정 파일은 Prettier 검사도 통과했다.
- 첫 렌더링 전체 검사에서 CLI·MCP 결과가 내부 프레임 일련번호 때문에 달랐다. 공개 번호를 요청 순번으로 고정했다. 통합 중 진단 객체에 노출된 내부 유니폼 타입, 도구에서 빠진 포트와 공급자 전달, 거절된 요청의 입력 덮어쓰기를 수정했다. 도구가 작성 문서를 열 때 `--library`로 지정한 신뢰 모듈에서 기본 등록표와 이름 있는 `ports`·`modules`를 읽는다. 문서에서 실행 모듈을 지정하지 않는다.

### 5. 적용 한계와 04의 첫 작업

- 새 월드는 순수 상태 전이와 명시적인 저장 스키마를 사용한다. 버전 1의 계획·등록표·커서·도메인 상태를 저장한다. 저장 계약이 없는 외부 상태는 `world.unsupported`다. 입력 값의 보존과 실행 권한은 해당 소유자가 책임진다. 기존 ECS·GAS를 자동 전환하지 않는다.
- `createExecutionScheduler`는 아직 진행하지 않은 월드에 가상·실시간 시계와 미리 정한 입력을 붙이고 남은 기한을 보존한다. 수동 진행은 월드에 직접 요청한다. 미처리 기한 폐기와 순회 객체 자체의 저장·복원은 지원하지 않는다. 개별 월드·세션의 저장과 구별한다.
- 직접 연결하는 격자는 선언한 최대 크기 안의 단일 채널 `r32float`, 미터 단위의 정사각 셀, 선형 보간과 경계 고정으로 한정했다. v1의 문자열 Field는 읽기로 유지한다. 파도는 기존 자료 형식을 유지하고 입력 판과 마지막으로 다시 계산한 판을 구분한다.
- **미실행**. 실제 WebGPU·WebGL 2, GPU 완료 시각, 픽셀 오차, 흔들림, 성능·메모리와 장시간 안정성은 측정하지 않았다. [GPU 멈춤 기록](../rendering/v1/progress.ko.md#gpu-멈춤)에 따라 밤 장면은 열지 않았다. 04와 05의 판정은 남아 있다.
- **04 첫 작업**. `npm run sample:execution -- sky`로 위 여섯 프레임을 복제한 뒤 `single`·`reverse`와 비교한다. 작은 예산에서 요청 검증 반복, 작업 준비 시 상태 복사, 보존 판 수, 최초 무예산 완성과 공유 제출의 추가 비용을 나누어 측정한다. 예열·표본 수·반복 수·p50·p95·p99와 누락값을 남긴다. 실제 장치는 담당자 한 명이 제한 시간을 걸고 한 번에 한 건씩, 작은 단색 Field부터 확인한다.

```text
docs/features/execution/prompt.ko.md의 공통 지침과 04를 실행해주세요. 같은 입력 기록으로 병목과 화면 품질을 측정하고 반복 개선한 뒤 채택한 변경과 재현 자료를 남겨주세요.
```

<a id="persistent-04"></a>

## 2026-12-26 · 04 Persistent 측정과 개선

[측정 전에 정한 기준과 재현 방법](measurements/README.md) · [전후 비용과 채택 판정](measurements/results.ko.md) · [화면·갱신 지연과 반례](measurements/quality.ko.md) · [표본 요약](measurements/readings.json) · [전후 복원 패치](measurements/changes.json)

### 기준과 실행 범위

- **요청**은 03의 공동 예제를 같은 입력으로 반복 측정하고 의미와 품질이 보존된 변경만 적용하는 것이었다. 실행 모드 04에서 진행했다. 05 독립 교차 검증은 남아 있다.
- **기준**은 `main`의 `708aa0f9`에 있던 미커밋 03 작업 트리다. 사용자와 다른 작업의 기존 변경, 미추적 설계 문서, v1 기록을 유지했다. 브랜치 변경·스테이징·커밋·푸시는 하지 않았다. 커밋만으로 기준을 복원할 수 없어 [임시 복사본 재구성](measurements/README.md#replay-04)에서 변경 파일의 전후 해시를 검사한다.
- **환경**은 M1 Max 10코어, 32 GiB, macOS 26.2 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2, Chrome 159.0.8154.113이다. 하드웨어 WebGPU와 WebGL 2를 한 브라우저씩 실행했다. 이 장치 밖의 성능과 장시간 안정성은 판단하지 않았다.
- **입력**은 [전투](../../../examples/rendering/execution/battle.ts)와 [공동 예제](../../../examples/rendering/execution/compare.ts)에서 공유한다. 기존 시드 표기 17은 그대로이고 전투에 난수 호출은 없다. 10,000 µs 공격, 250,000 µs 바람 전환, 500,000 µs 종료다. 하늘 여섯 시각, 낮 장면 31프레임의 시각·카메라·확정 판을 양쪽에서 맞췄다. [측정 코드](../../../examples/rendering/execution/measure/run.ts)와 `package.json`의 `bench:execution` 명령을 추가했다. 낮 장면·표본 수·판정 문턱은 실험에서 선택했다.

### 채택한 변경과 반례

| 항목 | 요구한 불변식과 관측 | 판정 |
| --- | --- | --- |
| 실행과 월드 | 120·60·10 Hz가 60·30·5회, 접촉 2회와 공격 1회, 바람 누적 1.5 m, 60개 확정과 Operation 61회, 재전송 시 새 통지 0개다. 한 번에 처리하거나 1회씩 예산을 보충해도 같다. | [실행 이력](../../../packages/engine/src/execution/lane.ts)에서 소비가 끝난 내부 출력만 정리했다. 최대 91 → 5판, 저장본 12,758 → 2,817바이트다. [월드 상태](../../../packages/engine/src/worlds/execution.ts)는 새로 파싱한 스칼라 객체에 한해 복제 1회를 줄였다. |
| 선언·게시 | 포트 위반을 계속 거부하고 원본 변경이 열린 계약을 바꾸지 않는다. 셰이더 들여쓰기 결과도 같다. | [문자열 조립](../../../packages/rendering/src/ir/build.ts)과 [포트 검사](../../../packages/rendering/src/integration/binding.ts)를 개선했다. 두 뷰 열기와 60회 게시의 단독 개선율은 44.1%, 54.6%다. |
| 장면·계측 | 기록 장치에서 뷰별 명령과 업로드가 같고 실제 장치에서 기본 설정의 정지·이동 오차와 지연 변화는 각 API 모두 0이다. | [장면 예비 검사](../../../packages/rendering/src/host/scene.ts)에서 내장 입력의 숫자와 범위를 재사용했다. [장치별 제출 번호](../../../packages/rendering/src/host/renderer.ts)로 렌더러 교체 뒤 WebGPU 이후 프레임 계측이 4/120 → 120/120으로 회복됐다. |
| 기각 | 기한 탐색과 동일 요청 검사 생략은 예산 1의 p95가 반복 악화됐다. 셀 방향 벡터 재계산은 두 API의 차이를 줄였지만 기존 WebGL 2의 정지 오차 2.957단계가 0.25를 넘었다. | 세 변경 모두 제품 코드에서 제외했다. [진단 패치](measurements/changes.json)로 분리했다. |

모의 장치에서 6회 진행과 제출 합계는 첫 통합 8쌍의 p50 3.604 → 3.024 ms, 쌍별 개선율 중앙값 16.2%다. 세 번의 통합 비교에서 24쌍 모두 p50이 줄었다. 두 번째 반복은 8쌍 중 2쌍에서 p95 문턱을 초과해 실패했다. 같은 기준 코드끼리의 대조군도 2쌍에서 초과했다. 마지막 반복의 p50 개선율은 20.2%였다. 부하 평균이 6.75에서 최고 15.75로 올랐고 한 쌍의 p95가 182.8% 증가했다. [반복별 결과](measurements/results.ko.md)를 구분해 읽는다.

실제 작업장 전경 320×180에서 첫 프레임 이후 제출 p50은 WebGPU 42.900 → 5.755 ms, WebGL 2 43.430 → 6.760 ms다. API마다 RGB 5,356,800개가 모두 일치했다. 완료까지 기다리면 각각 28.200과 36.475 ms다. 8 Hz·4분할은 60 Hz·1분할 기준보다 최대 13프레임 늦었다. [장면 설정](../../../examples/rendering/execution/measure/day.ts) 중 30 Hz·1분할은 추가 지연 1프레임, 최대 색 오차 1단계였다. 반사 너비 64는 비용을 두 번 줄였지만 국소 오차가 커 선택지로만 남겼다. 엔진 기본값은 변경하지 않았다.

### 실행과 검증

```sh
npm run build:core
npm run check
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,composition-frequency,multi-world-clock,multi-world-snapshot}.test.ts
npm --prefix packages/rendering test
npm run sample:execution -- sky
npm run sample:execution
node --import tsx --test tests/docs.test.ts
npm test
git diff --check
```

- 빌드와 타입 검사가 통과했다. 집중 검사 57 → 60개, 렌더링 442 → 446개, 루트 2,001 → 2,004개가 모두 통과했다. 문서 검사 3개와 집중 검사는 루트에도 포함된다. 예제 10개 모드와 100 ms·조기 종료·정지·복원도 통과했다. 기록 장치의 변경 전후 결과 파일은 바이트 단위로 같았다.
- CPU 프로파일, 모의 장치 비교, 실제 장치 단색 Field → 하늘 격자 → 낮 전경, API별 순서 교대와 정책 실험은 [재현 절차](measurements/README.md#replay-04)를 따른다. 로컬 보관본 `artifacts/execution-04/`의 원본으로 화면 비교 41건, 중간 텍스처 비교 10건을 재계산해 기존 결과와 일치함을 확인했다.
- [60개 저장 지점 복원](../../../examples/rendering/execution/measure/checkpoints.ts)에서 각 버전의 후속 확정 1,770개와 마지막 저장본을 한 번에 끝낸 실행과 대조했다. 모두 일치했다. [요약](measurements/readings.json)의 `fixture.restore`에 공통 해시를 기록했다.
- 배열 길이와 ID를 유지한 채 인스턴스 하나의 재질을 교체했다. [장면 검사](../../../packages/rendering/tests/group.test.ts)는 파란 재질의 그리기 수가 1 → 0이 되는지 본다. 원소를 비교하지 않는 대조본은 1을 반환해 실패했다.
- 렌더링 전체 재검사 중 장치 복구에서 445/446이 한 번 나왔다. 셰이더 연결 중 실행을 양보하게 하자 03과 04 모두 뷰가 준비되기 전에 다음 프레임을 요청했다. [그룹](../../../packages/rendering/tests/group.test.ts)과 [단일 뷰](../../../packages/rendering/tests/host.test.ts) 검사를 실제 장치 교체와 두 계획을 기다리도록 바꿨다. [재현 조건](measurements/README.md#recovery-04) 두 가지에서 각각 전후 두 검사 모두 통과했고 패키지 전체도 다시 446/446이었다. 런타임의 준비 상태 거부는 유지했다.
- 병행 작업 중 `interface-intent`의 새 문서와 색인이 연결되기 전 문서 검사가 일시적으로 실패했다. 해당 피처를 수정하지 않았으며 연결 완료 뒤 문서 3/3을 다시 확인했다.
- 처음 임시 복사본에 재질 예제 경로가 빠져 번들 생성이 실패했다. 복제 범위에 `examples/rendering/materials`를 포함했다. 반사 크기 64가 `number`로 넓어져 발생한 TS2322는 리터럴 타입으로 수정했다. 제출 번호 회귀 검사는 03의 중복을 확인한 뒤 수정본에서 통과했다.
- [GPU 멈춤 기록](../rendering/v1/progress.ko.md#gpu-멈춤)에 따라 밤 장면과 전체 GPU 묶음은 실행하지 않았다. WebGL 2 기본 설정의 유효 GPU 시간은 0/120이다. 쿼리가 벽시계 허용 범위를 초과해 거절된 결과를 유지했다. 두 뷰의 총 GPU 시간, 실제 모니터 표시 시각과 드라이버 상주량은 확인하지 못했다.

### 05가 먼저 확인할 것

1. [재구성](measurements/README.md#replay-04)으로 03과 통합본을 따로 열어 같은 판·지연이 재현되는지 확인한다. 여유 있는 호스트에서 기한 조회와 예산 보충의 p95를 별도로 확인한다.
2. 가장 느린 소비자의 열린 창, 같은 시각의 엄격한 이전 판, 미래 입력을 중간 저장·재개로 대조한다. 객체 수준의 사용자 검사나 중첩 값이 원본과 공유되지 않는지도 본다.
3. 같은 배열의 항목 교체·거부 후 재시도·장치 교체와 사용자 입력을 확인한다. 장치 검사는 단색부터 직렬로 수행하고 WebGL 2 시간 거부와 두 번째 셀 벡터 차이를 따로 검토한다. 비교 화면의 국소 오차를 평균만으로 판단하지 않는다.

```text
docs/features/execution/prompt.ko.md의 공통 지침과 05를 실행해주세요. 구현과 측정 결과를 독립적으로 교차 검증하고 회귀를 수정한 뒤 최종 판정을 남겨주세요.
```

<a id="ultra-05"></a>

## 2026-12-26 · 05 Ultra 최종 교차 검증

**최종 판정은 공동 인수 범위 통과다.** Execution E0~E4와 렌더링 v2 0~D에서 재현한 8개 반례는 04에서 0/8, 05에서 8/8이었다. 수정 뒤 루트 2,008/2,008, 렌더링 449/449와 공동 예제 10/10이 통과했다. 이 범위에서 미해결 회귀를 발견하지 못했다. 장치 간 화면 일치와 모든 기한의 성능 개선은 아래 제한을 따른다.

[독립 측정과 재현 명령](measurements/verification.ko.md) · [04에서 05까지 제품 코드 차이](measurements/verification-changes.json) · [실행 가이드](../../guides/language/execution.ko.md)

### 검토 기준과 수정

`main`의 `708aa0f9`에서 시작했다. 스테이징은 비어 있었고 기존 변경은 미추적 파일을 포함해 179개 경로였다. 03·04가 미커밋 상태여서 HEAD만으로 비교하지 않았다. 기존 자료로 당시 구현을 복원한 뒤 다음 여덟 검사를 같은 테스트 파일로 양쪽에 적용했다.

| 조건 | 04에서 재현한 문제 | 수정과 확인 방법 |
| --- | --- | --- |
| 첫 입력 없이 125 ms 요청, 8 Hz와 사건이 동시 도래. 요청을 앞·뒤에 배치 | 순서에 따라 사건이 사라져 저장본을 열 수 없거나 다음 요청이 막혔다. | [실행 진행](../../../packages/engine/src/execution/lane.ts)에서 티켓을 받지 못한 외부 요청만 대기로 남긴다. 같은 시각의 다른 작업은 한 번 확정하고 빈 묶음은 예산을 쓰지 않는다. [두 순서와 중간 복원](../../../tests/execution-clock.test.ts)을 확인했다. |
| 같은 시계의 일부만 정지한 저장본, 읽을 때마다 1을 더하는 스키마 | 직접 정지할 수 없는 상태가 복원되고 저장·복원 중 값이 바뀌었다. | [세션](../../../packages/engine/src/execution/session.ts)이 정지 검사를 공유한다. [월드](../../../packages/engine/src/worlds/execution.ts)는 확정값을 다시 바꾸는 스키마를 `world.unsupported`로 거절한다. [중첩 상태와 객체 수준 검사](../../../tests/multi-world-execution.test.ts)의 격리도 유지했다. |
| 출력 포트의 잘못된 성분과 공급자·소비자 목록 누락 | 출력 오류가 입력 위치로 표시되거나 TypeError가 빠져나갔다. | [양 끝점 검사](../../../packages/rendering/src/ir/semantics.ts)가 원인에 source·target을 보존한다. [연결 검사](../../../packages/rendering/tests/source.test.ts)에서 편집할 경로와 누락에 대한 Result 오류를 확인했다. |
| 완료 후 카메라·뷰 예산 변경, 같은 프레임 재전송 | 객체 참조가 같으면 바뀐 구성에도 과거 영수증을 돌려줬다. | [표시 그룹](../../../packages/rendering/src/integration/group.ts)과 [프레임 연결](../../../packages/rendering/src/integration/presentation.ts)이 기존 참여자와 자원 판을 재검사한다. 같은 요청은 추가 제출 0회, 바뀐 요청은 `render.frameIdentity`, 다음 번호는 새 판을 사용한다. |

### 공동 인수 조건

- **E0·0, E1·A**. 공개 CLI와 실제 패키지 진입점을 대조했다. 실행 모듈의 엔진 내부 전이 의존 21개 파일에서 월드·렌더러·장치 역참조는 0건이다. 렌더링의 엔진 진입점은 [engine.ts](../../../packages/rendering/src/engine.ts) 한 곳이다. 120 → 60 Hz 동시 읽기를 허용하고 역방향·다른 시계·비공개 참조를 거절한다. 100 ms 한 번, 1 ms씩, 불규칙 진행에서 모두 12·6·1회, 마지막 순서는 물리 → 판정 → AI, 재전송 효과는 0회다.
- **E2·B**. 첫 판정은 접촉 2회와 공격 1회를 소비했다. 네 번째 물리 뒤 종료는 물리 4·판정 2·AI 0·종료 1회였다. 8·4·2 Hz 표에서 일곱 번째 확정 뒤 열린 사건 5·6·7과 직전 판 6·7, 미래 입력 1·2를 보존했다. 복원 뒤 소비는 5·6·7·8, 직전 읽기는 7이다.
- **E3·C**. 공동 예제 열 가지 모드에서 두 월드의 매 확정과 출력 판을 [독립 수식](../../../examples/rendering/execution/compare.ts)으로 검증했다. 24·60·144 fps에서 13·31·73프레임, 500 ms 공백은 2프레임이다. 표시만 1초 진행한 뒤 6,667 µs가 남았다. 동·서 이동량 1.5와 −0.5 m, 표시 월드별 61회 평가였다. 한 뷰·두 뷰·역순·컴퓨트 없는 경로의 완성 번호가 모두 1·1·1·1·5·5다.
- **E3·C, E4·D**. [그룹](../../../packages/rendering/tests/group.test.ts)과 [연동](../../../packages/rendering/tests/integration.test.ts)에서 재계획 뒤 채택 1회, 거절 시 0회, A 성공 뒤 B만 재시도해 총 3회 제출 시도를 확인했다. 두 뷰는 41을 유지하고 다음 번호에서 42를 읽는다. 과거 세대의 늦은 완료를 거부하고 60개 저장 지점에서 나머지 1,770개 확정이 참조와 일치했다.

### 검사 명령과 판정 근거

[루트 스크립트](../../../package.json)의 `npm test`는 루트 테스트와 gameplay를, [렌더링 스크립트](../../../packages/rendering/package.json)는 패키지의 `tests/*.test.ts`를 수집한다. 실행·월드 회귀 4건과 렌더링 회귀 4건이 각 로그에 실제로 나타났다. 예제와 실기·측정은 별도로 실행했다. 03 당시의 [통합 기록](#ultra-03)을 유지하고 아래는 05 결과로 기록한다.

```sh
npm run build:core
npm run check
node --import tsx packages/cli/src/main.ts describe guide language/execution
node --import tsx packages/cli/src/main.ts describe api compileExecution,openExecutionWorld,openPresentation,createDisplayGroup,createWorldBinding,checkBindings
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,composition-frequency,multi-world-clock,multi-world-snapshot}.test.ts
npm --prefix packages/rendering run check
npm --prefix packages/rendering test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run sample:execution -- sky
npm run sample:execution
npm test
node --import tsx --test tests/docs.test.ts
git diff --check
```

| 조건 | 결과 |
| --- | --- |
| 빌드·타입·수집 | 통과. 코어 83모듈·1,865개 함수, 루트·렌더링·예제 타입 검사, 집중 64/64, 문서 3/3, 변경 코드 서식과 공백 검사 통과. 전체 두 묶음은 실패·취소·건너뜀 모두 0건이다. 집중 검사와 문서 검사는 루트 결과에 포함된다. |
| 작성·전개·도구 | 통과. 새 프로세스의 [Bloom 편집](../../../packages/rendering/tests/source.test.ts) 0.02 → 0.8과 7 → 5를 TS·JSON·YAML, 두 장치 계획으로 대조했다. 다른 문서 캐시·역량 위반, 다섯 갱신 조건, [절차적 Field](../../../packages/rendering/tests/field.test.ts)의 유효·잘못된 편집과 [도구](../../../packages/rendering/tests/tools.test.ts)의 출처 검사가 통과했다. |
| 장치 복구 | 일반 묶음은 통과했으나 격리본의 강제 양보 조건에서 한 번 1/2였다. 교체를 1,250 ms 지연시키자 04와 05 모두 기존 1초 제한에서 실패했다. [단일](../../../packages/rendering/tests/host.test.ts)·[그룹](../../../packages/rendering/tests/group.test.ts) 검사 대기 상한을 10초로 바꾸고 교체 장치와 두 계획, 출력·이력·자원 검사를 유지했다. 두 버전 × 기본·강제 양보·양보와 지연 × 두 검사 모두 통과했다. 런타임의 준비 전 거절 동작은 유지했다. |
| CPU 주 목표와 화면 | 통과. 03 → 05의 진행·제출 합계 p50은 4.431 → 3.535 ms, 쌍별 개선율 중앙값 21.08%, 8쌍 승리, p95 악화 1쌍이었다. 04 → 05에서 WebGPU·WebGL 2 각각 기본 낮 화면의 RGB 5,356,800개가 모두 같았고 갱신 지연 변화도 0프레임이었다. |
| 미달 및 미검증 | 기한 조회 단독 개선은 0.04%·4승·p95 악화 2쌍으로 미달이다. 저부하 재측정, WebGL 2 장치 시간 분포(유효 1/120), 실물 표시 시각과 드라이버 상주량은 미검증이다. 이전부터 있던 API 간 평균 차이 3.58779단계의 원인은 미확정이다. 밤 장면과 전체 GPU 묶음은 [멈춤 기록](../rendering/v1/progress.ko.md#gpu-멈춤)에 따라 실행하지 않았다. |

### 종료 상태

이번 요청으로 다섯 단계의 공동 개발과 검증을 마쳤다. 추가 모드의 시작 문장은 없다. 별도 장치 검증을 재개한다면 먼저 실제 재질에서 두 번째 셀의 벡터와 저장 길이가 어긋나는 최소 입력을 확보하고, 낮은 부하에서 기한 조회와 예산 보충을 다시 분리해 측정한다. 기존 v1 중단 기록과 Studio 이관 범위는 유지한다.

브랜치 변경·스테이징·커밋·푸시는 하지 않았다. 종료 점검 시 `main`의 `708aa0f9`, 스테이징 0건, 미추적 포함 182개 경로였다. 새 파일은 이 단계의 측정 문서와 복원 패치, 독립 검사기와 셀 수치 검사다. 시작 시 표시된 별도 작업 트리 `.worktrees/interface-intent/`는 종료 목록에서 사라졌다. 해당 경로를 수정하지 않았다. 로컬 측정·회귀 로그는 `artifacts/execution-05/`에 보관했다.
