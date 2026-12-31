# Semantic Input System · 01 Ultra 전체 시스템 분석

2026-12-31 · [제안서](proposal.ko.md) · [초안 대조](review.ko.md) · [개발 계획](development.ko.md) · [인수 시험](acceptance.ko.md#cases) · [다음 작업 02 Max](prompt.ko.md#design)

**한 프레임에 Space를 두 번 눌렀다 놓으면, 훈련장에서는 브라우저가 전이 4건을 관측하고 게임은 점프 요청 1건을 읽는다.** 두 번째 누름도 같은 `once.jump`를 참으로 쓴다. 이 시점부터 한 번 누른 경우와 구별할 수 없다. 두 번째 누름을 다음 프레임으로 옮기면 요청은 2건으로 늘지만 도약은 여전히 1회다. 공중에서 받은 요청의 유예 시간이 착지 전에 끝나기 때문이다.

가장 먼저 보존해야 할 정보는 **누가 언제 어떤 순서로 눌렀고, 그 누름을 누가 해제하거나 취소해야 하는가**다. 기존 엔진은 표본이 주어지면 전이를 합성할 수 있다. 현재 게임별 수집기, UI, 월드 큐와 능력 시스템이 이 정보를 공유하는 경로는 확인되지 않았다.

| 02에서 먼저 풀 문제 | 01에서 재현한 차이 |
| --- | --- |
| [입력 읽기와 게임 응답](#game) | 마지막 버튼 값이 같아도 요청은 0·1·2회다. 새 해석기가 두 의도를 발행해도 점프 가능 여부는 게임이 판단한다. |
| [수락·전달과 시계 원점](#queue) | 예약 대기 0건인 순간에도 아직 읽지 않은 사건이 4건이었다. 0 µs 사건은 실행 중에 제출하면 거절됐고 미리 넣어도 첫 창에서 빠졌다. |
| [포커스와 해제](#ui) | 게임에서 W를 누르고 UI 버튼에서 떼면 다음 틱에도 전진 값 1이 남았다. 창에 해제를 다시 보내면 0이 됐다. |
| [여러 장치의 기여](#gas) | 같은 태그를 누른 두 호스트 중 하나만 닫아도 유지형 능력이 끝났다. |
| [원본 확정과 변경 관측](#query) | 같은 틱의 네 확정에서 운전 여부가 거짓 → 참 → 거짓 → 참으로 바뀌었다. 무관한 변경에서는 파생값 재평가 0회, 원본 질의 읽기 1회였다. |

[검토 기준과 함수 분류](#inventory) · [인수 사례별 근거와 공백](#coverage) · [02 결정 질문](#questions) · [실행 명령과 재현 코드](#reproduce)

<a id="inventory"></a>

## 1. 작업본과 API 대조

- 저장소의 `main` 기준 커밋은 `3d8fe0cf78ffa7783ea442376898cf6b1710d079`다. 훈련장 예제와 Metrics 식 연결에는 미추적 파일이 있고 GAS·월드·Operation 등에도 미커밋 변경이 있다. 아래 결과는 이 작업 사본에서 얻었다. [재현 자료](#reproduce)에 주요 파일의 식별값을 남겼다.
- [리뷰의 CLI 명령 8개](review.ko.md#probe)를 다시 실행했다. 프로젝트가 고른 `dist/core/api.json`은 형식 3, 색인 해시 앞 12자리는 종전 `e4d2a05832e0`에서 `f505a0fef9b3`로 바뀌었다. 색인은 재생성하지 않았다. `semantic input` 가이드 검색 69건의 앞 세 항목은 공통 자료형과 엔티티 행이고 `keyboard` API 검색은 0건이다. `query.rows` 호출은 metrics/threat (`examples/composable-metrics/expressions.ts#L29`) 한 예제에 연결된다.
- 기본 조합의 Capability 8개는 [기존 목록](review.ko.md#probe)과 같았다. CLI 자원 152개의 종류명 중 `input`을 포함한 항목은 0개다. [기존 action](../../../packages/cli/src/action-discovery.ts#L93)은 게임이 공개한 명령이다. 입력 Action을 직접 조회하거나 특정 장치의 현재 채널을 나열했다는 근거가 되지 않는다.
- [루트 경로 매핑](../../../tsconfig.json#L52)으로 `tsx`가 연 `@everlight/game-ui/canvas`는 `overlay`를 내보냈다. [패키지의 exports](../../../packages/game-ui/package.json#L10)는 `dist/canvas-v3.js`를 가리킨다. 현재 작업본에 그 파일은 없고 일반 Node의 패키지 해석은 `ERR_MODULE_NOT_FOUND`였다. 아래 UI 결과는 두 **소스**를 각각 묶어 얻었다. 설치 소비자 동작은 추가 확인이 필요하다.

### 초안의 후보 196개를 다시 센 결과

[초안](original.ko.txt)에서 중복을 제거한 함수명과 [검토표](review.ko.md#inventory)의 분류 행이 196개 모두 대응했다. 동명이 여러 역할을 맡으면 여기서는 한 번 센다. 원래 분류를 보존하고 이번 실험으로 달라진 판단을 아래에 구분한다.

| 분류 | 검토표 | 01 분석안 | 판정 범위 |
| --- | ---: | ---: | --- |
| E · 기존 제공 | 24 | 24 | 값 계산·순수 식 계획에 한정한다. |
| R · 기존 조합 | 56 | 56 | 순서 있는 표본을 받은 에지 계산, 질의의 존재 판정, 벡터 제한 등이 해당한다. |
| X · 확장 | 74 | 75 | `textInput`을 포함한다. [DOM 조합·확정](../../../packages/game-ui/src/dom.ts#L311)과 포커스 소유 판정이 있으므로 공통 채널·대상 수명·기록 보호로 확장할 수 있다. |
| N · 신규 | 42 | 41 | 논리 키 채널 명세, 기여와 Action 수명, 소비 정책 등이다. UI 외부에서 쓸 완전한 텍스트 채널도 아직 없다. |
| F · 구조 개선 | 0 | 0 | **이름 집계 밖에** 직접 수집기와 UI의 전달 책임을 정리하는 작업 한 행이 있다. |

함수명 수는 구현률이나 개별 함수의 시험 횟수를 뜻하지 않는다. 기존 `buffer` 후보의 수집 큐와 게임이 보유하는 점프 유예 시간, `hold` 후보의 발동 시한과 표본 유지, `sequence` 후보의 사건 일치와 순차 실행을 구분해야 한다.

<a id="game"></a>

## 2. 수집부터 착지까지

[실험 A](#probe-a)는 Chrome에서 훈련장 첫 구역을 실행했다. 처음 20 ms 동안 바닥에 정착시킨 뒤 상대 시각으로 키 사건을 보냈다. 16 ms와 32 ms에 화면 갱신 콜백을 호출하면 이 구간에 시뮬레이션이 3틱 진행된다. 키 입력, 시계, 실제 게임과 이동은 기존 코드를 사용했다. 렌더러와 오디오만 메모리 번들에서 대역을 쓰고 프레임 시각을 제어했다.

| Space 입력 시각(ms), 누름·해제 순 | 창의 캡처 단계에서 본 전이 | 첫 세 틱의 점프 요청 | 도약 수 | 두 번째 틱의 유예 잔량 | 착지 뒤 Jump 사실 |
| --- | ---: | --- | ---: | ---: | --- |
| 없음 | 0 | 0, 0, 0 | 0 | 0 | 없음 |
| 1, 3 | 2 | 1, 0, 0 | 1 | 0 | 있음 |
| 1, 3, 5, 7 | 4 | 1, 0, 0 | 1 | 0 | 있음 |
| 1, 1, 1, 1 | 4 | 1, 0, 0 | 1 | 0 | 있음 |
| 1, 3, 17, 19 | 4 | 1, 1, 0 | 1 | 10 | 있음 |

1. 키 수집 (`examples/the-proving-ground/viewport.ts#L285`)에서 자동 반복을 건너뛰고 `keys`에 키를 넣는다. Space의 눌림은 `once.jump = true`, 해제는 `keys.delete`다. 마지막 해제 뒤 다섯 실행 모두 키가 올라와 있다. 이 경로에는 원시 사건별 큐 접수증과 순번이 없다. 수락 건수는 측정할 수 없다.
2. 입력 읽기 (`examples/the-proving-ground/viewport.ts#L226`)가 `once`를 복사하고 비운다. 100 Hz 실행 (`examples/the-proving-ground/clock.ts#L20`)은 틱을 예약하며 외부 입력 배열을 비워 둔다. 위 사례에서 구별이 사라진 곳은 월드 큐에 도달하기 전이다.
3. 이동 판정 (`examples/the-proving-ground/player.ts#L101`)은 유예 10틱과 접지 여유 8틱을 사용한다. 분리한 두 번째 요청은 공중에서 유예가 10 → 9로 줄어든다. 과제 기록 (`examples/the-proving-ground/game.ts#L470`)은 착지를 기다린다. 도약한 네 실행에서 준비 이후 69번째 틱에 처음 기록됐다.
4. [기린 대회전](../../../examples/giraffe-spin/main.js#L86)은 반복을 거른 뒤 눌림마다 직접 호출한다. 이 예제는 소스만 대조했다. 모든 게임의 전달 횟수를 훈련장 결과로 일반화할 수 없다.

### 순서가 보존되면 기존 연산으로 가능한 일

[실험 B](#probe-b)에서 [operation.collection.reduce](../../../packages/engine/src/operation/collection.ts#L224)에 이전 보유 여부와 누적 횟수를 넘겼다. 길이 0~8의 모든 불리언 열 511개를 가능한 모든 위치에서 두 구간으로 나눴다. **4,097개 분할 모두** 독립 계산과 같았다. `참, 거짓, 참, 거짓`은 발동 2회, `참, 참, 거짓`은 1회다. 두 경우 모두 최종값은 거짓이다. [점진적 누산](../../../packages/engine/src/progressive/fold.ts)도 구간별 확정값을 넘긴다. 이 연산들에 전달할 원시 사건·시한·취소 원인은 따로 확보해야 한다.

합산 직후의 벡터를 넣으면 0은 0, (1, 1)은 약 (0.707107, 0.707107), (0.8, 1)은 약 (0.624695, 0.780869), (0.24, 0)은 그대로였다. [time.window](../../../packages/engine/src/chrono/sampling.ts#L341)는 도착 경계를 포함한다. 200 ms 표지는 199 ms까지 거짓, 200·250 ms까지 참이다. 500 ms 구간의 끝은 포함하고 501 ms는 제외한다. 이 함수만으로는 시한에 평가를 깨우거나 같은 시각의 철회·해제 순서를 결정할 수 없다.

<a id="queue"></a>

## 3. 월드 큐와 시계의 실제 보장

[실험 C](#probe-c)는 훈련장과 별도로 [120 Hz 이동과 60 Hz 사건 소비가 있는 기존 시험 구성](../../../tests/multi-world-execution-fixture.ts#L30)을 사용했다. 입력은 [Stamp](../../../packages/engine/src/execution/schema.ts#L67)다. `hits`는 소비자가 읽은 revision 번호 목록이다. 눌림과 해제의 본문은 들어 있지 않다.

| 조작 | 관측값 | 해석에 필요한 정보 |
| --- | --- | --- |
| 1·3·5·7 ms 또는 모두 1 ms인 네 표식을 역순 제출 후 정순 재전달 | 각각 수락 4건, 중복 4건. 표식에 `value: true`를 더하면 `schema.invalid` | [현재 정렬](../../../packages/engine/src/worlds/execution-inputs.ts#L9)은 시각 → revision이다. 제안서의 동률 수락 순서와 다르다. 표식과 값의 연결이 필요하다. |
| 16,000 µs까지 진행 | `queued=0`, `outstanding=4`, 다음 시한 16,667 µs, 읽은 목록은 비어 있음 | 예약 큐에서 빠진 사건과 마지막 독자의 소비를 따로 센다. 무입력은 두 계수가 모두 0이다. |
| 16,000 µs에서 저장 후 JSON 왕복, 원래 기준 자료로 복원, 667 µs 추가 진행 | 원본·복원 양쪽 모두 [1, 2, 3, 4]. 미소비 0, 추가 0초 진행에서 통지 0 | [복원](../../../packages/engine/src/worlds/execution-scheduler.ts#L306)에는 대조할 자료도 제공했다. 이 결과가 Action의 미완료 패턴이나 본문 복원까지 입증하지는 않는다. |
| 복원한 쪽에 이전 세대 입력과 15 ms 지각 입력 | `execution.generation`, `execution.lateInput` | 세대와 닫힌 경계 판정을 재사용할 수 있다. |
| 첫 사건을 0 µs 또는 1 µs에 배치 | 0은 온라인 `execution.clock`, 사전 장전은 첫 창에서 빈 목록. 1은 양쪽 모두 [1] | [실행 중 0 제한](../../../packages/engine/src/worlds/execution-inputs.ts#L66)과 [첫 창의 시작 제외·도착 포함 규칙](../../../packages/engine/src/execution/lane.ts#L248)를 함께 고려한다. 제안서의 0 ms Move를 그대로 옮기면 재현되지 않는다. |

**정지 동작도 경로에 따라 다르다.** 위 Execution 월드는 정지 중 `world.paused`로 거절했다. 일반 [월드 큐](../../../packages/engine/src/worlds/instance.ts#L166)는 정지 상태에서 용량 4에 `1,0,1,0`을 모두 받았고 다섯 번째는 `world.capacity`였다. 재개 후 한 단계에 네 사건이 모두 step 0으로 기록됐다. 합계는 A에서 2, B에서 0이다. A 초기화 뒤 옛 핸들과 새 핸들의 값 복사본은 모두 [world.stale](../../../packages/engine/src/worlds/runtime.ts#L66)이었다. 직렬화한 주소를 현재 소유자에게 다시 연결해야 한다.

[기존 압력 시험](../../../tests/multi-world-execution-inputs.test.ts#L69)에서는 `bounded: true`로 한꺼번에 257건을 넣으면 전체 거절, 256건에서 차단, 129건에서 유지, 128건에서 재개한다. 최근 중복 판정 창을 벗어난 사건은 지각으로 처리될 수 있다. 이 수치는 해당 큐의 설정이다. 해제 사건을 받지 못한 장치를 대신 취소하는 정책과 정상 수락 뒤 유실률은 별도 검증 대상이다.

<a id="ui"></a>

## 4. UI가 소비한 사건과 게임에 남은 값

[실험 D](#probe-d)에서 포커스가 있는 비모달 확인 버튼에 Space를 눌렀다 놓고 W를 눌렀다 놓았다. 창의 선행 캡처 단계와 후행 버블 단계에서 각각 키를 기록했다. 두 경로 모두 동일한 키가 먼저 보이지만 UI 이후에 게임이 관측할 수 있는 키가 다르다.

| 실제로 묶은 소스 | 선행 캡처 | UI 명령 | 후행 버블에서 본 keydown |
| --- | --- | --- | --- |
| [canvas.overlay](../../../packages/game-ui/src/canvas.ts#L332) 기본 설정 | Space, KeyW | Confirm 1회 | KeyW |
| [canvas-v3의 mountCanvas](../../../packages/game-ui/src/canvas-v3.ts#L69) | Space, KeyW | Confirm 1회 | 없음 |

기본 overlay는 [Screen의 키 판정](../../../packages/engine/src/ui/index.ts#L290) 결과를 보고 차단한다. 두 번째는 [DOM 대상](../../../packages/game-ui/src/dom.ts#L358)에 들어온 키의 전파를 먼저 멈추고, 버튼의 Space는 해제 때 확정한다. 앞선 캡처에서 이미 게임에 제출했다면 나중에 전파를 막아도 돌이킬 수 없다. 위 실험 자체에서 두 번의 Confirm이나 실제 Jump 중복이 발생한 것은 아니다.

**해제가 전달되지 않는 재현 사례**가 있다. [실험 A](#probe-a) 마지막에 훈련장과 별도로 같은 문서에 `mountCanvas` 버튼을 붙였다. 게임 창에 W 누름 → 버튼에 초점 이동 후 W 해제 → 창에 W 해제를 한 번 더 보냈다. 각 10 ms 뒤 게임이 받은 `forward`는 **1 → 1 → 0**이었다. [DOM의 keyup 차단](../../../packages/game-ui/src/dom.ts#L399)과 게임의 창 리스너 (`examples/the-proving-ground/viewport.ts#L311`)가 만날 때 생긴다. 마지막 강제 해제 없이 이동을 정리할 소유자와 시점이 필요하다. 이 결합은 실험에서 구성했으며 현재 훈련장에 인벤토리가 설치돼 있다는 뜻은 아니다.

| 추가 사례 | 관측 결과 |
| --- | --- |
| 버튼을 누른 뒤 같은 ID의 명령을 Confirm → B → Confirm으로 교체 | 첫 해제는 소비, 늦은 두 번째 해제는 미소비, 명령 0건이다. [기존 캡처](../../../packages/engine/src/ui/index.ts#L249)를 활용할 수 있다. |
| DOM 드래그 A → B 도중 B의 세대 유지 또는 1 → 2 → 1 교체 | 유지하면 move 1건, 중간에 교체하면 0건이다. [대상 변경 판정](../../../packages/game-ui/src/dom.ts#L32)이 필요하다. |
| [월드 패널](../../../packages/game-ui/src/world-input.ts#L15)에서 누름과 해제 사이에 대상 교체 | [실험 E](#probe-e)의 선택 대역에서 세대가 다르면 제출 0건이다. 교체 후 원래대로 돌아와 중간 변경을 통보하지 않으면 활성화 1건, `invalidate`를 통보하면 0건이다. 호스트의 무효화 전달이 계약의 일부다. |
| 합성 한글 조합 중 Space·Enter, 조합 종료와 input, 이후 Enter 두 번 | 조합 중 0건, 이후 preview 2건과 commit 1건이다. [dom.ownsDOMInput](../../../packages/game-ui/src/dom.ts#L25)은 네 번 모두 참이었고 창 버블로 전달된 키는 없었다. 미리보기를 확정 문자로 세면 중복된다. 실제 OS IME·저장·내보내기의 가림은 미검증이다. |
| 가상 패드 두 개 중 뒤의 패드만 0번 버튼 누름 | [overlay의 폴링](../../../packages/game-ui/src/canvas.ts#L366)은 첫 연결만 읽는다. 앞 패드 제거 → 유지 → 모두 제거 → 재연결 사건 없이 표본만 복귀할 때까지 누적 명령은 0 → 1 → 1 → 1 → 1이다. 표준 South 대응과 실제 연결 감지는 별도 실기가 필요하다. |

<a id="gas"></a>

## 5. 두 입력의 기여와 능력의 수명

[실험 F](#probe-f)는 Space와 South 역할을 하는 두 호스트를 [gameplay.bindHost](../../../packages/engine/src/gameplay/abilities/host.ts#L11)로 같은 능력 시스템에 연결했다. 기존 호스트가 받는 것은 `Jump` 문자열과 전이 종류다. 기본 능력은 `WhileInputActive`이며 구현은 비워 두었다. 숫자는 각 명령 직후의 **활성 능력 수**다.

| 입력 | 활성 수 | 기록된 Event.Input과 반응 |
| --- | --- | --- |
| 한 호스트에서 누름 두 번, 해제 두 번 | 1, 1, 0, 0 | Started, Released |
| 키 누름, 패드 누름, 키 호스트만 닫기, 패드 해제 | 1, 1, 0, 0 | Started, Cancelled. 패드가 남아도 세 번째 단계에서 종료한다. |
| 패드 누름, 키 누름, 패드 해제, 키 해제 | 1, 1, 0, 0 | Started, Released. 먼저 놓는 출처를 바꿔도 첫 해제에서 종료한다. |
| 누른 뒤 해제를 생략하고 한 단위 진행, 포커스 상실 또는 연결 종료 | 1, 1, 0 | 두 경우 모두 Started, Cancelled. 진행만으로 해제를 복원하지 않는다. |
| Grounded 조건 미충족에서 누름과 해제 | 0, 0 | Started, Released를 관측하고 능력은 `AbilityTriggerRejected / OwnerRequirements`로 거절한다. |
| 취소 불가·병행 허용 능력에서 누름, 취소, 해제, 다시 누름 | 1, 1, 1, 2 | Started, Cancelled, Started와 `AbilityCancellationRejected / NotCancelable`. 입력 취소 뒤에도 기존 능력이 남는다. |
| 단발 `InputTriggered`로 바꾸고 누름과 해제 | 1, 1 | Started, Released. 자동 종료 대상은 유지형이다. |

[호스트마다 가진 집합](../../../packages/engine/src/gameplay/abilities/host.ts#L16)과 [능력 시스템의 태그 집합](../../../packages/engine/src/gameplay/abilities/runtime.ts#L5009)에는 매핑별 기여 수가 없다. I10의 기대는 두 번째 행에서 1, 1, **1**, 0과 마지막 정상 해제다. 같은 행동의 기여를 합쳐 처음 유효한 발동과 마지막 종료를 전달할 책임이 남는다. I05의 200 ms 대기 시작부터 Pressed를 보내면 즉시 능력 발동을 시도한다. 능력의 실제 승인·취소는 별도로 추적해야 한다.

<a id="query"></a>

## 6. 차량 질의와 반응형 Context의 경계

[리뷰의 재현](review.ko.md#probe)에서 `query.rows`를 담은 식을 단독으로 `operation.compile`하면 `operation.failed / Unknown name queryRows`가 반복됐다. 게임이 읽기 원본 (`packages/engine/src/metrics/expression-read.ts#L53`)을 연결하면 같은 식이 동작했다. [실험 G](#probe-g)는 한 단계 더 연결했다.

`query.rows` → `operation.collection.some` → `metrics.define` → `metrics.bindMeasurements` → `context.compileContexts`로 만든 범위의 파생값 Vehicle을 관측했다. 공개 연결 (`packages/engine/src/metrics/measurement-reader.ts#L249`)은 한 확정의 표시용 transient 필드를 함께 갱신한다. 이 실험은 입력 우선순위가 없는 기존 Context에서 수행했다.

| 틱 0에서 확정한 변경 | 측정 순번 | 가시성 판본 | Vehicle | 값 변경 알림 | 파생식 추가 평가 | 상류 질의 읽기 |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| Driver=0 초기 상태 | 0 | 0 | 거짓 | 측정 전 | 측정 전 | 측정 전 |
| Driver=1 | 1 | 0 | 참 | 1 | 1 | 1 |
| Driver=2 | 2 | 0 | 거짓 | 1 | 1 | 1 |
| Driver=1 | 3 | 0 | 참 | 1 | 1 | 1 |
| Player.Energy만 10 → 9 | 4 | 0 | 참 | 0 | 0 | 1 |
| 볼 수 있는 행을 Player로 한정 | 5 | 1 | 거짓 | 1 | 1 | 1 |
| 전체 행 복원 | 6 | 2 | 참 | 1 | 1 | 1 |

- **읽기와 알림을 분리해야 한다.** Node의 V8 호출 계측으로 [record-query의 read](../../../packages/engine/src/composition/record-query.ts#L37)를 셌다. 이 구성에서 식 계획 (`packages/engine/src/metrics/expression-plan.ts#L238`)은 확정별로 질의를 읽고 [Context 그래프](../../../packages/engine/src/context/graph.ts#L35)는 무관한 변경의 파생 계산을 건너뛴다. 1회 읽기가 모든 행의 재계산을 뜻하지 않는다. [행 투영](../../../packages/engine/src/metrics/expression-rows.ts#L49)에는 별도 재사용 경로가 있다.
- **빈 결과와 권한 철회가 다르다.** 표의 가시성 제한은 유효하게 조회한 후보에서 차량이 빠진 경우다. 별도로 허용된 읽기를 빈 목록으로 주면 연결할 때 `measurement.forbidden`이다. 소비자 권한 (`packages/engine/src/metrics/measurement-access.ts#L96`)의 상실까지 거짓으로 처리하면 부정 조건이 잘못 열릴 수 있다. 실험에서 첫 프레임의 유효성은 거짓, 최신 프레임은 참이었다.
- **보존과 재평가의 단위가 다르다.** 프로필에 넣은 toggle만 저장됐고 새 범위에서 toggle은 참, Vehicle은 초깃값 거짓이었다. [프로필](../../../packages/engine/src/context/runtime.ts#L332)에는 현재 보유 입력이나 진행 중인 패턴을 넣을 이유가 없다.
- **순환이 드러나는 시점이 다르다.** [실험 H](#probe-h)에서 무조건 순환은 컴파일 시 `context.cycle`이었다. 조건부 순환은 선택 분기로 들어갈 때 같은 오류가 나며 기존 mode=walk와 Vehicle=거짓이 유지됐다. 이는 [기존 파생 그래프](../../../packages/engine/src/context/compile.ts#L189)의 결과다. Action을 경유하는 연결은 추가 검증이 필요하다.
- [Operation 세션](../../../packages/engine/src/operation/session.ts#L99)은 독립적으로 바뀌는 표 하나만 따라간다. [공통 소유자가 있는 두 표의 실험](../../../tests/operation-linked.test.ts#L61)은 함께 확정할 수 있다. 다른 소유자의 UI와 차량 데이터를 임의로 이어 붙여도 같은 시점이라는 근거는 없다.

<a id="coverage"></a>

## 7. P0~P2 인수 사례별 현행 근거

[인수 시험의 기대값](acceptance.ko.md#cases)은 구현 전 상태로 유지한다. **실험**은 아래 재현 코드로 해당 일부 경로를 실행한 경우, **회귀**는 기존 시험이 다룬 범위, **소스**는 호출이나 명세를 읽은 범위다. 어느 행도 새 기능 전체를 통과했다고 판정하지 않는다.

| ID | 현행 소유자와 근거 | 빠진 계약 또는 아직 확인할 사례 |
| --- | --- | --- |
| I01 | [훈련장](#game)과 [UI 패드](#ui) 실험. 각각 점프 요청과 확인 명령을 발행한다. | 키·패드·가상 입력을 공통 Jump 수명으로 연결하고 실제 표준 배치를 확인해야 한다. |
| I02 | [훈련장](#game)과 [월드 실행](#queue) 실험. 불리언 하나로 축약하면 사라지는 두 번째 누름을 표식 네 개로 보존할 수 있다. | 원시 본문 → 표식 → 매핑 → 발동·완료 2회씩을 연결해야 한다. |
| I03 | [입력 큐](../../../packages/engine/src/worlds/execution-inputs.ts#L59) 실험·회귀. 동일 키 중복과 늦은 입력을 구별한다. | 본문만 다른 재전달, 출처 재연결과 운영체제 반복을 구별할 키와 진단이 필요하다. |
| I04 | [벡터 계산](#probe-b) 실험. 합산 후 제한은 약한 축을 보존한다. | 장치별 보정, 방향 변환, 합산 순서와 부동소수점 오차를 고정해야 한다. |
| I05 | [시간 창](#probe-b)과 [GAS](#gas) 실험. 누름을 즉시 전달하면 능력이 시작된다. | 무표본 시한, 200 ms 정상 해제와 동시 권한 철회의 우선순위가 필요하다. |
| I06 | [시간 창과 누산](#probe-b) 실험. 동일 시각에도 순서대로 주면 두 에지를 센다. | 순서 패턴의 부분 일치·재시작·중첩, 동시 입력과 일시정지 뒤 반복 정책을 검증해야 한다. |
| I07 | [차량 질의](#query) 실험. 파생값과 원본 질의의 평가 횟수가 다르다. | 어떤 판본·분기·조회 비용까지 0회 조건에 포함할지 정해야 한다. |
| I08 | [두 UI 경로](#ui) 실험. 동일한 확인 버튼에서 W 전달이 달라진다. | 채널별 소비 결과·동률·배타·대체를 한 번만 판정할 경계가 필요하다. |
| I09 | [드래그·해제](#ui) 실험. 포커스 변경으로 해제 유실, 중간 교체를 알리지 않으면 이전 누름 재사용이 가능하다. | 누름 소유자, 캡처 상실 시 취소와 해제 전 재발동 금지를 연결해야 한다. |
| I10 | [두 GAS 호스트](#gas) 실험. 한쪽만 닫아도 유지형 능력이 끝난다. | 매핑·장치 세대별 기여를 합산하고 마지막 정상·강제 종료를 구별해야 한다. |
| I11 | [월드 격리](#queue) 실험·회귀. 정지 중 사건 수락 방식이 다르고 옛 핸들은 거절된다. | 분할 키보드, 방송 대상별 수락·재생, 재개 시 게임과 메뉴 정책이 남았다. |
| I12 | [능력 거절](#gas) 실험과 [명령 원장](../../../packages/engine/src/interface/connection.ts#L307) 소스. 입력과 게임 반응을 구별할 수 있다. | 물리 매핑을 거치지 않는 주입의 권한·대상·대기 중 철회와 결과 연결을 검증해야 한다. |
| I13 | [JSON·YAML 읽기](../../../packages/engine/src/authoring.ts#L20)와 [Operation 정규화](../../../packages/engine/src/operation/normal.ts) 소스. 기존 게임 명령 값에는 [제약](review.ko.md#probe)이 있다. | 채널 명세에서 정적 키와 동적 오류를 함께 만들고 KeyWW 거절, 편집기 왕복, 단위 검사를 확인해야 한다. |
| I14 | [점진적 변경](../../../tests/progressive.test.ts#L196)과 [Live 문서](../../../tests/live-runtime/documents.test.ts#L13) 회귀. 거절·중복·취소 처리를 재사용할 수 있다. | 활성 매핑과 시한의 이전, 독립 미리보기, 월드 유지와 효과 차단이 남았다. |
| I15 | [순환 검출](#probe-h) 실험과 [준비 실패·권한 회수](../../../tests/progressive.test.ts#L244) 회귀. | 입력 계획·구독·대기열의 원자적 교체와 실패 뒤 기존 상태 복구가 필요하다. |
| I16 | [저장·복원](#queue) 실험. 미소비 표식 네 개를 정확히 한 번 읽었다. | 장치 본문·포커스·권한·시한·질의 판본을 포함한 Raw 기록과 소비자용 Semantic 기록, 배속·탐색이 남았다. |
| I17 | [용량 시험](../../../tests/multi-world-execution-inputs.test.ts#L69) 회귀. 수락 전 거절과 미소비량을 검사한다. | 병합이 가능한 채널, 느린 독자의 누락 구간, 마지막 해제 유실 시 취소 통지가 필요하다. |
| I18 | [플러그인 명세](../../../packages/engine/src/plugins/schema.ts)와 [공개 입력 원본](../../../packages/engine/src/execution/types.ts#L46) 소스. | 장치와 채널의 등록·조회·정규화 계약, 외부 RacingWheel 연결 및 분리는 미구현 범위다. |
| I19 | [프로필 복원](#query) 실험과 [범위 회귀](../../../tests/context-scope.test.ts#L102). 지역 설정과 일시 상태를 구별한다. | 기본판 변경·매핑 ID 이행·접근성 옵션·초기화가 실제 해석과 일치해야 한다. |
| I20 | [DOM 조합 입력](#ui) 실험. 미리보기 2건과 확정 1건을 구별했다. | 물리 위치·논리 문자·텍스트 경계, OS IME 및 로그·오류·스냅샷·내보내기 원문 가림은 미검증이다. |
| I21 | [드래그](#ui) 실험. 대상이 교체되면 이동을 취소한다. | 다중 접촉과 펜 호환 사건, 거리 0·회전 방향·추적 취소, 스와이프·핀치 실기가 필요하다. |
| I22 | [벡터](../../../packages/engine/src/operation/vector.ts)와 [좌표 변환](../../../packages/engine/src/operation/transform.ts) 소스. | 센서·XR 추적 수명과 독립 출력 채널, 햅틱 중지·실패·미지원 처리와 실기는 미확인이다. |
| I23 | [가시성 변경](#query) 실험과 측정 권한 (`tests/metric-expression-publication.test.ts#L139`) 회귀. | 읽을 수 없음과 허용된 빈 목록을 구분하고 임계값 진동과 소유자 교체를 검증해야 한다. |
| I24 | [다중 주기](#queue) 실험과 [연산 실행](../../../tests/operation-multi.test.ts#L44) 회귀. | 순차·워커 양쪽의 실제 처리 참여, 경계별 순서·소비·시드와 재표본화 결과의 비교가 남았다. |
| I25 | [로컬 편집](../../../tests/live-runtime/documents.test.ts#L13) 회귀, [패널](../../../packages/editor/PANELS.ko.md)·[Live 대상](../../../packages/engine/src/live/schema.ts#L8)·[CLI](../../../packages/cli/src/registry.ts) 소스. | 입력 전용 로컬 자원·권한, 공통 ID와 판본, [편집 기능](acceptance.ko.md#tools)과 [지표·추적·내보내기](acceptance.ko.md#telemetry)를 함께 검증해야 한다. |

<a id="questions"></a>

## 8. 02 Max에서 결정할 순서

1. **한 번의 누름을 누가 끝내는가.** 게임에서 W를 누르고 UI에서 떼는 사례, 두 출처가 같은 Jump를 유지하는 사례에 동일한 종료 규칙을 적용해 본다. 기존 UI가 소비 결과를 인계하는 방식과 공통 수집기가 UI로 보내는 방식을 비교한다. 초점 상실·연결 종료·권한 철회가 겹쳐도 취소는 한 번이어야 한다.
2. **어느 시점까지 무엇을 읽었는가.** 0 ms 초기값과 첫 사건, 동일 시각 수락 순서와 출처별 revision, 제어 변경과 시한, 정지·재개를 함께 결정한다. 기존 표식에 별도 본문 저장소를 붙이는 안과 입력 묶음 자체를 저장하는 안을 같은 유실·복원 사례로 비교한다.
3. **어떤 원본을 한 판정에 써도 되는가.** 차량·UI·권한·포커스의 공동 확정 또는 판본별 스냅샷을 비교한다. 알림·행 투영·질의 호출·파생식 평가 횟수를 구분한다. 읽을 수 없는 조건을 부정한 결과와 분기 순환의 실패 동작을 정한다.
4. **기존 합성에 더 필요한 기억은 무엇인가.** [누산](#probe-b), [Execution 창](#probe-c), [시간 표지](../../../packages/engine/src/chrono/sampling.ts#L341), [점진적 확정](../../../tests/progressive.test.ts#L131)을 먼저 연결해 본다. 199·200 ms 해제, 같은 시각 철회, 150 ms 저장 후 복원, 입력이 없는 시한의 차이를 설명하지 못하는 부분만 새 연산 후보로 둔다.
5. **무엇을 저장하고 무엇을 다시 검증하는가.** 편집 중인 계획과 마지막 유효 계획, 읽기 권한이 다른 재생, 플레이어별 프로필, 본문을 가린 추적과 실물 출력의 경계를 정한다. 25개 사례별 기대 기록과 누락 시 판정을 확정한다.

[다음 요청은 02 Max 통합 설계](prompt.ko.md#design)다. P0~P2 전체를 함께 다룬다. 이 분석에서는 공개 API, 입력 정책과 새 패키지 배치를 확정하지 않았다. 원격 전송과 스트리밍은 후속 범위다.

<a id="reproduce"></a>

## 9. 재현 명령과 증거의 범위

저장소 루트, macOS arm64, Node.js 22.16.0, tsx 4.23.15, esbuild 0.28.2, Playwright 1.66.0, Chrome 159.0.8154.113 헤드리스 환경이다. 브라우저 실험은 별도의 빈 페이지에 메모리 번들을 넣고 합성 데이터를 보냈다. 실제 사용자 기록, 물리 키보드·게임패드·XR·햅틱, 설치 배포본, 전체 빌드·타입 검사와 성능은 검증하지 않았다.

주요 파일 SHA-256 앞 12자리는 훈련장 viewport `6a42c626af54`, game `9a1003264145`, player `9548cf2a74ce`, clock `1a87aeb55b3b`, UI canvas `4a54a260a725`, canvas-v3 `2324c313876a`, dom `2e7c85e2cf6d`, world-input `486199dc98dd`, GAS runtime `cb322fb3c18f`, expression-plan `4bc85d0f63d1`, execution-inputs `9f235179a545`였다.

### 기존 시험 28개 파일에서 255건 통과

[리뷰의 명령](review.ko.md#probe)으로 CLI, 질의·벡터 실험 두 개와 기존 10개 파일 124건을 다시 실행했다. 아래 추가 18개 파일에서 131건이 통과했다. 두 묶음의 파일은 겹치지 않는다. 실패·취소·건너뜀은 모두 0건이다. **새 피처 인수 시험 I01~I25는 미실행이다.**

```sh
node --import tsx --test --test-reporter=tap \
  tests/metric-expression-projection.test.ts tests/metric-expression-publication.test.ts \
  tests/context-transaction.test.ts tests/context-scope.test.ts tests/context-observation.test.ts \
  tests/operation-keyed.test.ts tests/operation-multi.test.ts tests/operation-opening.test.ts \
  tests/multi-world-execution-restore.test.ts tests/multi-world-execution-scheduler.test.ts \
  tests/multi-world-fork.test.ts tests/ui-navigation.test.tsx tests/progressive.test.ts \
  tests/live-runtime/documents.test.ts tests/v3-web-screen.test.tsx tests/interface-bound-hud.test.ts \
  tests/operation-linked.test.ts tests/measurements-runtime.test.ts
```

아래 명령으로 공개 심벌과 경로 차이, 초안 이름의 집계를 확인할 수 있다. 최초 리뷰의 집계에 1절의 `textInput` 변경을 반영하면 01 분석안이 된다.

```sh
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/metrics#bindMeasurements,everlight-engine/operation#collection.reduce,everlight-engine/context#compileContexts,everlight-engine/time#time.window' --json
node --import tsx --input-type=module -e "import * as canvas from '@everlight/game-ui/canvas';console.log(Object.keys(canvas))"
node --input-type=module -e "try{console.log(import.meta.resolve('@everlight/game-ui/canvas'))}catch(e){console.log(e.code)}"
python3 - <<'PY'
from pathlib import Path
import re,collections
d=Path('docs/features/semantic-input')
words=set(re.findall(r'\b([a-z][A-Za-z0-9_]*)\(', (d/'original.ko.txt').read_text()))
rows=re.findall(r'^\| ([^|]+) \| ([ERXNF]) \|', (d/'review.ko.md').read_text(), re.M)
matches=[(key,status) for cell,status in rows for key in re.findall(r'\b[a-z][A-Za-z0-9_]*\b',cell) if key in words]
print(len(words),len(matches),words-set(dict(matches)),collections.Counter(dict(matches).values()))
PY
```

### 최소 실험 A~H

각 항목을 펼쳐 독립 실행한다. A·D는 로컬 Chrome을 사용한다. G의 호출 수 계측은 해당 Node 프로세스에서만 동작한다.

<a id="probe-a"></a>

<details>
<summary>A · 훈련장 프레임과 게임의 입력 읽기, UI에서 W 해제</summary>

```sh
node --import tsx --input-type=module <<'JS'
import {build} from 'esbuild'
import {chromium} from 'playwright'
import {resolve} from 'node:path'
const dir=resolve('examples/the-proving-ground')
const {outputFiles}=await build({
  entryPoints:[dir+'/viewport.ts'],logLevel:'error',bundle:true,write:false,format:'iife',globalName:'view',
  plugins:[{name:'probe',setup(b){
    b.onLoad({filter:/\/render\.ts$/},()=>({contents:
      "export const createRenderer=()=>({backend:'probe',draw(){},dispose(){}})"}))
    b.onLoad({filter:/\/spatial-sound\.ts$/},()=>({contents:
      "export function openSpatialSound(){}"}))
    b.onResolve({filter:/^\.\/game$/},a=>a.importer===dir+'/viewport.ts'
      ? {path:'observed',namespace:'probe'}:null)
    b.onLoad({filter:/.*/,namespace:'probe'},()=>({resolveDir:dir,contents:`
      import {createGame as open} from './game.ts'
      export function createGame(...args){
        const g=open(...args), step=g.step
        g.step=(k)=>{
          const p=g.state.p, was=p.jumped
          if(window.walk) walk.push(k.forward)
          const out=step(k)
          rows.push([+!!k.jump,+(!was && p.jumped),p.buffer,+g.state.facts.includes('Jump')])
          return out
        }
        return g
      }`}))
  }}]
})
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error(e.message))
  await page.addScriptTag({content:outputFiles[0].text})
  const ui=await build({entryPoints:['packages/game-ui/src/canvas-v3.ts'],logLevel:'error',
    bundle:true,write:false,globalName:'bag'})
  await page.addScriptTag({content:ui.outputFiles[0].text})
  const result=await page.evaluate(async()=>{
    let t=0, frame
    performance.now=()=>t
    window.requestAnimationFrame=f=>(frame=f,1)
    HTMLCanvasElement.prototype.requestPointerLock=undefined
    const results=[]
    for (const stamps of [[],[1,3],[1,3,5,7],[1,1,1,1],[1,3,17,19]]){
      window.rows=[]
      t=0
      const end=await view.mountProvingGround(document.body)
      document.querySelector('.pg-play button').click()
      frame(t=20)
      rows.length=0
      const seen=[], log=e=>seen.push([e.type,e.timeStamp])
      for (const kind of ['keydown','keyup']) window.addEventListener(kind,log,true)
      for (const limit of [16,32]){
        stamps.forEach((at,i)=>{
          if(at<=limit-16 || at>limit)return
          t=20+at
          const e=new KeyboardEvent(i%2?'keyup':'keydown',{code:'Space',cancelable:true})
          Object.defineProperty(e,'timeStamp',{value:t})
          window.dispatchEvent(e)
        })
        frame(t=20+limit)
      }
      const first=rows.slice()
      for(let j=0;j<6;j++)frame(t+=160)
      results.push([seen.length,first,rows.findIndex(r=>r[3])+1,rows.at(-1)])
      for(const kind of ['keydown','keyup']) window.removeEventListener(kind,log,true)
      end()
    }
    window.rows=[];window.walk=[]
    const end=await view.mountProvingGround(document.body)
    document.querySelector('.pg-play button').click()
    const c=document.body.appendChild(document.createElement('canvas'))
    const h=bag.mountCanvas(c)
    h.update({width:240,height:80,items:[{key:'x',x:0,y:0,width:160,height:40,
      kind:'control',role:'button',name:'OK',action:'Confirm',color:'#fff'}]})
    const w=(target,kind)=>target.dispatchEvent(new KeyboardEvent(kind,{code:'KeyW',key:'w',bubbles:true}))
    w(window,'keydown');frame(t+=10)
    const button=c.parentElement.querySelector('button')
    button.focus();w(button,'keyup');frame(t+=10)
    w(window,'keyup');frame(t+=10)
    results.push(walk)
    h.dispose();end()
    return results
  })
  console.log(browser.version(),JSON.stringify(result))
}finally{await browser.close()}
JS
```

</details>

<a id="probe-b"></a>

<details>
<summary>B · 눌림 누산의 전수 비교와 표지·벡터 계산</summary>

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {z} from 'zod'
import * as operation from 'everlight-engine/operation'
const inputs={samples:z.array(z.boolean()), prior:z.boolean(), n:z.number()}
const {samples,prior,n}=operation.inputs(inputs)
const expr=operation.collection.reduce(samples,operation.fields({held:prior,count:n}),
  (acc,down)=>operation.fields({
    held:down,
    count:operation.math.add(operation.lookup(acc,'count'),operation.logic.choose(
      operation.logic.and(down,operation.logic.not(operation.lookup(acc,'held'))),1,0))
  }))
const plan=operation.compile(expr,{inputs})
if(!plan.ok)throw Error(JSON.stringify(plan.error))
const read=(samples,{held:prior=false,count:n=0}={})=>{
  const r=operation.execute(plan.value,{inputs:{samples,prior,n}})
  if(!r.ok)throw Error(JSON.stringify(r.error))
  return r.value
}
let cases=0
for(let size=0;size<=8;size++)for(let mask=0;mask<2**size;mask++){
  const bits=Array.from({length:size},(_,i)=>!!(mask&(1<<i)))
  const expected={held:bits.at(-1)??false,count:bits.filter((v,i)=>v&&!bits[i-1]).length}
  for(let split=0;split<=size;split++){
    assert.deepEqual(read(bits.slice(split),read(bits.slice(0,split))),expected)
    cases++
  }
}
console.log(cases,read([true,false,true,false]),read([true,true,false]),read([]))
import {time} from 'everlight-engine/time'
console.log([.199,.200,.250].map(end=>time.window(0,end,.200)),
  [0,.500,.501].map(t=>time.window(0,.500,t)))
const direction=operation.inputs({x:z.number(),y:z.number()})
const vec=operation.vector.vec2(direction.x,direction.y)
const limited=operation.vector.scale(vec,
  operation.math.divide(1,operation.math.maximum(1,operation.vector.length(vec))))
const move=operation.compile(limited,{inputs:{x:z.number(),y:z.number()}})
for(const [x,y] of [[0,0],[1,1],[.8,1],[.24,0]])console.log(operation.execute(move.value,{inputs:{x,y}}))
JS
```

</details>

<a id="probe-c"></a>

<details>
<summary>C · 표식 접수, 0 µs 경계, 복원, 일시정지와 월드 세대</summary>

```sh
node --import tsx --input-type=module <<'JS'
import * as worlds from 'everlight-engine/worlds'
import * as composition from 'everlight-engine/composition'
import {get,owner,press} from './tests/multi-world-execution-fixture.ts'
const show=r=>r.ok?r.value:r.error.code
for(const times of [[1000,3000,5000,7000],[1000,1000,1000,1000],[]]){
  const a=owner(),k=a.world.read().scope,s=get(worlds.createExecutionScheduler([a]))
  const v=times.map((t,i)=>press(i+1,t))
  if(v.length)console.log(show(s.enqueue(k,[{...v[0],value:true}])))
  console.log(show(s.enqueue(k,[...v].reverse())),show(s.enqueue(k,v)))
  get(s.advance(.016))
  const ref=get(s.snapshot()),saved=JSON.parse(JSON.stringify(ref))
  const d=get(s.diagnostics('arena'))
  console.log(d.queued,d.outstanding,d.nextDue,a.world.read().state.hits)
  const b=owner('arena',saved.entries[0].world)
  const r=get(worlds.restoreExecutionScheduler([b],saved,ref))
  console.log(show(r.enqueue(k,[press(5,20000)])),show(r.enqueue(b.world.read().scope,[press(5,15000,2)])))
  for(const t of [s,r])get(t.advance(.000667))
  console.log(a.world.read().state.hits,b.world.read().state.hits,get(r.diagnostics('arena')).outstanding,get(r.advance(0)).notices.length)
}
for(const t of [0,1]){
  const a=owner(), b=owner(), s=get(worlds.createExecutionScheduler([{...a,inputs:[press(1,t)]}]))
  const r=get(worlds.createExecutionScheduler([b]))
  const live=show(r.enqueue(b.world.read().scope,[press(1,t)]))
  get(s.advance(.016667));get(r.advance(.016667))
  console.log(t,live,a.world.read().state.hits,b.world.read().state.hits)
}
const a=owner(),s=get(worlds.createExecutionScheduler([a]))
get(a.world.setPaused(true))
console.log(show(s.enqueue(a.world.read().scope,[press(1,1)])))
const game=composition.game(composition.entity('Hero',composition.component('hits',0),
  composition.when(composition.event('edge'),composition.increment('hits',composition.payload()))))
const r=worlds.compileWorlds({version:1,definitions:[{id:'Game',game,
  clock:{source:'manual',hz:60},capacity:4}]}).create()
const x=r.instantiate('Game','A'),y=r.instantiate('Game','B')
r.start(x);r.start(y);r.pause(x)
const rec=r.record(x),count=composition.ref('Hero','hits')
for(const n of [1,0,1,0])r.post(x,'edge',n)
console.log(r.inspect(x).status,r.inspect(x).pending,r.read(x,count),r.inspect(y).pending)
try{r.post(x,'edge',0)}catch(e){console.log(e.message)}
r.resume(x);r.step(x)
console.log(rec.finish().replay.inputs,r.read(x,count),r.read(y,count))
const x2=r.reset(x)
for(const old of [x,{...x2}])try{r.post(old,'edge',1)}catch(e){console.log(e.message)}
console.log(x,x2,r.inspect(x2).pending)
r.close()
JS
```

</details>

<a id="probe-d"></a>

<details>
<summary>D · 두 캔버스와 DOM의 키·포인터·조합·패드 처리</summary>

```sh
node --import tsx --input-type=module <<'JS'
import {build} from 'esbuild'
import {chromium} from 'playwright'
const b=await chromium.launch({channel:'chrome'})
try {
 const page=await b.newPage()
 for(const file of ['canvas','canvas-v3','dom']){
  const r=await build({logLevel:'error',entryPoints:['packages/game-ui/src/'+file+'.ts'],bundle:true,globalName:'C',write:false})
  await page.goto('about:blank')
  await page.addScriptTag({content:r.outputFiles[0].text})
  await page.evaluate(()=>{
   const c=document.body.appendChild(document.createElement('canvas'))
   window.R={pre:[],post:[],sent:[]}
   addEventListener('keydown',e=>R.pre.push(C.ownsDOMInput?.(e)??e.code),true)
   const field=!!C.mountDOM
   if(C.overlay){
    const host=C.overlay(c,{command:a=>R.sent.push(a)})
    const {ui}=host
    window.host=host
    const draw=command=>ui.commit([{kind:'panel',id:'bag',children:[
      {kind:'button',id:'ok',label:'OK',command,children:[]}]}])
    draw('Confirm');ui.focus('ok')
    const {x,y}=ui.item('ok').rect, ptr=k=>ui.pointer(k,x+1,y+1,4)
    R.down=ptr('down');draw('B');draw('Confirm');R.up=[ptr('up'),ptr('up')]
    R.pointerCommands=R.sent.length
   }else{
    const h=(C.mountDOM??C.mountCanvas)(field?document.body:c,{onEvent:(a,e)=>R.sent.push(field?e.kind:a)})
    h.update({width:240,height:80,items:[{key:'x',x:0,y:0,width:160,height:40,kind:'control',
      role:field?'textbox':'button',name:'OK',action:field?'write':'Confirm',color:'#fff'}]})
    const t=document.querySelector('button,input');t.focus()
    if(field){
     const emit=(K,k,args)=>t.dispatchEvent(new K(k,{bubbles:true,...args}))
     emit(CompositionEvent,'compositionstart');t.value='한'
     for(const key of [' ','Enter'])emit(KeyboardEvent,'keydown',{key,isComposing:true})
     R.during=R.sent.length
     emit(CompositionEvent,'compositionend');emit(InputEvent,'input')
    }
   }
   addEventListener('keydown',e=>R.post.push(e.code))
  })
  for(const k of file==='dom'?['Enter','Enter']:['Space','w'])await page.keyboard.press(k)
  console.log(file,await page.evaluate(()=>R))
  if(file==='canvas')console.log('pad',await page.evaluate(()=>{
    const pad=pressed=>({buttons:[{pressed}]})
    let pads
    navigator.getGamepads=()=>pads
    window.dispatchEvent(new Event('gamepadconnected'))
    const start=R.sent.length
    return [[pad(false),pad(true)],[null,pad(true)],[null,pad(true)],[],[pad(true)]].map(p=>{
      pads=p;host.poll();return R.sent.length-start
    })
  }))
 }
 for(const generation of [1,2]){
   await page.evaluate(()=>{
     document.body.replaceChildren()
     window.moves=[]
     const ui=C.mountDOM(document.body,{onEvent:(_,e)=>moves.push([e.kind,e.key,e.target])})
     window.draw=g=>ui.update({width:260,height:80,items:['A','B'].map((key,i)=>({
       key,x:120*i,y:0,width:100,height:40,kind:'control',role:'button',
       draggable:true,action:'bag',generation:i?g:1,name:key,color:'#fff'}))})
     draw(1)
   })
   await page.mouse.move(30,25);await page.mouse.down();await page.mouse.move(150,25)
   await page.evaluate(g=>{draw(g);draw(1)},generation)
   await page.mouse.up()
   console.log(generation,await page.evaluate(()=>moves))
 }
}finally{await b.close()}
JS
```

</details>

<a id="probe-e"></a>

<details>
<summary>E · 월드 패널의 대상 교체와 무효화 통보</summary>

```sh
node --import tsx --input-type=module <<'JS'
import * as ui from './packages/game-ui/src/world-input.ts'
for(const test of ['same','change','return','revoked']){
  const r={run:'r',view:'v',generation:1},events=[]
  const a={key:'a',role:'button',action:'use',generation:1}
  let item=a
  const h=ui.worldInput({displayed:r,cancel(){},pick:()=>({item,confirm:()=>true})},
    {onEvent:(_,e)=>events.push(e.kind)})
  const send=x=>h.dispatch(1,x,r,{},true)
  const down=send('down')
  if(test!=='same')item={...a,generation:2}
  if(test==='revoked')h.invalidate(1)
  if(test!=='change')item=a
  console.log(test,down,send('up'),send('up'),events)
}
JS
```

</details>

<a id="probe-f"></a>

<details>
<summary>F · 두 호스트의 태그 보유와 능력 거절</summary>

```sh
node --import tsx --input-type=module <<'JS'
import * as gameplay from 'everlight-engine/gameplay'
const ok=r=>{if(r.status!=='Succeeded')throw Error(JSON.stringify(r));return r.value}
function run(ops,extra={},kind='WhileInputActive'){
  const reg=new gameplay.DefinitionRegistry()
  ok(reg.prepare({schemaVersion:1,kind:'Ability',id:'Jump',data:{
    implementation:{kind:'Ability',id:'Jump',version:1},triggers:[{kind,tag:'Jump'}],...extra}}))
  const rt=ok(gameplay.AbilityRuntime.create(reg,{Jump:()=>{}}))
  const a=ok(rt.createSystem([])),events=[],rejects=[]
  ok(a.grant('Jump'))
  ok(a.events.subscribe('Event.Input',e=>{events.push(e.tag.split('.').at(-1))}))
  ok(a.observe(n=>{if(n.tag.endsWith('Rejected'))rejects.push([n.tag,n.payload.failures[0].code])}))
  function attach(){
    let send
    const close=ok(gameplay.bindHost(a,f=>{send=f;return ()=>{}}))
    return {close,send:kind=>send(kind==='FocusLost'?{kind}:{kind,action:'Jump'})}
  }
  const key=attach(),pad=attach()
  const counts=ops.split(' ').map(op=>{
    if(op==='advance')ok(rt.advance(1))
    else if(op==='close')key.close()
    else if(op.startsWith('pad.'))pad.send(op.slice(4))
    else key.send(op)
    return a.snapshot().activations.filter(x=>x.active).length
  })
  console.log(ops,counts,events,rejects)
  key.close();pad.close()
}
run('Pressed Pressed Released Released')
run('Pressed pad.Pressed close pad.Released')
run('pad.Pressed Pressed pad.Released Released')
run('Pressed advance FocusLost')
run('Pressed advance close')
run('Pressed Released',{requirements:{op:'All',tags:['Grounded']}})
run('Pressed Cancelled Released Pressed',{canCancel:false,concurrency:'Parallel'})
run('Pressed Released',{},'InputTriggered')
JS
```

</details>

<a id="probe-g"></a>

<details>
<summary>G · 차량 질의와 Context의 호출 횟수·가시성·프로필</summary>

```sh
node --import tsx --input-type=module <<'JS'
import {Session} from 'node:inspector/promises'
import {component,context,entity,metrics,operation,query} from 'everlight-engine'
import * as composition from 'everlight-engine/composition'
const occupied=operation.collection.some(query.rows('VehicleOccupancy',{driver:'Driver'}),
  operation.compare.equals(operation.field('driver'),1))
const game=composition.game(
  entity.define('Player',component.define('Energy',10),
    composition.when(composition.event('burn'),composition.set('Energy',9))),
  entity.define('Car',component.define('Driver',0),
    composition.when(composition.event('board'),composition.set('Driver',composition.payload()))),
  query.select('VehicleOccupancy',['Driver']),
  metrics.define('isDriving',occupied,{subject:'Player',program:'Status'}))
const status=metrics.measurementProcessor('Status')
const run=composition.compileGame(game,{processors:[status]}).create()
const reader=run.processor(status)
const inputs=[{id:'driving',type:'boolean',default:false},
  {id:'toggle',type:'boolean',default:false,persistence:'profile'}]
const plan=context.compileContexts({version:1,inputs,derived:[
  {id:'Vehicle',type:'boolean',value:context.read('driving')}]})
const live=plan.create(),scope=live.open({id:'HUD'})
const link=metrics.bindMeasurements(reader,scope,{driving:'isDriving'})
let n=0
const off=reader.subscribe('isDriving',()=>n++)
const p=new Session()
p.connect()
await p.post('Debugger.enable')
await p.post('Profiler.enable')
await p.post('Profiler.startPreciseCoverage',{callCount:true,detailed:true})
try{
  const initial=reader.current
  for(const op of [1,2,1,'burn','hide','show']){
    n=0
    const before=scope.inspect('Vehicle').evaluations
    if(typeof op==='number')run.send('board',op)
    else if(op==='burn')run.send('burn')
    else status.setVisibility(run,op==='hide'?['Player']:null)
    const {tick,sequence,visibility,changed}=reader.current
    const {result}=await p.post('Profiler.takePreciseCoverage')
    const file=result.find(s=>s.url.endsWith('/composition/record-query.ts'))
    const {scriptSource}=await p.post('Debugger.getScriptSource',{scriptId:file.scriptId})
    const calls=file.functions.map(f=>f.ranges[0]).map(r=>
      [scriptSource.slice(r.startOffset,r.endOffset).slice(0,95),r.count])
    console.log(op,tick,sequence,visibility,reader.read('isDriving'),n,changed,
      scope.read('Vehicle'),scope.inspect('Vehicle').evaluations-before,calls)
  }
  console.log('valid',reader.valid(initial),reader.valid(reader.current))
  scope.apply([context.set('toggle',true)])
  const copy=live.open({id:'copy'},{profile:scope.profile()})
  console.log(scope.profile(),copy.read('Vehicle'),copy.read('toggle'))
}finally{p.disconnect();link.dispose();live.dispose();off();run.dispose()}
try{composition.compileGame(game,{processors:[metrics.measurementProcessor('Status',{reads:[]})]})}
catch(e){console.log(e.message)}
JS
```

</details>

<a id="probe-h"></a>

<details>
<summary>H · 무조건 순환과 분기를 선택할 때 생기는 순환</summary>

```sh
node --import tsx --input-type=module <<'JS'
import {context} from 'everlight-engine'
for(const guarded of [false,true]){
  const value=guarded?context.select(context.read('mode'),
    {loop:context.read('Action')},context.literal(false)):context.read('Action')
  const plan=context.compileContextsResult({version:1,inputs:[
      {id:'mode',type:'string',default:'walk'}],derived:[
      {id:'Vehicle',type:'boolean',value},
      {id:'Action',type:'boolean',value:context.read('Vehicle')}]})
  if(!plan.ok){console.log('compile',plan.error.code);continue}
  const live=plan.value.create(),scope=live.open({id:'P1'})
  try{scope.apply([context.set('mode','loop')])}
  catch(e){console.log('apply',e.message,scope.read('mode'),scope.read('Vehicle'))}
  live.dispose()
}
JS
```

</details>
