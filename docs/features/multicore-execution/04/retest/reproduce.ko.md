# 04 재측정 기록 검산

[결과와 중단 지점](results.ko.md) · [판정 규격](../../02/measurement/plan.json) · [사전 등록](registration.json) · [종료 시각과 파일 지문](tables/closure.json)

## 보관 자료에서 판정 재현

멀티코어 워크트리 루트에서 Node 24.18.0과 Python 3으로 실행한다. 아래 명령은 엔진·브라우저를 기동하거나 시계를 다시 측정하지 않는다. 테스트에서 사용하는 시각과 경합 값은 보관 자료 또는 모의 입력이다. 강제 종료 시험은 임시 디렉터리에 원장을 쓴 시험용 자식 프로세스에만 적용한다.

```sh
d=docs/features/multicore-execution
m="$d/04"
f="$m/followup"
r="$m/retest"
q="$d/02/measurement"
(cd "$m" && shasum -a 256 -c tables/observations.sha256)
(cd "$f" && shasum -a 256 -c tables/receipts.sha256)
(cd "$r" && shasum -a 256 -c tables/receipts.sha256)
node "$r/report.mjs" --check
python3 -B "$r/crosscheck.py" --check
node --test "$r"/*.test.mjs "$q/model.test.mjs" "$m/check.test.mjs" "$f/controls.test.mjs" "$d/02/followup/paths.test.mjs"
python3 -B "$r/test_crosscheck.py"
python3 -B "$f/test_explain.py"
```

- [원장 검사](journal.mjs)가 파일 지문과 사건 순서를 확인한다. [실행 기록 재생](replay.mjs)은 사전 등록과 장치, 검사 결과를 읽어 어느 단계에서 멈췄는지 확인한다. [결과 집계](report.mjs)는 9개 조건의 선행 조건과 횟수를 대조하고 네 개의 파생 표를 다시 계산한다.
- [Python 검산](crosscheck.py)은 JavaScript를 호출하지 않는다. 등록한 시드에서 300개 쌍의 순서를 다시 만들고 원자료와 이전 장부를 읽는다. 연속 시각의 양수 개수를 N이라고 하면, 큰 값부터 정렬한 `floor(N/20)+1`번째가 p95다. 초과 개수의 20배가 N보다 큰지도 별도로 확인한다. 빈 구간은 0을 포함한다.
- 두 계산기는 이번 **호스트 시계 중단** 결과를 확인한다. 추가 실행·원인 교체·불일치가 있으면 거절한다. 새 제품 시료가 생긴 실험에는 별도 검산이 필요하다.
- Node 58개, Python 8개가 통과했다. [수집기 시험](retest.test.mjs)은 순서·선행 조건·횟수 한도, 부하 관찰, 원장 기록 직후 강제 종료, 누락·중복·배치·상태 변조를 검사한다. [시각 변환 시험](clock.test.mjs)은 원자료로 구성한 모의 시각과 409개·410개 경계를 사용한다. [Python 반례](test_crosscheck.py)는 시드·경로·중단 사유·원자료를 바꾼 복사본을 거절한다.

예상 결과는 Node 양수 p95 417 ns, 기존 Chrome 양수 p95 5,000 ns, 추가 0쌍, 누적 810쌍이다. 표본별 장부 대신 [조건별 사용량](tables/ledger.tsv)을 남겼다. 실제로 시작한 쌍이 없기 때문이다.

## 원본 빌드와 계측 변경 확인

수집 전에 기존 [복원 절차](../followup/reproduce.ko.md)를 따랐다. 기존 P0·A·B1·B2·B3 산출물이 남아 있는 워크트리에서는 다음 명령으로 번들까지 대조할 수 있다. 이 명령은 `dist` 아래의 계측용 번들을 다시 만든다. 새 쌍을 실행하지 않는다.

```sh
d=docs/features/multicore-execution
node "$d/04/build.mjs" --verify
node "$d/04/followup/prepare.mjs"
node "$d/04/retest/prepare.mjs" --check
```

[번들 조립](prepare.mjs)은 기존 B3 원본과 진단용 번들의 해시를 확인한다. 일반 비교에는 각 실행 전체를 둘러싼 호출 하나를 바꿔 대조 경로와 부하 관찰을 연결한다. 개별 틱의 타이머와 워커 바이트는 유지한다. 별도 진단에는 기존 CPU·GC 계측 경로를 쓴다. [검증기](evidence.mjs)는 원래 04의 한 실행 검증 함수를 메모리에서만 공개해 재사용한다. 기존 5쌍 집계는 보관 자료에만 적용한다.

## 이번 실행의 범위

[순서](schedule.mjs)와 [수집기](measure.mjs)의 해시를 등록한 후, macOS에서 `ps`와 `pmset`을 조회할 수 있는 환경에서 `node --expose-gc docs/features/multicore-execution/04/retest/measure.mjs --start`를 한 번 호출했다. 요청 시각부터 준비와 검산까지 한도에 넣었다. [환경 검사](environment.mjs)는 호스트 시계를 먼저 보며 중단 조건을 충족하면 대기나 제품 실행으로 넘어가지 않는다.

[등록 시각과 중단 사건](data/events.jsonl)은 같은 등록으로 새로 시작하거나 재개할 수 없는 종료 상태다. 원자료나 원장을 지우고 다시 실행하지 않는다. 검산에 필요한 입력은 [시계 기록](data/host.json.gz)과 [이전 Chrome 기록](../followup/data/clock.json.gz)이다. [이번 파일 지문](tables/receipts.sha256)과 종료 기록은 실험 중단 이후 재작성하지 않는다.
