# Python에서 아레나 정책 학습하기

Node.js 24 호스트가 경기와 논리 시계를 소유한다. Python은 같은 [gRPC 계약](../../../packages/hosting-grpc/training.proto)으로 경기 한 개 또는 여러 개를 제어한다. 저장소 루트에서 실행한다. 다음 예시는 Python 3.13과 CPU에서 확인한 구성이다.

## 준비

루트의 Node 의존성이 설치된 상태에서 별도 호스트 패키지와 Python 환경을 준비한다. 아래 변수는 이후 Python 명령을 실행할 터미널에 유지한다.

```sh
npm ci --prefix packages/hosting-grpc
D=examples/training/python
python3.13 -m venv "$D/.venv"
P="$D/.venv/bin/python"
"$P" -m pip install -r "$D/requirements.txt"
mkdir -p "$D/generated"
export PYTHONPATH="$PWD/$D/generated"
"$P" -m grpc_tools.protoc -Ipackages/hosting-grpc --python_out="$PYTHONPATH" --grpc_python_out="$PYTHONPATH" packages/hosting-grpc/training.proto
EP=127.0.0.1:50051
```

`client.py`와 `replay.py`는 학습기를 불러오지 않는다. 재생만 할 때는 위에서 `-r packages/hosting-grpc/requirements.txt`로 설치해도 된다. 프로토콜을 바꾸면 바인딩을 다시 만든다.

## 실제 gRPC 재생부터 확인하기

별도 터미널에서 아래처럼 시험용 서버를 실행한다. 로컬 전용 평문 연결이며 이 신뢰된 클라이언트가 두 자리의 제어권을 갖는다.

```sh
node --import tsx examples/training/server.mjs --port 50051 --workers 2 --fixture --drop 42
```

Python 터미널에서 관측 인코딩과 27개 행동을 대조한다. 시드 71의 세 경기를 함께 진행할 때 B의 적팀 공격만 치명타다. 호스트가 요청 42의 결과를 저장한 직후 한 번 응답을 버리면 클라이언트는 채널을 새로 연결하고 같은 세션의 `GetResult`로 복구한다. 이때 `OpenSession`과 `StepBatch`를 다시 보내지 않는다. 기한 안에 확정 결과를 찾지 못하면 해당 배치를 학습에 넘기지 않는다. 재전달 시험은 같은 결과가 오는지 별도로 확인하며 이를 학습 표본으로 추가하지 않는다.

```sh
node --import tsx examples/training/vectors.mjs > "$D/generated/vectors.json"
"$P" "$D/replay.py" "$EP" --fixture --drop --vectors "$D/generated/vectors.json"
"$P" "$D/test_adapters.py" "$EP" --fixture
```

`recovered`가 참이어야 한다. 장애를 재현할 때는 서버를 다시 시작한다. 서버 터미널에서 Ctrl+C로 종료하면 자원 반납 통계가 출력된다.

## 학습과 재투입

시험용 서버를 종료하고 기본 서버를 실행한다. 기본 수집 제한은 120틱이다.

```sh
node --import tsx examples/training/server.mjs --port 50051 --workers 2
```

```sh
"$P" "$D/test_adapters.py" "$EP"
"$P" "$D/train.py" "$EP" --out "$D/runs" --worlds 4 --updates 1 --seed 71
"$P" "$D/evaluate.py" "$EP" --out "$D/runs"
```

- `ArenaEnv`는 Gymnasium의 마지막 관측을 유지한다. 환경 검사에서만 `allow_attempts=True`로 금지 기술을 같은 방향 대기로 바꾸고 `attempt`, `action`, `substitution`을 기록한다. 범위 오류는 항상 거부한다.
- `ArenaVec`는 SB3용이다. 행동 마스크에서 참은 허용이다. 청팀의 19개 값과 27개 허용값만 정책에 전달하고 적팀은 자신의 관측으로 판단한다. 학습과 평가 중 금지 선택은 즉시 실패한다. 한 벡터 스텝에서 공동 행동을 한 번 보내고 종료한 행만 초기화한다. `terminal_observation`은 초기화 전의 독립 복사본이다. 수집 제한만 `TimeLimit.truncated`로 변환한다.
- `before.zip`, `after.zip` 옆의 JSON에는 각각의 고정 정규화 통계와 공간 규격, 모델 파일 해시가 담긴다. 직접 생성하고 신뢰하는 모델만 불러온다. `train.json`은 입력 설정과 실제 사용한 시드, 행동 출력층 가중치의 최대 변화량을 남긴다.
- `evaluate.py`가 별도 프로세스에서 두 모델을 읽는다. 학습에 사용하지 않은 두 시드에서 진영을 교체하며 규칙 AI, 갱신 전 정책을 고정한 상대, 예제 장치 입력을 비교한다. `--device FILE`은 결정별 0~26 정수의 JSON 배열을 재생하고 이후 대기한다. `--live`는 직접 장치 역할로 허용된 번호를 입력한다. 기본 예제 입력은 사람이 실시간으로 플레이한 기록과 구분한다.
- `evaluation.json`은 경기별 세션, 요청, 입력, 결과와 보상을 남긴다. 제한 종료는 승률의 분모에서 제외하고 판정 경기가 없으면 승률은 `null`이다. 승패를 더 오래 관찰하려면 서버에 `--limit 1200`을 주고 같은 모델로 평가 명령만 다시 실행한다. 보고서가 같은 경로에 갱신된다.

### 여러 경기의 평가 요청을 묶기

실행 중인 서버에 충분한 자리가 있으면 `evaluate.py`에 `--batch 64`를 지정할 수 있다. 기본값은 1이다. 한 번에 열 경기 수는 설정값과 전체 경기 수 중 작은 값이며 서버가 수용해야 한다. 정책은 각 자리의 관측만 읽고, 아직 끝나지 않은 경기의 공동 행동을 슬롯당 한 행으로 묶는다. 종료한 슬롯은 다시 진행하지 않는다. 실시간 장치 입력은 한 경기씩 진행한다. 여러 슬롯이 같은 요청 번호를 공유하므로 재생 키에 `slot`을 포함한다. 예전 단일 경기 기록은 슬롯 A로 읽는다.

아래 통합 검사는 루프백 서버를 직접 열고 종료한다. 모델을 덮어쓰지 않도록 새 출력 폴더 이름을 사용한다. 앞서 만든 `PYTHONPATH`를 유지한다.

```sh
H6_PYTHON="$P" node --import tsx examples/training/verify-learning.mjs --out "$D/runs/check-1"
node --import tsx examples/training/replay.mjs --evaluation "$D/runs/check-1/evaluation.json" --limit 1200 --out "$D/runs/check-1/trace.json"
```

이 검사는 4경기에서 16결정씩 수집한 뒤 갱신 전후 모델을 별도 Python 프로세스에 불러온다. 72경기를 64개와 8개로 나눈 짧은 평가, 24경기의 단일·응답 유실·배치 평가를 실행한다. `verify.json`에는 처리량 비교와 별도로 전이 수, 요청 수, 경기 결과와 직렬 재생 프레임의 체크섬을 기록한다.

## 호출과 전송 비용 측정

```sh
"$P" "$D/profile_arena.py" "$EP" --worlds 64 --batch 1,16,64 --check
"$P" "$D/profile_arena.py" "$EP" --worlds 64 --batch 64 --model "$D/runs/after"
```

`--batch`를 생략하면 월드 수와 서버가 허용한 행 수 안에서 최대 64행씩 전송한다. 한 행씩 보내려면 `--batch 1`을 지정한다. 첫 명령은 같은 세션의 64경기를 세 결정 연속 진행한다. 한 결정마다 배치 크기를 바꾸고 양쪽 모두 대기한다. 각 결과에서 `stepCalls`는 64·4·1, `transitions`는 모두 64다. `--check`는 시드와 입력을 고정하고 120틱마다 초기화하는 부하용이다. 같은 결정 위치에 돌아온 모든 슬롯의 관측·마스크·보상·시간·종료를 검사하고 결정별 한 벌을 반환한다. 두 번째 명령은 저장한 정책의 실제 추론을 포함한다. `--warmup 10 --seconds 60`으로 반복 측정을 지정할 수 있다. `wire`의 바이트는 직렬화한 Protobuf 본문만 센다. `rpcMs`에 포함된 인코딩·서버 실행·디코딩 시간은 다시 더하지 않는다. 지연은 각 행동 묶음을 준비할 때부터 결과를 받을 때까지의 시간이며, RSS는 Python 프로세스의 누적 최고값이다.
