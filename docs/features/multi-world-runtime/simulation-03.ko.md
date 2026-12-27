# 멀티 월드 강화학습 실행과 검증

2026-12-27 · 03 Ultra에서 P0~P5를 통합했다. [설계 제안서](multi-world-reinforcement-learning.md)와 [H6 세션 계약](../world-hosting/training.ko.md)을 따른다. 여기서 검증한 환경은 두 자리 2D 아레나와 Node.js 워커다.

후속 실험과 채택 결과는 [04 Persistent 측정 기록](simulation-04.ko.md)에서 확인한다.

## 첫 경기 재현하기

저장소 루트에서 Node.js 24와 루트 의존성을 사용한다. 아래 첫 두 명령은 외부 학습기 없이 실행된다. 결과 파일을 만든 뒤 같은 필터로 CLI와 로컬 에디터에서 첫 차이를 조회할 수 있다.

```sh
npm run test:simulation
npm run sample:simulation -- --workers 2 --out study.json
node examples/training/inspect.mjs study.json --match cooldownTicks_71_blue --decision 1 --tick 2
node examples/training/inspect.mjs study.json --match cooldownTicks_71_blue --decision 1 --tick 2 --serve
```

마지막 명령이 출력하는 루프백 주소를 연다. 청팀의 기술 쿨다운이 시드 71의 **2틱째**에 0.5초에서 0.4초로 달라졌다. 12틱째 관측에서는 양쪽 모두 그동안 경과한 시간이 빠진다. 출력 기록에는 입력 전 마스크와 실행 후 마스크, 각 사건의 실제 틱과 점수가 남는다. [실험 선언](../../../examples/training/study.json)은 원본 규칙을 보존하고 공격력·쿨다운·속도를 한 항목씩 바꾼다. 이번 16경기는 모두 무승부였다.

패키지 소비자는 빌드 후 다음처럼 실행할 수 있다.

```js
import { Simulation, rule } from 'everlight-engine/simulation'
import { simulationPool } from 'everlight-engine/simulation/pool'

const match = new Simulation('duel')
const pool = simulationPool({ capacity: 64, workers: 2 })
try {
  const first = match.reset({ seed: 71 })
  const next = match.step(first.token, { blue: 1, red: 0 })
  const saved = JSON.parse(JSON.stringify(match.snapshot()))
  const restored = match.restore(saved)
  console.log(next.state.red.hp, restored.token.generation)
  const row = await pool.reset(0, { seed: 71 })
  await pool.step(0, row.token, { blue: rule(row.views.blue), red: 0 })
} finally {
  match.dispose()
  await pool.close()
}
```

## P0 결정과 입력

- [실행 시계](../../../packages/engine/src/simulation/clock.ts)는 Execution 진입점이 있는 빌드에서 120·60·10 Hz 작업을 한 계획으로 컴파일한다. 각 물리 시각에 해당하는 확정 통지로 판정과 결정을 연다. 수동 요청은 한 틱씩 닫아 조기 종료 뒤 시각을 넘기지 않는다. 독립 배포본에 Execution이 없으면 기존 월드의 정수 기한을 쓰는 고정 시계가 기본이다. `timing: 'execution'`을 지정하면 해당 기능이 없는 빌드에서 초기화가 거부된다. 실행 중 시계 교체는 없다.
- [결정 소유자](../../../packages/engine/src/simulation/driver.ts)는 시각 0의 초기 관측부터 월드·세대·에피소드·결정 토큰을 발급한다. `act`가 두 입력을 함께 검사한 뒤 `advance(budget)`이 그 예약을 이어 간다. 완료 전에는 마지막 관측만 공개한다. 일반 호출은 `step`으로 합친다. 잘못된 입력은 같은 토큰으로 고칠 수 있다. 진행 중 실패는 마지막 확정 틱을 표시하고 격리한다. 관찰자 오류는 이미 확정한 전이를 취소하지 않는다.
- [입출력 규격](../../../packages/engine/src/simulation/space.ts)은 `arena-v1`이다. 자리마다 체력·에너지, 가시 거리 10 m 안에서 거리와 고정 ID 순으로 고른 적 4행의 상대 좌표·체력, 피격 횟수, 유효 행 4개를 19개 값으로 보낸다. 좌표는 10, 체력과 에너지는 100으로 나눈다. 피격 횟수는 10에서 자르고 10으로 나눈다. 물리 축은 고정 XY다. 관측은 float32로 반올림한 뒤 H6의 double 필드에 전달한다. 정책에는 해당 자리의 관측과 허용 마스크만 제공한다.
- 연속 이동은 단위 원 안으로 투영한다. Python에서는 정지와 동쪽부터 반시계 방향 8개에 대기·공격·대시를 조합한다. 행동 인덱스는 방향 번호 × 3 + 기술 번호다. 참은 허용이다. `deviceInput`은 마지막 이동과 첫 누름을 보존한다. [아레나](../../../packages/engine/src/simulation/arena.ts)는 판정 전 양측의 대상과 비용을 확인하고 [GAS](../../../packages/engine/src/simulation/arena-gas.ts)로 시전과 실제 피해를 확정한다.
- 보상은 실제 가한 피해와 받은 피해의 차이에 0.01을 곱하고 승패 점수를 더한 뒤 경과 초 × 0.01을 뺀다. 두 자리 모두 시간 비용을 부담한다. 승패와 수집 제한이 겹치면 승패가 우선하며 `limitReached`도 보존한다.

## P1 저장과 분기

| 대상 | 지원 범위 |
| --- | --- |
| 아레나 저장본 v1 | 확정한 결정에서만 저장한다. 생성값과 독립 시드, 물리·발사체·접촉, GAS 체크포인트, 실행 위상, 마지막 입력·관측·사건과 보상을 함께 보존한다. |
| 복원·복구 | 같은 논리 월드와 호환되는 시계가 필요하다. 새 후보를 먼저 만들고 소유자·기한·위상·관측을 확인한 뒤 세대를 교체한다. 모델 상태는 Python에서 별도로 보존한다. |
| 예측 분기 | 원본 및 형제와 다른 세대를 사용한다. 라이브 구독을 열 수 없다. 분기 점수를 비교한 뒤 선택한 첫 행동만 원본에 보낸다. |
| 일반 월드 | 미등록 외부 프로세서, 미결 외부 효과, 임의 사용자 대수의 저장 제한을 유지한다. 이 아레나의 GAS 프로필만 별도로 검증한다. |

[초기화](../../../packages/engine/src/simulation/init.ts)는 시드와 에피소드 번호로 지형·배치·전투 설정·전투 난수를 분리한다. 생성 지도는 시작점 사이에 신체 반지름까지 포함한 직선 통로를 요구한다. 8회 실패하면 빈 지도로 전환하고 이유를 남긴다. `explore()`는 37번째 공격을 대시로 바꿨을 때 433틱째 첫 이동 차이를 찾았다. 정순과 역순 탐색 모두 공격을 선택했고 원본 통지는 한 번이었다. 장애물 2개에서 4개로 바꾸는 설정은 다음 초기화에 적용했다.

## P2 상주 워커 풀

[풀](../../../packages/engine/src/simulation/pool.ts)의 워커 수 0은 직렬 실행이다. 슬롯에는 쓰기 하나만 허용한다. 같은 정책과 규격의 관측을 모아 처리하고 결과를 요청 순서로 돌려준다. 슬롯 수와 `maxPending`으로 대기·실행량을 제한한다. 종료 행은 추가 추론에서 제외한다. 새 요청 전 취소, 전송이 끝난 작업의 결과, 소유자 장애를 구분한다. 유휴 워커 장애는 확정 체크포인트와 입력 기록으로 복구해 매 전이를 대조한다. 쓰기의 확정 여부가 불명확하면 해당 행을 격리한다.

64개 월드, 직렬과 2·4개 워커, 배치 1·16·64행에서 같은 입력의 전이를 비교했다. [장애 시험](../../../tests/simulation/pool.test.ts)은 역순 응답, 선택 초기화, 이전 토큰, 확인할 수 없는 쓰기와 대여 1,000회를 포함한다.

## P3 Python 학습과 대전

[환경 준비와 훈련 명령](../../../examples/training/python/README.md)을 따른다. 기존 [gRPC 프로토콜](../../../packages/hosting-grpc/training.proto)과 세션의 멱등 기록을 사용한다. 두 자리의 신뢰된 제어기가 한 채널을 유지하며 대기 중 논리 시계는 멈춘다. 기한 초과 뒤 결과가 불명확할 때는 같은 세션의 `GetResult`로 확인한다.

```sh
export H6_PYTHON="$PWD/examples/training/python/.venv/bin/python"
npm run test:simulation:grpc -- --wire
npm run test:simulation:grpc
```

첫 명령은 학습기 없이 바인딩을 생성하고 실제 서버와 통신한다. 두 번째는 Gymnasium 및 SB3 검사도 실행한다. 요청 42의 응답 유실 후 완료 전이 3개, 다음 결정 2개, 종료 1개를 회수했다. B만 초기화한 뒤 마지막 체력과 새 체력은 각각 0과 100이었다. 마스크·관측·틱·보상을 직렬 실행과 대조했다.

[훈련 기록](../../measurements/simulation/03/train.json)에서 CPU와 MaskablePPO로 4개 환경 × 16전이를 수집했다. 행동 출력 가중치 최대 절대 변화는 0.002400이었다. 갱신 [전](../../measurements/simulation/03/before.json)과 [후](../../measurements/simulation/03/after.json)의 모델 식별값과 정규화 통계를 각각 고정했다. [120틱 평가](../../measurements/simulation/03/short-evaluation.json)는 24경기 모두 제한에 도달했다. 같은 모델로 제한만 1,200틱으로 늘려 [별도 평가](../../measurements/simulation/03/evaluation.json)했다.

| 상대 | 갱신 전 | 갱신 후 |
| --- | --- | --- |
| 규칙 AI | 4패 | 2무 2패 |
| 고정 과거 정책 | 제한 4회 | 제한 4회 |
| 기록된 장치 입력 | 비교 대상에서 제외 | 제한 4회 |

평가 시드는 2147483719와 2147483720이며 양쪽 진영에서 반복했다. 규칙 AI와 기록된 장치 입력의 대전도 4회 실행했다. 금지 행동 대체는 0건이었다. 정책 갱신과 재투입을 확인했다. 승률 개선, 실시간 사람 대전, ONNX 변환과 자기 대전 학습은 검증하지 않았다.

## P4 재현과 원인 추적

[실험 실행기](../../../examples/training/experiment.mjs)는 Trials 기록, 일반 월드 저장본과 아레나 재생을 구분한다. 반응형 대전은 상주 풀에서 진행한다. 규칙 변경 뒤 최초 거부한 고정 입력과 정책이 다시 판단한 결과를 구분한다. [실험 결과](../../measurements/simulation/03/study.json)에 진영·시드별 입력과 최초 차이, 실제 피해·생존 시간·기술별 선택 및 거부를 기록했다. 점수만 바꿀 때는 저장한 전이를 다시 읽는다.

다음 명령은 모델 없이 Python 평가 24경기의 결정 1,993개를 검사하고 세션과 요청 ID를 보존한 에디터용 파일을 만든다.

```sh
node --import tsx examples/training/replay.mjs --evaluation docs/measurements/simulation/03/evaluation.json --limit 1200 --out trace.json
node examples/training/inspect.mjs trace.json --request 42 --slot A --serve
```

## P5 성능 비교와 판정

Python 준비 단계의 `H6_PYTHON`과 생성한 바인딩의 `PYTHONPATH`를 설정한다. 다음은 전이의 동등성과 계측을 검사하는 짧은 실행이다.

```sh
node --expose-gc --import tsx examples/training/benchmark.mjs --routes serial,pool,grpc --worlds 64 --workers 2,4 --batch 1,16,64 --rounds 1 > sample.json
node examples/training/compare.mjs sample.json
```

| 부하 | 결과 |
| --- | --- |
| [64개 월드](../../measurements/simulation/03/64.json) | 15개 조합에서 각각 64전이, 768틱. gRPC는 1·16·64행 순으로 StepBatch 64·4·1회, 송신 4214·1274·1127바이트, 수신 30326·26726·26546바이트였다. |
| [256개 월드](../../measurements/simulation/03/256.json) | 직렬·워커 8개·gRPC 세 경로에서 각각 256전이, 3072틱. 64행씩 4회 전송했다. |
| [저장 정책](../../measurements/simulation/03/policy.json) | 64개 월드와 워커 2개, 배치 64행으로 11회 실행해 704전이, 8448틱, 제한 종료 64회를 확인했다. |

바이트 수는 Protobuf 본문 기준이다. 왕복 시간에는 서버 시간도 들어 있다. 워커별 계산 시간 합계와 행별 대기는 별도 진단값이다. 비교기는 중복, 누락과 사건 순서 변경을 검출한다. 이번 표로 처리량 개선을 판정하지 않는다.

**04 Persistent 재개 지점**은 64개 월드, 워커 2개, 고정 입력의 gRPC에서 배치 1행과 64행을 비교하는 것이다. 같은 장치에서 10초 예열 후 60초씩 5쌍을 교대로 실행한다. 후보가 4쌍 이상 우세하고 처리량 중앙값 차이가 기준의 최대·최소 차이를 넘으며 모든 후보가 p95 250 ms, 최대 메모리 2 GiB 이내여야 한다. 불일치가 있으면 후보를 제외한다. 다섯 쌍 안에 충족하지 못하면 미완료로 종료하고 기존 경로를 유지한다. 1,024개 월드는 메모리 확인 전에는 실행하지 않는다.

```sh
node --expose-gc --import tsx examples/training/benchmark.mjs --routes grpc --worlds 64 --workers 2 --batch 1,64 --warmup 10 --seconds 60 --pairs 5 > paired.json
node examples/training/compare.mjs paired.json
```

**05 Ultra**에서는 새 실행에서 고정 경기, 손상 저장본과 복구, Python 재생·학습, 에디터 대조와 회귀 시험을 다시 실행한다. 04의 원자료로 채택 조건을 독립적으로 재계산한다.
