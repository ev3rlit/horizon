# Semantic Input System · 03 Ultra 통합 구현 기록

2026-12-31 · [02 설계](contract.ko.md) · [인수 기준](acceptance.ko.md) · [사용 가이드](../../guides/gameplay/semantic-input.ko.md) · [보완 검증](#supplement) · [전체 회귀와 공개 API](#repository) · [보류 항목과 측정 입력](#resume)

**훈련장에서 Space를 1·3·5·7 ms에 눌렀다 놓으면 Jump가 두 번 발동하고 두 번 완료된다.** 게임은 발동 순번 2와 5를 같은 10 ms 틱의 점프 요청 한 건으로 묶는다. 도약을 허용할지는 게임이 결정한다. 버튼에 포커스를 넘긴 뒤 W를 놓으면 이동값도 0으로 돌아간다.

**03 Ultra에서 요청한 자동 검증을 마쳤다.** [전체 시험 5,696건과 공개 API 진입점 185개](#repository)가 모두 통과했다. [실물 장치와 OS 한글 입력기 시험](#resume)은 보류했다. 이후 진행한 [04 측정과 개선](measurements.ko.md)에 예열 방법과 판정을 따로 남겼다.

<a id="owners"></a>

## 1. 입력을 보내고 결과를 읽는 경로

| 책임 | 구현과 호출 |
| --- | --- |
| 장치와 채널 | [device](../../../packages/engine/src/device/index.ts)의 공통 명세에서 정적 키·문자열과 동적 채널을 확인한다. [브라우저](../../../packages/engine/src/device/browser.ts)와 [외부·가상 공급자](../../../packages/engine/src/device/adapter.ts)가 표본을 제출한다. 출력 채널을 입력으로 거절한다. |
| P0 선언과 실행 | [input.compile](../../../packages/engine/src/input/plan.ts)이 같은 선언에서 형식, 의존성, 순환, 통과·소비 순서와 변환을 검사한다. [값 변환](../../../packages/engine/src/input/values.ts)은 Operation 식을 컴파일한다. [pattern](../../../packages/engine/src/pattern/index.ts)은 시간 규칙을 선언하고 [평가기](../../../packages/engine/src/input/evaluate.ts)는 각 세션의 기억과 시한을 갱신한다. |
| 버퍼와 수명 | [input.open](../../../packages/engine/src/input/session.ts)으로 범위·세대·플레이어를 고정한다. `submit` 후 `advance(throughUs)`를 호출한다. `state`는 현재값, `read(after)`는 순번 이후의 사건이다. 필수 소비는 `requireAck`와 `ack`로 확인한다. 과부하로 해제를 놓치면 해당 출처를 취소한다. 관측용 링의 누락은 독자별 `input.cursorGap`이다. |
| P1 반응형 활성화 | [gameQueries](../../../packages/engine/src/input/game.ts)는 게임에서 확정된 열 변경을 구독한다. [조건](../../../packages/engine/src/input/predicate.ts)은 권한 없는 원본과 빈 목록을 구분한다. [route](../../../packages/engine/src/input/route.ts)는 채널 분할, 명시적 방송과 소유자의 현행 세대 검사를 연결한다. |
| UI와 게임 | [키보드 전달](../../../packages/game-ui/src/keyboard.ts), 훈련장 (`examples/the-proving-ground/viewport.ts`), [gameplay.bindInput](../../../packages/engine/src/gameplay/abilities/semantic.ts)이 입력 원인과 응답을 분리한다. 물리·가상 장치의 기여가 모두 사라져야 마지막 해제를 보낸다. |
| 편집과 복구 | [프로필·패치](../../../packages/engine/src/input/profile.ts)와 세션의 `edit`·`undo`·`redo`가 적용 판본을 검사한다. 축 감도는 마지막 표본으로 재계산한다. [replay](../../../packages/engine/src/input/replay.ts)는 Raw 재평가와 Semantic 사건 검사를 분리한다. `playback`으로 게임에 전달할 때 호스트가 재생 권한을 확인한다. 복원 시 주입 권한은 호스트가 다시 제공한다. |
| 도구와 관측 | [CLI](../../../packages/cli/src/semantic-input.ts), [캔버스 편집기](../../../packages/editor/src/semantic-input.tsx), [편집 모델](../../../packages/editor/src/model/semantic-input.ts), [로컬 지표](../../../packages/engine/src/input/telemetry.ts)와 [스킬 참조](../../../skills/everlight/references/guides/semantic-input.md)를 연결했다. 실제 세션은 소유자가 명시적으로 연결한다. `--file` 실행은 독립 세션을 사용한다. |
| P2 장치와 실행 | [접촉과 궤적](../../../packages/engine/src/device/gestures.ts), [추적 세대](../../../packages/engine/src/device/tracking.ts), [별도 출력](../../../packages/engine/src/feedback/index.ts), [다중 주기와 워커](../../../packages/engine/src/input/parallel.ts)를 제공한다. `execution.host`가 독립 범위를 배치한다. |

공개 진입점은 `everlight-engine/device`, `everlight-engine/pattern`, `everlight-engine/input`, `everlight-engine/feedback`이다. [같은 Jump 선언](../../guides/gameplay/semantic-input.ko.md)을 에디터의 `?sample=semantic-input`과 로컬 CLI에서 읽을 수 있다. `injectRaw`와 `inject`의 승인 여부를 입력 접수·전달 시점과 이후 유지 중인 입력의 평가 시점에 확인한다. 게임 규칙의 거절은 별도 결과로 남는다. 원격 전송과 스트리밍은 후속 범위다.

<a id="cases"></a>

## 2. 인수 사례별 관측

[고정 입력과 사전 기대값](contract.ko.md#cases)에 대응하는 자동 시험이다. 아래 범위에서 통과했다. 장치 모형과 실제 창, 개별 기능과 전체 인수 판정의 차이는 마지막 열에 적었다. 시각 표기는 별도 표시가 없으면 ms다.

| ID | 실제로 확인한 결과 | 시험과 검증 경계 |
| --- | --- | --- |
| I01 | 키보드 Space·표준 South·가상 Space가 같은 Jump 시작·발동·완료를 낸다. 0 µs 시작도 수락한다. | [기본 입력](../../../tests/semantic-input.test.ts)과 [어댑터](../../../tests/semantic-device.test.ts). 표준 패드는 모형이다. |
| I02 | 동일 시각과 1·3·5·7에 모두 수락 4, 발동 2, 완료 2, 마지막 거짓이다. 16 ms에 대기 0·미확인 4, 복원 후 16,667 µs에 원인 1~4를 확인한다. | [핵심](../../../tests/semantic-input.test.ts)과 [훈련장 Chrome](../../../tests/semantic-ui-browser.test.ts). 훈련장 시험은 렌더러와 소리를 대체했다. |
| I03 | 같은 본문은 중복, 다른 본문은 충돌, 동일 출처의 역행과 닫힌 시각은 거절된다. 반복 표시가 붙은 해제도 중립으로 돌아간다. | [순서·속성 시험](../../../tests/semantic-input.test.ts). 길이 8까지 모든 이진 이력과 각 분할 위치를 대조했다. |
| I04 | W+S는 0, W+D는 단위 대각선, W와 스틱은 약 (0.624695, 0.780869)다. 약한 축 0.24는 유지되고 곡선 출력은 약 0.597924다. | [수치 대조](../../../tests/semantic-input.test.ts) |
| I05 | 199 해제는 취소, 200 해제는 시한 발동 후 완료다. 200 철회가 먼저 오면 발동 0이다. 추가 표본 없이도 시한이 발동한다. | [시한](../../../tests/semantic-input.test.ts)과 [GAS](../../../tests/semantic-gas.test.ts) |
| I06 | 500 포함·501 제외, 역순·동시 순서, 겹침 여부, 두 번 탭과 동시 누름을 확인했다. 논리 시계만 멈추면 100·200·300에 반복하고 게임 정지는 150에 취소한다. | [패턴](../../../tests/semantic-input.test.ts)과 [다른 장치의 보조 키 해제](../../../tests/semantic-runtime.test.ts) |
| I07 | 같은 틱의 Driver 0→1→2→1이 거짓→참→거짓→참이다. Energy 단독 변경에서 입력용 추가 조회와 조건 재평가는 0이다. | [실제 게임 질의](../../../tests/semantic-query.test.ts) |
| I08 | Space만 소비하면 Confirm과 W 이동이 남는다. 우선순위·명시 순번·ID 동률, 배타 그룹의 W 차단과 통과·대체를 구분했다. | [충돌](../../../tests/semantic-input.test.ts)과 [UI 제출](../../../tests/semantic-ui-browser.test.ts) |
| I09 | 창 전환 때 한 번 취소하고 다시 누르기 전까지 발동하지 않는다. W 해제를 원래 대상에 전달한다. 드래그 A→B→A에서 취소 1, 명령 0이다. | [Chrome](../../../tests/semantic-ui-browser.test.ts)과 [소유권](../../../tests/semantic-device-browser.test.ts) |
| I10 | 두 장치 중 첫 분리 후 GAS가 유지되고 마지막 해제에 종료된다. 동시 분리는 한 번 취소하고 옛 세대의 해제를 무시한다. | [기여 집계](../../../tests/semantic-gas.test.ts) |
| I11 | 두 범위와 두 플레이어로 나눠 방송했다. A 정지·교체 시 기존 수명이 끝나고 B는 정상 해제된다. | [라우팅](../../../tests/semantic-runtime.test.ts). 세션과 현행 여부 콜백으로 검사했다. |
| I12 | 허용된 AI도 접지 조건에서 거절될 수 있다. 다른 범위·권한 없음·전달 전 철회는 능력을 실행하지 않는다. 권한이 만료되면 남은 기여를 확인한 뒤 해제한다. | [주입 유지](../../../tests/semantic-grants.test.ts)와 [실제 능력과 거절 원인](../../../tests/semantic-gas.test.ts) |
| I13 | 타입 리터럴, JSON·YAML, CLI·편집기에서 같은 선언을 읽는다. KeyWW, 형식·출력 방향 오류를 거절한다. | [장치 명세](../../../tests/semantic-device.test.ts)와 [도구](../../../tests/semantic-tools.test.ts) |
| I14 | 미리보기 취소, 적용·되돌리기·재적용과 무관한 200 시한 보존을 확인했다. 누른 축의 값은 감도 변경과 복구에서 0.4→0.8→0.4다. | [편집과 값 재생](../../../tests/semantic-runtime.test.ts) |
| I15 | 순환·잘못된 형식·상태 이전 실패·낡은 판본은 기존 계획과 예약을 유지한다. | [실패 복구](../../../tests/semantic-runtime.test.ts) |
| I16 | 150·200 복원, 150·199·200·250 탐색, ½·2배에서 같은 사건을 얻었다. Raw 명령 누락을 거절하고 Semantic 재생은 새 GAS에 Pressed·Released 한 쌍을 보냈다. | [복원](../../../tests/semantic-runtime.test.ts)과 [재생 소비자](../../../tests/semantic-gas.test.ts). 배속은 표시 간격에 적용한다. |
| I17 | 용량 2에서 세 번째 해제를 거절하고 3에 강제 취소한다. 느린 독자는 1번 누락을 확인한다. 링을 복원하면서 보존량을 줄여도 순서를 지킨다. 델타 합계는 +4다. | [버퍼](../../../tests/semantic-runtime.test.ts)와 [재표본화](../../../tests/semantic-parallel.test.ts) |
| I18 | 외부 RacingWheel의 500이 0.5로 들어오고 분리하면 취소·중립으로 돌아간다. Raw 결과도 일치한다. | [공개 어댑터](../../../tests/semantic-device.test.ts). 프로세스 안에서 공급했다. |
| I19 | 이전 ID·삭제 ID를 구분하고 Toggle과 기본 Hold를 분리했다. 사용자 축은 −0.5, 기본값은 0.4다. | [개인 설정](../../../tests/semantic-runtime.test.ts)과 [미연결 설정 보존](../../../tests/semantic-tools.test.ts) |
| I20 | 조합 중 게임 발동과 중복 제출을 차단했다. 물리 W와 논리 z가 구분된다. 민감한 채널은 기록 전에 차단한다. | [브라우저 수집](../../../tests/semantic-device-browser.test.ts)과 [Chrome](../../../tests/semantic-ui-browser.test.ts). 합성 조합이며 OS 한글 IME 실기는 남았다. |
| I21 | 두 접촉의 비율 2와 회전 +π/2, 기준 거리 0, 새 접촉, 드래그·스와이프와 호환 클릭을 확인했다. | [동작 모형](../../../tests/semantic-device-motion.test.ts)과 [Chrome 모의 접촉](#supplement). 실물 터치·펜은 미확인이다. |
| I22 | 추적 상실과 기준 교체 후 새 세대를 열었다. 효과 0.4→0.7→0.4 뒤 중지 1회, 미지원과 실패를 구분했다. | [센서·XR·출력 모형](../../../tests/semantic-device-motion.test.ts). 실제 모터 정지와 추적은 미확인이다. |
| I23 | 권한이 사라지면 반대 조건도 판정 불가다. 허용된 빈 목록은 거짓이다. 0.59·0.60·0.50·0.40은 꺼짐·켜짐·유지·꺼짐이다. | [관측 권한](../../../tests/semantic-query.test.ts)과 [임계값](../../../tests/semantic-input.test.ts) |
| I24 | 60·120 Hz와 사건 구동, 시드 17의 직렬·Node 워커 두 슬롯에서 순서·원인·결과를 대조했다. 보간은 0.5, 실시간 유지는 0이다. | [실제 워커](../../../tests/semantic-parallel.test.ts)와 [전체·증분 측정기](../../../scripts/semantic-input-bench.mjs). 모든 교차 조합의 성능은 미측정이다. |
| I25 | 같은 세션에서 미리보기 취소, CLI 적용과 캔버스 되돌리기가 1→2→3이다. 읽기 전용 주입은 거절되고 허용 입력만 발동했다. | [CLI와 편집 모델](../../../tests/semantic-tools.test.ts), [Chrome 에디터](../../../packages/editor/tests/semantic-input.mjs), [지표 15종](../../../tests/semantic-telemetry.test.ts). 외부 수집기 전송은 미검증이다. |


<a id="checks"></a>

## 3. 첫 통합 구현의 재현과 회귀

기준은 `3d8fe0cf78ffa7783ea442376898cf6b1710d079` 위의 로컬 작업본이다. 시작 때 `git status --short`가 283줄이었고 훈련장과 피처 문서도 이 작업본에 있었다. 커밋 식별값만으로 같은 상태를 복원할 수 없다. 환경은 macOS arm64, Apple M1 Max, Node 22.16.0과 24.18.0, Chrome 159.0.8154.113이다.

### 변경 전후에 따로 읽은 값

수정 전 [01 원자료와 재현 명령](analysis.ko.md#reproduce)을 다시 실행했다. 당시 훈련장 `viewport.ts`의 SHA-256은 `6a42c626af54c5eeb5e18880ccd2d69ed989f310d3f8e0555a4bd84f0a3fbc54`였다. 원본 명령·실행 로그와 입력은 이번 작업 환경의 `/tmp/semantic03/`에 뒀다. 임시 경로가 없어도 [분석](analysis.ko.md)과 [대조 실험](review.ko.md#probe)의 명령, 이 문서의 시험으로 다시 생성할 수 있다. 당시 작업본에만 있던 파일은 별도로 보존해야 한다.

| 관측 | 변경 전 | 통합 후 |
| --- | --- | --- |
| Space 두 번과 한 번 | 훈련장이 둘 다 틱 69의 요청 한 건만 봤다. | 게임 요청 수는 같다. 두 번 입력한 경우 발동 순번 2·5를 모두 읽는다. 합성 시계 21·23·25·27 ms의 시작·발동·완료가 두 벌이다. |
| W를 누르고 버튼으로 포커스를 옮긴 뒤 해제 | 전진 표본 `[1,1,0]` | 같은 Chrome 관측에서 `[1,0,0]` |
| 16 ms 시점의 원시 전이 4건 | 기존 월드 큐는 예약 0·미소비 4, 첫 0 시각을 거절했다. | 입력 전용 세션이 첫 0을 받고 예약과 미소비를 분리한다. 월드 큐의 시간 규칙은 유지한다. |
| 두 물리 장치와 GAS | 태그에 바로 보낸 첫 Released가 다른 장치의 보유도 끝냈다. | 소스별 기여를 합쳐 활성 능력 수가 1→1→1→0이다. |
| 기존 엔진 회귀 | [검토 시험](review.ko.md#probe) 124건과 [01 시험](analysis.ko.md#reproduce) 131건 통과 | 같은 두 목록에서 각각 124건, 131건 통과 |

### 사용한 검사

저장소 루트에서 실행한다. `SEMANTIC_INPUT_BROWSER`는 실제 Chrome에서 훈련장과 UI를 열며 `PROVING_GPU`는 별도의 렌더링 회귀를 켠다.

```sh
SEMANTIC_INPUT_BROWSER=1 node --import tsx --test --test-concurrency=3 --test-reporter=tap tests/semantic-{input,runtime,device*,gas,parallel,query,telemetry,tools,ui-browser}.test.ts
PROVING_GPU=1 node --import tsx --test tests/proving-render-browser.test.ts
node packages/editor/tests/semantic-input.mjs
npm run check
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run build:core
node packages/cli/build.mjs
npm run check:public-api
npm test
```

- **전용 시험**은 11개 파일 72건을 통과했다. 마지막 보완 뒤 Node 24에서도 전용 72건과 기존 Semantic Kernel 3건, 훈련장 WebGL2·WebGPU 1건을 함께 실행해 76건 모두 통과했다. 브라우저의 소프트웨어 대체 실행을 허용했으므로 물리 GPU 성능 근거로 사용하지 않는다. 축 설정 변경과 시간 변화량을 구별했다. `transform.time`의 `smooth`는 이전 출력과 현재값을 `alpha`로 보간한다. `integrate`와 `differentiate`는 `unit: 'seconds'`로 선언한다. 같은 시각의 다음 표본은 누적량을 바꾸지 않고 새 미분값을 발행하지 않는다. 보조 조건이 닫혀도 함께 누름을 받은 나머지 매핑은 정상 해제된다. `inherit: true`는 연속 축의 현재값만 인수한다.
- **빌드와 소비**에서 루트·CLI·에디터 타입 검사, 코어와 CLI 빌드, Chrome 에디터 시험을 통과했다. 훈련장·UI 기존 회귀 50건, CLI 관련 30건과 스킬 6건도 따로 실행했다. 목록 간 중복을 전체 건수에 더하지 않았다. 임시 패키지 9개를 로컬에 설치해 strict NodeNext 소비와 실행을 확인했다. 직접 구성한 임시 패키지를 사용했으며 배포본 발행은 하지 않았다. 별도 시험 전용 타입 설정에서 렌더링의 `Promise.withResolvers` 선언이 빠져 `ES2024.Promise`를 더해 통과했다. 저장소 설정은 그대로 뒀다. 빌드한 CLI에서 가이드의 JSON을 검증하고 Space·South는 각각 발동 1건을 얻었다.
- **전체 시험**의 첫 실행은 Node 22에서 5,643건 중 5,607건 통과·32건 실패·4건 건너뜀이었다. `Float16Array`와 워커 로딩, 관측 중 예제 입력 변경이 섞여 있었다. Node 24에서 예제 자료를 다시 생성해 고정하고 실행한 결과는 5,672건 중 **5,663건 통과·8건 실패·1건 건너뜀**이었다. 건너뛴 훈련장 렌더링 (`tests/proving-render-browser.test.ts`)은 별도로 켜서 통과했다. 마지막 축·소유권 보완 뒤 전용 시험과 관련 회귀·빌드·공개 API 검사를 다시 실행했다. 이후 전체 재실행은 [보완 검증](#supplement)에 기록했다.
- **공개 API** 검사에서 분류 오류 429건이 남았다. 예를 들어 `everlight-engine/spatial` 진입점과 렌더링 장치 메서드가 포함된다. [공개 API 목록](../declaration-api/public-api.json)에 추가한 네 모듈과 루트 별칭, gameplay 입력 연결, game-ui의 canvas·keyboard 경로에 해당하는 오류는 0건이다. 전체 검사는 실패로 유지했다.

Node 24에서 새로 만든 보고서와 색인을 함께 지정한 절차다. `npm test`를 실행하는 셸에서 Node 24를 선택한다.

```sh
checks=$(mktemp -d)
export EVERLIGHT_CHECKS="$checks/checks.json"
export EVERLIGHT_CHECKED_INDEX="$checks/index.json"
node --import tsx scripts/check-api-examples.mjs --output "$EVERLIGHT_CHECKS"
node --import tsx packages/capability/src/main.ts --checks "$EVERLIGHT_CHECKS" --output "$EVERLIGHT_CHECKED_INDEX"
SEMANTIC_INPUT_BROWSER=1 npm test
```

| Node 24 실패 | 직접 확인한 차이 |
| --- | --- |
| 스키마 5건 | [시나리오](../../../tests/composition-scenario.test.ts), [스키마 집합](../../../tests/composition-schema-set.test.ts), [구성](../../../tests/composition.test.ts), [에디터](../../../tests/core.test.ts), [다중 월드](../../../tests/multi-world-contracts.test.ts)에서 생성물과 저장본의 단위 목록 등에 `m^2`·`lx` 차이가 있다. |
| 인터페이스 2건 | [기존 03·05 조회 기록](../../../tests/interface-discovery.test.ts)과 현행 도구의 스키마 열거가 다르다. `executionBatch`·`measurements`·`worldDriver` 등이 포함된다. |
| 예제 검색 1건 | [예제 시험](../../../tests/api-example-gameplay.test.ts#L29)은 한 건을 기대한다. 동일 색인에서 `AbilitySystem.readGrants@instance`는 `deskwar/gather`와 훈련장 (`examples/the-proving-ground/combat-loadout.ts#L173`) 두 건이고 `grant`·`revoke`는 각각 한 건이다. |

이 차이는 입력 전용 시험에서 재현되지 않았다. 작업 전 전체 검사의 같은 실패를 모두 입증한 것은 아니다. 다른 피처의 기준 파일을 일괄 갱신하거나 기대 건수를 완화하지 않았다.

<a id="supplement"></a>

## 4. 03 Ultra 보완 검증

2026-12-31 · 기준 커밋 `3d8fe0cf`에 커밋 전 변경을 포함한 작업본 · Node 24.18.0 · Chrome 159.0.8154.113

**AI가 누른 입력의 권한이 사라지면 다음 평가에서 해당 기여만 종료된다.** 권한을 잃은 뒤 해제가 거절되거나 새 표본이 없어도 같은 결과를 낸다. 이전에는 해제가 오지 않으면 움직임이 계속되거나 대기 중인 Hold가 발동할 수 있었다.

수정 전 [주입 시험](../../../tests/semantic-grants.test.ts) 7건이 모두 실패했다. [전환](../../../tests/semantic-transitions.test.ts)과 [장기 실행](../../../tests/semantic-endurance.test.ts)의 초기 9건 중 5건도 실패했다. 재현 사례에 경계 조건과 게임·브라우저 시험을 더했다. 전용 시험은 72건에서 93건으로 늘었고 93건 모두 통과했다.

| 인수 사례 | 보완한 동작 | 확인한 결과 |
| --- | --- | --- |
| I05·I10·I12 | [세션](../../../packages/engine/src/input/session.ts)이 대기열의 주입과 활성 기여를 다시 검사한다. 허용 함수에는 해당 출처·세대·순번과 평가 시각을 보낸다. [평가기](../../../packages/engine/src/input/evaluate.ts)는 조합에 참여한 보조 입력까지 추적한다. | 만료와 Hold 시한이 겹치면 발동 없이 한 번 취소한다. 제공자 오류도 거절로 처리한다. 물리 키나 허용된 다른 채널은 유지한다. [GAS](../../../tests/semantic-gas.test.ts)는 마지막 기여가 끝날 때 해제를 한 번 받는다. |
| I12·I16 | [기록](../../../packages/engine/src/input/types.ts)에 평가 중 거절한 출처·세대·순번·시각을 선택적으로 남긴다. [원시 재생](../../../packages/engine/src/input/replay.ts)에는 재생 측의 허용 정책도 필요하다. | 소유자가 재생을 허용해도 기록된 취소는 유지된다. 기록만으로 주입 권한을 얻을 수 없다. 세션 종료를 두 번 호출해도 한 번만 종료되고 재생 결과가 같다. |
| I07·I08·I09·I14·I15·I23 | 조회 권한이나 세대가 바뀌면 임계값 기억을 초기화하고 판정 불가를 간접 의존 조건까지 전파한다. 편집을 적용하는 동안 재진입을 차단한다. | 같은 시각의 권한 변경, OR 조건의 구독 전환, 공통 시한의 차단·해제, 256개 매핑 교체와 실패 시 복구를 확인했다. 같은 판본에서 이행 중 겹친 편집은 한 번만 적용된다. |
| I02·I03·I16·I17 | 필수 확인을 기다리는 원본과 관측 링을 분리했다. [체크포인트](../../../packages/engine/src/input/checkpoint.ts)는 일반 크기 제한을 넘는 경우에만 이력 배열을 최대 256행씩 나눈다. 복원할 때 시작 위치·행수·총수를 검사한다. | 논리 시간 하루에 걸친 4,096개 표본과 독립 독자, 장치 세대 32회의 과부하를 시험했다. 별도 시험에서 8,192개 표본을 저장·복원하고 2개를 더 넣었다. 재생한 12,291개 사건의 단계·시각·순번·수명을 대조했다. |
| I20 | [Chrome 조합 시험](../../../tests/semantic-ui-browser.test.ts)에서 개발자 도구 프로토콜로 한글 조합을 시작하고 확정과 취소를 각각 실행했다. | 확정 1회, 게임 표본 0건이며 추적·기록·스냅샷에 원문이 없었다. OS 입력기 실기는 남아 있다. |

### 첫 보완 검증 당시의 결과

당시 남은 실패와 [이후 재검증](#repository)을 구분한다.

저장소 루트에서 Node 24와 로컬 Chrome을 사용한다. 전체 시험 전에 [첫 검증 절차](#checks)의 예제 보고서와 색인을 같은 작업본에서 다시 생성하고 두 환경 변수를 유지한다.

```sh
SEMANTIC_INPUT_BROWSER=1 PROVING_GPU=1 node --import tsx --test --test-concurrency=3 --test-reporter=tap tests/semantic-{input,runtime,device*,endurance,gas,grants,parallel,query,telemetry,tools,transitions,ui-browser}.test.ts tests/proving-render-browser.test.ts
SEMANTIC_INPUT_BROWSER=1 PROVING_GPU=1 npm test
```

- **통과**한 전용 시험 93건과 훈련장 렌더링 1건에 건너뜀은 없었다. [기존 검토 목록](review.ko.md#probe) 124건과 [01 분석 목록](analysis.ko.md#reproduce) 131건도 각각 통과했다. 중복이 있는 목록은 합산하지 않는다. Chrome은 소프트웨어 렌더링을 허용했다.
- **도구 검증**에서 루트·CLI·에디터 타입 검사와 코어·CLI 빌드, Chrome 에디터 시험을 통과했다. 로컬 임시 패키지 9개를 오프라인으로 설치해 NodeNext에서 선언과 실행을 확인했다. [가이드](../../guides/gameplay/semantic-input.ko.md)의 JSON을 빌드한 CLI로 검증하고 Space와 South를 별도 주입해 각각 Jump 발동 한 건을 읽었다.
- **공개 API 검사**는 429건에서 427건으로 줄었다. 첫 검증에서 누락한 CLI의 `InputHost`와 `inputResources`를 [공개 목록](../declaration-api/public-api.json)에 각각 타입과 호스트 함수로 등록했다. 두 검사 로그에서 이 두 행만 사라졌다. 진입점 56건과 기호 371건이 남아 전체 검사는 실패했다.
- **전체 시험**은 5,696건 중 5,688건 통과, 8건 실패, 건너뜀·취소 0건이었다. [첫 Node 24 검사](#checks)와 실패한 파일·줄·횟수가 일치했다. 아래는 이번에 별도로 확인한 내용이다.

| 남은 실패 | 원본 대조 결과 |
| --- | --- |
| 스키마 5건 | [생성기](../../../packages/engine/src/schemas/index.ts)의 바인딩 109개와 [저장본](../../schemas)을 전수 비교했다. 63개는 일치하고 45개는 단위 열거만 달랐다. 나머지 `worldControl`은 `commitSequence`도 달랐다. [단위 목록](../../../packages/engine/src/units/catalog.ts)만 기준 커밋의 내용으로 메모리에서 교체해 다시 비교하니 차이가 46개에서 1개로 줄었다. |
| 조회 기록 2건 | [03·05 기록](../../../tests/interface-discovery.test.ts)에 두 항목을 보정한 목록은 93개다. 실제 109개에서 추가 16개를 제외하면 순서까지 같았다. |
| 예제 검색 1건 | 새 색인으로 `find example --api`를 다시 실행했다. `AbilitySystem.readGrants@instance`는 두 예제에서, `grant`와 `revoke`는 각각 한 예제에서 확인됐다. |

비교를 위해 현행 공개 API에서 이번 입력 모듈·별칭과 관련 연결을 제외하고 구현 전 분류표를 대입해 보았다. 이때도 427건 전부가 나타났다. 이는 목록을 재구성한 대조이며, 구현 전 작업본 전체를 다시 실행한 결과로 간주하지 않는다. 다른 피처의 기준 파일과 기대 건수는 유지했다.

### 브라우저에서 확인할 수 있었던 범위

로컬 Chrome 자동화 창에 노출된 패드·진동 장치·터치 접점 수는 모두 0이고 `immersive-vr`와 `immersive-ar`는 지원되지 않았다. 호스트에 연결된 모든 장치를 열거한 결과로 볼 수 없다.

추가로 Playwright의 `hasTouch: true` 창에 [장치 어댑터](../../../packages/engine/src/device/browser.ts)를 `pointer: true`로 연결했다. 같은 버튼에서 `touchscreen.tap(35, 50)`과 개발자 도구의 `Input.dispatchMouseEvent`로 펜 누름·해제(50, 50)를 순서대로 보냈다. 브라우저는 두 클릭을 발생시켰다. 수집 결과는 `touch.Contact`와 `pointer.Contact` 각각 참·거짓 한 쌍, `mouse.Left` 0건이었다. 펜 압력 0.5와 기울기 (20, 10)도 일치했다.

<a id="repository"></a>

## 5. 저장소 전체 회귀와 공개 API 재검증

2026-12-31 · 기준 커밋 `c43313a2`와 커밋 전 변경을 포함한 작업본 · Node 24.18.0

**전체 시험 5,696건 중 5,696건 통과, 실패·건너뜀·취소 각 0건. 공개 API 미분류 0건.** [직전 검증](#supplement)의 실패 8건과 미분류 427건을 모두 대조했다. 이번 전체 시험에는 Chrome과 훈련장 렌더링 회귀를 포함했다. 실물 장치 시험은 보류했다.

| 대상 | 수정 근거와 검증 |
| --- | --- |
| 스키마 5건 | [표준 스키마](../../../packages/engine/src/schemas/index.ts)와 [생성기](../../../scripts/schema.mjs)를 기준으로 [저장본](../../schemas) 46개를 갱신했다. 302곳의 단위 열거에 `m^2`, `lx`, `cd/m^2`를 추가하고 `worldControl`에는 선택 필드 `commitSequence`를 반영했다. 추가분을 빼면 기존 작업본과 일치한다. 관련 5개 시험 파일은 51건 모두 통과했다. 저장본 109개가 생성 결과와 일치했고 [Go 검증기](../../../tests/schema-contracts.mjs)는 유효 134건을 수락하고 무효 216건을 거절했다. |
| 도구 조회 2건 | [인터페이스 탐색 시험](../../../tests/interface-discovery.test.ts)에서 보관 중인 03·05 기록을 읽고 원래 이웃한 두 스키마 사이에 추가된 이름과 순서를 명시했다. 과거 기록 91개에 기존 보정 2개와 신규 16개를 더한 109개를 도구 및 권한 목록과 함께 비교한다. 원본 기록은 그대로 보존했다. |
| 예제 검색 1건 | [인스턴스 메서드 시험](../../../tests/api-example-gameplay.test.ts)에서 `readGrants`는 `deskwar/gather`와 `proving-ground/facility`, `grant`·`revoke`는 각각 `deskwar/gather` 한 건을 기대한다. API 상세의 예제 참조, 역방향 검색 순서와 훈련장 호출 파일 (`examples/the-proving-ground/combat-loadout.ts`)을 확인했다. |
| 공개 API | [분류표](../declaration-api/public-api.json)에 [소유 책임](../declaration-api/README.md#기존-api의-전환-기준)에 따라 공개 이름을 추가했다. 기존 7,665개 항목의 경로와 분류를 유지했다. [검사기](../../../packages/capability/src/surface.ts)의 비교 규칙은 그대로다. |

### 공개 API 오류 수와 추가 항목 수

직전의 427건 중 렌더링 `offline`·`offline/node`·`tracing` 진입점 세 개와 `surfaceObservation`·`png`는 작업 시작 전에 병합된 변경에서 이미 분류됐다. 다시 실행한 검사의 422건은 **누락 진입점 53개와 기존 진입점 19개의 이름 369개**였다.

검사기는 빠진 진입점 하나를 한 건으로 보고한다. 이를 펼치면 533개 항목이다. 기존 경로의 369개까지 합쳐 타입 458개, 함수·멤버·상수 등 값 437개, 배포 파일 7개를 추가했다. 예를 들어 `DriveSession.commit`은 현재 확정본을 읽어서 `analyze`, `MorphSession.sample`은 이전 표본을 무효화하므로 `execute`로 분류했다. 패널 재수출은 `alias`로 구분했다.

임시 사본에서 조회 스키마 두 개의 순서를 바꾸고 훈련장 예제를 누락시키면 해당 시험 3건이 다시 실패한다. 분류표 사본에서 진입점·타입·메서드·배포 파일 누락과 중복·알 수 없는 분류도 각각 검출했다.

### 재현 절차

저장소 루트에서 실행한다. 예제 검사 보고서와 그 보고서로 생성한 색인은 같은 작업본의 한 쌍으로 사용한다.

```sh
npm run check
npm run build:core
node packages/cli/build.mjs
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run test:schemas
npm run check:public-api
node --import tsx tests/multicore/contracts.mjs
node --import tsx --test --test-concurrency=2 packages/capability/tests/{surface,extract,publish}.test.ts
node --import tsx --test --test-concurrency=2 packages/cli/tests/interface.test.ts packages/editor/tests/plan-review.test.ts
checks=$(mktemp -d)
export EVERLIGHT_CHECKS="$checks/checks.json"
export EVERLIGHT_CHECKED_INDEX="$checks/index.json"
node --import tsx scripts/check-api-examples.mjs --output "$EVERLIGHT_CHECKS"
node --import tsx packages/capability/src/main.ts --checks "$EVERLIGHT_CHECKS" --output "$EVERLIGHT_CHECKED_INDEX"
node --import tsx --test --test-concurrency=2 tests/{composition-scenario,composition-schema-set,composition,core,multi-world-contracts,interface-discovery,api-example-gameplay}.test.ts
SEMANTIC_INPUT_BROWSER=1 PROVING_GPU=1 npm test
```

이전 실패가 있던 7개 파일을 함께 재실행해 **55건 모두 통과**했다. **공개 API 검사는 진입점 185개 전부 통과**했다. 루트·CLI·에디터 타입 검사와 코어·CLI 빌드가 통과했다. 조회 관련 회귀 19건, 공개 목록·추출·발행 시험 17건, CLI·에디터 연동 시험 7건도 통과했다. [멀티코어 계약](../../../tests/multicore/contracts.mjs)은 진입점 13개, 스키마 10개, CLI 조회 9개와 가이드를 대조했다. 전체 시험과 겹치는 항목은 합산하지 않는다.

<a id="resume"></a>

## 6. 보류한 실기와 04에 넘길 측정 입력

**실기 보류**는 [사용자가 정한 이번 범위](../../records/history.ko.md#semantic-input)에 따른다. 실기 환경을 확보하면 I01·I10·I20~I22를 확인한다. OS 한글 조합·확정·취소, 실제 패드 동시 보유와 분리, 터치·펜 호환 클릭, 센서·XR 추적 상실과 진동 중지를 장치별로 기록한다. 개인정보를 포함한 원문은 남기지 않는다.

**04 준비**로 [측정 스크립트](../../../scripts/semantic-input-bench.mjs)를 축소 실행했다. 시드 17, 누름·축·조합·질의·편집 각 20건, 조건 16개, 워밍업 1회와 관측 1회다. 비교 8쌍에서 결과가 같고 실시간 조건의 유실 0, 증분 조건의 무관 조회와 재평가 0이었다. 첫 Node 22 실행과 보완 후 Node 24 실행에서 같은 결과를 확인했다. 양쪽 모두 16개 조건의 정확한 메모리 할당량을 얻지 못했다. 예산 판정은 `null`이다.

```sh
run=$(mktemp -d)
node --expose-gc scripts/semantic-input-bench.mjs --smoke --out "$run/smoke"
```

`manifest.json`에 환경·소스·픽스처 식별값을, `fixture.json`에 표본·제어·시작 판본을 저장한다. 축소 입력 식별값은 `1fc2210c888e365f6b9587576ac8452588455a19cd200759c991ebf201a3b174`다. 첫 축소 실행에서 측정 대상 소스의 식별값은 `e34abecd25f4065c23d7eb507cdbc01379de9853b5ab4ba60331c1740def2ab2`, 보완 후에는 `ef6a58b2fb34f181df1f17f785981c574437b7be50a1747f39e3a96fde2f37cc`다. 두 실행의 측정기 식별값은 `61d6940536e69a9bdf4b858297055921cb96dd3faf4f151a64f8f1b4c7d4a639`다. 조건별 JSON과 `report.json`의 비교쌍·누락을 함께 읽는다. [04A](contract.ko.md#measure)에서는 `--measure`와 새로운 출력 경로로 10,000건·조건당 5회를 측정한다. 이 축소 실행은 04의 누적 시간과 변경안 한도에서 제외했다. 당시 측정기는 예열 직후 호스트를 닫으므로 워커 기동 비용이 들어간다. 직렬과 병렬의 반복 실행 비교에는 [04의 수정된 측정 결과](measurements.ko.md)를 사용한다.
