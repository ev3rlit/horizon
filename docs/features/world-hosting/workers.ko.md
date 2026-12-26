# H5 상주 워커 운용과 기준 측정

[설계](architecture.ko.md#h5) · [완료 시험](development.ko.md#h5) · [감독자](../../../packages/engine/src/hosting/workers.ts) · [워커](../../../packages/engine/src/hosting/worker-thread.ts) · [측정 원자료](../../../tests/world-hosting/worker-baseline.json)

## 방을 열고 반납하기

Node 서버에서 `everlight-engine/hosting/workers`의 `roomWorkers`를 사용한다. 서버가 배포한 로컬 모듈은 [WorkerRoomFactory](../../../packages/engine/src/hosting/worker-protocol.ts) 타입의 `openWorkerRoom`을 내보낸다. 모듈 URL, 복구 정책, 저장소 위치와 시간 제어는 운영자 권한으로 고정한다. 클라이언트가 지정할 수 없다.

```ts
const pool = roomWorkers({
  program: new URL('./shop.js', import.meta.url),
  size: 1,
  limits: { roomsPerWorker: 2, maxSteps: 12, pending: 64, outputs: 64 },
})
const server = await startPlayServer({
  types: {
    store: (roomId) => pool.open({ roomId, type: 'store', recovery: 'volatile', mode: 'create' }),
  },
})
```

- `pool.open`이 성공한 방은 H4의 `ServerRoom`이다. [메모리 예제](../../../tests/world-hosting/worker-game.ts)처럼 워커가 게임과 시계를 만들고 `pressure`로 미판정 예약과 미확인 출력을 센다. 서버의 드라이버만 `control`을 호출한다. 팩토리가 입력 스키마를 확인하고 진행 예산을 실행기에 넘긴다. 수신 시각은 대기열에 넣기 전에 정한다.
- 한 방에서 한 요청씩 전달한다. 방별 요청이 밀리면 신규 접수를 거절하고 조회·확인용 여유와 반납 한 자리를 남긴다. `requestsPerSeat`와 `bytesPerSeat`는 진행 중인 일반 요청을 포함한다. 재접속한 참여자의 조회에는 원래 명령과 현재 신원이 함께 들어간다. 원문이 최소 라우팅 정보와 함께 기존 한도에 맞으면 검증한 조회 전체에만 최대 `2 × bytesPerSeat`까지 허용한다. `maxLagMs`를 넘은 워커는 신규 배정에서 제외한다. `heapMb`는 V8 구세대 힙 한도다. 전체 프로세스의 RSS는 별도로 확인한다.
- 정상 종료는 서버의 `shutdown()`으로 연결과 방을 반납한 뒤 `pool.close()`로 워커 종료까지 기다린다. 장애 시 `await pool.terminate(index)`로 해당 워커의 모든 배정을 무효화하고 종료를 기다린다. 진행 중이던 요청은 `hosting.unknown`, 대기 중인 요청은 `hosting.stale`이다. 이전 결과를 따로 보관했다면 공개 직전 `pool.current(address)`로 다시 검사한다.
- 휘발성 방은 중단을 통지한다. [저장형 예제](../../../tests/world-hosting/worker-durable.ts)는 같은 저장소를 지정해 `mode: 'resume'`으로 H3 인수를 마친 뒤 인증한 기존 참가자로 재접속한다. 조회로 원래 명령의 결과를 확인하고 미확인 출력을 이어 간다. 감독자의 라우팅 세대와 저장소의 소유 기간은 별도로 검증한다.

## 재현하기

저장소 루트에서 Node 24.18.0과 로컬 루프백을 사용한다. [회귀 시험](../../../tests/world-hosting-workers.test.ts)은 두 번째 결정을 바꾸는 구매, 한도 초과, 워커 종료와 늦은 응답, 반복 반납을 검증한다. [통합 시험](../../../tests/world-hosting-worker-integration.test.ts)은 SQLite 방을 접수 직후와 판정 직후 강제 종료하고 다른 워커의 HTTP 플레이어가 진행하는지 확인한다.

```sh
node --import tsx --test tests/world-hosting-worker*.test.ts
node --import tsx tests/world-hosting/worker-bench.ts 1 1 1 5
node --import tsx tests/world-hosting/worker-bench.ts 1 2 1 5
node --import tsx tests/world-hosting/worker-bench.ts 2 2 1 5
node --import tsx tests/world-hosting/worker-bench.ts 2 2 2 5
```

[측정기](../../../tests/world-hosting/worker-bench.ts)의 인자는 방 수, 방별 접속 수, 워커 수, 측정 반복 수, 예열 횟수(기본 1)다. 시드 71로 예열한 뒤 각 방에서 두 번 구매한다. 첫 수량이 1이면 두 번째 수량은 2, 첫 수량이 3이면 두 번째 수량은 1이다. 직접 실행의 재고·잔액·보유량과 지급 내역을 두 서버 경로에서 대조한다. 관전자에게 잔액이 보이면 실패한다.

[05 배정·원복 검사](05-verification.ko.md#workers)는 `node --import tsx tests/world-hosting/worker-reuse.mjs`로 재현한다. 한 방 한도를 채우고 추가 배정을 거절한 뒤 같은 방을 128회 열고 반납한다. 워커를 모두 종료한 뒤 같은 입력을 직접 실행해 판정·지급·반납을 확인한다.

## 03 Ultra 기준 실행

Apple M1 Max, arm64, Darwin 25.2.0, 소스 실행. 직접 실행은 입력부터 상태 읽기까지, 서버는 입력부터 판정 조회와 모든 연결의 화면 갱신까지 잰다. 사전 예시 허용치는 p95 50 ms 이하, 100 ms 초과 비율 5% 이하, RSS 표본 최댓값 1,024 MiB 이하다. 아래 숫자는 경로별 p95(ms)이며 괄호는 100 ms 초과 건수다.

| 방 × 접속 × 워커 | 경로별 표본 수 | 직접 | 단일 서버 | 워커 서버 | 허용치 미달 |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 × 1 × 1 | 10 | 0.12 (0) | 105.38 (1) | 18.77 (0) | 단일 서버 |
| 1 × 2 × 1 | 10 | 0.11 (0) | 70.51 (0) | 33.67 (0) | 단일 서버 |
| 2 × 2 × 1 | 20 | 0.10 (0) | 32.37 (0) | 37.16 (0) | 없음 |
| 2 × 2 × 2 | 20 | 0.09 (0) | 237.40 (8) | 80.42 (1) | 두 서버 |

모든 행에서 의미 검사가 통과했다. 최초 2 × 2 × 2에서 지연 한도를 넘겨 추가 증설을 멈추고 더 작은 세 조건을 대조했다. 이때 다른 빌드와 시험도 실행 중이었다. 2 × 2 × 1의 통과는 단일 관측이며 최대 수용량이나 워커 수의 인과 효과를 확정할 수 없다. 별도 통합 시험에서 강제 종료 시작부터 저장형 방 재배정 완료까지 2,588.728 ms가 걸렸다. 모듈 적재와 복구를 포함한 단일 표본이다.

원자료에 지연 표본과 p50·p95·p99, CPU 시간, RSS, HTTP 본문 바이트, 워커 메시지 JSON 환산 바이트, 대기·실행 중 요청 수의 최댓값과 거절 수를 기록했다. CPU에는 방과 연결 생성·반납이 포함된다. RSS는 예열 후와 각 반복 후에 읽었다. 워커 대기열 최댓값은 예열을 포함하며 전송량은 예열을 제외한다. HTTP 헤더와 실제 구조화 복제의 내부 바이트는 측정하지 않았다.

**배정 축소와 원복**은 신규 배정을 먼저 막고 기존 방을 정상 반납하거나 장애 워커 종료를 기다린 뒤 진행한다. 다음 검증은 워커 하나에 두 방 이하로 시작한다. 지연이 계속되면 부하를 더 낮춰 단일 서버 경로를 재검증하고 그 한도 안에서 H4가 팩토리를 직접 호출하게 한다. 인수 전후에 같은 방을 동시에 열지 않는다. [04 재측정](measurements.ko.md#h5)에서는 3회 예열 후 20회 반복한 조건별 5개 실행을 비교했다. 6개 조건에서 지연·마감·메모리 기준을 충족했다. 03의 HTTP 바이트 값에는 길이 헤더가 없는 응답이 빠졌다. 수신 본문을 직접 센 [04 표본](../../measurements/world-hosting/04/h5.jsonl)을 사용한다.
