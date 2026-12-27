# 멀티 월드 강화학습 05 Ultra 최종 교차 검증

2026-12-27 · [진행 기록](simulation-progress.ko.md) · [03 구현](simulation-03.ko.md) · [04 측정](simulation-04.ko.md) · [05 원자료](../../measurements/simulation/05/)

**P0~P5의 두 자리 아레나, 로컬 워커, Python gRPC 경로가 교차 검증을 통과했다.** 03·04·05의 평가 24경기를 각각 재생해 1,993개 결정의 입력, 상태, 사건 순서, 관측, 마스크, 보상과 종료를 대조했다. 04에서 정한 64개 월드·2워커 고정 재생의 64행 채택을 유지한다. 학습 후 승률 향상은 확인되지 않았다. 저장소 전체에는 기존 문서 링크와 공개 API 분류 문제가 남아 있다.

기준 커밋은 `989632ad`다. `world-hosting`의 기존 추적 변경 12개 및 미추적 파일 24개를 포함한 상태에서 Execution 시계를 시험했다. 커밋 파일만 별도 경로에 풀어 고정 시계를 시험했다. 두 환경의 Node.js는 24.18.0이다. Python 3.13.7과 의존성 버전은 [학습 기록](../../measurements/simulation/05/train.json)에 있다. 05에서 실시간 성능 쌍을 추가하지 않았다.

## 반례와 수정 결과

| 경로 | 재현한 오류 | 수정 후 판정 |
| --- | --- | --- |
| [저장본 복원](../../../packages/engine/src/simulation/driver.ts) | 시드 71의 첫 공격 저장본에서 기술 번호 77, 잘못된 시전자, Execution 소유자와 다른 세대가 통과했다. | 닫힌 구간의 입력·누름·사건과 소유자를 검사한다. 손상 15종을 거부하고 원본을 그대로 진행했다. 고정 시계는 독립 소유자 커서가 없어 세대 대조를 뺀 14종이다. |
| [Python 세션](../../../examples/training/python/client.py) | 요청 42 확정 후 세션이 사라지면 정리 오류가 결과 조회의 원래 오류를 가렸다. | 호출자에게 `NOT_FOUND training.session`을 전달하고 정리 오류를 덧붙인다. 본문이 성공했을 때 정리 오류는 계속 전파한다. |
| [고정 입력 비교](../../../examples/training/experiment.mjs) | `cooldownTicks_71_blue`의 첫 변화가 결정 종료인 12틱으로 기록됐다. | 두 경로 모두 세대 1·에피소드 1·결정 1의 2틱에서 `state.blue.cooldown`이 0.5초에서 0.4초로 달라진다. 거부한 입력 이후의 상태는 비교하지 않는다. |
| [채택 판정](../../../examples/training/compare.mjs) | 04 원자료 사본에서 격리 실행 표시를 꺼도 5쌍 채택이 가능했다. | `plan.isolated === true`인 기록만 채택 후보로 인정한다. 원본은 통과하고 비격리 사본은 제외한다. |

## P0과 P1 · 단일 경기와 복원

[독립 대조 시험](../../../tests/simulation/arena-crosscheck.test.mjs)과 [기존 결정 시험](../../../tests/simulation/decision.test.ts)을 실행했다. [진행·초기화·회수 기록](../../measurements/simulation/05/crosscheck.json)에 시계, 입력 순서, 추적 여부, 실제 사건을 남겼다.

- 시드 71, 양쪽 체력과 피해량 1에서 청·적 제출 순서를 바꿨다. 순차 계산에서는 먼저 공격한 쪽이 이기고 공동 판정에서는 2틱에 둘 다 체력 0으로 무승부 한 건이다. 제어기만 바꿔도 전체 프레임이 같다. 행동 순서가 다른 제어기는 호출 전 거부한다.
- 1초에 물리 120회, 판정 60회, 결정 10건이다. 수동·최대 속도 및 합성한 24·60·144 fps에서 일치했다. 닫힌 100,000 µs는 거부하고 108,333 µs 입력을 116,667 µs에 한 번 판정했다. 누락·NaN·금지 행동·낡은 토큰, 중단 후 재개와 중복 통지 시험도 통과했다.
- 4·12틱 승리의 물리와 판정은 각각 4·2회와 12·6회다. 최종 관측·보상은 한 번이고 이후 요청은 없다. 12틱의 손계산은 `1 + (20 − 5) / 100 − 0.01 × 0.1 = 1.149`다.
- 투사체와 쿨다운이 남은 저장본을 JSON으로 왕복했다. 원본·복원본·두 분기·새 워커에서 후속 10결정의 상태, GAS, 난수, 관측, 평가와 사건을 비교했다. 새 소유자의 세대만 맞췄다. 시작 사건·저장 전 피해 재지급과 분기 외부 통지는 0건이다. 같은 키 100회 초기화, 잘못된 교체 거부, 기존 비용 20과 초기화 성공 대상만 25도 확인했다.
- 단독 GAS 체크포인트, 표준 월드 저장과 예측 분기, 아레나 전용 저장본의 워커 복원을 각각 확인했다. 일반 월드의 미지원 외부 프로세서는 `world.unsupported`로 남는다. 저장본에는 모든 과거 관측과 입력이 없으므로 전체 이력의 진위를 보증할 수 없다.

## P2 · 지속형 풀과 장애

[직렬 비교기](../../../tests/simulation/pool-crosscheck.test.mjs)는 워커 결과 조립을 거치지 않는다. 64개 월드에서 2·4워커와 1·16·64행을 조합했다. 각 조합에서 첫 결정 뒤 슬롯 2만 초기화하고 다음 결정을 실행했다. 초기화 390건과 전이 768건에서 워커의 실제 체크포인트를 직렬 소유자와 대조했다. 관측 변화에 따라 해당 슬롯의 공격이 대기로 바뀌었다.

| 시드 71의 요청 행 | 청·적 행동 | 완료 | 다음 요청 |
| --- | --- | --- | --- |
| A | 3, 0 | 12틱 | 두 좌석 |
| B · 청팀 체력 1 | 0, 1 | 2틱, 16,667 µs에 적팀 승리. 시전·적중·종료, 청팀 체력 0과 보상 −1.0101666667 | 없음 |
| C | 0, 15 | 12틱 | 두 좌석 |

응답을 역순으로 받아도 완료는 A·B·C 순서다. 전이 3건, 다음 결정 2건, 종료 1건이다. 다음 호출은 4행이고 전부 종료한 뒤 호출은 없다. B만 초기화하면 두 자리 입력이 전이 한 건이 된다. 확정 전후에 워커를 종료하고 지연 응답을 두 번 재주입했다. 복구 2건, 불확실해 폐기 1건, 미실행 취소 1건, 재사용 4건이며 잘못 연결되거나 중복 적용된 전이는 없었다. 1,000회 대여 후 닫으면 워커·월드·구독·대기·대여가 모두 0이다.

## P3 · gRPC, 학습과 재투입

[장애 주입](../../../examples/training/verify-faults.mjs)과 [Python 검사](../../../examples/training/python/test_faults.py)는 실제 루프백으로 실행했다. 장애 주입은 직렬 아레나와 실제 세션 레지스트리를 쓰고, [배치 검사](../../../examples/training/verify-batches.mjs)와 모델 평가는 실제 워커를 쓴다.

- 1·64행에서 접수 전 취소하고 세션을 닫은 뒤 도착한 요청은 0틱이다. 확정 후 취소·기한 초과·세션 소실은 행마다 12틱과 청팀 보상 0.119가 한 번 발생했다. 동일 요청 재전달, 같은 ID의 다른 내용, 잘못된 규격과 행 대응을 검사했다. 확정 결과를 찾을 수 없으면 학습 표본을 반환하지 않는다. 별도 A·B·C 시험에서 응답이 유실된 요청 42를 조회해 세 전이를 회수했다. 중복 여부는 서버 전이와 클라이언트에 전달한 행으로 확인했다.
- 숨은 대상, 동거리 정렬과 27개 행동을 대조했다. 공격만 금지하면 허용 18개·금지 9개다. 검사기용 대체와 엔진의 직접 거부를 구분했다. 실제 학습·평가의 금지 기술 대체는 0건이다.
- 60초인 7,200틱에서 수집 제한만 도달하면 Gymnasium의 `truncated`, 같은 틱 승리는 `terminated`다. SB3의 제한·승·패 순서에서 `TimeLimit.truncated`는 참·거짓·거짓이다. 버퍼를 재사용해도 패배 관측의 체력 0과 초기화 후 100이 각각 0과 1로 유지됐다.
- CPU에서 MaskablePPO를 시드 71~78, 월드 4개, 64전이로 한 번 갱신했다. 행동 가중치 최대 변화는 0.00239991이다. [갱신 전](../../measurements/simulation/05/before.json)과 [갱신 후](../../measurements/simulation/05/after.json)의 통계와 ZIP 해시를 남겼다. ZIP은 로컬 `examples/training/python/runs/05-final/`에 두었다.
- 새 Python 프로세스에서 시드 2147483719·2147483720과 좌석 교환으로 [24경기](../../measurements/simulation/05/evaluation.json)를 실행했다. [단독·복구·배치](../../measurements/simulation/05/verify.json)의 1,993결정이 같았다. 단독과 배치의 StepBatch는 1,993회와 100회, 응답 유실 복구의 조회는 한 번이었다. 별도 72경기에서는 64개와 8개로 나눠 720전이를 처리했다.
- [독립 재집계](../../../tests/simulation/evaluation-crosscheck.test.mjs)에서 규칙 AI 상대 성적은 4패에서 2무 2패로 바뀌었고 승률은 모두 0%다. 고정한 갱신 전 모델 상대는 전후 각각 4경기 모두 제한 종료로 유효 승률이 없다. 과거 정책은 평가에만 썼다. 장치 입력 상대 규칙 AI는 4승, 갱신 모델은 4회 제한 종료다. 저장 입력 외에 `--live`의 8경기에 표준 입력으로 대기 596회를 자동 공급했다. 실시간 사람 대전, 자기 대전 학습, GPU 학습, ONNX 변환과 출력 일치, 원격망 및 Python 3.10의 정리 오류 기록은 시험하지 않았다.

## P4 · 첫 차이와 집계

[03의 선언·정수 행동](../../measurements/simulation/03/study.json)만 읽어 [독립 시험](../../../tests/simulation/study-crosscheck.test.mjs)에서 한 틱씩 진행했다. 피해는 상대 체력 변화로, 점수는 양쪽 체력 차이·경과 시간·승패로 계산했다. 2워커의 [새 보고서](../../measurements/simulation/05/study.json)와 비교한 16경기 728결정이 일치했다. 기준, 공격력 +10%, 쿨다운 −20%, 속도 +15%가 각각 4무로 유효 16·실패 0·누락 0이다.

- 시드 71과 72, 양쪽 좌석의 12개 비교에서 고정 입력과 정책 재실행 모두 공격력·쿨다운은 2틱, 이동 속도는 13틱에 처음 달라졌다. 기존 04의 고정 입력 기록에는 각각 12·12·24틱이 남아 있다. [CLI의 한 행](../../measurements/simulation/05/first.json)과 Chrome 에디터에서 같은 사건·입력 전 관측·결정 종료 프레임·보상을 확인했다.
- 승리 가중치만 0·1·2로 바꾼 재채점에서 월드 진행은 0회다. 37번째 공격을 대시로 바꾼 분기는 433틱에서 갈렸다. 대기·공격·대시를 비교한 후 선택한 입력만 원본에 한 번 전달했다. 별도 규칙 변경에서 쿨다운 0을 60틱으로 늘리면 두 번째 고정 입력이 `simulation.mask`로 거부된다.
- 학습 지도 장애물을 2개에서 4개로 바꾼 뒤에도 평가 지도와 과거 상대의 고정 입력을 재생한 결과가 같다. 이 시험은 환경 격리를 확인한다. 실제 정책 재로딩은 P3에서 확인했다.

## P5 · 배치 채택 범위

[실제 Python 응답](../../measurements/simulation/05/crosscheck.json)과 독립 직렬 실행을 비교했다. 64개 월드, 시드 70~133, 역순 슬롯, 양쪽 27개 행동을 사용하고 B만 종료시켰다. 워커 2개와 4개에서 각각 다음 결과가 나왔다.

| 배치 행 수 | Python StepBatch | 서버 처리 요청 | 전이 | 누락·중복 |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 64 | 64 | 64 | 0 |
| 16 | 4 | 4 | 64 | 0 |
| 64 | 1 | 1 | 64 | 0 |

6조건의 384전이와 초기화까지 768프레임을 확인했다. [Python 표준 라이브러리 검산](../../../tests/simulation/test_measurements.py)도 [03의 한 결정](../../measurements/simulation/03/64.json), [04의 조건별 기록](../../measurements/simulation/04/matrix.json), [1,024개 월드](../../measurements/simulation/04/scale.json), [5쌍](../../measurements/simulation/04/paired.json)을 통과했다. 비교기의 기존 판정값은 계산을 마친 뒤 읽었다.

| 04 사전 조건 | 05 독립 검산 |
| --- | --- |
| 5쌍 중 4쌍 이상 우세 | 매회 전이 수를 경과 초로 나눈 결과 5쌍 우세, 총 1,855,808전이 |
| 중앙값 차이가 기준 범위 초과 | 975.53 → 5,238.24전이/초, 차이 4,262.70 > 범위 537.39 |
| 후보 요청 p95가 250 ms 이하 | 실행별 p95 중 최대 16.03 ms |
| 후보 합산 RSS가 2 GiB 이하 | 최대 989,855,744 B, 944 MiB |

격리 프로세스, 예열 10초 이상, 각 60초 이상, Apple M1 Max 32 GiB의 로컬 고정 입력 재생에서 64행을 채택한다. 5.37배는 이 부하의 처리량 비율이다. 개별 요청 지연은 늘었다. 실시간 장치 입력과 소형 서버의 모델 평가는 기본 1행을 유지한다. 16행과 4워커는 기능을 확인했으며 처리량 우위 판정은 보류한다. 대규모 장시간 안정성과 다른 장치의 속도도 판정하지 않았다. 256개 월드에서 일부 공유 프로세스가 2 GiB를 넘은 사례와 1,024개 월드의 짧은 10결정 시험은 [04의 메모리 기록](simulation-04.ko.md#메모리와-확대-시험)에 남아 있다.

## 재현과 회귀 결과

저장소 루트에서 Node.js 24와 [Python 환경 준비](../../../examples/training/python/README.md#준비)를 사용한다. 첫 묶음은 로컬 모델 없이 실행한다. Chrome 시험은 설치된 Chrome을 헤드리스로 실행한다. 아래에서 별도로 실패를 표시한 명령 외에는 종료 코드가 0이었다.

```sh
npm run check
SIMULATION_BROWSER=chrome SIMULATION_EVIDENCE=1 npm run test:simulation
python3 -B tests/simulation/test_measurements.py
node examples/training/compare.mjs docs/measurements/simulation/04/paired.json
npm run package:core
node tests/simulation/installed.mjs
npm run test:world-runtime
npm run test:hosting
npm run test:network
node --import tsx --test tests/execution-clock.test.ts tests/gameplay/checkpoint.test.ts tests/metrics-worlds.test.ts
```

```sh
D="$PWD/examples/training/python"
export H6_PYTHON="$D/.venv/bin/python" PYTHONPATH="$D/generated"
R="$(mktemp -d)"
"$H6_PYTHON" -m pip check
npm run test:simulation:grpc -- --wire
npm run test:simulation:grpc
node --import tsx examples/training/verify-faults.mjs --wire
node --import tsx examples/training/verify-faults.mjs
node --import tsx examples/training/verify-batches.mjs
node --import tsx examples/training/verify-learning.mjs --out "$R/models"
node --import tsx examples/training/replay.mjs --evaluation docs/measurements/simulation/05/evaluation.json --limit 1200 --out "$R/replay.json"
npm run sample:simulation -- --workers 2 --out "$R/study.json"
node examples/training/inspect.mjs "$R/study.json" --match cooldownTicks_71_blue --tick 2
```

장치 입력 경로를 따로 확인할 때는 다른 터미널에서 `node --import tsx examples/training/server.mjs --port 50051 --capacity 1 --workers 2 --limit 1200`으로 호스트를 연다. 위 학습 결과를 복사한 디렉터리에서 다음 명령으로 최대 800번의 대기 입력을 공급한다. 종료 후 호스트를 닫는다.

```sh
mkdir "$R/live"
cp "$R/models"/{train.json,before.json,before.zip,after.json,after.zip} "$R/live/"
node -e 'process.stdout.write("0\n".repeat(800))' | "$H6_PYTHON" "$D/evaluate.py" 127.0.0.1:50051 --out "$R/live" --live
node --import tsx examples/training/replay.mjs --evaluation "$R/live/evaluation.json" --limit 1200 --out "$R/live-trace.json"
```

### 통합 검사 결과

- 워크트리와 커밋 사본에서 각각 시뮬레이션 51개와 [외부 설치본](../../../tests/simulation/installed.mjs) 3개가 통과했다. 설치본은 TS 로딩을 끄고 공개 JS 두 경로와 실워커 두 개를 사용했다. 쿨다운·투사체가 있는 48틱 경기에서 체력 95·88, 체크포인트 이후 한 결정 복구, 낡은 토큰 거부와 종료 후 자원 0을 확인했다. 05 평가를 재생한 두 환경의 JSON이 바이트 단위로 같았다.
- 월드 111개, 호스팅 209개, 네트워크 47개, Execution·GAS·메트릭 32개, Python 독립 검산 3개가 통과했다. 기존 검토 문서의 인라인 시험 3개·4개 및 회귀 73개도 통과했다. 일부 시험이 겹치므로 수를 합산하지 않는다.
- `npm test`는 2,218개 중 2,217개 통과, 문서 상대 링크 검사 한 건 실패로 종료 1이다. `node --import tsx --test tests/docs.test.ts`에서 시작과 종료 시점의 끊어진 링크 목록을 정렬해 비교했다. 워크트리 59건, 선행 미추적 파일이 없는 커밋 사본 112건으로 각각 동일했다.
- 워크트리의 `npm run check:public-api`는 기존 Execution 진입점 1개와 worlds 심볼 22개에 대한 미분류 진단으로 종료 1이다. 시작 상태의 사본과 출력이 동일했다. 커밋 사본에서 루트와 gRPC 패키지 의존성을 준비하고 `(cd packages/compose && node ../../scripts/prepare-engine.mjs)`를 실행한 뒤 공개 진입점 98개와 타입 검사가 통과했다.
