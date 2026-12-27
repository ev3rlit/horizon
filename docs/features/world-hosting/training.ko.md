# H6 · Python에서 수동 경기 열기와 결과 회수

[전체 구현 순서](development.ko.md#integration) · [H6-A~D](development.ko.md#h6) · [세션 계약](architecture.ko.md#h6) · [시드 71 원자료](../../../tests/world-hosting/h2-manual.json)

**검증한 범위**는 기존 두 자리 결투를 직접 실행한 결과와 Python이 실제 IPv4 루프백 gRPC로 받은 결과다. [세션 대여와 요청 이력](../../../packages/engine/src/hosting/training.ts)은 전송 방식과 게임 규칙을 주입받는 환경 서비스에서 사용한다. [결투 어댑터](../../../tests/world-hosting/training/duel.ts)는 수동 호스팅 방을 경기별로 유지한다. H6 검증 당시에는 P0 아레나와 P2 병렬 환경 풀이 준비되지 않아 P3.1에서 제안한 [공통 RPC](../../../packages/hosting-grpc/training.proto)를 같은 프로세스의 환경 세 개에 먼저 연결했다. 학습기, 모델 성능, 워커를 통한 학습은 검증 범위에 포함하지 않았다.

이후 [멀티 월드 강화학습 통합 시험](../multi-world-runtime/simulation-03.ko.md)에서 같은 세션 계약으로 GAS 아레나, 상주 워커와 MaskablePPO를 연결했다. [실제 어댑터](../../../examples/training/server.mjs)의 `arena-v1` 규격과 이 문서의 초기 결투 규격은 구별해서 사용한다.

## 실행과 종료

저장소 의존성이 설치된 상태에서 루트에서 실행한다. 실제 확인한 환경은 macOS arm64, Node.js 24.18.0, Python 3.13, grpcio와 grpcio-tools 1.86.1, protobuf 7.37.1, @grpc/grpc-js 1.14.7, @grpc/proto-loader 0.8.1이다. Python 3.14의 임시 가상 환경 생성이 이 장비에서 `ensurepip` 오류로 실패해 3.13을 사용했다. 가상 환경은 저장소 밖에 둔다.

```sh
set -e
npm ci --prefix packages/hosting-grpc --ignore-scripts --no-audit --no-fund
VENV="$(mktemp -d)/venv"
python3.13 -m venv "$VENV"
"$VENV/bin/python" -m pip install --only-binary=:all: -r packages/hosting-grpc/requirements.txt
node --import tsx --test tests/world-hosting-training.test.ts
H6_PYTHON="$VENV/bin/python" node --import tsx tests/world-hosting/training/grpc.mjs
```

마지막 명령은 [Node 시험 서버](../../../tests/world-hosting/training/grpc.mjs)를 빈 로컬 포트에 열고 [Python 클라이언트](../../../tests/world-hosting/training/client.py)를 실행한 뒤 서버를 닫는다. 일반 실행은 메시지 크기 경계 시험도 수행한다. 명령 끝에 `--trace`를 붙이면 [Python 수신 행](../../measurements/world-hosting/05/python.json)과 비교할 수 있는 JSON 한 행을 출력한다. 세션 식별자는 제외한다. 경기 입력과 결과는 모두 [버전 1의 단항 RPC](../../../packages/hosting-grpc/training.proto)를 사용한다. 두 프로세스를 따로 확인하려면 서버 명령에 `--serve`를 붙이고 두 번째 터미널에서 앞서 만든 가상 환경의 Python으로 `tests/world-hosting/training/client.py <포트번호>`를 한 번 실행한다. 완료 뒤 서버에서 Ctrl+C를 누르면 잔여 자원 검사를 마친다.

## 무엇을 대조하는가

| 항목 | 입력과 관측값 |
| --- | --- |
| H6-A | 먼저 잘못된 필드 순서와 1,024바이트 제안을 거절한다. `DuelV1`과 65,536바이트로 협상하고 시드 71의 두 자리를 함께 진행한다. 실제 진행량은 12·12·12·1틱, 마지막 시각은 308,333 µs다. 직접 게임과 Python에서 관측 7개·마스크 8개·보상·진행량·종료 사유가 일치했다. |
| H6-B | A·B·C를 초기화하고 B만 세 번 진행한다. 42번을 예약하고 Python에서 `GetResult`가 `pending`인 동안 진행량이 그대로인지 확인한다. 완료 후 첫 응답을 버리고 gRPC `UNAVAILABLE`을 보낸다. 재조회 결과는 순서대로 A 진행, B 승리, C 진행이다. 동일 요청을 다시 제출해도 틱·보상·초기화가 늘지 않았다. B만 초기화해도 A와 C의 다음 결정 번호는 각각 2다. |
| H6-C | 원문 변경은 `training.conflict`, 행 길이 오류는 배치 전체 `training.shape`, 낡은 세대는 해당 경기의 `training.stale`이다. 4건 보관 이후 42번은 `training.expired`, 세션 종료 뒤는 `training.session`이다. 한 세션을 반복 종료한 뒤 다른 세션을 사용할 수 있었다. |
| H6-D | [공통 정책](../../../tests/world-hosting/training/controller.ts)은 공개된 에너지와 다음 발사 가능 시각만 읽는다. 실제 경기의 권한과 시간은 [전용 서버 시험](../../../tests/world-hosting-server.test.ts)에서 별도로 확인한다. |

`OpenSession`은 프로토콜·과제·열 순서·제어할 자리와 행동 순서를 확인한다. 과제의 관측값은 위치, Ada와 Bo의 체력·에너지·다음 발사 가능 시각(µs) 순서의 배정밀도 수 7개다. 행동은 왼쪽의 좌·정지·우 및 각 발사 조합 6개, 오른쪽의 정지·발사 2개 중 하나씩 고른다. 마스크는 이 순서의 참·거짓 값이며 참이 허용이다. 승패는 왼쪽 기준이다. 체력 감소량으로 계산한 (가한 피해 − 받은 피해) × 0.01에 승패 점수를 더하고 진행한 초 × 0.01을 뺀다.

H2의 [고정 기록](h2-verification.ko.md#manual)은 48틱 모두를 재생한다. 이 시험에서는 쿨다운 중 재발사 자리에 마스크를 적용해 정지를 선택하고, 네 번째 결정에서 Bo의 체력이 처음 0이 된 37번째 틱에 멈춘다. 남은 11틱을 진행하지 않는다. 종료 관측은 보존하고 다음 행동을 받지 않는다. 같은 명령을 반복해도 새 전이를 만들지 않는지 확인하려면 `GetResult` 및 원문 재제출 전후의 통계를 비교한다.

## 세션의 수명과 한도

- [루프백 서비스](../../../packages/hosting-grpc/server.mjs)는 시험용 평문 연결만 제공한다. 호스트의 수동 환경 제어기는 플레이 연결 및 운영 권한과 분리한다. 다른 주소에 노출하지 않는다.
- 한 서비스에서 대여 8개, 한 세션에서 최대 4행, 완료한 요청은 최근 4건까지 보관하는 설정으로 실행했다. 각 요청에 5초 기한을 적용하고 Python의 자동 전송 재시도는 끈다. 같은 세션의 초기화와 진행에는 증가하는 요청 번호를 쓴다. 거절된 행동을 고칠 때는 유효한 결정 토큰과 새 번호를 사용한다.
- `OpenSession`에서 받은 `limits.max_rows`가 초기화·진행 호출당 상한이다. 메시지 한도가 작으면 대여한 슬롯 수보다 작을 수 있다. [05의 278바이트 사례](05-verification.ko.md#training)는 4개 슬롯을 한 행씩 초기화한다. 응답을 담을 수 없는 호출은 진행 전에 `training.messageLimit`으로 거절한다. 이 경우에만 원래 번호가 예약되지 않았음을 확인하고 배치를 나눈다. 응답을 잃었다면 기존 결과부터 조회한다.
- 진행 중인 세션의 새 배치는 거절한다. 확인할 수 없는 진행 결과는 해당 경기만 격리하고 자동으로 다시 제출하지 않는다. [자동 시험](../../../tests/world-hosting-training.test.ts)은 처리 도중 실패, C·B·A 순서로 완료, 대여 도중 실패와 종료 대기도 확인한다.
- 시드 71 단일 경기와 세 경기, 별도 세션을 함께 실행한 결과는 초기화 6회, 완료 결정 13건, 실제 진행 134틱, 반납 뒤 대여 0개와 월드 0개였다. [04 측정](measurements.ko.md#h6)에서는 환경 수와 배치 크기를 각각 바꿨다. 42번을 세션 처리 전·한 환경 진행 뒤·응답 직전에 취소한 경우도 확인했다.

## 응답을 잃었을 때

[취소·재연결 시험](../../../tests/world-hosting/training/disconnect.mjs)은 실제 Python 호출을 취소하고 채널을 닫는다. 새 채널에서 같은 세션의 결과를 조회한다. 최초 조회가 `missing`이어도 원래 호출이 도착할 수 있다. 같은 행동을 새 요청으로 보내지 않는다. 세 경우의 [관측 기록](../../measurements/world-hosting/04/disconnect.json)에서 추가 진행 없이 B만 종료했다. 시험에서 쓰는 41·39번 조회는 시점을 맞추기 위한 장치다.

```sh
H6_PYTHON="$VENV/bin/python" node --import tsx tests/world-hosting/training/disconnect.mjs
```
