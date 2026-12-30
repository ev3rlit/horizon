# 코어 멀티코어 실행 · 01 실험 재현

[E0~E4 분석](../analysis.ko.md) · [E5~E8 분석](../execution.ko.md) · [실험 설계](../experiments.ko.md) · [월드 비교표](measurements/summary.tsv) · [Execution 비교표](execution/measurements/execution.tsv)

이 디렉터리는 01의 비교 실험을 담는다. 제품 코드가 이 디렉터리를 가져오지 않는다. 실험용 분배기와 수치 계산은 고정 입력만 받는다.

## 먼저 보관한 결과를 검산하기

저장소 루트에서 Node.js 24로 실행한다. [검사기](check.mjs)는 측정 코드를 불러오지 않는다. 원자료에서 시료 수, 분위수, 쌍별 비율, 분할 범위 검사 횟수, 실제로 겹친 워커 구간의 예, 코어의 `simulation.js` 식별자, 실패 주입 결과와 브라우저 종료 시 잔여 워커 수를 확인한다. 비교표를 다시 계산해 보관본과 대조한다.

```sh
node docs/features/multicore-execution/01/check.mjs
node docs/features/multicore-execution/01/execution/check.mjs
```

<a id="execution"></a>

## Execution만 다시 측정하기

루트에서 Node.js 24와 저장소 의존성을 사용한다. Playwright에 설치된 브라우저를 쓸 때는 아래의 `CHROMIUM_PATH` 줄을 생략한다. `--smoke`로 줄인 실행은 검산에 넣지 않는다.

```sh
set -e
study=docs/features/multicore-execution/01
export OUT="$(mktemp -d)"
echo "$OUT"
export CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
node "$study/run.mjs" execution node
node "$study/run.mjs" execution web
node "$study/execution/check.mjs" --write
OUT="$OUT/repeat" node "$study/run.mjs" execution web
OUT="$OUT/repeat" node "$study/run.mjs" execution node
node "$study/execution/check.mjs" --both --write
node "$study/execution/check.mjs" --both
unset OUT
```

- [실험 호스트](execution/study.mjs)는 [정확성 반례](execution/audit.mjs)를 먼저 실행한다. [시계와 작업](execution/terrain.mjs)은 임시 빌드의 공개 Execution 진입점을 사용한다. 지형 계산은 현재 렌더링 패키지의 소스를 번들에 넣는다. [같은 워커](execution/worker.mjs)가 필드 계산, 독립 세션, 기존 마을 실험실을 처리한다.
- [Node 원자료](execution/measurements/execution-node.json.gz)와 [Chrome 원자료](execution/measurements/execution-web.json.gz)의 각 `rows`는 한 쌍이다. `a`와 `b` 각각에 예열 포함 120회의 `outputs`가 있다. 한 건은 세션 번호·요청 순번·합·최솟값·최댓값 순이다. `elapsed`는 예열을 뺀 100회의 요청부터 확정까지 걸린 시간이다. 단위는 µs다.
- `cold`는 워커 생성부터 준비 응답까지, `setup`은 소유자 배치, `first`는 첫 예열 라운드다. `spans`는 워커 번호와 라운드 시작 기준의 작업 시작·끝이다. `performance.timeOrigin`으로 원점을 맞춘다. E6의 `prepareUs`와 `finishUs`는 요청부터 전송 직후, 마지막 수신 후부터 확정까지다. E7의 `world`와 `terrain`은 각각 공통 시작부터 해당 소유자들이 모두 응답할 때까지다.
- [독립 검사기](execution/check.mjs)는 실행기 코드를 불러오지 않는다. 환경·조건·쌍 순서, E8 결과, 중복·누락, 두 경로의 확정값, 시간 분포와 워커 구간을 다시 확인한다. 필드 전체와 마지막 저장 상태 비교는 실행 중에만 한다. `checked`에는 이 별도 검산에 사용한 실행 횟수를 남긴다.
- [판정표](execution/measurements/execution.tsv)에서 E5는 100회 총시간 A/B, E6·E7은 p95 B/A다. `p99_B/A`도 쌍별 비율의 중앙값이다. `overlap`은 측정 500회 중 워커 구간이 겹친 횟수다. E7에서는 두 소유자 사이의 중첩만 센다. `control`은 한 워커 대조군, `candidate`는 해당 조건의 통과, `hold`는 보류다. E6에서 여러 크기에 걸친 판단은 [분석](../execution.ko.md)에서 구분한다.
- [재현 측정](execution/measurements/repeat/execution.tsv)은 [Chrome](execution/measurements/repeat/execution-web.json.gz), [Node](execution/measurements/repeat/execution-node.json.gz) 순서다. 저장소 보관본은 기본으로 두 번 모두 검사한다. 새 경로에 `OUT`을 설정하면 첫 실험만 검사하고 `--both`를 붙이면 `repeat`까지 읽는다. 같은 크기·세션 번호의 확정값을 두 환경과 두 측정에 걸쳐 비교한다.

## 새 빌드로 다시 측정하기

루트 의존성과 Playwright가 실행할 Chromium 계열 브라우저가 필요하다. 설치된 Chrome을 쓰는 경우 `CHROMIUM_PATH`에 실행 파일의 전체 경로를 지정한다. [실행기](run.mjs)는 매번 임시 폴더에 `tsconfig.core.json`으로 컴파일하고 공개 패키지의 경로를 이 출력에 연결해 번들을 만든다. 작업 트리의 `dist/core`는 읽거나 바꾸지 않는다. 브라우저는 로컬 주소에서만 열며 `web`은 교차 출처 격리, `plain`은 비격리 조건이다.

```sh
set -e
study=docs/features/multicore-execution/01
export OUT="$(mktemp -d)"
echo "$OUT"
node "$study/run.mjs" audit node
node "$study/run.mjs" audit web
node "$study/run.mjs" replay node
node "$study/run.mjs" compute node
node "$study/run.mjs" compute web
node "$study/run.mjs" compute plain
node "$study/run.mjs" world node
node "$study/run.mjs" world web
node "$study/run.mjs" screen web
node "$study/run.mjs" mixed web
node "$study/check.mjs" --write
node "$study/check.mjs"
unset OUT
```

측정끼리 CPU를 두고 경쟁하지 않도록 순서대로 실행한다. 화면 조건은 4 Hz로 120틱씩 10번 진행하므로 약 5분이 걸린다. 동작만 확인할 때는 `node "$study/run.mjs" compute node --smoke`처럼 짧게 실행한다. 정식 비교표에서는 이 결과를 제외한다. `OUT`을 생략하면 실행기는 `artifacts/multicore-execution/01`에 쓰고, 검사기는 이 폴더의 `measurements`를 읽는다. 새 측정의 검산에는 같은 `OUT`을 지정한다.

### 데이터 읽기

- 각 `.json.gz`는 압축한 JSON 하나다. `meta`에는 환경과 코어 파일·번들 식별자가 있다. `groups`에는 조건별 시료가 있다. 시간 배열은 정수 마이크로초다. `elapsedMs`는 빌드와 검산을 포함한 실행기 전체 시간이다.
- [계산](compute.mjs)의 E0은 A가 원래 실행, B가 직렬 일괄 처리다. E2·E3은 A가 직렬 일괄 처리, B가 워커 실행이다. E1은 전송 방법별로 500회 왕복을 5번 측정한다. `n`은 E1에서 바이트 수, E0·E2·E3에서 행 수, E4에서 월드 수다. E3의 `ops=0`은 위치와 잔량을 계산하는 별도 입력을 가리킨다.
- [녹음 재생](replay.mjs)의 `ops`는 한 녹음의 입력 수다. A는 기존 Trials의 직렬 실행, B는 워커 4개의 행 분할이다. `auto`는 예열한 풀에서 확인한 기존 선택 사유다.
- [혼합 배치](mixed.mjs)는 4개 월드가 한 틱씩 진행하는 시간을 잰다. `0`은 직렬, `1`은 월드마다 워커 하나, `2`는 월드마다 워커 두 개를 뜻한다. `1-to-2`는 4개를 동시에 처리하는 A와 2개씩 두 번 처리하는 B를 비교한다. 두 경로가 쓰는 워커는 총 4개다.
- [월드](world.mjs)의 E4는 A가 직렬, B가 상주 워커다. `elapsed`는 요청부터 전체 묶음 완료까지, `work`는 워커별 계산 시간이다. `host`는 호출 스레드의 명시적인 요청·수신·합류 구간이다. 화면 조건의 `submitted`는 틱 요청부터 첫 화면 제출까지, `late`는 예정 시각부터 그 제출까지다. `grid`는 100개 지도, `pair`는 두 마을의 WebGL 2 화면이다.
- `summary.tsv`에서 `throughput`의 A와 B는 전체 라운드의 시간 합이다. 비율은 A/B로 클수록 유리하다. 다른 쌍 비교는 B/A로 작을수록 유리하다. 시간 열은 5개 실행의 중앙값, 비율은 각 쌍에서 먼저 구한 비율의 중앙값이다. 0으로 나눠야 하는 경우에는 판정하지 않는다. 100틱 묶음의 평균은 한 틱 p95와 구분한다.
- E2·E3의 `proof`는 시간 측정과 분리한 검산이다. `intervals`는 같은 시간 원점에 맞춘 밀리초 쌍이다. 실행 구간이 겹쳤다는 증거이며 물리 코어 배정이나 CPU 점유율을 직접 측정하지 않는다. `overlap_ticks`는 E2·E3에서 12틱 중, E4에서 500라운드 중 중첩이 확인된 횟수다.

## 기존 동작 회귀 검사

```sh
node --import tsx --test \
  tests/composition-parallel.test.ts tests/composition-parallel-time.test.ts \
  tests/composition-trial*.test.ts tests/execution-clock.test.ts \
  tests/multi-world-declaration-operations.test.ts tests/multi-world-declaration-behavior.test.ts \
  tests/multi-world-messages.test.ts tests/multi-world-scheduler.test.ts \
  tests/multi-world-execution-scheduler.test.ts tests/multi-world-execution-restore.test.ts \
  tests/multi-world-snapshot.test.ts tests/multi-world-workers.test.ts
```

[반례 검사](audit.mjs)는 현재 Trials와 Execution에 직접 질의한다. [계측기](meter.mjs)의 폐쇄된 수치 실험과 [마을](village.mjs)의 독립 배치에서 현행 일반 실행기의 보장을 자동으로 상속한다고 가정하지 않는다.
