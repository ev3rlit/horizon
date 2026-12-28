# Spellimals의 카드 선택을 Python으로 학습하기

[연속 전투 데모](../../README.md)의 첫 우두머리까지 네 번 선택한다. [게임 호스트](../host.md)가 전투를 실행하고, Python은 아침 한 자리의 첫 카드와 대상을 고른다. 이 예제는 모델이 실제로 학습하고 같은 선택을 다시 내는지 확인한다. 네 경기의 결과로 모델의 우열을 판정하지 않는다.

## 1. 준비하기

저장소 루트에서 Node.js 24와 Python 3.13으로 실행한다. CPU만 사용한다. 최초 설치에는 패키지 내려받기와 디스크 공간이 필요하다. 이후에도 같은 터미널에서 아래 변수를 쓴다. `R`은 실행마다 새 경로다.

```sh
npm ci
npm ci --prefix packages/hosting-grpc
npm --prefix examples/spellimals run prepare-engine
L=examples/spellimals/learning
P="$L/python"
R=$(mktemp -d)
echo "$R"
python3.13 -m venv "$P/.venv"
PY="$P/.venv/bin/python"
"$PY" -m pip install -r examples/training/python/requirements.txt
"$PY" "$P/generate.py"
node --import tsx "$L/spec.ts" "$R/spec"
node --import tsx "$L/probes.ts" "$R/probes.json"
node --import tsx docs/features/reinforcement-learning-example/contract.check.mjs "$R/spec/space.json"
```

- `generate.py`는 [환경](../../../../packages/hosting-grpc/training.proto)과 [추천](policy.proto) gRPC 바인딩을 `generated/`에 만든다. 프로토콜을 변경했다면 다시 실행한다.
- `space.json`은 필드와 행동의 순서를 고정한다. `spec.json`에는 카드 효과, 게임 코드 판본과 채점 규칙이 포함된다. 게임 판본을 바꾸면 새 경로에 선언과 모델을 함께 만든다.
- `probes.json`은 점검용 여정 110000~110015의 자동 선택 직전 관측 64개와 허용 목록이다. `probes.json.ndjson`에는 선택을 확인할 원본 기록이 있다.

## 2. 네 경기에서 연결과 재투입 확인하기

```sh
"$PY" "$P/test_wire.py" --spec "$R/spec"
"$PY" "$P/train.py" --spec "$R/spec" --probes "$R/probes.json" --out "$R/run"
"$PY" "$P/test_policy.py" --spec "$R/spec" --run "$R/run"
"$PY" "$P/policy.py" --spec "$R/spec" --verify "$R/run"
"$PY" "$P/evaluate.py" --spec "$R/spec" --bundle "$R/run/after" --out "$R/check"
```

기본 훈련은 전용 루프백 호스트를 시작하고 끝날 때 반납한다. 호스트가 시작할 때 알린 게임 명세의 SHA-256이 로컬 파일과 다르면 세션을 열기 전에 중단한다. 관전 중인 별도 호스트로 실행하려면 `train.py`에 `--endpoint 127.0.0.1:포트`를 추가한다. 외부 연결에서는 환경 협상에 게임 지문이 없으므로 호스트가 출력한 `specSha256`을 직접 대조한다. 이때 `records.ndjson`은 외부 호스트의 `--records` 경로에 생긴다. `test_policy.py`는 기본 실행으로 만든 폴더를 사용한다.

| 파일 | 확인할 값 |
| --- | --- |
| `run/train.json` | 모델 시드 71, 16여정, 64전이, 68개 관측, 금지 행동 대체 0건, 출력층 변화량이 0보다 크고 유한한지 확인한다. |
| `run/records.ndjson` | 준비 전투 16건, 선택 뒤 전투 64건과 마지막 복원 4건이다. `tailReset`은 최초 준비 상태를 복사한 다음 세대의 시작 행이다. |
| `run/transitions.json` | 실제로 수집한 전이만 남는다. 종료 시 다음 여정의 관측으로 바뀌어도 직전 보상과 결정 번호를 유지한다. |
| `run/before/`, `run/after/` | 각각의 모델, 정규화 평균·분산, 명세, 입력과 기대 행동, 파일 해시를 보존한다. 별도 Python 프로세스가 두 묶음의 단건·배치 행동을 재검사한다. |
| `check/evaluation.json` | 110000~110003 네 경기의 행동, 보상과 판정이다. `--bundle "$R/run/before"`와 다른 출력 경로로 갱신 전도 실행할 수 있다. |

`train.py`의 `--full 71`, `--full 72`, `--full 73`과 `evaluate.py`의 `--final`은 [05 동결 평가](../../../../docs/features/reinforcement-learning-example/contract.ko.md#evaluation) 전용이다. 연결 시험용 모델은 최종 평가 진입 전에 거부한다.

## 3. 직접 플레이할 때 추천 받기

```sh
"$PY" "$P/policy.py" --spec "$R/spec" --bundle "$R/run/after" --port 0
```

이 프로세스를 유지한다. 출력의 `endpoint`와 같은 `--spec`, `--bundle` 경로를 [웹 호스트](../proxy.mjs)에 전달한다. 추천은 환경 세션을 열지 않는다. 행동 번호 0도 유효하다. 2초 안에 응답하지 않거나 판본이 다르면 수동 선택으로 계속할 수 있다.

자신이 만든 신뢰할 수 있는 로컬 모델만 연다. 해시는 파일 혼합과 손상 여부를 검사한다. 오류가 나면 손상된 파일을 덮어쓰지 않고 원래 한 벌과 명세를 다시 지정한다. 세션이 사라지거나 일부 행만 성공하면 그 시도를 보존하고 같은 설정으로 새 경로에서 다시 학습한다.

## 03의 검증 기록

- **P2-A·B** · 이전 게임 명세는 세션을 열기 전에 거부했고 호스트의 전투 기록은 0건이었다. 현재 명세로 A~D에 47341·102·110000·110001을 넣었다. 직렬과 두 워커의 준비 4행과 결정 16행이 각각 같았다. D·B·A·C 순서, 두 번째 요청의 응답 유실과 조회 복구, 동일 요청 재전송, 본문 충돌, 과거 토큰과 보관 만료를 대조했다. 누락·중복·시각 변조·미확정 행을 포함한 배치는 공개되지 않았다.
- **P3-A** · 첫 시도에서 SB3가 예약한 `info.episode`에 숫자를 넣어 학습 통계 작성이 중단됐다. `journey_episode`로 분리하고 새 실행으로 검증했다. CPU 64전이 뒤 출력층 가중치의 최대 절대 변화량은 약 0.002306이었다. 별도 금지 행동 시험은 첫 쓰기 전에 멈췄다.
- **P3-B·C** · 갱신 전후 각각 64개 입력의 단건·배치 답이 새 프로세스에서도 같았다. 필드·행동 순서, 변환·마스크·가중치, 통계 폭·음수 분산·비유한 값, 모델 손상을 각각 거부했다. 추천 서비스에서는 빈 입력, 허용 행동이 없는 목록과 잘못된 판본을 거부했고 원래 모델과 통계가 유지됐다.
