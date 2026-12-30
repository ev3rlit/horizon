# Execution Policy 01 · 재현과 독립 검산

[결과 보고서](../analysis.ko.md) · [실험 설계](../experiments.ko.md#matrix) · [사전 기록](data/manifest.json) · [쌍별 배수](pairs.tsv) · [실행별 시간](arms.tsv) · [열기별 결정](sessions.tsv)

## 보관 자료 확인

저장소 루트에서 실행한다. 아래 명령은 워커를 띄우지 않는다. Node 24와 Python 3 표준 라이브러리만 사용한다.

```sh
q=docs/features/execution-policy/01
node "$q/report.mjs"
python3 -B "$q/crosscheck.py"
for table in pairs arms sessions; do
  node "$q/report.mjs" "$q/data" "$table" | diff - "$q/$table.tsv" || exit 1
done
node "$q/chart.mjs" | diff - "$q/times.svg"
```

[JavaScript 검산](report.mjs)은 입력 목록과 번들 해시의 연결, 사전 순서, 환경, 관측 점수, 선택과 양쪽 결과 요약을 대조한다. [Python 검산](crosscheck.py)은 제품과 참조 모델을 불러오지 않고 선택, 이력, 배치표, 물리 슬롯별 요청 수·처리 행, 시간 순서, 전송 바이트, 종료 잔액을 확인한다. p95는 오름차순 `ceil(0.95 × N)`번째다. 처리량은 동일 작업에서 A 시간 합을 B 시간 합으로 나누고 지연은 B의 p95를 A의 p95로 나눈다.

`pairs.tsv`의 `firstCrossover`와 `heldFrom`은 열기 순서대로 B의 누적 비용이 A 이하여서 처음 앞선 시점과 그 뒤 계속 유지된 첫 시점이다. 누적 비용은 각 세션의 열기·라운드·저장·닫기를 합산하며 풀 생성과 최종 종료는 `arms.tsv`의 전체 시간에만 포함한다. `firstUs`는 풀 생성부터 첫 측정 라운드가 끝날 때까지의 비용이다. E2·E6의 준비 86틱과 분기도 포함한다.

## 실험을 연결한 방법

1. [빌드](build.mjs)가 실제 체크아웃의 TypeScript 소스와 이전 [월드](../../multicore-execution/04/world.mjs), [지형](../../multicore-execution/04/execution.mjs), [전송](../../multicore-execution/04/transport.mjs), [워커](../../multicore-execution/04/worker.mjs) 실험기를 묶는다. 월드의 동기 검산은 현재 예제의 `Laboratory`를 사용한다. 새 정책은 [참조 계산](../reference/model.mjs)에서 정하고 기존 명시적 실행 경로로 전달한다.
2. [수치 어댑터](series.mjs)는 E4·E5에서 같은 총량에 다른 분포를 적용한다. 정수 반복 계산 결과는 BigInt로 계산한 독립 기준과 대조한다. 현재 [배치 구현](../../../../packages/engine/src/execution/batch-remote.ts)은 나머지 연산으로 소유자를 정한다. 시험용 번들에서만 `policy.series`의 설치와 발송에 똑같은 불변 표를 사용한다. 기존 저장·복원은 설치에 사용한 묶음을 따른다. 실제 설치 패킷의 소유자 목록도 기록한다.
3. [측정](measure.mjs)은 제품의 [공통 CPU 장부](../../../../packages/engine/src/cpu/internal.ts)에 실제 `worker_threads.Worker`와 Web Worker를 연결한다. E2는 17개로 분기할 예정임을 알려 준다. E6는 마을부터 열고 나중에 지형을 연다. 각 쌍의 양쪽은 별도 프로세스 또는 페이지와 빈 이력에서 시작한다. 반복 열기 중에는 루트와 이력을 유지한다. E4도 열기마다 최종 저장을 한 번 실행한다. E5의 중간 저장은 60번째 시간 안에서만 센다.
4. [실행기](run.mjs)가 입력과 AB·BA 순서를 측정 전에 고정한다. Node와 일반 Chrome이 본 측정 대상이다. 격리된 Chrome은 정합성만 확인한다. 개발 중의 단일 호출 연결 점검과 별도 사전 검산은 시간 비교에 합치지 않았다. 느린 시도도 보존했다.

### 원자료 읽기

`data/{node,web}/E번호-{A,B}.json.gz`는 JSON이다. 한쪽의 환경·빌드·설정과 모든 열기 기록을 **한 파일**에 보존했다. 설계서의 논리적인 기록을 아래 필드로 묶었다.

| 경로                                                          | 의미                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `beforeRun`, `afterRun`, `logical`, `clockUs`, `capacity`     | 실행 시각과 시스템 부하, CPU 추정치, 시계 간격, 루트 크기                                                                                        |
| `sessions[].decisions`, `installs`, `world.owners`, `history` | 목표와 작업량, 정상·현재 폭, 선택 근거, 실제 설치표, 다음 열기에 넘긴 이력                                                                       |
| `open`, `rounds`, `save`, `close`, `joint`                    | 마이크로초 단위의 구간과 E6의 개별 공개 시간                                                                                                     |
| `trace`                                                       | 열기, 각 라운드, 저장, 닫기 순으로 전송 기록을 묶는다. `packets`의 순서는 아래와 같다.                                                           |
| `before`, `live`, `remainder`, `after`, `final`               | 루트 및 실워커 상태다. `high`는 관측한 최대 관리 바이트다. Node RSS와 Chrome JS 힙은 정의가 달라 직접 비교하지 않는다.                           |
| `digest`                                                      | 세션의 논리 결과와 저장 검산 자료에서 계산한 요약이다. 월드는 프레임·결정·관찰 내용을 비교한다. 슬롯별 저장본 바이트의 동일성을 요구하지 않는다. |

패킷 한 행은 종류(월드 0, Execution 1), 물리 슬롯, 소유 세대, 예약 번호, 요청 번호, 단계, 처리 행 수, 요청·회신·이전 바이트, 발송 준비·발송·워커 진입·워커 종료·도착·수신 완료 시각, 호스트 수신 처리 시간 순이다. 시각은 각 구간 시작을 기준으로 한 µs다. 워커 구간은 `performance.timeOrigin + performance.now()`를 맞춰 비교했다. 중첩은 서로 다른 슬롯의 실제 작업 처리기 구간이 겹친 라운드 수다. 코어별 하드웨어 명령 수나 CPU 사용률을 뜻하지 않는다.

## 재실행 절차

원자료와 분리된 빈 출력 폴더를 사용한다. 의존성이 설치된 저장소, Node 24.18.0, 로컬 Chrome과 루프백 포트가 필요하다. 다른 Chrome 실행 파일은 `CHROMIUM_PATH`로 지정할 수 있다. 본 실험은 [Node 입력](data/node/inputs.json.gz)과 [웹 입력](data/web/inputs.json.gz)에 빌드 입력과 잠금 파일 등 613개 경로의 해시를 보관했다. 측정 당시 작업 트리에 미커밋 변경이 있었으므로 커밋 번호만으로 동일 빌드임을 가정하지 않는다.

```sh
q=docs/features/execution-policy/01
node --import tsx "$q/../reference/current.mjs"
node --test "$q/../reference/model.test.mjs"
node --import tsx --test --test-concurrency=3 tests/multicore/*.test.ts tests/execution-batch.test.mjs tests/execution-boundary.test.mjs tests/multi-world-resident*.test.ts
```

아래는 별도 실험을 재현할 때의 실행 순서다. 이번 01의 10쌍은 이미 측정됐다. `pairs`는 같은 디렉터리에 기록된 쪽은 건너뛰고 나머지를 채운다. 빌드나 입력이 달라지면 새 자료로 구분한다.

```sh
set -e
q=docs/features/execution-policy/01
export POLICY_OUT="$(mktemp -d)"
node "$q/run.mjs" build
node "$q/run.mjs" audit node
node "$q/run.mjs" audit web
node "$q/run.mjs" audit web isolated
node "$q/run.mjs" pairs
node "$q/report.mjs" "$POLICY_OUT"
python3 -B "$q/crosscheck.py" "$POLICY_OUT"
```
