# 01 Ultra · 시퀀서에서 읽은 값과 게임이 확정한 행동

[통합 개발 계획](development.ko.md#phases) · [시퀀서 제안](sequencer.ko.md) · [기존 S1·S2와 D1](verification.ko.md) · [실행한 검산](analysis-time.probe.mjs)

**108초 다음 화면에 어느 게임 틱을 쓸지 결정하는 주체는 호스트다.** 현재 실행기는 요청에 넣은 생산자 시각과 판을 지킨다. 이 상한을 한 틱 늦춰 보내자 화면보다 8,333 µs 뒤의 관측을 선택했다. 시퀀서가 값을 읽는 권한, 사건을 구별하는 방법, 게임 명령을 확정하는 권한도 각각 검증해야 한다.

## 실행 범위

2026-12-27 · Node.js 24.18.0 · 조사 시작 기준 `main` `9a284e23`, 검산 시점 `eea306b2`. 이 사이에 사용한 엔진·모션 소스, 가게 시험 선언과 루트 패키지·경로 설정의 차이는 없었다. 실제 Passage에는 작업 중인 변경이 있어 여기서는 108초 경계와 제안한 출력률을 가져왔다. 60 Hz 관측은 알려진 답을 가진 합성 입력이다. Passage의 브라우저가 60 Hz로 진행한다는 가정은 하지 않았다.

저장소 루트에서 다음 순서로 확인했다. 마지막 명령의 5개 검산과 기존 13개 회귀 시험이 모두 통과했다. 예상한 거절과 잘못된 입력으로 생기는 차이도 통과 조건에 들어간다.

```sh
node --import tsx packages/cli/src/main.ts find guide '시계' --limit 3
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts describe api 'compileExecution,time.scale,clip.event'
node --import tsx packages/cli/src/main.ts describe api 'openMotion,time.resample,frequency'
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/execution#compileExecution' --limit 2
node --import tsx --test --test-reporter=spec \
  docs/features/cinematic-engine/analysis-time.probe.mjs tests/chrono.test.ts \
  tests/motion-runtime.test.ts tests/world-hosting-command-target.test.ts
```

프로젝트의 CLI 색인에서 `compileExecution`의 예제 검색 결과는 0건이었고 함수 상세에는 [실행 시계 시험](../../../tests/execution-clock.test.ts)이 있었다. [루트 내보내기](../../../package.json)의 `everlight-engine/time`, `everlight-engine/execution`, `everlight-engine/composition`, `everlight-engine/curves`는 일반 Node에서 현재 `dist/core`로 해석됐다. [Motion](../../../packages/motion/package.json)과 [Motion Runtime](../../../packages/motion-runtime/package.json)은 각각 별도 패키지다. 일반 Node에서 루트의 `@everlight/motion` 직접 가져오기는 `ERR_MODULE_NOT_FOUND`였다. 위 검산은 [경로 설정](../../../tsconfig.json)과 `tsx`로 공개 이름을 소스에 연결한다. 설치한 외부 소비자의 배포 패키지 검증은 P5-D에 남는다.

## T1·T2 · 108초의 시각과 분수 프레임률

[P2-D](development.ko.md#p2)의 대조 입력은 60 Hz 틱 `k`마다 `k − 6480`을 내놓는 스칼라다. [time.resample](../../../packages/engine/src/chrono/sampling.ts)은 양쪽 시계의 정수 눈금을 비교한 뒤 보간한다.

| 화면 | 대응하는 시간과 입력 | 관측 결과 |
| --- | --- | --- |
| 24 fps 2592번 | 정확히 108초, 게임 6480틱, 48 kHz 5,184,000번 경계 | 값 0. 다음 틱이 필요 없다. |
| 24 fps 2593번 | 108 + 1/24초, 게임 6482.5틱, 오디오 5,186,000번 경계 | 6482까지만 주면 `hold`는 값 2와 나이 1/120초다. 최대 나이 8 ms는 `time.stale`, `linear`는 `time.bracket`으로 거절했다. |
| 같은 프레임의 기록 재생 | 6482·6483 모두 제공 | 연속값은 2.5다. 이 계산은 미래의 사건을 발행하지 않는다. |
| 24000/1001 fps 2592번 | 108.108초, 게임 6486.48틱 | `hz: 24000/1001`은 `time.clock`으로 거절했다. `hz: 24000`에서 `at: 2592 × 1001`로 읽으면 값은 6.48이다. |

[S1](verification.ko.md)의 산술을 실제 실행 시계로 대조했다. [주기 선언](../../../packages/engine/src/composition/dsl.ts)에서 한 프레임을 `frequency(1, seconds(1001 / 24000))`로 쓰면 정수 µs에 맞지 않아 [연결 단계](../../../packages/engine/src/execution/link.ts)에서 `schedule.window`로 거절한다. `frequency(24000, seconds(1001))`은 통과한다. 첫 세 실행은 41,708·83,417·125,125 µs였다. [누적 나머지를 보존하는 격자](../../../packages/engine/src/chrono/frequency.ts)로 실행된 24,000개 도착점을 프레임당 2,002 오디오 샘플과 대조했을 때 오차는 모두 0.5 µs 이하였다. 시각 0의 최초 화면은 이 주기 실행 열에 없다. 30000/1001 fps의 첫 다섯 구간은 각각 1,602·1,601·1,602·1,601·1,602샘플이었다.

## T3 · 실행기의 시계 연결과 재시도

[P0-B·C와 P1-A](development.ko.md#p0)에 해당한다. `compileExecution → open → advance → prepare → commit`을 실행해 선택한 입력과 시도 번호를 기록했다. 여기서 `cuts`는 생산자가 공개한 관측의 시각·판 상한이다. 렌더러의 카메라 컷 신호와 독립이다.

- **연결 거절.** 외부 게임 값을 다른 시계에서 `hold`로 읽을 때 변환 이름이 없으면 `execution.clock`이다. 사건을 `windowOf`로 요청형 작업에 연결하면 `execution.cadence`다. 소비자를 24 Hz 주기 작업으로 바꿔도 다른 시계의 사건은 `execution.clock`이다. [연결 검사](../../../packages/engine/src/execution/link.ts)는 시계 간에 명시적 변환을 가진 외부 값의 `hold`를 허용한다.
- **상한이 만드는 차이.** 화면 요청은 108,041,667 µs로 고정했다. 6482틱의 생산자 상한에 6483틱을 보내면 `execution.clock`이 된다. 독립 세션에서 상한과 판을 6483으로 맞추면 108,050,000 µs의 입력이 선택된다. [입력 검증과 선택](../../../packages/engine/src/execution/lane.ts)은 호스트가 제공한 두 시계의 대응을 신뢰한다. 같은 원점의 실시간 연결에서는 호스트가 목표 시각 이하의 마지막 확정 틱을 계산해야 한다.
- **재시도.** 첫 준비를 일시 실패시켰다. 같은 요청 번호로 판을 바꾸면 `execution.request`다. 동일한 원본으로 재시도하자 시도 1·2에서 모두 6482를 읽고 한 번 확정했다. 같은 요청을 한 번 더 보내도 새 결과는 0건이다. 새 번호로 108초까지 되감는 요청도 `execution.request`다. 편집 커서의 역방향 이동에는 별도 조회나 복원 경로가 필요하다.

## T4·T5 · 마커, 발송 대기열, 게임 명령

**P2-C.** 2초짜리 선형 클립을 24 fps의 0번과 12번에 배치했다. 검산 코드가 부모 시각을 로컬 초로 변환했다. 18번에서 [clip.sample](../../../packages/motion/src/index.ts)은 0.375·0.125를 반환했다. `grip`은 부모 12번과 24번을 통과할 때 발생했다. 한 번에 조회한 결과와 중간에서 나눈 결과가 같았다. 하지만 `clip.event`의 반환값은 두 배치와 역방향 도착 모두 동일한 `{ id: "grip", at: 0.5, payload: { action: "grip" } }`이다.

60 Hz [openMotion](../../../packages/motion-runtime/src/index.ts)에서 첫 발생을 확인 처리하지 않고 계속 진행했다. 30틱의 첫 `grip`이 대기 중일 때 60틱에서 두 번째 `grip`을 넣으면 `motion.event`로 거절한다. 남은 상태는 **59틱과 대기 1건**이다. 대조군에서 호출자가 `0.grip`과 `12.grip`으로 구분하면 60틱까지 확정하고 2건이 남는다. 시작 프레임은 이 검산에서만 식별자로 썼다. 편집으로 구간이 이동하는 일반 해법에는 안정된 배치 ID가 필요하다.

**P0-C·P4-D.** [기존 가게 호스트](../../../tests/world-hosting/fixture.mjs)와 [구매 규칙](../../../tests/network-counter.ts)을 60 Hz, 시드 71, 명령 이력 2건으로 열었다. 모션과 명령 사이를 검산 코드가 명시적으로 연결했다. 게임에서 자동으로 마커를 구매로 해석하는 기능은 없다.

| 조작 | 실제 결과 |
| --- | --- |
| 모션 준비를 한 번 실패시키고 같은 요청을 두 번 더 전송 | 최초 실패 직후 0틱·대기 0건. 총 준비 2회 뒤 대기 1건. |
| 모션에서 `acknowledge` 호출 | 대기 0건, 가게의 접수 번호 0. 게임 승인 증거가 생기지 않는다. |
| 구매 수량 2를 명령 번호 1로 두 번 전송 | 응답 둘 다 `accepted`, 실제 대기 입력 1건. 재고·현금·물품은 8·20·0이다. |
| 게임 한 단계 뒤 재접속해 원래 요청을 두 번 조회 | 연결 세대 번호 `epoch` 1→2, 원래 요청의 `final/applied`, 6·12·2, `supplied` 한 번이다. |
| 같은 수량을 새 명령 번호 2로 접수하고 한 단계 진행 | 4·4·4, 누적 출력 두 번이다. 새 번호는 두 번째 구매로 처리됐다. |

[호스트의 명령 계약](../../../packages/engine/src/hosting/commands.ts)과 [처리 이력](../../../packages/engine/src/hosting/ledger.ts)은 원래 요청을 조회한다. 복구할 때 번호를 새로 발급하면 이미 확정한 게임 행동이 중복될 수 있다. 이번 시험은 프로세스 내 실제 호스팅과 재접속이다. 네트워크 전송 장애·영속 저장소 복구·Passage 입력 연결은 시험하지 않았다.

## 02에서 결정할 것

1. **시각 원본과 변환.** 프레임 번호와 분수율을 유지한 채 소비 시점에서 변환할지, 공통 정수 눈금으로 먼저 변환할지 결정한다. T2의 첫 화면·반올림·긴 재생과 음수 예열을 비교한다.
2. **관측과 탐색.** 라이브에는 확정 틱 상한과 허용 나이를 누가 매기는지, 기록에는 어떤 채널에 양쪽 보간을 허용하는지 정한다. 사건은 원래 시계에서 창으로 읽어 전달하는 방식과 승인된 기록을 별도 조회하는 방식을 비교한다. T3의 넓은 상한과 되감기 거절을 모두 설명해야 한다.
3. **발생과 승인.** 배치·회차·방향이 다른 후보를 식별할 키와 게임에서 한 번만 적용할 업무 키를 분리한다. 원래 명령을 복구할 수 있는 시점과 대기열에서 제거할 시점을 정한다. T4의 두 정상 발생을 살리고 T5의 재발급에 따른 중복을 막아야 한다.
