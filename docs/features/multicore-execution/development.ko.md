# 엔진 코어 멀티코어 실행 · 구현 순서와 진행 기록

**2026-12-30 · [05 Ultra 최종 검토와 통합 결과](final.ko.md)** · 월드와 Execution의 결함 여섯 건을 수정하고 Node와 Chrome에서 재검증했다. [독립 검증](05/independent/results.ko.md)과 [최종본 체크포인트 비교](final.ko.md#최종본에서-다시-측정한-체크포인트)를 구분해 기록했다.

**2026-12-30 · [04 Persistent 체크포인트 개선 완료](#checkpoint)** · [상주 4워커 전후 비교](04/checkpoint/results.ko.md)에서 두 주기 저장 라운드 합계가 Node와 Chrome에서 약 70% 줄었다. C2를 적용하고 누적 변경안 5개와 1,396쌍을 기록했다.

[02 통합 설계](contract.ko.md) · [CPU 예산](cpu.ko.md) · [Execution 계약](execution-contract.ko.md) · [월드 소유권과 복구](resident.ko.md) · [인수 시험](verification.ko.md) · [04 미달 원인 분석](followup.ko.md) · [후속 실험안](experiments.ko.md#followup) · [진행 기록과 재현](#record) · [04 후속 결과](04/followup/results.ko.md)

**2026-12-30 · [04 Persistent 후속 관측 완료](#observed)** · B3에서 남은 아홉 조건을 524쌍 더 측정했다. [결과](04/observed/results.ko.md)와 [검산 절차](04/observed/reproduce.ko.md)를 남겼다. 누적 1,334쌍이며 제품 변경은 기존 세 개를 유지한다.

**2026-12-30 · [이전 04 재측정 중단](#retest-result).** [02 Max 재측정 설계](measurement.ko.md)를 적용했다. 시계 검사에서 멈춰 그 시점에 누적 810쌍이었다. [이전 등록](#measurement-v2)은 종료했다.

**2026-12-29 · [03 Ultra P0~P4 구현과 검증](#phase03).** 일괄 방송, 공통 CPU 풀, 상주 월드와 Execution 배치를 연결했다. [사용 가이드](../../guides/architecture/multicore.ko.md)에서 호출 방법과 선택 사유를 확인할 수 있다. [04 측정과 개선](#phase04)은 변경안 세 개를 모두 사용하고 미완료로 종료했다. [EX-09](../execution/v2/development.ko.md#L70)의 선행 조건과 05 보류 입력을 유지한다.

<a id="implementation"></a>

## 03 Ultra · 전체 통합 구현 요청

> [헌법](../../../rules/constitution/README.md), [결정 이력](../../records/history.ko.md), [개발 모드](../../../rules/development-mode/README.md)와 위 02 문서를 읽고 월드·직렬 일괄 처리·공통 CPU 예산·Execution을 P0~P4 한 번에 구현하라. P0에서 변경 전 직렬 기준을 먼저 보존한다. 각 페이즈의 동등성 시험을 통과하면 바로 다음 구현으로 이어 간다. 공개 API와 번들, Node·브라우저 워커, 실제 마을 실험실과 두 절차적 필드까지 연결하고 외부 소비자로 확인하라. C3 반례를 수정 전후에 실행하고 B·W·R·C·X 인수 사례를 빠짐없이 대조하라. 이미 끝난 항목은 근거를 대조해 재사용하고, 기존 변경을 보존하라. 설계용 인터페이스와 01 실험 코드는 제품에서 가져오지 않는다. 05용 보류 입력은 실행하지 않는다. 전체 인수 결과와 실패·미실행, 변경 파일과 재현 명령을 이 문서에 남겨라.

아래 단계가 코어 피처의 진행 기준이다. [검증 결과](#phase03)에서 단계별 근거와 남아 있는 차이를 확인한다. [이전 월드 제안](../multi-world-runtime/multicore-proposal.ko.md)의 별도 페이즈 번호는 여기의 P2~P4에 통합했다.

| 순서와 선행 조건 | 구현과 통합 지점 | 다음으로 넘어갈 근거 |
| --- | --- | --- |
| P0 · 현재 동작 고정 | [비교 대상](verification.ko.md#oracle)의 빌드·기대 출력과 입력을 보존한다. [월드 검사](02/design.test.mjs)와 [Execution 검사](02/execution.test.mjs)의 반례를 제품 시험으로 옮긴다. C3의 현재 실패와 X0·X1의 원자료, 실행 시각별 직렬 기준과 입력 판을 보존한다. 실험용 코드를 호출하지 않는 비교기와 원자료 판독기를 준비한다. | 보존한 직렬 실행, 산식과 기존 시험이 일치한다. 고의 오류 다섯 가지가 모두 검출된다. 같은 입력의 최초 차이를 재현할 수 있다. |
| P1 · P0 이후 | [방송 계산](contract.ko.md#batch)을 연결 계획과 Simulation에 통합한다. 옵션·캐시·편집 무효화와 선택 진단을 연결한다. 저수준 게임과 월드에서 같은 수치 경로를 사용한다. 등록된 CPU 작업의 검증과 직렬 배치 호스트를 만든다. | B1~B4, X2·X6의 직렬 기준. 적합한 입력이 실제로 일괄 처리되고 부적합한 입력은 일반 경로를 쓴다. 변경 원인, 오류 경로와 확정 범위가 일치한다. |
| P2 · P0 이후, P1 설정 전달 | [CPU 풀과 예약](cpu.ko.md#lease)을 먼저 연결한다. 기존 반환 함수가 새 예약을 해제하는 문제를 고친다. [월드 공개 경계](contract.ko.md#surface), [소유권](resident.ko.md#placement), [전송과 기록](resident.ko.md#protocol)을 구현한다. 직렬·Node·Web의 설치, 생성, 분기, 주소 검사와 종료를 연결한다. | 별도 C3 명령을 통과한다. 두 호스트에서 C1~C4의 예약·포트 시험, W3의 핸들, W6의 저장·분기, R2의 설치·반납을 확인한다. 실행 경로에 의존하는 검사는 P3에서 연결한다. 기존 평가와 새 명령의 버전이 섞이지 않는다. |
| P3 · P1·P2 이후 | [선언 명령과 실패](resident.ko.md#order), [시계와 전달](resident.ko.md#clock), 변경·조회·취소·복구, 기존 서버 방 어댑터를 통합한다. [독립 세션과 두 계산](execution-contract.ko.md#request)의 배치, 티켓·실패·재시도·저장과 공개를 연결한다. | W1~W6, R1~R3, C1~C4, X2~X7. 역순 응답에도 실패 직후와 이후 상태가 일치한다. 단일·복수 소유자, 순환과 강제 종료를 실제 워커로 시험한다. |
| P4 · P3 이후 | [등록 처리기와 실험실](resident.ko.md#driver), 월드 없는 CPU 필드와 외부 패키지의 수치열, 두 호스트의 자동 선택과 진단, 브라우저 배포 진입점과 사용 가이드를 연결한다. 새 공개 API는 타입·스키마·영문 JSDoc·CLI 색인에 함께 반영한다. | W7~W8, X8, C1~C4와 [전체 인수표](verification.ko.md#cases)를 재실행한다. 타입 예시를 설치한 제품으로 바꿔 검사한다. 격리·비격리 화면, 회귀 시험, 닫은 뒤 잔여 자원과 측정용 실행을 확인한다. |

각 페이즈는 시험과 재개 지점이다. 실패한 경우 첫 불일치에서 직렬 기준과 실제 호출을 대조해 수정한다. 전체를 이은 뒤에도 필수 시험이 빠졌다면 03 미완료로 기록한다. 워커 개수를 늘리는 실험이나 행 분할 연구를 이 구현에 끼워 넣지 않는다.

<a id="phase03"></a>

## 2026-12-29 · 03 Ultra 통합 구현과 인수 결과

[실행 가이드](../../guides/architecture/multicore.ko.md) · [변경 파일](03/paths.txt) · [P0 식별자](03/baseline.json) · [직렬 입력과 기대값](03/serial.json) · [봉인 자료의 해시](03/evidence.json) · [측정 경로 확인](03/smoke.json)

기준은 `6518917731b632ec4e29db64cd9634a078f5e3ab`이다. 별도 워크트리에서 제품을 수정하기 전에 원래 코어를 빌드했다. 기존 작업본에서 해당 제안과 01·02 자료를 옮기고, 목록과 결정 이력에는 관련 항목만 반영했다. 기존 동기 호출과 기본값은 유지한다. 일괄 방송은 `optimizations.batchBroadcast`로 켠다. 호스트가 실행 위치를 명시할 수 있다. 자동 선택은 일치하는 측정 근거가 없으면 직렬이다. 배포용 측정 프로필을 추가하지 않았다.

| 단계 | 제품에 연결한 범위 | 확인 결과 |
| --- | --- | --- |
| P0 | 변경 전 코어와 별도 [비교기](../../../tests/multicore/oracle.mjs) | 설계·기존 회귀 284개 통과. 기존 빌드와 통합 빌드에서 각각 21개 관측 지점이 일치했다. 행 누락, 사건 순서, 음수 0, 세대, 효과 중복을 각각 검출했다. |
| P1 | [방송 선택과 계산](../../../packages/engine/src/composition/broadcast.ts), [Execution 배치](../../../packages/engine/src/execution/batch.ts) | 대상 행과 연산의 안전성을 확인한다. 유한하지 않은 중간값은 원상태에서 기존 순서로 한 번 다시 계산한다. 등록과 요청을 먼저 검사한 뒤 세션별로 실행한다. |
| P2 | [공통 풀](../../../packages/engine/src/cpu/internal.ts), [전송](../../../packages/engine/src/cpu/wire.ts), [월드 예약](../../../packages/engine/src/worlds/view.ts) | 1~16자리에서 회수 전 재사용과 중복 반납을 막는다. 요청·응답의 복사와 버퍼 이전을 구분한다. 별도 C3 명령은 P0에서 실패하고 P2 이후 통과했다. |
| P3 | [상주 세션](../../../packages/engine/src/worlds/resident-session.ts), [명령 순서](../../../packages/engine/src/worlds/resident-command.ts), [복구](../../../packages/engine/src/worlds/resident-transport.ts), [서버](../../../packages/engine/src/hosting/world-control.ts), [Execution 워커](../../../packages/engine/src/execution/batch-worker.ts) | 선언 순서, 확정 범위, 취소, 시계, 실패 후 재개와 외부 공개를 검사했다. 서버는 기존 방 워커 안에서 월드를 직렬로 소유한다. |
| P4 | [실험실](../../../examples/multi-world-runtime/lab/resident.ts), [두 필드](../../../packages/rendering/src/features/field/execution.ts), [외부 소비자](../../../tests/multicore/installed.mjs) | Node와 Chrome, 별도 설치한 코어와 선택적 렌더링 패키지에서 확인했다. 타입 오류 예시 10개가 거부됐다. 공개 진입점 13개, JSON 스키마 10개, CLI 상세 조회 9개와 가이드 색인을 검사했다. |

### 인수표와 시험 근거

Node 24.18.0에서 통합 시험 345개, 응답 순서 시험 59개, 기존 동기 실험실 시험 4개가 통과했다. 기존 동기 실험실의 Chrome 화면 검사도 통과했다. Chrome 159.0.8154.113에서 교차 출처 격리 설정을 켜고 끈 두 경우에 각각 97개가 통과했다. 두 경우 모두 실제 화면에서 네 워커의 기동과 종료를 별도로 확인했다. 건수에는 같은 사례의 조건별 반복이 포함된다. [응답 순서 시험](../../../tests/multicore/schedules.mjs)은 같은 차례에 보낸 실행 요청의 회신을 거꾸로 공개하거나 0번 슬롯의 회신을 4 ms 늦춘다. 단일 소유자의 내부 순서와 한 메시지의 조각 순서를 유지한다.

| 사례 | 대조한 결과와 시험 경로 |
| --- | --- |
| B1~B4 | [방송](../../../tests/composition-broadcast.test.ts)과 [월드](../../../tests/composition-broadcast-world.test.ts)에서 32·1,025·8,192행, 관측자·기록·교차 참조 등 제외 사유, 둘째 행 실패와 첫 행 확정, 편집·복원·재사용, 임시 공간 경계를 확인했다. |
| W1~W6 | [공통 입력](../../../tests/multi-world-resident.cases.ts)으로 사전 오류와 부분 실패, 틱과 대기열, 시계 한도, 순환 연결, 씬·리비전, 세대, 시드와 저장을 대조했다. W2에서 C가 먼저 응답해도 B에서 멈추고 A의 결과만 진행됐다. |
| W7~W8 | [마을](../../../tests/multicore/village.test.ts) 86·120틱 분기 뒤 100개를 직렬 대조했다. 86틱 분기의 첫 차이는 100틱 주민 1의 작업 6, 위치 81·82다. 일시 정지 전후 86·90과 87·91틱을 확인했다. [화면](../../../tests/multicore/web.mjs)에서 누락·옛 세대·미래 틱은 재진행 없이 다시 조회했다. [Chrome](../../../tests/multicore/browser.mjs)에서 지도 100개와 두 마을을 교대로 표시하고 화면 종료 뒤 워커가 0개임을 확인했다. |
| R1 | [실제 워커 장애 주입](../../../tests/multi-world-resident-recovery.cases.ts)으로 취소·종료·응답 누락·중복·세대 변경을 검사했다. 결정 후 확인 응답이 사라져도 출력은 한 번이며 이후 100틱이 일치했다. 재생이 어긋난 슬롯을 격리했다. |
| R2 | [한도](../../../tests/multi-world-resident-limits.cases.ts) 13개의 최댓값과 초과, 실제 설치·요청·응답·저장·기록·관리 바이트 경계, 4,096회 분할과 64회 저장 간격, 시간 초과를 확인했다. |
| R3 | [기존 방 워커](../../../tests/world-hosting-worker-world-control.test.ts)에서 주소를 교체한 뒤 오래된 응답의 공개를 막았다. 예측·학습·서버 회귀와 외부 설치 예시가 통과했다. |
| C1~C4 | [크기별 포트](../../../tests/multicore/widths.mjs), [공통 풀](../../../tests/multicore/cpu.test.ts), [바이트 경계](../../../tests/multicore/wire.mjs), [별도 반례](02/reservation.probe.mjs)에서 부분 설치, 회수, 이전 응답, 8·16·32 MiB와 1바이트 초과, 2+2 배치와 양방향 경합, 종료를 검사했다. 폭별 시험은 전용 워커 하나에 독립 MessagePort를 연결한다. 네 워커의 실제 동시 소유는 별도 시험에서 확인했다. |
| X0~X1 | [기준 자료 판독](02/execution.test.mjs)과 01 재집계로 기존 740,000건과 Execution 64,000라운드를 검산했다. 원자료와 두 인수 파일의 해시 16개를 대조했다. |
| X2~X6 | [공통 배치 시험](../../../tests/execution-batch.cases.mjs)과 [경계 시험](../../../tests/execution-boundary.test.mjs)에서 충돌·의존성, 역순 준비와 실제 티켓, 중단·재시도·저장, 독립 세션별 실패와 순서를 확인했다. |
| X7~X8 | 취소·경합·위조 응답·슬롯 손실과 자동 선택 조건을 검사했다. [수치열](../../../tests/fixtures/execution/series.ts)과 [실제 필드](../../../tests/multicore/terrain-consumer.mjs)를 직렬·독립 세션·두 계산 준비로 실행했다. 승인된 배포의 자동 선택은 시험용 설정에서만 확인했다. |

### 발견한 문제와 검증 범위

- C3에서 A가 반납한 뒤 B가 예약하면 A의 옛 반환 함수는 아무 효과가 없어야 한다. 반납 함수를 해당 예약에 묶었다. Node 순서 교란 시험의 초기 번들에서는 예제와 워커가 서로 다른 엔진에 처리기를 등록해 `world.unsupported`가 발생했다. 루트의 TypeScript 설정으로 번들을 통일하고 처리기 등록 모듈이 한 벌인지 빌드 결과에서 검사한다.
- [측정 경로 확인](03/smoke.json)은 워커별 마을 25개씩, 99·100틱의 확정까지 걸린 시간과 장부를 기록했다. 1,573,965바이트 저장본을 직렬로 열어 101틱까지 마을 상태와 선택 기록을 대조했다. 종료 후 사용·회수·미결·관리 바이트가 모두 0이었다. 04 변경안 0개, 측정 0쌍이며 05 보류 입력은 실행하지 않았다. 이 기록으로 성능 채택을 판정하지 않는다.
- 별도 저장소 전체 검사 두 가지는 실패한다. 공개 API 분류표의 불일치는 P0 411건에서 402건으로 줄었고 추가된 항목은 0건이다. 스키마 회귀 5개 중 4개가 통과했다. 표준 스키마 105개 중 `changes.schema.json`만 생성 결과와 다르며 P0와 통합본의 생성 결과가 같다. 이번 변경과 무관한 차이는 그대로 두었다. 코어 색인 빌드의 기존 `@everlight/compose#aggregation` 경고와 예제 빌드의 기존 경로 중복 경고도 남아 있다.

### 재현 명령

저장소 루트에서 Node 24와 Bash 또는 Zsh를 사용한다. Chrome 경로는 필요하면 `CHROMIUM_PATH`로 지정한다. P0 보존 빌드가 이 워크트리에 남아 있으면 `node tests/multicore/oracle.mjs --baseline`으로 빌드 해시까지 다시 확인할 수 있다. 기본 명령은 저장된 기대값을 바꾸지 않는다.

```sh
study=docs/features/multicore-execution
node "$study/01/check.mjs"
node "$study/01/execution/check.mjs"
node --import tsx "$study/02/reservation.probe.mjs"
for project in tsconfig.json tsconfig.core.json "$study/02/tsconfig.json" packages/rendering/tsconfig.json examples/multi-world-runtime/tsconfig.json
do
  node_modules/.bin/tsc -p "$project" --noEmit || exit 1
done
npm run build:core
node tests/multicore/oracle.mjs
node --import tsx tests/multicore/contracts.mjs
node --import tsx --test --test-concurrency=4 docs/features/multicore-execution/02/*.test.mjs \
  tests/composition-{optimization,revision,incremental,buffer,change-set,telemetry,snapshot}.test.ts \
  tests/composition-{parallel,parallel-time}.test.ts tests/composition-trial*.test.ts \
  tests/execution-clock.test.ts tests/multi-world-*.test.ts \
  tests/simulation/pool.test.ts tests/world-hosting-worker*.test.ts \
  packages/rendering/tests/field.test.ts packages/procedural-world/tests/authoring.test.ts \
  tests/composition-broadcast*.test.ts tests/execution-{batch,boundary}.test.mjs tests/multicore/*.test.ts
node --import tsx --test tests/multicore/schedules.node.mjs
node examples/multi-world-runtime/build.mjs
node --import tsx --test tests/multi-world-lab.mts
node tests/multi-world-lab.mjs
node tests/multicore/browser.mjs --schedules
node --import tsx tests/multicore/smoke.mjs
npm_execpath="$(command -v npm)" node scripts/core-package.mjs
node tests/multicore/installed.mjs
node tests/multicore/terrain-consumer.mjs
```

저장소 전체 검사에서 위 두 차이를 확인하는 명령은 `npm run check:public-api`와 `node --import tsx --test tests/composition-schema-set.test.ts`다.

<a id="measure"></a>

## 04 Persistent · 최초 통합본 측정과 개선 요청 이력

> 03에서 보존한 기준, 같은 장치·입력·환경과 [고정한 판정표](verification.ko.md#measure)로 04A의 조건별 5쌍을 실행하라. 대형 입력 p95 비율 0.80 이하, 4쌍 이상 개선, p99 비율 1.05 이하, 작은 입력과 직렬 회귀 5% 이내, Node 100개·4워커 처리량 1.5배 이상, Chrome 라운드 250 ms 이내·호스트 비율 0.70 이하·제출 비율 1.05 이하 및 정확성·자원 한도를 확인하라. Chrome Execution 32×32·4세션·4워커 처리량 1.5배 이상, 64×64·2워커 준비 p95 비율 0.80 이하, 각각 4쌍 이상 개선·p99 비율 1.05 이하·1워커 대비 개선을 모두 충족하면 종료하라. 미달한 항목만 04B에서 원인 하나씩 바꿔 시험하라. 재개분 포함 피처 전체 변경안 최대 3개, 조건별 기준 포함 최대 20쌍이다. 한도에 도달하거나 필수 환경·정확성 검증이 남으면 미완료로 종료하라. 마지막 정상 상태, 미달 사유, 사용한 횟수와 원자료를 남기고 05 보류 입력은 열지 마라.

<a id="phase04"></a>

## 2026-12-29 · 04 Persistent 미완료

[04 결과](04/results.ko.md) · [조건별 사용 횟수와 판정](04/tables/decisions.tsv) · [변경안](04/campaigns.json) · [원자료와 재현](04/reproduce.ko.md)

- 04A에서 Node 68개, Chrome 70개 조건의 690쌍을 측정했다. 미달한 19개에만 04B를 적용했다. 총 790쌍, 382,000시료다. 조건별 최대 15쌍을 사용했고 피처 전체 변경안은 3개 중 3개를 썼다.
- B1의 필드 선언 처리와 B3의 단일 쓰기 확정을 유지했다. B2의 응답 크기 재사용은 목표 미달로 되돌렸다. 마지막 정상 빌드는 B3이다. A와 B3 모두 15개 입력의 매 틱을 P0와 대조했다.
- 각 조건에서 마지막으로 측정한 유지본을 기준으로 83개 통과, 5개 미달, 4개 미확인, 46개 보고 전용이다. Node의 나눗셈 제외·마을 10개 동기 실행·미지원 풀 대체·마을 100개 프로필 처리량·Execution 자동 대체가 미달했다. Chrome의 짧은 4개 입력은 단일 틱을 구분하지 못했다.
- [중단 조건](verification.ko.md#measure)에 따라 추가 변경과 05 진입을 보류했다. 배포용 자동 선택은 승인하지 않았다. 다음 가설과 확인에 필요한 환경은 [04 결과의 재개 조건](04/results.ko.md#검증과-재개-조건)에 남겼다.

## 2026-12-29 · 02 Max 보완 분석

[미달 원인 분석](followup.ko.md)에서 04의 미달 5개와 미확인 4개를 다시 확인했다. 선택이 끝난 뒤의 지연과 초기 설치 비용을 분리하고, 마을 100개의 처리·응답 시간을 네 워커가 겹친 구간까지 고려해 계산했다. [후속 실험안](experiments.ko.md#followup)의 첫 단계는 Node의 같은 직렬 경로 두 개를 비교하는 것이다. 새 측정과 제품 변경은 없으며 조건별 누적 횟수, B3와 04 미완료 상태를 유지한다.

<a id="followup04"></a>

## 2026-12-29 · 04 Persistent 후속 실험 P0~P3

[후속 실험 결과](04/followup/results.ko.md) · [조건별 사용 횟수](04/followup/tables/ledger.tsv) · [원자료와 검산](04/followup/reproduce.ko.md)

P0에서 Node의 같은 직렬 경로끼리 비교한 20쌍·8,000시료를 추가했다. Execution 3쌍, 명시적 직렬 마을 3쌍, 동기 마을 0쌍, 나눗셈 2쌍이 5% 범위에 들었다. 조건별 4쌍이 필요하다. Chrome의 최소 양의 시각 차이는 5 µs로 점검선 0.25 µs를 넘었다. P1과 P2의 선행 검사에서 추가 비교를 보류했다.

P3에서 새 제품 변경 후보를 선정하지 않았다. 기존 04와 합쳐 Node 미달 다섯 조건은 각각 15쌍, Chrome 미확인 네 조건은 각각 5쌍을 썼다. 제품 변경안은 3개를 모두 사용했다. B3와 04 미완료 상태를 유지한다. 재개하려면 먼저 02에서 실행 중 경합을 관찰할 방법과 조건별 실험 한도를 정한다.

<a id="measurement-v2"></a>

## 2026-12-30 · 02 Max 재측정 설계와 04 Persistent 요청 이력

[환경과 비교 대상](measurement.ko.md#environment) · [순서별 통계](measurement.ko.md#decision) · [조건별 지출](measurement.ko.md#limits) · [02 검산과 04 인수 시험](measurement.ko.md#proof)

기존 5쌍의 틱을 합치면 Node 네 미달 중 세 개가 가려진다. [원자료 반례](02/measurement/replay.tsv)를 재현하고, 표본 수·조건별 누적 횟수와 중단 조건을 독립 검산했다. 02에서 새 측정과 제품 변경은 없었다. 04의 제품 판정은 그대로다.

> **04 Persistent 재측정 요청 이력 · 종료** · 별도 멀티코어 워크트리의 B3에서 [설계 규격](02/measurement/plan.json)대로 새 수집·검산 경로를 준비하고 [인수 반례](measurement.ko.md#proof)부터 시험하라. 기존 보관본과 05 입력은 사용 범위를 분리하고, 새 기록은 별도 폴더에 둬라. 시작 환경, 실행 중 경합, 시계와 정확성·자원을 확인하라. 먼저 Node 네 조건의 동일 경로 대조를 최대 40쌍 실행하라. AB와 BA 각각 4/5 이상인 조건만 다음으로 넘겨라. 마을 100개는 작은 마을 두 조건과 자체 A/A·B/B가 모두 안정적이어야 한다. 현재 시계로 Chrome 제품 비교를 열지 마라. 다른 조건은 독립적으로 진행하라.
>
> 통과한 환경마다 23블록에서 두 순서의 넓힌 중앙값 구간을 구하라. 두 순서 모두 지연 상한 1.05 이하 또는 처리량 하한 1.5배 이상이어야 한다. 두 결론이 모두 불가능해지면 미확인으로 멈추고 유리한 조기 판정을 하지 마라. 이전 810쌍에 [조건별 한도](02/measurement/limits.tsv)를 이어서 적용하라. Node 추가 최대 300쌍·180분, 지원 시계가 검증된 Chrome 추가 최대 224쌍·90분이다. 호스트별 마지막 10분은 검산에 남겨라. 중단·진단·재개도 합산하고 지출을 이전하지 마라. 제품 변경은 0개다. 아홉 조건과 기존 필수 근거가 모두 통과하고 독립 계산이 일치하면 완료하라. 오류나 한도 도달로 의존 작업을 멈추거나 미달·미실행·미확인이 남으면 04 미완료로 종료하라. 마지막 정상 상태, 원자료와 잔액, 재개 조건을 기록하고 배포 승인과 05는 보류하라.

<a id="retest-result"></a>

## 2026-12-30 · 04 Persistent 재측정 P0~P3

[결과](04/retest/results.ko.md) · [검산 명령](04/retest/reproduce.ko.md) · [등록한 순서](04/retest/registration.json) · [원자료](04/retest/data/host.json.gz) · [조건별 원장](04/retest/tables/ledger.tsv)

- P0에서 B3와 계측용 번들을 확인했다. Node 호스트의 양의 시각 차이 p95가 417 ns로 250 ns 상한을 넘었다. 동일 경로 대조와 부하 관찰 전 단계에서 중단했다. Chrome은 기존 격리 시계 기록을 재검산했다.
- P1에서 마을 100개, P2에서 나머지 지연 조건의 선행 요건을 확인했다. 실행 가능 조건은 없었다. 추가 0쌍, 누적 810쌍이며 기존 제품 변경 3개를 유지한다.
- P3에서는 등록한 순서, 원자료와 횟수, 중단 판정을 두 언어로 대조했다. Node 58개와 Python 8개 시험이 통과했다. 새 성능 시료가 없어 순서별 통계 판정과 제품 변경안 선정은 보류한다.
- **재개 조건** · 이번 등록을 재시작하지 않는다. 시계 확인 절차와 별도 한도를 먼저 정해야 한다. 최초 구간과 예열 이후의 관찰, 시각 저장과 변환 시점의 차이를 독립적으로 비교하는 방안을 [결과서](04/retest/results.ko.md)에 남겼다.

<a id="observed"></a>

## 2026-12-30 · 04 Persistent 후속 관측 P0~P3

[측정 결과](04/observed/results.ko.md) · [실험 설계](experiments.ko.md#observed) · [등록한 순서](04/observed/run.json) · [관측 방법과 검산](04/observed/reproduce.ko.md)

앞의 중단 기록과 별도로 사용자가 나머지 조건도 측정하도록 결정했다. 시계 해상도와 측정 중 부하, 동일 경로의 흔들림, 목표 대비 차이는 해석을 위해 기록한다. 비교 도중 속도 때문에 쌍을 버리거나 다시 실행하지 않는다. 정확성, 실제 실행 경로와 자원 반납은 유지한다. 제품 변경은 추가하지 않는다.

- P0에서 여덟 조건을 각각 10쌍씩 같은 경로로 대조했다. Chrome은 시각 간격이 5 µs인 상태로 단일 틱과 [100틱 구간](04/observed/tables/web-windows.tsv)을 모두 남겼다.
- P1에서 마을 100개의 직렬과 상주 4워커를 같은 경로끼리 각각 10쌍 대조하고 두 경로를 46쌍 비교했다. 처리량은 중앙값 1.459배였다. 4워커가 매번 100라운드를 먼저 마쳤고, 46쌍 중 45쌍에서 워커 쪽의 가장 긴 라운드는 두 저장 시점 중 하나였다.
- P2에서 짧은 호출 여덟 조건을 368쌍 비교했다. [Node](04/observed/tables/node-summary.tsv) 동기 마을 10개는 p50이 1.456 ms에서 1.498 ms로 바뀌었다. [Chrome](04/observed/tables/web-summary.tsv) 32행 일괄 처리의 100틱 기준 처리량은 덧셈 1개·8개·32개에서 각각 1.32배·1.80배·2.90배였다.
- P3에서 Node 다섯 조건을 각각 2쌍씩 별도 추적했다. 원자료, 결과와 경로, 수량과 양쪽 순서의 분포를 JavaScript와 Python으로 재계산했다. 새 524쌍 중 누락은 없었다. 05 독립 검증과 배포용 자동 선택은 보류한다.

<a id="checkpoint"></a>

## 04 Persistent · 체크포인트 처리 개선과 전후 비교

2026-12-30에 별도 요청을 받았다. 직전 관측에서 가장 긴 라운드가 46쌍 중 45쌍에서 주기 저장과 겹쳤다. 기존 변경안 3개와 1,334쌍을 보존한다. 이번에는 B3와 변경본 모두 프로필이 일치하는 상주 워커 4개를 사용한다.

- **04A**. 같은 B3를 양쪽에서 4쌍 실행해 계측과 변동을 확인한다. 마을 100개, 86틱 분기, 예열 20회, 측정 100회로 고정한다. 64개 확정 간격과 저널 한도, 21·85번째의 모든 슬롯 저장, 공개 저장과 복구 계약을 유지한다.
- **04B**. 호스트에서 반복하는 직렬화와 복사를 줄인다. 후보마다 Node 2쌍까지 탐색한다. 최종 비교는 Node 46쌍과 Chrome 8쌍을 앞뒤 순서가 반반이 되도록 실행한다. 100회 합계와 p50·p95·p99, 주기 저장 라운드와 나머지 구간, 패킷, 별도 공개 저장 및 재개 비용을 구분한다.
- **완료**. 같은 입력에서 주기 저장 라운드가 단축되는지 관측하고 전체 비용 변화도 보고한다. 명령·틱·출력·최종 상태, 저장본 호환성, 손실 뒤 재생과 용량·회수를 검사한다. 고정 배속이나 시계, 부하에 따라 쌍을 버리거나 실행을 막지 않는다.
- **중단**. 새 변경안 최대 3개, 추가 최대 64쌍으로 누적 상한은 변경안 6개와 1,398쌍이다. 검증을 마친 개선이 없으면 한도에서 미완료로 기록한다. 05 독립 입력과 배포 설정은 그대로 둔다.

**결과.** [전후 측정](04/checkpoint/results.ko.md)과 [빌드 복원·검산](04/checkpoint/reproduce.ko.md)을 마쳤다. 두 변경안과 62쌍을 사용했다. 본 비교의 100회 합계가 Node에서 46쌍 중 44쌍, Chrome에서 8쌍 모두 줄었다. 공개 저장본은 바이트 단위로 일치했고 장애 복구와 예약 회수를 확인했다. 이 요청의 완료 조건을 충족해 반복을 마쳤다.

<a id="verify"></a>

## 05 Ultra · 독립 검증 요청

[05 자료 분리 기록](measurement.ko.md#proof)을 먼저 확인한다. 원래 인수 입력의 재현과 미열람 입력 검증을 별도로 기록한다.

> 변경안과 설정을 고정한 뒤 새 프로세스와 새 브라우저에서 03 인수 시험, 기존 회귀, 04의 채택 근거와 [05 전용 입력](verification.ko.md#holdout)을 독립적으로 재현하라. 분배 순서 교란과 취소·복구, 원래 동기 경로, 자동 선택과 종료 뒤 자원을 확인하라. 두 기준 파일의 식별자와 원자료로 계산을 대조하고 통과한 범위만 보고하라. 제품 프로필은 04와 05에서 모두 통과한 조건만 허용하고 Execution의 준비 분할은 명시적으로만 사용하라. 하나라도 다르면 최초 불일치와 재개 지점을 남겨라. 해당 결과로 구현을 조정한 뒤에는 같은 입력을 독립 검증으로 다시 세지 마라.

<a id="record"></a>

## 2026-12-29 · 02 Max 보완 검증

- [공통 장부](cpu.ko.md)와 [Execution 배치](execution-contract.ko.md)를 하나의 구현 순서로 연결했다. 기존 월드 인수 파일은 그대로 보존하고 [추가 파일](02/execution-acceptance.json)로 비용 기준과 05 전용 입력을 고정했다.
- Node 24.18.0에서 아래 설계 검사 16개와 기존 회귀 268개가 통과했다. 실패·취소·건너뜀은 0개다. 소비자 타입 검사에서 월드 4개와 Execution 6개의 잘못된 호출도 거절했다. 기존 비교 740,000건과 추가 64,000라운드를 재집계했다. 실제 성능 측정을 새로 실행한 횟수는 0회다.
- **02 시점에 별도 C3 검사는 실패했다.** A가 반납하고 B가 빌린 뒤 A의 옛 반환 함수를 다시 호출하면 세 번째 예약이 성공한다. P2에서 이 결함을 고치고 동일 명령의 성공을 확인한다. 설계 모델의 통과와 제품 코드의 실패를 구분한다.
- 제품 API·새 워커·실제 예약 통합은 03, 제품 성능은 04, 독립 재현과 보류 입력은 05에서 검증한다. 04의 개선안과 측정 쌍은 각각 0개다.

저장소 루트에서 Node 24로 실행한다. 아래 명령은 마지막 줄의 별도 검사까지 포함한다.

```sh
study=docs/features/multicore-execution
node "$study/01/check.mjs"
node "$study/01/execution/check.mjs"
node_modules/.bin/tsc -p "$study/02/tsconfig.json" --noEmit
shasum -a 256 "$study/02/"*acceptance.json
node --import tsx --test --test-concurrency=4 "$study"/02/*.test.mjs \
  tests/composition-{optimization,revision,incremental,buffer,change-set,telemetry,snapshot}.test.ts \
  tests/composition-{parallel,parallel-time}.test.ts tests/composition-trial*.test.ts \
  tests/execution-clock.test.ts tests/multi-world-*.test.ts \
  tests/simulation/pool.test.ts tests/world-hosting-worker*.test.ts \
  packages/rendering/tests/field.test.ts packages/procedural-world/tests/authoring.test.ts
node --import tsx "$study/02/reservation.probe.mjs"
```

## 2026-12-29 · Execution 추가 실험

- [첫 측정](01/execution/measurements/execution.tsv)과 [역순 재측정](01/execution/measurements/repeat/execution.tsv)에서 예열을 제외한 64,000라운드를 검산했다. [분석](execution.ko.md)에서 두 번 모두 기준을 통과한 Chrome 32×32 독립 세션과 64×64 한 시각 계산을 구분했다. 두 환경의 E8 실패·취소 검사는 통과했다. 제품 실행기와 공개 API는 변경하지 않았다.
- [재현 명령](01/README.md#execution)으로 임시 빌드와 실제 Node·Chrome 워커를 사용했다. 기존 E0~E4 원자료 740,000건도 다시 검산했다. 비교기 확인용으로 임시 사본에서 중복 완료 수락, 미완료 요청, 누락 시료, 확정값 변경, 잘못된 배정, 쌍 순서 역전, 비율 변경, 비교군 양쪽의 동일한 값 변경을 각각 주입해 모두 검출했다.
- 아래 02 설계 검사와 기존 회귀 시험에 렌더링 필드와 절차적 제작 시험을 더해 총 276개가 통과했다. 실패·취소·건너뜀은 0개다. 02 소비자와 렌더링 패키지 타입 검사도 통과했다. 이후 02에서 호스트 예산과 월드 풀 예약을 연결하고 자동 선택과 명시적 배치의 인수 조건을 분리했다.

```sh
study=docs/features/multicore-execution
node "$study/01/execution/check.mjs"
node_modules/.bin/tsc -p packages/rendering/tsconfig.json --noEmit
node --import tsx --test packages/rendering/tests/field.test.ts packages/procedural-world/tests/authoring.test.ts
```

## 2026-12-29 · 02 Max 진행 기록

- **01 자료.** [기존 원자료](01/README.md) 10개에서 시료 740,000건, 쌍 비교 조건 128개를 다시 집계했다. 행 분할의 단일 통과점과 인접 크기 미달, 환경별 월드 처리량 차이, 화면과 혼합 배치 판정을 별도 검사했다. 01 성능 측정을 새로 한 횟수는 0회다.
- **02 근거.** Node.js 24.18.0, TypeScript 7.0.2, 작업본 기준 `6518917731b632ec4e29db64cd9634a078f5e3ab`. [설계 검사](02/design.test.mjs) 8개, 아래 기존 회귀 시험 243개가 통과했다. 실패·취소·건너뜀은 0개다. [소비자 타입 검사](02/surface.mts)는 현재 엔진의 호출과 제안한 두 인터페이스를 함께 검사한다. 동기 호스트 추출, 잘못된 모드·요청, 완료 전 조회를 거부하는 네 음성 시험을 포함한다.
- **아직 검증할 것.** 제품용 컴파일러 최적화와 상주 세션, 새 서버 어댑터, 새 브라우저 워커, 04의 제품 성능과 05 보류 입력은 실행하지 않았다. 04 사용량은 변경안 0개, 측정 0쌍이다.

저장소 루트에서 다음 명령으로 02 근거를 확인한다. 기존 CLI는 발행된 색인을 읽고 여기의 시험은 현재 소스와 보관한 자료를 읽는다.

```sh
study=docs/features/multicore-execution
node "$study/01/check.mjs"
node --import tsx --test "$study/02/design.test.mjs"
node_modules/.bin/tsc -p "$study/02/tsconfig.json"
shasum -a 256 "$study/02/acceptance.json"
```

기존 시험은 Node 24에서 다음과 같이 실행했다.

```sh
node --import tsx --test --test-concurrency=4 \
  tests/composition-{optimization,revision,incremental,buffer,change-set,telemetry,snapshot}.test.ts \
  tests/composition-{parallel,parallel-time}.test.ts tests/composition-trial*.test.ts \
  tests/execution-clock.test.ts tests/multi-world-*.test.ts \
  tests/simulation/pool.test.ts tests/world-hosting-worker*.test.ts
```
