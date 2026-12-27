# H2-05 Ultra · 입력 마감과 외부 결과 교차 검증

[진행 기록](progress.ko.md#h2-05-ultra) · [완료 시험](development.ko.md#h2) · [시간 계약](h2-contract.ko.md) · [Execution 계약](h2-execution-contract.ko.md) · [반복 측정](h2-measurements.ko.md)

**H2-A~E는 현재 워크트리의 메모리 실행에서 통과했다.** 두 방에 시간을 한 번 지급하면 각각 12스텝이다. 별도 Execution 방은 100 ms 동안 작업 19개를 실행해 12개 시각을 확정하고 점수 12건을 발행했다. 응답을 잃고 다시 조회해도 실제 구독자에게 추가로 전달된 점수는 0건이다.

[H3에서 확인할 저장 경계](#storage)와 [H6에서 재사용할 수동 경기](#manual)에는 서로 다른 자료가 필요하다. H3는 미처리 원문까지 보존해야 한다. H6의 기준 기록은 실행마다 다시 발급되는 주소를 빼고 행동과 공개 관측을 대조한다.

<a id="checks"></a>

## 마감과 판정을 어떻게 계산했는가

시드 71에서 출발했다. 주파수 `f`, 기준점 `t₀`, 1부터 시작하는 회차 `n`에 대해 `D(n) = t₀ + floor((2 × n × 1,000,000 + f) / (2 × f))`로 정수 µs를 구했다. 120 Hz의 상대 마감은 8,333, 16,667, 25,000, 33,333, 41,667, 50,000, 58,333, 66,667, 75,000, 83,333, 91,667, 100,000이다. 8,333을 열두 번 더하면 99,996이 되어 마지막 마감이 4 µs 앞선다.

독립 시험은 스케줄러의 마감 함수와 H2-04의 기대값 계산 코드를 가져오지 않는다. 상점과 결투는 n번의 입력 구간 `[D(n−1), D(n))`, 소비 시각 `D(n−1)`과 공개 시각 `D(n)`을 따로 검사한다. Execution은 각 주기에서 계산한 시각을 합친 뒤 같은 시각을 한 번씩 센다.

| ID | 직접 대조와 실제 외부 결과 | 판정 |
| --- | --- | --- |
| H2-A | [두 상점](../../../tests/world-hosting-shop-acceptance.test.ts)의 원점은 7,000,000 µs다. 100 ms 후 두 방 각각 12스텝이고 중복 지급 대조군은 24스텝이다. 방 등록 순서를 바꾸고 공개본을 한 번 건너뛰어도 상태와 사건 순서가 같다. | 통과 |
| H2-B | [단독 발사](../../../tests/world-hosting-combat-acceptance.test.ts)의 원점은 9,999,937 µs다. 첫 발 뒤 에너지 4·목표 체력 4다. 249,999 µs 수신은 30번 시작 241,667 µs에서 `ability.cooldown`으로 거절돼 비용과 피해가 0이다. 250,000 µs 수신은 31번에 허용돼 258,333 µs에 에너지 1·체력 0·다음 준비 500,000 µs다. 직접 실행과 v1도 같은 소비 시각에서 같은 결과다. | 통과 |
| H2-C | [동시 공격](../../../tests/world-hosting-joint.test.ts)은 두 수신 순서 모두 상호 명중한다. 체력 4씩이면 둘 다 0이고 방패가 있는 Bo만 4가 남는다. [직렬 대조](../../../tests/world-hosting/h2-attacks.ts)는 선공만 생존한다. 공동 행동 누락·권한 오류 때 접수와 진행은 모두 0이다. | 통과 |
| H2-D | [실제 구독 결과](../../../tests/world-hosting-execution-acceptance.test.ts)를 직접 실행, 일괄, 1+11회 재개에서 비교했다. 120·60·10 Hz 작업은 12·6·1회다. 첫 발행 직후 구독자 오류를 주입해도 경고 1건, 점수 12건이다. 같은 번호에 다른 원문은 `hosting.conflict`다. 원문 재제출·조회·완료 후 재개는 같은 결과를 반환한다. | 현재 워크트리 통과 |
| H2-E | A의 [16,667 µs 실패](../../../tests/world-hosting-execution.test.ts)는 마지막 확정 8,333 µs와 점수 1건을 보존했다. 100,000 µs의 동시 작업 세 위치에서 하나씩 실패시킨 수동·자동 6개 사례는 모두 91,667 µs와 점수 11건까지 보존했다. 첫 실패 경로는 주입한 작업과 같고 B의 발행은 12 → 24건이다. | 현재 워크트리 통과 |

**발사가 늦게 도착한 경우**에는 시간 지급과 실제 진행을 갈랐다. 250,000 µs를 지급하고 29번까지만 실행하면 시계는 241,667 µs다. 30번 구간에서 받아 둔 Bo의 새 요청을 이때 전달하면 `hosting.lateInput`이다. 이미 접수한 Ada의 2번은 그대로 대기한다. 잔여량을 소진하면 30번에서 준비 사건만 발생하고 31번에서 두 번째 명중이 발생한다. 처음부터 끝까지 명중은 2건이다. 지연된 새 요청·완료 원문 재전달로 추가된 피해는 0이다.

<a id="regressions"></a>

## 처음 달라진 입력과 수정

| 독립 시험의 최소 입력 | 수정 전 관측 | 수정 후 관측 |
| --- | --- | --- |
| [두 참가자의 주문](../../../tests/world-hosting-ingress-order.test.ts)에서 잔액 20, 단가 4, 양쪽이 각각 3개를 요청한다. 먼저 받은 요청의 전달만 늦춘다. | 먼저 전달한 두 번째 참가자에게 3개가 지급됐다. 최종 잔액 8만 보면 차이가 드러나지 않았다. | 100·200 µs 수신과 100·100 µs 동률 모두 먼저 받은 참가자에게 지급한다. 반대 자리부터 받아도 동일하다. 공급 1건과 자리별 판정이 수동 재생과 일치한다. |
| [수동 결정 1](../../../tests/world-hosting-replay-boundary.test.ts)을 끝낸 뒤 2번 결정에 두 행 모두 무행동을 명시하고 예산 0으로 접수한다. | 아직 진행해야 할 12스텝이 있지만 직전 완료 기록과 같았다. 새 방은 완료 기록으로 재생했다. | `pendingDecision`에 2번 원문을 보관한다. 예산 0과 1에서 모두 `hosting.unsupported`로 재생을 막고, 11스텝을 더 마친 24스텝 기록은 재생한다. |
| 첫 스텝의 같은 발사 원문을 접수 순번만 2로 바꿔 한 번 더 기록한다. | 기존 응답을 재사용하면서 접수 2건인 기록도 통과했다. | 참여자별 연속 번호를 사전 검사해 `hosting.divergence`와 `steps[0].admissions`를 반환한다. 진행 0회다. |
| 같은 무행동 결정 1,000개를 마친 뒤 총 12,000스텝을 재생한다. | 기록 전체가 선언 하나의 크기 한도를 써서 `steps[10868].values`에서 `declaration.limit`이었다. | 기존 [표 행별 검사](../../../packages/engine/src/declarations.ts)를 적용했다. 100초까지 재생된다. 한 스텝의 값 250,001개는 여전히 첫 행에서 거절한다. |

[서버 수신 순서](../../../packages/engine/src/hosting/play.ts)와 실제 접수 순번 `order`를 구분한다. 수신 순서가 다를 때만 호스트 기록에 `receivedOrder`를 남긴다. 전달이 늦거나 거절된 수신이 있으면 이 번호는 연속이지 않을 수 있다. 같은 참여자의 2번이 1번보다 먼저 수신된 경우에는 1번이 준비될 때까지 2번의 실행 순서를 늦춘다. 동률에서는 원래 접수 순서가 유지된다. [동시 판정](../../../packages/engine/src/hosting/batch.ts)은 기존 자리 순서를 사용한다. 플레이어가 순서나 시각을 지정하는 입력은 추가하지 않았다.

[기록 검증](../../../packages/engine/src/hosting/manual.ts)은 단계 번호·소비 시각·공개 시각·결정 경계 중 처음 달라진 필드를 구분한다. 결과를 다시 계산하는 재생은 검증용 새 방에서 실행한다. 재생 도중 결과 비교 전에 `onOutput`이 호출될 수 있으므로 실지급 구독자를 연결하지 않는다.

<a id="storage"></a>

## H3에 넘기는 저장 경계

H2의 접수·확정과 공개본은 메모리에만 있다. 아래 값은 H3에서 저장 전후를 대조할 기준이다. 중단 후 복구를 보증하는 저장본은 아직 없다.

| 꺼낸 시점 | 확인한 사실 | H3에서 잃으면 안 되는 값 |
| --- | --- | --- |
| 상점 두 방의 12번 확정 | 99,999 µs와 100,000 µs에 받은 주문은 12번과 13번이다. 12번을 닫았을 때 두 방 모두 마지막 접수 A=2, 확정 F=1, `throughOrder=1`, `pending=[]`다. | 1번 스텝의 `admissions`에 이미 적힌 13번 예약과 원문, 수신 시각·순서, 접수 순번, 참여자별 A/F를 함께 읽는다. 이 기록만 닫힌 실행으로 재생하면 `hosting.unsupported`다. |
| 두 방의 13번 확정 | 108,333 µs에 A=F=2다. North는 2개 후 1개 구매로 (재고, 잔액, 물품)이 (6,12,2) → (5,8,3)이다. South는 3개 후 다시 3개를 요청해 `supply.insufficient`로 (5,8,3)이 유지된다. | 두 최종 상태가 같아도 영수증과 지급은 다르다. North 공급은 [2,1], South는 [3]이다. 확정본 번호와 저장 버전, 지급 확인 위치를 구별한다. |
| 예산이 남지 않은 수동 결정 | 행동이 없는 2번 결정도 접수할 수 있다. 0스텝이면 마지막 완료 시각은 100,000 µs다. 한 스텝만 실행하면 108,333 µs이고 11스텝이 남는다. | `pendingDecision` 원문, 결정 번호와 시작 위치, 결정 끝, 유지 중인 값과 남은 진행량을 확인한다. 행동이 빈 결정과 아직 받지 못한 결정은 다르다. |
| [고정 주기 실패](../../../tests/world-hosting-group-lifecycle.test.ts) | 12 ms에 실패를 주입하면 2번 스텝의 완료 예정 시각은 16,667 µs다. 관전은 `halted`와 1번 확정본을 보고 기존 요청은 `final`, 미확정 요청은 `unknown`이다. | 8,333 µs까지의 확정과 이미 발행된 출력 1건을 보존한다. 실패 구간을 성공으로 간주하거나 같은 입력을 다시 지급하지 않는다. |
| [Execution 중단과 복원](h2-execution.ko.md) | 예산으로 끊긴 요청은 같은 원문으로 11회 더 진행한다. 1회 또는 12회 진행한 소유자의 복원 후 저수준 자동 등록은 `world.owner`다. 0회인 [두 대조군](h2-comparison.ko.md)은 등록 뒤 첫 지급에서 `execution.request`가 발생했다. | `scope`와 세대, 시계·요청 번호·목표 시각·입력·참조 범위, 마지막 확정과 최초 실패, 통지와 응답 이력을 구별한다. H2 자동 그룹은 새 소유자만 생성한다. |
| [v1 복원 대조](verification.ko.md#다섯-대조-실험) | 잔액 12에서 게임만 복원하면 `network.unprocessed`다. 방을 복원하면 새 연결에서 같은 영수증과 미확인 출력 1건을 확인한다. | 후보 저장, 원문 이력, 조건부 쓰기와 지급 확인의 순서는 [H3](development.ko.md#h3)에서 검증한다. |

H3에서 `pending`의 길이 하나로 저장 가능 여부를 판정할 수 없다. 방·소유 기간·세대·세션과 참여자 주소를 기준으로 이전 스텝에서 받은 미래 예약, 아직 닫히지 않은 결정과 실패를 확인해야 한다. 진단용 `InputRecord`에는 자동 진행기의 표본 이력, 전체 응답 보관함과 영구 지급 확인이 들어 있지 않다. 그룹 표본은 `group.history()`에서 따로 읽는다.

<a id="manual"></a>

## H6에 넘기는 수동 경기

[시드 71 입력과 기대값](../../../tests/world-hosting/h2-manual.json) · [직접 실행·수동 결정·새 방 재생](../../../tests/world-hosting-manual-reference.test.ts) · [게임과 공개 정책](../../../tests/world-hosting/duel.ts)

`Match`의 좌·우 자리는 Ada와 Bo다. JSON의 `fields` 순서로 관측을 읽는다. 두 자리의 `sequence`는 각각 1부터 시작하며 `number`는 경기의 결정 번호다. `after`는 결정을 시작할 때 관측한 완료 스텝이다. 소유 기간·세대·세션·참여 ID·접속 번호는 새 방에서 받는다. 입력 파일에는 실제 연결 자격이 없다.

| 결정 | 행동 | 완료 시각과 관측 | 구간의 사건 |
| --- | --- | --- | --- |
| 시작 | 없음 | 0 µs, 위치 0, 체력 8·10, 에너지 7·7 | 없음 |
| 1 | Ada 이동 +1과 양쪽 발사 | 100,000 µs, 위치 12, 체력 2·4, 에너지 4·4 | 0 µs의 `contact` 값 4, 2 |
| 2 | Ada 재발사, Bo 무행동 | 200,000 µs, 위치 12, 체력·에너지 유지 | `ability.cooldown`으로 거절, 출력 0건 |
| 3 | Ada 이동 −1, Bo 무행동 | 300,000 µs, 위치 0, 체력·에너지 유지 | 250,000 µs의 `ready` 2건 |
| 4 | Ada 발사, Bo 무행동 | 400,000 µs, 위치 0, 체력 2·0, 에너지 1·4 | 300,000 µs의 `contact` 값 0 |

빈 행은 명시적 무행동이고 행 누락은 `waiting`이다. 1번 결정에서 누락과 권한 오류를 먼저 넣은 뒤 같은 번호로 정상 입력을 제출했다. 이동은 결정 동안 유지하고 누름은 첫 스텝에서만 소비한다. 원래 순서로 12스텝씩, 역순으로 1+11스텝씩 진행했다. 매 스텝의 시각·상태와 결정별 공개 관측·사건 순서가 직접 실행과 같았다. 진행 중과 완료 뒤 같은 원문을 다시 제출해도 결과는 늘지 않았다. 원 실행을 닫은 뒤 별도 수동 방에서 JSON으로 왕복한 기록을 재생했다.

H2의 결투는 4개 결정과 48스텝을 고정한 검증용 게임이다. 체력 0은 관측값이다. [시뮬레이션 P0](../multi-world-runtime/simulation-development.ko.md#p0)의 조기 종료, 행동 마스크, 보상과 [H6](development.ko.md#h6)의 Python gRPC 전송은 별도 검증 대상이다.

<a id="subscribe"></a>

## 발행 횟수 직접 확인

실제 Execution 구독자에서 받은 점수의 시각과 순번을 센다. 각 표본에서 두 방에 공유 한도 2를 적용한 뒤 남은 작업을 마치고 원문을 재전달한다. 실행 결과의 열은 표본 번호, A의 마지막 확정 시각, A의 최초 실패 시각, A와 B에 누적 전달된 점수 수다. 이 블록에는 워크트리의 별도 Execution 소스가 필요하다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { exercise, get } from './tests/world-hosting/h2-execution.ts'
import { openExecutionGroup } from './packages/engine/src/hosting/index.ts'
const { room, runtime } = await exercise()
const events = { A: [], B: [] }
const observed = {
  ...runtime,
  openExecutionWorld(plan, program) {
    const result = runtime.openExecutionWorld(plan, program)
    get(result).subscribe(c => {
      for (const o of c.outputs) events[c.scope.id].push([o.at, o.revision])
    })
    return result
  }
}
const group = get(openExecutionGroup(observed, {source:'virtual', rooms:[room('A', true), room('B')]}))
try {
  const due = n => Math.floor((n * 1_000_000 + 60) / 120)
  for (const seq of [1, 2]) {
    const frame = {seq, through:seq * 100000}
    const head = get(group.sample(frame, 2))
    get(group.drain())
    assert.deepEqual(get(group.sample(frame)), head)
    const a = get(group.inspect('A'))
    assert.deepEqual([a.at, a.failure.at], [due(1), due(2)])
    assert.deepEqual(events.A, [[due(1), 1]])
    assert.deepEqual(events.B, Array.from({length:seq * 12}, (_,i) => [due(i+1), i+1]))
    console.log(seq, a.at, a.failure.at, events.A.length, events.B.length)
  }
} finally { get(group.close()) }
JS
```

```text
1 8333 16667 1 12
2 8333 16667 1 24
```

<a id="reproduce"></a>

## 재현과 이전 단계 회귀

저장소 루트, Node.js 24에서 실행했다. 첫 줄은 이번에 추가한 15개 시험만 실행한다. 둘째 줄과 [워크트리 전체 회귀 명령](progress.ko.md#h2-05-ultra)의 호스팅 집계에도 이 시험이 들어 있다.

```sh
node --import tsx --test tests/world-hosting-*-acceptance.test.ts tests/world-hosting-ingress-order.test.ts tests/world-hosting-replay-boundary.test.ts tests/world-hosting-manual-reference.test.ts
npm run test:hosting
set -eo pipefail
for run in h2-partition h2-attacks h2-turns; do
  node --import tsx tests/world-hosting/$run.ts | cmp - "docs/measurements/world-hosting/h2/${run#h2-}.json"
done
node --import tsx tests/world-hosting/h2-fixed.ts
node --import tsx tests/world-hosting/h2-execution.ts
```

두 예제 모두 종료 코드 0이다. 상점은 13번에서 (5,8,3), Execution은 원 응답 12건과 추가 통지 0건을 출력했다. [H2-04의 기록](../../measurements/world-hosting/h2) 세 파일은 새 실행과 바이트 단위로 일치했다. 이번 비교에는 시간 비용 측정치를 포함하지 않았다.

| 이전 시험 | 다시 확인한 경계 | 판정 |
| --- | --- | --- |
| H0-A·C | [설치본](../../../tests/world-hosting/consumer.mjs)과 [그룹 수명](../../../tests/world-hosting-group-lifecycle.test.ts)에서 생성·대여, 소유자와 시간 출처 충돌, 시작 실패 후 예약 회수 | 통과 |
| H0-B·D | 같은 확정본의 공개 범위, 역할·세대 교체, 서로 다른 시각이 섞인 패킷 검출, 실패 뒤 마지막 확정본 유지 | 통과 |
| H1-A·B | 손계산·직접·v1·v2에서 구매 2개의 잔액은 12, 출력 1건이다. 3·3·1개는 가운데 거절 후 잔액 4, 출력 [3,1]이다. | 통과 |
| H1-C·D | 재접속과 교체 시 원문 조회·취소·만료를 구별했다. 20 ms와 120 ms 장애에서 실패한 스텝의 지급은 0건이다. 관측자 오류로 확정된 구매를 다시 실행하지 않는다. | 통과 |

[기존 대조 5개](verification.ko.md#다섯-대조-실험)도 다시 통과했다. [H1 관측](h1-observations.ko.md) 5개, [v1 확인](h1-contract.ko.md#replay) 1개, [H2 관측](h2-observations.ko.md) 2개, [Execution 관측](h2-execution.ko.md) 2개, [설계 대조](h2-comparison.ko.md) 4개의 셸 블록은 모두 종료 코드 0이었다. 저수준 API가 중복 지급과 부분 실패를 드러내는 실험이 포함된다. 이들 대조군의 관측값은 H2 호스트의 보장과 구분한다.
