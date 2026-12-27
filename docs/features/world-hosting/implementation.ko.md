# World Hosting 통합 구현과 재현

[진행 기록](progress.ko.md) · [설계와 대안](architecture.ko.md) · [완료 시험](development.ko.md#coverage) · [전용 서버](server.ko.md) · [상주 워커](workers.ko.md) · [Python gRPC](training.ko.md)

**가장 짧은 확인 방법**은 Node.js 24에서 `node --import tsx tests/world-hosting/server.ts`를 실행하는 것이다. 두 프로세스가 차례로 같은 SQLite 파일을 열고, 첫 서버에서 영수증을 받지 못한 Ada가 두 번째 서버에서 구매 결과를 찾는다. 재시작 후 재고는 6, 잔액은 12, 보유 수량은 2다. Bo는 재고만 읽는다. 실행에 렌더러, 브라우저와 Python이 필요하지 않다.

## 어느 경로를 쓸 것인가

| 호출자 | 공개 경로와 시작 함수 | 소유하는 동작 |
| --- | --- | --- |
| 게임 호스트 | `everlight-engine/hosting`의 `compileHosting` → `plan.openDurable` | 저장소 한 슬롯에서 예약·확정·공개·출력 확인을 직렬화한다. `open`·`openGroup`은 기존 메모리 경로다. |
| 다중 주기 실행 호스트 | 같은 모듈의 `openDurableExecution` | 주입한 수동 Execution 런타임과 버전이 있는 상태 계약을 사용한다. 자동 그룹 복원은 지원하지 않는다. |
| 전용 서버와 플레이어 | `everlight-engine/hosting/server`의 `startPlayServer`·`playClient` | 운영자가 방과 자리를 배정한다. 플레이어는 현재 접속 자격으로 명령을 보내고 결과와 공개본을 조회한다. |
| 워커 감독자 | `everlight-engine/hosting/workers`의 `roomWorkers` | 로컬 모듈에 방을 고정한다. 저장형 방만 새 배정에서 인수한다. |
| 환경 서비스 | `everlight-engine/hosting`의 `trainingSessions`와 [별도 gRPC 패키지](../../../packages/hosting-grpc/package.json) | 수동 경기를 대여하고 요청별 결과를 회수한다. Node 서버·워커와 gRPC 의존성을 기본 게임 실행에 요구하지 않는다. |

[설치본 시험](../../../tests/world-hosting/consumer-integration.mjs)은 배포한 패키지를 임시 프로젝트에 설치한다. 하나는 학습 세션에서 구매한 방을 닫고 다시 열어 출력이 하나인지 검사한다. 다른 하나는 TypeScript 로더 없이 HTTP 클라이언트 → 전용 서버 → 워커에서 구매한 뒤 모든 방을 반환한다.

<a id="storage"></a>

## H3 저장과 인수

[실행 가능한 상점 선언](../../../tests/world-hosting/durable.ts)에서 `recovery: 'durable'`과 `commands: { version: 2, boundary: 'beforeStep', history: 8 }`을 지정한다. `compileHosting`으로 게임·공개 정책·시계를 연결한 결과가 `plan`이다. 아래는 그 시험의 운영자 호출 순서다. `take`는 실패한 `Result`를 예외로 바꾸는 시험 도우미다.

```ts
const room = take(await plan.openDurable('persistent', 'Shop', { mode: 'create', store, seed: 71 }))
const who = take(await room.join('customer', 'Ada'))
const order = command(who, 1, 'buy', 2)
try {
  take(await room.exchange('customer', order)) // accepted
  take(await room.step())
} finally {
  take(await room.close())
}

const next = take(await plan.openDurable('persistent', 'Shop', { mode: 'resume', store }))
try {
  const current = take(await next.join('customer', 'Ada', who.scope.participantId))
  const result = take(await get(next, current, order)) // final, applied
  take(await next.flush(receiver(db)))
} finally {
  take(await next.close())
}
```

실제 서버에서는 인증한 주체를 기준으로 참여 ID를 찾는다. 클라이언트는 제출 원문을 보관한다. 새 접속 자격으로 보낸 조회 내부에서만 과거 제출을 대조한다. [방 저장](../../../packages/engine/src/hosting/claim.ts)은 `hosting/rooms/<slot>`의 기대 버전으로 소유 기간을 올린다. v1의 `network/rooms/<slot>`을 그대로 둔다. 저장 응답이 불명확하면 그 소유자를 닫고 새 인수자가 확인한다. `notAccepted`가 확인된 주문만 새 자격으로 다시 제출한다.

[후보 실행](../../../packages/engine/src/hosting/candidate.ts)은 직전 확정본에서 이번 스텝의 명령만 실행한다. 외부 발행 없이 후보를 닫고 [검증할 방 기록](../../../packages/engine/src/hosting/archive.ts)에 실행 상태, 미래 예약, 유지 행동, 원문·응답과 미확인 출력을 함께 쓴다. 저장 도중에는 플레이어가 후보의 결과를 볼 수 없다. 명령 이력 한도와 출력 한도는 별개다. 출력 한도 초과 시 이전 예약을 유지하므로 `flush` 후 다시 진행할 수 있다.

| [SQLite 강제 종료](../../../tests/world-hosting-durable-sqlite.test.ts) | 인수 직후 원문 조회 | 인수자가 하는 일 |
| --- | --- | --- |
| `before-admit` | `notAccepted` | 새 자격으로 주문하고 한 스텝 실행 |
| `after-admit` · `before-final` | `accepted` | 저장된 예약만 한 번 소비 |
| `after-final` | `final` | 기존 영수증을 반환하고 대기 출력 전달 |
| `after-payment` | `final` | 같은 키를 재전달하고 수신자가 저장한 지급 확인 |

각 실행의 최종 완료 스텝은 1, 지급 장부는 1행, 지급 수량은 2다. [시험 수신자](../../../tests/world-hosting/receiver.ts)는 소유 기간을 검사하고 `(slot, revision, index)`, 출력 내용과 수량을 하나의 트랜잭션으로 처리한다. 재전달은 가능하다. 다른 외부 수신자에서도 중복 지급을 방지하려면 같은 원자성이 필요하다. 동일 버전의 두 출력 중 하나가 실패하면 그 버전 전체를 다시 전달한다.

[05 인수 검증](05-verification.ko.md#storage)은 미확인 출력이 저장 시각 이후에 발생했거나 선언된 규칙·엔티티·출력 이름과 다르면 인수 전에 거절한다. 고정된 장면은 한 스텝 안에서 배치 순서로 출력할 수 있다. 이때 전체 출력을 시각순으로 정렬하지 않는다. 수동 Execution은 보존된 확정 기록과 대기 출력이 겹치는 구간의 시각·포트·출력 버전도 대조한다.

### 시계와 실패가 남기는 값

- [고정 주기 시험](../../../tests/world-hosting-durable.test.ts)에서 99,999·100,000 µs의 구매는 각각 12·13번째 스텝에 속한다. 1스텝만 실행하고 90초 뒤 복구해도 100 ms분만 남는다. 12번째에는 접수 2·판정 1, 108,333 µs에는 접수 2·판정 2다. 출력 수량은 순서대로 2와 1이다.
- `nowUs`를 주입하면 새 단조 시계의 시작점을 다시 읽는다. 기본 가상 시각은 원점이 유지된다. 재시작 직후 108,333 µs를 통째로 더해 25스텝이 되던 사례를 13스텝으로 고쳤다. 마지막 표본을 반복하면 저장한 영수증을 반환한다.
- 100 ms 표본으로 1스텝 실행 후 일시정지하고 인수한다. 새 명령은 거절하고 기존 결과는 조회할 수 있다. 정지와 재개 표본을 거쳐도 완료는 1스텝, 지급한 시간은 100 ms다. `drain`으로 나머지 11스텝만 진행한다.
- 수동 결투는 두 자리의 행동을 함께 예약한다. 1스텝 후 복구하면 이동은 12, 에너지는 4, 상대 체력은 4다. 양쪽이 아무 행동도 하지 않는 다음 결정도 예산 0에서 저장할 수 있다. 원문 누락과 접수 순서 변조는 인수 전에 거절한다.
- [수동 Execution 시험](../../../tests/world-hosting-durable-execution.test.ts)은 1+11번 확정해 120·60·10 Hz 작업을 각각 12·6·1번 실행하고 출력 12건을 보존한다. 16,667 µs에 실패한 경우 8,333 µs의 출력 한 건만 남으며 재개를 거절한다. 실제 런타임은 이 워크트리의 별도 미커밋 소스에 있다.

## 다음 측정에서 고정할 입력

아래는 03에서 준비한 기능 확인 명령이다. [04 측정표](development.ko.md#measure)의 실험은 [결과와 남은 한도](measurements.ko.md#results)에 기록했다. 04 재개 시에는 [보존 자료 검산](measurements.ko.md#replay)을 먼저 실행한다.

```sh
node --import tsx --test tests/world-hosting-durable*.test.ts
node --import tsx --test tests/world-hosting-server*.test.ts
node --import tsx --test tests/world-hosting-worker*.test.ts
node --import tsx --test tests/world-hosting-training.test.ts
npm run test:hosting:consumer
```

| 경로 | 재생 입력과 확인 위치 |
| --- | --- |
| H3 | 위 다섯 지점의 [자식 프로세스](../../../tests/world-hosting/durable-process.ts), 두 인수자와 두 출력의 부분 확인을 유지한다. 저장 지연과 미확인 길이를 따로 바꾼다. |
| H4 | [접속 예제](server.ko.md)에서 연결 유실·역할 변경·예측 8 → 5·A 저장 대기 중 B 진행·기한 초과를 재현한다. 실제 HTTP는 로컬 시험 자격을 쓴다. |
| H5 | [부하 명령과 허용치](workers.ko.md) 및 [원자료](../../../tests/world-hosting/worker-baseline.json)를 사용한다. 다른 빌드와 시험을 멈추고 부하 축을 하나씩 바꾼다. |
| H6 | [Python 환경 준비와 실행](training.ko.md)에 따라 시드 71, A·B·C의 요청 42, B만 초기화를 유지한다. P0 아레나와 P2 풀이 준비되면 같은 계약으로 대조한다. |
