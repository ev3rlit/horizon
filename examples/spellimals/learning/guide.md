# Spellimals에서 내 선택을 학습한 정책과 비교하기

[게임으로 돌아가기](../README.md) · [브라우저 조작과 관전](play.md) · [호스트와 복구](host.md) · [Python 개별 명령](python/README.md) · [참여자 기록지](participants.md) · [구현 근거](../../../docs/features/reinforcement-learning-example/progress.ko.md)

**첫 보상에서 식빵의 탄을 세 갈래로 나눌까, 찐빵을 데려올까?** 이 예제에서는 아침 무리의 첫 카드와 대상만 바꾼다. 남은 카드와 상대 선택은 원래 게임이 채운다. 전투 1회로 첫 손패를 준비하고 네 번 선택하면 다섯 번째 전투에서 끝난다.

명령은 **저장소 루트**에서 실행한다. Node.js 24, Python 3.13, CPU와 WebGL 2 브라우저를 사용한다. macOS에서 확인했다.

## 1. 먼저 원본 두 경기를 재생한다

```sh
npm ci --ignore-scripts
S=examples/spellimals
L=$S/learning
npm --prefix "$S" run prepare-engine
D=$(mktemp -d)
node --import tsx "$L/record.ts" reference "$D/pair.ndjson"
node "$L/rescore.mjs" "$D/pair.ndjson" 0
```

| 첫 선택 | 2라운드 | 5라운드 | 기본 합계 | 중간 보상 제거 |
| --- | --- | --- | ---: | ---: |
| 8 · 삼중 분열을 식빵에게 | 1,413틱 패 | 1,754틱 패 | −0.9 | −1 |
| 0 · 새 친구 찐빵 | 1,126틱 승 | 2,100틱 패 | −0.7 | −1 |

[재생기](record.ts)는 원본 저널의 네 전투를 검사하고 다섯 번째 전투의 판정과 무리 전체를 대조한다. [재채점기](rescore.mjs)는 2~5라운드 승패만 읽는다. 두 번째 인자는 2~4라운드 승패에 곱할 값이다. 1라운드의 패배를 학습 점수에 넣지 않는다.

## 2. 네 월드에서 첫 모델을 학습한다

같은 터미널에서 계속한다. 새 실행 경로를 지정한다. 이미 존재하는 폴더는 덮어쓰지 않는다. 다른 가상환경을 사용하려면 `PYTHON`에 Python 실행 파일의 절대 경로를 지정한다.

```sh
npm ci --prefix packages/hosting-grpc
python3.13 -m venv "$L/python/.venv"
"$L/python/.venv/bin/python" -m pip install -r examples/training/python/requirements.txt
R=artifacts/rl
npm --prefix "$S" run learning -- "$R"
```

이 명령이 gRPC 바인딩과 과제 명세를 만들고 워커 두 개에 두 방씩 연다. Python의 CPU MaskablePPO가 모델 시드 71과 여정 101000~101015로 학습한다. 루프백 연결이 허용돼야 한다. 훈련 호스트를 닫은 뒤 별도 Python 프로세스가 모델과 정규화 통계를 읽는다.

- `steps: 64, tails: 4, completed: 16`을 확인한다. 최초 전투 16회와 마지막 자동 초기화 4행을 64전이에 더하지 않는다.
- `workers`에서 서로 다른 스레드 두 개가 각각 두 슬롯을 맡아야 한다. `reload`의 전후 값은 각각 64, `substitutions`는 0, `weightChange`는 유한한 양수여야 한다.
- `rehearsal`은 점검용 여정 110000~110003을 자동 선택과 갱신 전후 모델에 한 번씩 적용한 12경기다. 승률 평가는 [05 동결 평가](../../../docs/features/reinforcement-learning-example/contract.ko.md#evaluation)에서 별도로 진행한다.

## 3. 브라우저에서 모델 추천을 바꿔 본다

```sh
npm --prefix "$S" run learning:play -- "$R"
```

게임을 빌드하고 저장된 모델을 다시 연다. 출력된 `http://127.0.0.1:…/?learning=play` 주소를 브라우저로 연다. 종료할 때는 터미널에서 Ctrl+C를 누른다. 다른 터미널에서 시작했다면 `S=examples/spellimals`와 `R=artifacts/rl`을 다시 지정한다.

1. 시드 47341에서 전투를 시작하고 첫 보상까지 진행한다. **모델**에서 카드와 대상을 본다. 추천을 눌러도 선택은 미리 보기로 남는다.
2. 다른 동물이나 카드를 고른다. **적용하고 다음 전투**를 누를 때 한 번만 진행한다. 기존 자동 선택과 다른 입력을 원하면 **새 친구**를 고른다.
3. **자동과 모델의 첫 차이**에서 처음 달라진 카드와 대상, 다음 전투와 최종 결과를 비교한다. 이후 선택은 각 경로의 상태에서 새로 계산한다. 차이가 없으면 **47341 첫 선택 바꾸기**로 비교 방식을 확인한다.
4. 네 번 적용하고 마지막 전투가 끝나면 **경기 기록 저장**을 누른다. [기록 검산 명령](play.md)으로 내려받은 JSON을 확인한다. 직접 바꾼 경기는 정책의 단독 승수에 포함하지 않는다.

## 기록을 확인하거나 실패에서 복구하기

| 확인할 것 | `$R` 아래의 위치와 조치 |
| --- | --- |
| 실행 판본 | `inputs.json`, `spec/`에서 과제 해시, 코드와 의존성, 실행 환경을 본다. `completed.json`에 성공한 실행의 모델 ID와 주요 기록 해시가 있다. 실패한 시도는 `failed.json`과 원본을 남긴다. |
| 전이 누락·응답 유실 | `run/records.ndjson`은 확정 기록, `run/records.ndjson.attempts.ndjson`은 원시 시도다. 같은 세션의 결과를 먼저 조회한다. 상태를 확인할 수 없으면 [복구 범위](host.md)에 따라 중단하고 새 경로로 다시 실행한다. |
| 모델 또는 명세 불일치 | `run/before`와 `run/after`에 각각 모델, 통계, 설정, 검사용 행동과 해시가 있다. 파일을 서로 섞지 않는다. 이전 HTML을 닫고 해당 코드와 함께 만든 경로를 지정한다. 게임 규칙을 바꿨다면 새로 학습한다. |
| 잘못된 대상·늦은 추천 | 현재 손패에서 허용된 대상만 고른다. 대상 없는 새 친구에 동물을 붙일 수 없다. 2초 초과나 연결 유실 시 직접 고르거나 재요청한다. 카드가 바뀌기 전의 추천은 버린다. |
| 경기와 점수 | `pair.ndjson`은 첫 분기 두 건, `finals.ndjson`은 완료된 훈련 여정, `comparison/scores.json`은 시드별 최초 차이와 양방향 승수 변동이다. `probes.json.ndjson`에 점검용 자동 선택 16여정이 있다. |

```sh
node --import tsx "$L/record.ts" verify "$R/pair.ndjson"
node --import tsx "$L/record.ts" wire "$R/run/records.ndjson"
node "$L/rescore.mjs" "$R/pair.ndjson" 0
npm --prefix "$S" run learning:test
```

[학습 연결부](task.ts)는 관측·채점·종료와 대여를, [선택 함수](draft.ts)는 마스크와 자동 보충을 담당한다. 명세를 검사하려면 `node --import tsx docs/features/reinforcement-learning-example/contract.check.mjs "$R/spec/space.json"`을 실행한다. 학습기만 다시 시험하려면 [Python 안내](python/README.md)를 따른다. 모델 없이도 새로 빌드한 데모에서 [수동 비교](play.md)를 할 수 있다.

## 검증을 반복할 때

아래는 위의 `R`에 저장된 실행을 사용하는 추가 검사다. `learning:play`로 만든 HTML과 로컬 Chrome이 필요하다. 브라우저 시험이 점검용 정책 서버와 관전 호스트를 따로 열고 닫는다.

```sh
PY="$PWD/$L/python/.venv/bin/python"
"$PY" "$L/python/test_wire.py" --spec "$R/spec"
"$PY" "$L/python/test_policy.py" --spec "$R/spec" --run "$R/run"
PYTHON="$PY" node --import tsx "$L/browser.test.mjs" --spec "$R/spec" --bundle "$R/run/after"
node --import tsx "$L/evaluate.ts" check "$D/recheck" "$R/check-before" "$R/check-after"
```

- [점검용 자동 선택 네 경기](four.json)는 04에서 반복할 입력이다. 새 사본에서 원본 코드로 검산할 때는 `node --import tsx --test "$L/record.test.ts"`를 쓴다.
- [승수 집계기](evaluate.ts)는 매 경기의 원본 기록과 Python의 행동·보상·최종 판정을 대조하고 시드별로 승리가 늘어난 경우와 줄어든 경우를 분리한다. 05에서만 쓰는 `final` 모드는 모델 시드 71·72·73의 갱신 전후 평가 폴더 6개를 받는다. 확인한 자동 선택까지 포함해 448여정 중 한 건이라도 빠지거나 중복되면 판정하지 않는다.
- [참여자 시험](participants.md)은 실제 참여자와 자동 조작을 구분한다. 이 예제 실행만으로 참여자 자료가 만들어지지 않는다.
