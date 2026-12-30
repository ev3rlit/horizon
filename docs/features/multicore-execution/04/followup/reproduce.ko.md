# 04 Persistent 후속 실험 검산과 재현

[후속 설계](../../experiments.ko.md#followup) · [측정 결과와 판단](results.ko.md) · [앞선 분석](../../followup.ko.md) · [기존 04 자료](../reproduce.ko.md) · [수집 조건](plan.json)

## 이미 수집한 자료 확인

저장소 루트에서 Node 24와 Python 3으로 실행한다. 새 쌍을 만들지 않는다.

```sh
d=docs/features/multicore-execution
f="$d/04/followup"
(cd "$d/04" && shasum -a 256 -c tables/observations.sha256)
node "$d/04/check.mjs"
python3 "$d/04/crosscheck.py"
node "$d/02/followup/diagnose.mjs" --check
(cd "$f" && shasum -a 256 -c tables/receipts.sha256)
node --test "$f/controls.test.mjs" "$d/02/followup/paths.test.mjs" "$d/04/check.test.mjs"
node "$f/report.mjs" --check
python3 "$f/crosscheck.py"
node "$f/rounds.mjs" --check
python3 -B "$f/test_explain.py"
python3 -B "$f/explain.py" --check
```

[검사기](evidence.mjs)는 기존 04의 원자료와 대조한다. 빌드·환경·실제 선택, 초기 및 마지막 상태, 틱과 확정 번호, 실행 이력과 필드 비트 검증 결과, 워커·예약·미결 요청·관리 바이트를 비교한다. 직렬 대조의 두 실행은 실제로 호출한 경로가 같아야 한다. A/B에는 [기존 검증](../verify.mjs)과 [판정식](../metrics.mjs)도 적용한다. [별도 검산기](crosscheck.py)는 JavaScript 코드를 호출하지 않고 압축 JSON을 십진수로 읽어 정렬 순위, 두 방향 경계, 선행 조건과 남은 횟수를 확인한다.

## 빌드 출처

[03의 동기 원본](../../03/baseline.json)과 [04의 B3](../campaigns.json)를 유지했다. 04에서 사용한 장치와 패키지 잠금 파일이 일치해야 수집할 수 있다. 복원과 번들 확인은 측정과 분리해서 실행한다.

```sh
node "$d/04/build.mjs" --restore
node "$f/prepare.mjs"
```

[번들 생성기](prepare.mjs)는 `dist/multicore-04/followup`에만 실행 파일을 만든다. 기존 월드·계측기의 B3 해시, Execution의 B1 해시를 재현한다. B3의 Execution은 이번에 같은 방식으로 묶었다. [번들 목록](bundles.json)에는 일반 실행과 진단 실행의 해시를 따로 보존한다. A/A에서만 04 측정기의 두 호출이 같은 쪽을 가리키도록 하고 시료 구간 앞뒤에 주 스레드 CPU 시각을 기록한다. 변환 대상은 실험용 진입점과 쌍을 실행하는 함수다. 제품 소스와 워커 코드는 바꾸지 않는다.

## 수집 순서와 중단 조건

아래는 이번 수집과 분석에 사용한 명령이다. 수집 로그에서 초기화 전 부하로 보류한 구간만 추출해 `busy-before-setup.json`에 보존했다. `explain.py`는 이 보관본에 한정된 사후 검산을 수행한다. 원자료가 있으면 완료한 쌍을 검산하고 재실행을 건너뛴다. 미완료·오류·일시 저장 기록이 있으면 덮어쓰지 않는다. 누적 횟수는 같은 조건의 04 기록에서 이어진다. 쌍을 시작하기 전에 `pending`을 기록하고 완료 뒤에는 임시 파일을 원자적으로 교체한다.

```sh
node --expose-gc "$f/chrome.mjs"
node "$f/series.mjs" P0
node "$f/series.mjs" P1
node "$f/series.mjs" P2
node "$f/report.mjs" --save
node "$f/rounds.mjs" --save
python3 -B "$f/explain.py" --save
```

- **Chrome**에서는 실제 계측기 번들을 연 격리 페이지에서 연속 시각 차이 8,192개와 두 시계 읽기 사이에 아무 일도 하지 않는 8,192구간을 수집한다. 최소 양의 간격과 빈 구간 p95가 모두 0.25 µs 이하일 때만 제품 측정을 연다. 시계 점검에는 제품 틱이 없다.
- **시작 전 환경**은 [5초씩 관찰](window.mjs)한다. 매초 전체 코어 유휴 비율이 70% 이상이고 1분 부하 평균이 논리 코어 수 이하이며 확인 시점에 CPU 20% 이상을 사용하는 다른 Node·빌드 프로세스가 없는 구간을 택했다. 20%는 단일 코어 기준 프로세스 표본이다. 이 수치는 이번 수집에서 경합을 피하기 위해 정한 시작 조건이다. 감독 프로세스와 조건별 새 측정 프로세스가 차례로 확인한다. 감독 프로세스의 시도는 [전체 기록](windows.jsonl.gz)과 [조건별 집계](tables/starts.tsv)에 보존한다. 실제 측정 전 두 번째 구간은 원자료의 `meta.window`에 들어간다. 두 번째 점검에서 [한 번 보류한 구간](busy-before-setup.json)은 초기화 전에 끝났다. 이후 부하가 달라져도 느린 시료나 쌍을 빼지 않는다.
- **P0**의 쌍 안에서 A와 B는 순서를 구분하는 이름이다. 10개 마을 동기는 양쪽 모두 B3 실험실에 해당하는 B 함수를 사용한다. 나머지 세 조건은 양쪽 모두 A 함수를 사용한다. 04와 같은 `--expose-gc`와 실행 전 명시적 GC, 새 상태, AB·BA·AB·BA·AB를 유지한다. 나눗셈은 50틱 예열 후 500틱, 나머지는 20회 예열 후 100회를 잰다. A/A의 4/5 반복성 점검은 제품 합격 수에 포함하지 않는다.
- **P1과 P2**는 [선행 조건](study.mjs)을 통과한 경우만 원래 A/B 번들을 사용한다. P1은 동기·미지원 풀 두 조건을 모두 요구한다. P2는 해당 직렬 대조만 요구한다. 프로필에 맞춰 실행하는 100개 마을은 발송·회신·처리·확정과 21·85번째 체크포인트를 포함한다. 대조군을 다른 쌍에서 빌리거나 A/A 비율을 빼지 않는다.
- **P3**에서는 [누적 횟수](tables/ledger.tsv)를 확인한다. 위 명령에는 제품 변경이나 05 전용 입력을 사용하는 단계가 없다.

## GC와 CPU 기록의 해석

[진단 기록](probe.mjs)의 `spans`는 예열부터 각 회의 시작·종료(ms), 이 시각을 감싼 주 스레드 사용자·시스템 CPU 시간(µs)을 순서대로 담는다. `gc`는 같은 프로세스에서 수신한 이벤트의 시작과 길이(ms), 종류와 플래그다. [분석](stats.mjs)은 본 측정에 걸친 구간만 잘라 겹치는 시간을 한 번만 센다.

- `slow`는 각 실행 안에서 p95 이상인 시료 수다. 경계와 동률을 포함한다. `rank_tick`은 그 값과 같은 최초 본 측정 시료 번호다.
- `slow_gc`는 GC 이벤트와 겹친 횟수, `slow_half_gc`는 길이의 절반 이상이 겹친 횟수다. 이벤트가 겹쳤다고 그동안 주 스레드가 모두 정지했다는 뜻은 아니다.
- `slow_low_cpu`는 주 스레드 CPU 시간이 벽시계 시간의 절반 미만인 횟수다. 입출력·동기화·작업 대기·운영체제 선점을 구별하지 못한다. `slow_both`는 GC가 겹치면서 CPU 사용도 낮았던 횟수다. 앞의 두 집단에 중복된다.
- `arm_other_fraction`은 한쪽 실행 전체에서 기기의 사용 중인 CPU 시간에서 실험 프로세스 시간을 뺀 뒤 기기의 전체 CPU 시간으로 나눈 근삿값이다. 초기화·검산·종료를 포함한다. CPU 표본의 해상도와 관찰 시각 차이 때문에 짧은 구간에서는 오차가 크다. 특정 프로세스의 간섭으로 단정할 수 없다.

## 시간 측정 없이 다시 계산한 값

[마을 재구성기](rounds.mjs)는 Node 24의 TypeScript 읽기 기능으로 [마을 규칙](../../../../../examples/multi-world-runtime/lab/settlement.ts)을 불러온다. 86틱 뒤 분기하고 20틱 예열과 100틱의 본 측정을 같은 순서로 재구성한다. [기존 동기 대조](../world.mjs#L16)의 스냅샷·로그 해시와 직렬 세션의 기준 이력 해시, 틱과 확정 번호를 확인한다. 실제 엔진과 워커를 실행하지 않는다.

- [마을별 작업량을 합친 표](tables/villages.tsv)의 `active`는 행동 시각에 이른 주민 수, `changed`는 직전 상태에서 필드가 하나 이상 달라진 행 수, `decisions`는 새 결정 수다. `commit`은 직렬 세션의 라운드 직후 번호다. `serial`과 `sync`의 `us`는 같은 라운드에서 열 번 실행한 시간의 중앙값이다. `tail`과 `top2`는 그 라운드가 각 실행에서 p95 이상 및 두 번째로 큰 값 이상인 횟수다.
- [순서별 총시간](tables/times.tsv)은 본 측정 시간만 더한다. `second_first`는 실제로 뒤에 실행한 쪽을 앞쪽으로 나눈 값이다. [원래 쌍별 표](tables/pairs.tsv)는 실행 순서에 관계없이 지연 비율 B/A, 처리량 A/B를 사용한다.
- [사후 분석](explain.py)은 [순위와 민감도](tables/rank.tsv), [조건별 집계](tables/tails.tsv)와 [주 스레드 CPU 비율이 낮은 시료](tables/low-cpu.tsv)를 재현한다. `excess`는 빠른 쪽 p95의 1.05배를 넘는 느린 쪽 시료 수에서 본 측정 개수의 5%를 빼고 0 미만이면 0으로 놓은 값이다. 두 방향 모두 확인한다.
- `p50_ok`, `p95_ok`, `cpu95_ok`는 각각 두 경과 시간 분위수와 주 스레드 CPU 시간 p95에 같은 범위를 적용한다. `less_50_ok` 등은 각 시료에 `max(0, 경과 시간 − 중첩 시간 × 0.50)` 등을 적용한 뒤 양쪽 p95를 모두 다시 구한다. **판정에는 원래 경과 시간의 p95만 쓴다.**
- `last10_slower`는 마지막 열 시료 중앙값이 처음 열 시료 중앙값보다 큰 실행 횟수다. `prior_us`는 이전 04의 해당 빌드에서 같은 쪽 5회, `aa_us`는 이번 대조 10회의 실행별 p95 중앙값이다. 실행 시점과 계측이 다르고 Execution은 빌드도 달라 이 둘의 차이를 제품 개선량으로 쓸 수 없다.
