# 네 여정을 워커 두 개로 실행하기

[Spellimals 안내](../README.md)에서 Node 의존성과 엔진 설치본을 준비한다. 저장소 루트에서 [환경 gRPC](../../../packages/hosting-grpc/training.proto) 호스트를 따로 실행하려면 다음 명령을 쓴다.

```sh
node --import tsx examples/spellimals/learning/server.mjs --port 0 --records run.ndjson
```

첫 줄의 JSON에서 `address`는 Python이 접속할 gRPC 주소이고 `spectator`는 웹 호스트의 `--spectator`에 전달할 로컬 조회 URL이다. `--serial`을 더하면 같은 [여정](task.ts)을 직렬 실행한다. `--drop 2`는 2번 요청으로 제출한 행동 배치의 **확정 뒤 응답만 한 번** 유실시키는 시험 옵션이다. 실행을 마칠 때 Ctrl+C를 누르면 마지막 JSON의 `leases`, `sessions`, `rooms`, `workers`, `outstanding`, `traceErrors`가 모두 0이어야 한다.

- `run.ndjson`은 확정한 행마다 한 줄이다. 세션·요청·슬롯, 전후 토큰, 방 주소와 실제 스레드 번호, `event`의 원본 게임 기록·판정·관측·선택을 함께 읽는다. `event.tailReset`은 마지막 상태 복원이며 `recoveryOf`는 장애 후 검산을 위해 다시 실행한 기록이다. 둘 다 훈련 전이에서 제외한다.
- `run.ndjson.attempts.ndjson`에는 초기화·선택 요청과 결과, 조회, 거부와 오류가 남는다. 두 파일은 새 경로에만 쓴다. 기록에 실패하면 `training.evidence`로 이후 쓰기와 결과 사용을 막는다.
- 관전자는 슬롯별 최신 사본만 받는다. 경기 재생에 필요한 현재 저널을 포함한다. 정책 입력 벡터와 세션 ID는 제외한다. 화면을 늦게 열어도 훈련은 계속된다.

## P2 검증

```sh
node --import tsx --test examples/spellimals/learning/host.test.ts
node --import tsx --test examples/spellimals/learning/server.test.mjs
node --import tsx --test tests/world-hosting-*worker*.test.ts
```

관전과 기존 HTTP 통합 시험은 로컬 포트를 열 수 있어야 한다. [실제 Python 대조](python/test_wire.py)는 설치한 Python 환경에서 별도 실행한다.

| 시험 | 입력과 확인 결과 |
| --- | --- |
| P2-A | A~D에 47341·102·110000·110001을 배정했다. A·B·C·D 직렬 실행과 D·B·A·C 순서로 돌려받은 워커의 최초 4행과 후속 16행이 슬롯별로 일치했다. 실제 양수 스레드 두 개가 각각 두 여정을 끝냈다. |
| P2-B | 처리 중 같은 요청은 `pending`이었다. 응답 유실 뒤 `GetResult`와 본문 그대로의 재전송은 같은 결과였고 행이 추가되지 않았다. 행 순서 변경은 `training.conflict`, 과거 토큰은 `training.stale`, 이력 16건을 넘긴 요청은 `training.expired`였다. |
| P2-C | B만 102로 끝내고 110002로 초기화했다. A와 D의 처리 중 A 쪽 워커를 종료하자 A는 미확정으로 격리됐고 D는 1,413틱으로 확정됐다. 복구 후 A~D의 (회차, 결정)은 (1,0)·(2,0)·(1,0)·(1,1)이었다. D의 성공을 두 번 세지 않았다. |

[호스트](host.ts)의 `recover(rows)`는 원래 세션을 정상 반납한 후에만 호출한다. 같은 호스트가 반납을 확인한 최근 16개 세션에서 원본 한 세션의 확정 행 전체를 순서대로 준다. 새 세션에서 시드·행동만 다시 실행해 각 처리 결과와 슬롯별 마지막 확정 위치를 검산한다. 마지막 정상 행을 빼거나 피해를 1 바꾸면 새 세션도 회수한다. 소유권을 확인할 수 없는 프로세스 유실 시 자동 복구를 멈춘다. 일부 행만 받은 PPO 학습은 같은 설정과 시드로 처음부터 다시 시작한다.
