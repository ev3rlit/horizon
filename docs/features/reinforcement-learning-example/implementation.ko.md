# Spellimals 03 Ultra 통합 구현과 검증

[첫 경기부터 실행하기](../../../examples/spellimals/learning/guide.md) · [02 설계와 기대값](contract.ko.md#acceptance) · [진행 기록](progress.ko.md) · [04 측정과 개선](prompt.ko.md#measure)

2026-12-27 · `feat/spellimals-rl` · 시작 `main`의 `9d146ca7` · 통합 실행 판본 `75f60174`

**한 번의 선택이 어디서 소비되는지 확인했다.** 학습은 네 방에서 각각 한 번씩 전투를 진행한다. 추천은 읽기 전용이다. Chrome에서 시드 47341의 모델 추천 15를 조회하고 대상을 식빵에서 곶감으로 바꿨다. 적용 전 확정은 0건, 적용 뒤에는 실제 행동 16과 원래 추천 15가 한 기록에 남았다. 같은 화면의 기존 자동 선택은 8이다.

## 재현 방법

[설치와 실행 안내](../../../examples/spellimals/learning/guide.md)를 따른다. 작업한 사본에서 실행 결과는 `artifacts/spellimals-learning/03`에 있다. 새 사본에서는 안내처럼 새 폴더를 사용한다. 모델과 가상환경, 빌드, 실행별 기록은 Git에 넣지 않는다.

```sh
S=examples/spellimals
L=$S/learning
PY="$PWD/$L/python/.venv/bin/python"
R=artifacts/spellimals-learning/03
npm --prefix "$S" run learning:test
node --import tsx docs/features/reinforcement-learning-example/contract.check.mjs "$R/spec/space.json"
"$PY" "$L/python/test_wire.py" --spec "$R/spec"
"$PY" "$L/python/test_policy.py" --spec "$R/spec" --run "$R/run"
npm --prefix "$S" run build
PYTHON="$PY" node --import tsx "$L/browser.test.mjs" --spec "$R/spec" --bundle "$R/run/after"
node --import tsx "$L/record.ts" wire "$R/run/records.ndjson"
node --import tsx "$L/record.ts" verify "$R/finals.ndjson"
node "$L/rescore.mjs" "$R/pair.ndjson" 0
```

`learning:test`의 31개가 통과했다. Python, Chrome과 아래의 기존 회귀 시험은 그 수에 포함하지 않았다. 저장소 루트에서 `npm run check`와 `npm run build:core`도 통과했다. 브라우저·HTTP·gRPC·Torch 시험은 Chrome 실행과 로컬 통신이 허용된 환경에서 진행했다.

## 인수 시험 18개

모든 행의 결과는 03의 구현 판정이다. 모델 선택, 실제 사용자의 성공률, 성능의 판정 시점은 별도다.

| 시험 | 입력과 기대값 | 결과와 재현 근거 |
| --- | --- | --- |
| P0-A | 47341의 첫 8·0에서 이후 각자 자동 선택 | **통과**. [수동과 직접 적용](../../../examples/spellimals/learning/draft.test.ts)의 손패·묶음·피해가 일치했다. 행동열은 [8,2,0,1]과 [0,2,0,2]이고, 과거 라운드의 보고서는 거부됐다. |
| P0-B | 첫 42칸에서 유효한 일곱 칸과 나머지 | **통과**. 0·8·9·10·15·16·17만 허용했다. [선택 함수](../../../examples/spellimals/learning/draft.ts)는 금지 35칸과 범위 밖·소수 입력 뒤 원본을 유지했다. 다음 8이 동일했다. |
| P0-C | 네 번째 두 장, 102의 마지막 합류 | **통과**. 첫 8 경로는 ice/0과 pact-frenzy/2, 첫 0 경로는 ice/1과 pact-frenzy/3이다. 누락·중복·새 동물 대상은 거부했다. 102에서는 일곱 마리로 636틱 만에 승리했다. |
| P1-A | [설계 검산기](contract.check.mjs)로 설치본의 공간과 대조 | **통과**. 아침 한 자리, 1,694개 관측, 42개 행동의 해시 `9c8f5659…`가 일치했다. 순서 오류는 대여 전 거부, 잘못된 폭은 미확정 격리 후 새 세션에서 회복했다. |
| P1-B | 초기 점수·틱·시각 0, 네 선택을 다음 전투에 대응 | **통과**. [공개 세션 시험](../../../examples/spellimals/learning/task.test.ts)의 첫 8은 1,413틱·23,550,000µs·−0.1이다. 두 경로의 마지막 시각은 114,966,667µs와 123,766,667µs다. 초기 1,662틱·비증가 시각은 거부했다. |
| P1-C | 2,100틱과 일곱 마리 종료 | **통과**. 5라운드에서만 종료했다. 일곱 마리 원본, 빈 손패, 모두 거짓인 마스크를 보존했다. 추가 행동 거부 뒤 초기화한 세대에서 이전 토큰을 거부했다. |
| P2-A | 47341·102·110000·110001을 D,B,A,C 순서로도 요청 | **통과**. [직렬과 두 스레드](../../../examples/spellimals/learning/host.test.ts), [실제 Python gRPC](../../../examples/spellimals/learning/python/test_wire.py)에서 준비 4행과 전이 16행이 일치했다. 누락·중복은 게시 전 검출했다. |
| P2-B | 확정 직후 응답 유실, 결과 조회와 재전송 | **통과**. 같은 요청의 추가 확정은 0회였다. 내용 충돌, 과거 토큰, 16건 보관 범위 밖의 요청은 각각 거부했다. [전송 재현](../../../examples/spellimals/learning/host.md) |
| P2-C | B만 먼저 초기화, A 처리 중 워커 종료 | **통과**. A의 미확정 행을 격리하고 D의 1,413틱을 보존했다. 검증한 기록까지 재생하고 손상·누락은 거부했다. 닫은 뒤 방·워커·대여·진행 중 작업은 모두 0이었다. |
| P3-A | CPU 모델 71, 여정 101000~101015 | **통과**. [훈련](../../../examples/spellimals/learning/python/train.py)에서 준비 16회, 전이 64건, 끝의 복원 4행, 통계 관측 68개였다. 금지 행동 대체 0회, 출력층 최대 절대 변화량 0.00230589276. 금지 행동 주입은 쓰기 전에 중단했다. |
| P3-B | 호스트 종료 후 새 Python에서 단건·배치 추론 | **통과**. [재로딩](../../../examples/spellimals/learning/python/bundle.py)에서 갱신 전후 각각 점검 입력 64개의 행동이 저장 직전과 같았다. |
| P3-C | 명세·마스크·통계·모델 손상 및 모델 부재 | **통과**. [변조 시험](../../../examples/spellimals/learning/python/test_policy.py)은 첫 추론 전에 불일치를 검출했다. 관리형 호스트는 이전 게임 판본으로는 한 행도 열지 않았다. 추천이 없어도 직접 선택과 기존 자동은 동작했다. |
| P4-A | 조회·대상 변경·취소와 한 번 적용 | **통과**. [실제 Chrome 시험](../../../examples/spellimals/learning/browser.test.mjs)에서 행동 15를 16으로 바꿔 적용했다. 응답 누락과 유효한 0을 구분했다. |
| P4-B | 같은 손패에서 카드 변경, 지연·역순·단절·더블클릭 | **통과**. 늦은 대상을 폐기하고 2초 초과 후 직접 선택했다. 중복 확정은 0건이다. 느린 한 경기 관전과 닫은 뒤의 8전이가 직렬 경로와 일치했다. [조작과 관전](../../../examples/spellimals/learning/play.md) |
| P4-C | 첫 차이, 전부 같음, 마지막만 다름 | **통과**. 47341에서 자동 8과 모델 15의 다음 전투는 1,413틱과 1,393틱, 마지막은 1,754틱과 1,591틱이었다. 두 경로 모두 최종 패배했다. [동일한 네 선택과 끝에서 갈린 경우](../../../examples/spellimals/learning/compare.test.ts)도 검증했다. |
| P5-A | 1~4라운드와 최종 피해를 따로 검산 | **통과**. [기록 시험](../../../examples/spellimals/learning/record.test.ts)에서 피해 1 차이를 검출했다. [재채점기](../../../examples/spellimals/learning/rescore.mjs)는 전투 없이 두 합계 −0.9·−0.7을 모두 −1로 계산했다. |
| P5-B | 커밋에서 새로 꺼낸 사본으로 재현 | **통과**. 새 설치에서 학습·모델 재투입·브라우저 변경·독립 검산까지 실행했다. 아래에 사본별 차이와 회귀 결과를 기록했다. |
| P5-C | 잘못된 승수와 참여자 분모 검출 | **통과**. [합성 승수](../../../examples/spellimals/learning/evaluate.test.ts)는 자동 30승, 갱신 전 [32,28,32], 갱신 후 [36,34,35]에서 두 건만 기준을 충족했다. 중복·누락을 거부했다. [참여자 시험](../../../examples/spellimals/learning/participants.test.mjs)은 도움·시간 초과를 분모에 남기고 미참여·자동화를 별도 처리했다. |

## 첫 이식에서 막힌 곳

- **탐색.** 17시 42분 34초에 별도 작업 사본을 열었다. 빌드 중 첫 조회에는 색인이 없었다. `npm run build:core` 이후 프로젝트 `dist/core/api.json` 형식 3, `84f41c6d…`에서 `describe api trainingSessions --module hosting`과 `describe api roomWorkers --module hosting/workers`가 성공했다. `find example --api everlight-engine/hosting#trainingSessions`는 0건이었다. 설치본 선언과 기존 세션·방 시험을 함께 확인했다.
- **수정.** 17시 44분 20초에 [01의 타입 오류 3건](analysis.ko.md#discovery)을 재현했다. [예제 설정](../../../examples/spellimals/tsconfig.json)에서만 루트 별칭을 비워 `gameplay`와 `gameplay/spells`가 같은 설치본을 가리키게 했다. `tsc -p examples/spellimals --noEmit --traceResolution`에서 두 경로가 모두 배포본으로 해석됐다. 루트 별칭과 엔진 런타임은 변경하지 않았다.
- **시간.** 최초 선택 코드 파일 생성 17시 45분 07초, [공개 대여 시험](../../../examples/spellimals/learning/task.test.ts) 완료 17시 48분 15초다. 준비·탐색 약 2분 33초, 첫 작성부터 직렬 시험 완료까지 3분 08초다. 전자는 npm 설치 약 14초, 후자는 직렬 시험 약 6.2초를 포함한다. Git과 로컬 기록 파일 시각으로 복원한 병행 작업의 경과 시간이다. 다른 개발자의 독립 수행 시간으로 쓰지 않는다.
- **재사용.** 신규 엔진 내부 경로 직접 참조 0건, 원본 카드·전투·성장 규칙 복제 0건, Python의 필드·행동 목록 재작성 0건이다. [원본 지원 계산](../../../examples/spellimals/journey.ts)의 인수 타입만 승패 열을 받도록 좁혔다. Python에는 호환성 검사용 과제 ID·버전·고정 해시, 시간·보상·종료 검사가 남는다. 전송은 별도 로컬 패키지와 [기존 Python 클라이언트](../../../examples/training/python/client.py)에 의존한다.
- **실패에서 복구.** 첫 학습 시도는 SB3가 통계 사전으로 사용하는 `episode`에 숫자가 들어가 중단됐다. 정보 키를 `journey_episode`로 분리하고 같은 입력으로 새로 학습했다. 잘못된 시도는 완료 횟수에 더하지 않았다. 제어권을 확인할 수 없는 세션 유실 시 자동 재개는 중단한다. 외부 `--endpoint`의 게임 판본은 [직접 대조](../../../examples/spellimals/learning/python/README.md)해야 한다.

## 새 사본과 회귀 검사

`git archive 75f60174`를 빈 폴더에 풀고 로컬 패키지 캐시로 루트와 호스트의 Node 의존성을 설치했다. 별도 Python 3.13 가상환경에 [의존성](../../../examples/training/python/requirements.txt)을 설치했다. 기존 `node_modules`, 생성된 바인딩, 이전 빌드나 모델은 복사하지 않았다. Node 24.18.0, macOS arm64, Chrome 159.0.8154.113에서 `learning`, `learning:play`, Python 두 시험, 브라우저 시험과 재채점을 실행했다.

| 항목 | 첫 실행 | 새 사본 |
| --- | --- | --- |
| A·B·C·D를 담당한 실제 스레드 | 1·2·1·2 | 2·3·2·3 |
| 게임 과제 지문 앞 12자리 | `b1fcb9df59d7` | 동일 |
| 갱신 후 모델 묶음 ID 앞 12자리 | `7331b5efc550` | `ebaaba2c7125` |
| 64개 전이·종료 16건·정규화 통계·점검 행동 | 원본 실행의 각 파일 | 바이트 일치 |
| 자동·갱신 전·갱신 후 점검 4여정씩 | 1승·0승·0승 | 시드별 행동·보상·승패 일치 |

두 실행은 각각 `completed.json`에 있는 파일 12개의 해시와 일치했다. 모델 묶음 ID는 달랐다. 서로 다른 묶음을 섞지 않는다. 동일한 행동과 재생 결과를 확인한 범위는 위 입력에 한정한다. 점검 4개로 모델의 우열을 판정하지 않는다.

```sh
npm run check
npm --prefix examples/spellimals test
node --import tsx --test tests/world-hosting-training.test.ts
node --import tsx --test tests/world-hosting-*worker*.test.ts
npm run test:simulation
H6_PYTHON="$PY" npm run test:simulation:grpc
npm --prefix examples/spellimals run build
GAME_HTML="$PWD/artifacts/spellimals/Spellimals.html" npm --prefix examples/spellimals run smoke
npm --prefix examples/spellimals run rpg:smoke -- P1
```

기존 게임 117개, 공개 호스팅 세션 5개, 워커와 HTTP 10개, 시뮬레이션 49개가 통과했다. 루프백이 막힌 첫 HTTP 시험은 허용된 환경에서 해당 파일만 재실행했다. 기존 아레나의 gRPC 응답 유실 복구 3회, 두 어댑터 구성, 원본 데모의 오프라인 조작·저장·재생과 RPG P1 진입을 확인했다. 단일 HTML 빌드는 번들 크기 경고를 냈다.

**별도 문서 검사에서 남은 실패.** `node --import tsx --test tests/docs.test.ts`는 2/3 통과했다. 색인에서 `docs/features/graphics/v2/README.md`와 `docs/features/procedural-modeling/verification/v4/fit.ko.md`에 도달하지 못한다. `9d146ca7`에서 `75f60174`까지 `docs/`와 해당 시험 파일에 변경이 없는 상태에서 재현했다. 이번 작업은 두 피처를 수정하지 않았다.

## 04로 넘기는 입력

[고정한 원본 여정 네 개](../../../examples/spellimals/learning/four.json)의 시드 110000~110003과 순서·묶음·판정은 [자동 검산](../../../examples/spellimals/learning/record.test.ts)으로 대조했다. `artifacts/spellimals-learning/03/run/after`와 같은 실행 폴더의 명세·점검 입력을 함께 사용한다. 다른 사본에서 다시 학습했다면 해당 사본의 모델 ID를 기록하고 그 모델로 모든 경로를 비교한다.

[04A의 기준 측정](contract.ko.md#measure)은 미실행이다. 04B 후보는 0/2 사용했다. 05 본 훈련, 최종 평가 448여정과 참여자 시험은 실행하지 않았다. 빈 [참여자 기록지](../../../examples/spellimals/learning/participants.md)는 개발자·플레이어 모두 미측정으로 표시된다.
