# Reinforcement Learning Editor 03 Ultra 통합 구현

**[진행 기록](progress.ko.md#resume) · [24개 판정](#acceptance) · [재현 시험](#tests) · [04 인계](#measure)**

2026-12-27 · `feat/spellimals-rl` · `08a2da28`에서 시작해 `aad5b67f`까지의 P0~P5를 검증했다. 실제 Chrome과 Electron에서 새 학습과 재열람에 성공했다. **03 전체는 미완료**다. 필수 배포 경계의 독립 소비자가 `three`를 찾지 못한다. [재현과 영향](#regression)을 별도로 기록했다.

<a id="start"></a>

## 바로 써 보기

**[현재 캔버스 구현과 시험](v3/implementation.ko.md)** · 아래 사용법은 캔버스 전환을 반영했다. 뒤의 판정표와 실행 기록은 최초 03 당시의 결과다.

저장소 루트에서 실행한다. Node.js 24, Chrome과 로컬 루프백을 사용한다. 처음 설치할 때는 `npm ci`를 실행한다. 범용 기록은 `training.json`, Spellimals는 `inputs.json`이 있는 **실행 폴더 전체**를 선택한다. `run`이나 `records.ndjson` 한 파일만 선택하면 명세와 직전 결정, 정책의 출처를 확인할 수 없다.

### 저장한 기록부터 보기

```sh
npm --prefix packages/editor run dev
```

1. 출력된 주소에서 탭 줄의 **+**로 빈 캔버스를 만든다. 기존 캔버스에 공간이 있다면 그대로 사용해도 된다.
2. 빈 곳을 우클릭하고 **강화학습 기본 배치**를 검색한다. Enter로 미리 본 뒤 **여기에 삽입**을 누른다. **보상 그래프**처럼 개별 오브젝트를 검색하면 한 개만 놓을 수 있다.
3. **학습 세션 → 기록 열기**에서 [범용 기록](v3/record/training.json)이 든 `docs/features/reinforcement-learning-editor/v3/record` 폴더를 선택한다. **병렬 환경**에서 환경을 바꿔 관측값과 보상을 확인한다. 관리자와 Python 없이 동작한다.
4. 게임의 손패와 전투는 **예제 → Spellimals → Spellimals 학습 분석**을 삽입해 **실행과 기록 → 기록 열기**에서 `artifacts/spellimals-learning/03`처럼 `inputs.json`이 있는 폴더를 연다. **게임 재생 검산**은 게임 규칙으로 다시 계산한 결과와 파일 지문 검사를 구분한다.

### 에디터에서 실제로 학습하기

처음이라면 [Spellimals 준비 절차](../../../examples/spellimals/learning/guide.md)를 따라 다음 명령을 한 번 실행한다. 준비된 가상환경은 그대로 써도 된다. 별도 환경을 쓰려면 `PYTHON`에 실행 파일의 절대 경로를 지정한다.

```sh
L=examples/spellimals/learning
npm --prefix examples/spellimals run prepare-engine
npm ci --prefix packages/hosting-grpc
python3.13 -m venv "$L/python/.venv"
"$L/python/.venv/bin/python" -m pip install -r examples/training/python/requirements.txt
```

```sh
npm --prefix packages/editor run build
npm --prefix packages/editor run rl
```

1. 관리자가 출력한 주소에서 위 순서대로 **강화학습 기본 배치**를 넣는다. **학습 세션 → 관리자 연결**을 누른 뒤 같은 도구에서 터미널의 일회용 코드를 입력하고 **소유자 연결 → 새 학습 시작**을 누른다. 시작한 실행의 **열람**을 누르거나 **등록된 실행**에서 고른다. 관리자는 계속 켜 둔다. 브라우저와 Electron 중 한 곳에서만 코드를 사용한다.
2. **병렬 환경**에서 A~D 중 하나를 고른다. **환경 관전 → 게임 화면**에 [선택한 월드의 실제 전투](v3/implementation.ko.md#watch)가 표시된다. **실시간**은 학습 워커에서 받은 장면이고 **기록 재생**은 확정된 스텝의 전투다. **관측값**을 누르면 행동 직전의 입력을 확인할 수 있다. **보상 그래프**에는 완료된 에피소드가 쌓인다. 학습기가 보고한 지표와 기록된 체크포인트는 아래에서 확인한다.
3. 이후 게임 분석은 **예제 → Spellimals → Spellimals 학습 분석**을 추가하고 **실행과 기록 → 등록된 실행**에서 같은 실행을 선택한다. **스텝 기록**에서 A의 첫 스텝을 선택한다. **손패와 선택**을 **고정**한 뒤 B를 선택하면 손패는 A에 남고 **전투 재생**은 B를 따라간다. **고정 해제**를 누르면 손패도 현재 선택을 따라간다.
4. **수집과 갱신**에서 환경 확정, 버퍼 반영, 정책 갱신을 따로 확인한다. 기록에는 64건이 있어도 수집 도중 실패하면 일부만 학습 버퍼에 들어간다. 과거 실행의 없는 값은 ‘미기록’이다.
5. 재생 막대는 화면만 조작한다. **학습 일시정지**는 현재 처리 중인 호출이 끝나고 안전한 지점에서 적용된다. **학습 계속**은 같은 Python 프로세스를 사용한다. **학습 종료**를 확인하면 중단 기록이 남는다. 탭을 닫아도 학습과 후속 점검은 계속된다.
6. **정책 비교**에서 같은 손패 64건의 변경을 보고 **점검 경기**에서 별도 경기의 승수를 확인한다. **한 선택 분기**에서는 첫 선택 하나만 바꾼 뒤 두 사본을 각각 자동 진행한다. `manual` 결과는 학습이나 점수표에 넣지 않는다. 새 실행은 `artifacts/rl-editor-03/local/jobs/<실행 ID>`에 보존된다.

이미 돌고 있는 CLI 실행은 `inputs.json`이 생긴 뒤 다른 터미널에서 `npm --prefix packages/editor run rl -- "$PWD/실행폴더"`로 연결한다. 경로는 실제 절대 경로로 바꾼다. 외부 실행에는 제어권이 생기지 않는다. 관리자의 포트가 예컨대 5180이라면 루트에서 `EVERLIGHT_RL_PORT=5180 node_modules/.bin/electron . --editor`로 연다. `EVERLIGHT_RL_PORT`를 생략하면 Electron 오프라인 열기다. 패키지 시험은 [아래 ASAR 절차](#tests)를 따른다.

### 신뢰한 정책으로 새 추천 받기

로컬에서 직접 생성해 검증한 실행만 `RUN`에 지정한다. [추천 서비스](../../../examples/spellimals/learning/play.md)를 한 터미널에서 시작한다. 두 번째 터미널에서 같은 경로로 관리자를 새로 실행한다. 아래 경로는 예시다. **내가 신뢰하지 않는 모델을 Python에 지정하지 않는다.**

```sh
RUN="$PWD/artifacts/spellimals-learning/03"
L=examples/spellimals/learning
"$L/python/.venv/bin/python" "$L/python/generate.py"
"$L/python/.venv/bin/python" "$L/python/policy.py" --port 5193 --spec "$RUN/spec" --bundle "$RUN/run/after"
```

```sh
RUN="$PWD/artifacts/spellimals-learning/03"
EVERLIGHT_RL_POLICY=127.0.0.1:5193 EVERLIGHT_RL_SPEC="$RUN/spec" EVERLIGHT_RL_BUNDLE="$RUN/run/after" \
  npm --prefix packages/editor run rl -- "$RUN"
```

관리자의 실행 목록에서 고르고 **한 선택 분기**에서 추천을 요청한다. 모델은 미리 등록한 gRPC 서비스에만 있다. 탭은 결정 키를 전달하고 관리자가 해당 기록의 직전 공개 관측과 허용 마스크만 보낸다. 묶음과 여섯 파일, 과제와 명세, 응답 식별자, 허용 행동과 현재 선택을 확인한다. 2초 초과, 화면 이동, 수동 변경, 출처 교체 시 폐기한다. 확인 후에도 **두 분기 재생**을 눌러야 사본에서 실행된다. 오프라인 파일 열기에서는 모델을 실행하지 않는다.

<a id="architecture"></a>

## 구현 경계와 판본

| 범위 | 코드와 주요 커밋 | 실행 경계 |
| --- | --- | --- |
| P0 | [기록 검사](../../../packages/editor/src/rl/records/analyze.ts) · [전이 조립](../../../packages/editor/src/rl/records/decisions.ts) · `0125d5bf` | 실행·시도·호스트·세션·슬롯·세대·에피소드·결정과 원본 판본을 묶는다. LF로 완성된 바이트까지만 조립한다. 행 구조, 일정, 파일 지문, 게임 재생을 구별한다. |
| P1 | [작업 공간](../../../packages/editor/src/rl/workspace/index.tsx) · [두 화면](../../../packages/editor/src/rl/spellimals/Decisions.tsx) · [파일 승인](../../../desktop/rl-records.cjs) · `5a79afb4`, `28c2540f`, `bb94aa59` | Live World의 두 화면과 초점 처리를 공유한다. 브라우저는 파일을 Worker에서, Electron은 창에 귀속된 읽기 핸들로 연다. 전투는 게임 상태를 재생하는 2D 전술 화면이다. Canvas 초기화가 실패하면 표를 유지한다. |
| P2 | [관리자](../../../packages/editor/scripts/rl/server.mjs) · [클라이언트](../../../packages/editor/src/rl/client/index.ts) · `8c5035fb`, `cd83111b`, `dc8a8fea` | 루프백 WebSocket은 요약 한 건을 대기시킨다. HTTP로 목록과 선택 상세를 분리하고 상세는 최대 32건·8 MiB까지 보관한다. 파일 교체·삭제·메타데이터 오류 시 이전 키와 고정을 철회한다. |
| P3 | [별도 gRPC](../../../packages/editor/scripts/rl/monitor.proto) · [호출 계측](../../../examples/spellimals/learning/python/instrument.py) · [검산](../../../packages/editor/src/rl/records/trainer.ts) · `4ccda20f`, `c3791f96`, `dfeb5673` | 환경과 추천 proto는 유지했다. Node는 기존 hosting-grpc의 gRPC 라이브러리로 정의를 읽는다. [생성기](../../../examples/spellimals/learning/python/generate.py)는 에디터가 있으면 monitor 바인딩도 로컬에 생성한다. 생성물과 모델은 커밋에서 제외했다. |
| P4 | [정책 대조](../../../packages/editor/src/rl/records/comparison.ts) · [분기](../../../packages/editor/src/rl/spellimals/Branch.tsx) · [등록된 정책](../../../packages/editor/scripts/rl/advice.mjs) · `d0ae1f24`, `e3b7e555`, `3fa292f2`, `363c2b68`, `c265f53f` | 저장 답과 수정 사본, 실제 경기 점수를 구분한다. [기존 프록시](../../../examples/spellimals/learning/proxy.mjs)의 로컬 정책 연결을 공유한다. 요청으로 모델 파일이나 네트워크 주소를 지정할 수 없다. |
| P5 | [실행 원장](../../../packages/editor/scripts/rl/runs.mjs) · [제어](../../../examples/spellimals/learning/python/monitor.py) · [브리지](../../../desktop/rl-bridge.cjs) · `8c5035fb`, `7bb59ba9` | 소유자와 열람자를 나누고 고정 점검 프리셋의 시작·정지·계속·종료만 허용한다. 관리자는 원장을 조회하고 Python의 적용 경계를 확인한다. 재시작 시 이전 학습을 자동으로 복원하지 않는다. |

별도 제품 패키지를 추가하지 않았다. 에디터의 기존 Vite·React·WebSocket, 루트의 Playwright·tsx, 예제의 CPU Python 환경을 사용한다. [패키징](../../../scripts/package.mjs)은 일반 에디터와 플레이어 전용 구성을 분리한다. 학습 슬롯에 `WorldCommand` 권한을 열지 않았다. 기본 게임과 Studio, 엔진 공개 API, 기존 CLI의 학습 프로토콜은 바꾸지 않았다.

<a id="acceptance"></a>

## 24개 인수 시험과 실제 결과

[02의 기대값](contract.ko.md#acceptance)에 대조했다. 시험 파일 이름은 [packages/editor/tests/rl](../../../packages/editor/tests/rl/records.test.ts) 기준이다. `V`는 `artifacts/rl-editor-03`이다. 번호는 Node 테스트의 개수와 대응하지 않는다. 한 시나리오는 원본, 오류 주입, 실제 앱 시험 여러 개를 함께 본다.

| 시험 | 03 판정 | 실제 값과 재현 근거 |
| --- | --- | --- |
| P0-A · 검증 범위 | 통과 | [기록 시험](../../../packages/editor/tests/rl/records.test.ts)과 [원본 검산](records.probe.mjs)에서 기존 완료 목록 12경로와 별도로 정책별 6파일 및 점검 기록을 대조했다. 실패 표지 충돌을 표시하고 명세에 한 바이트 추가 시 해석 0행. 모델 누락은 저장 답만 남는다. |
| P0-B · 직전 결정 | 통과 | 직전 마스크 64/64 허용, 결과 마스크로 검사하면 35건 오판. A의 세대 1 결정 1 삭제 시 요청 3의 직전 키부터 실패한다. 다른 세대·다른 시도는 결합하지 않는다. `original.log`와 `records.test.ts`. |
| P0-C · 집계 | 통과 | 준비 16 + 행동 64 + 꼬리 4 = 84행, 종료 16 포함. 시도 21개와 복구 행은 별도다. A 누락 때 48전이, 마지막 초기화 전체 누락 때 꼬리 0/4. Python과 세 기록의 `wire` 대조는 각각 64·16·16전이. |
| P0-D · 부분과 손상 | 통과 | UTF-8 ‘첫’ 중간에서 끊을 때 커서 0, LF 뒤 한 번 반영. 과대 행은 2행 오류로 남기고 3행은 복원한다. 중복·역순·세션·세대·누락 사본에서 다른 슬롯 유지. 피해 변경 후 지문 갱신 사본은 재생 1행에서 실패했다. |
| P1-A · 오프라인 | 통과 | `files.test.mjs`, `workspace.mjs`, `reopen.mjs`. Chrome 키보드·좁은 화면·Canvas 실패, Electron 승인 핸들 철회와 경로 차단. 서버 종료 뒤 새 프로필로 같은 64개 결정·64개 비교·지표를 열었다. 42파일 지문 변경 0. OS 폴더 선택 응답만 자동화했다. |
| P1-B · 첫 선택 | 통과 | A 101000의 결정 0은 누적 0, 관측 1,694와 허용 7/42. 행동 0 ‘새 친구’ 뒤 830틱·+0.1·허용 12/42다. 모델 선택과 자동 보충을 따로 표시했다. `workspace/first.png`와 `original.log`. |
| P1-C · 고정과 이동 | 통과 | `selection.test.ts`, `workspace.mjs`, `detail.mjs --check`. A 고정 후 B 추적, 배속과 끝 이동, A 합계 +1.3. 늦은 이전 응답 뒤 양쪽 키 유지. 파일 교체 시에는 예전 고정을 해제한다. 재생은 읽기만 수행한다. |
| P1-D · 다른 과제 | 통과 | `records.test.ts`, `workspace.mjs`, 기존 `inspect.test.mjs`. 시드 71의 시작 0틱, 1~12틱 두 행동 1·0, 13~24틱 0·0. 좌석 폭 불일치는 거절한다. 전용 해석이 없는 유효 명세는 필드·좌석 표까지만 지원한다. |
| P2-A · 연결과 수명 | 통과 | `attach.mjs`, `attach-last.log`. 실행 중인 독립 CLI를 열람자로 연결해 A 고정, B 이동과 최신 복귀를 했다. 제어 버튼 0개. 4슬롯·2워커, 종료 후에도 정책 비교 64건과 점검 경기를 대조했다. |
| P2-B · 느린 탭 | 통과 | `transport.test.mjs`에서 100ms 요약 주기, 32 KiB 한도와 민감 필드 부재, HTTP 기본 32·최대 128·129 거부와 1 MiB 분할을 확인했다. `attach-V0cYU0`에서 1초 지연 시 대기 최대 1, 요약 교체 19, 최대 요약 555바이트다. |
| P2-C · 재연결 | 통과 | `attach.mjs`에서 Chrome 네트워크를 1.25초 끊고 다시 연결해 고정 키와 64건을 확인했다. 전송 시험은 새 연결 세대, 오래된 확인 거부, 84개 고유 키, 잘못된 시도 409, 폐기한 판본 410, 새 판본의 옛 키 404를 확인했다. 실제 발행 순번은 가변이다. |
| P2-D · 부분 확정 | 통과 | 기존 `host.test.ts`의 D 47341은 1,413틱. [정상 일정 주입](../../../packages/editor/tests/rl/records-host.test.mjs)의 D 101003은 1,321틱이다. A 0·D 1회, 복구 5행 추가 집계 0. 기록 실패는 원요청·재조회·재전송 모두 `training.evidence`였다. Python 거부는 `test_wire.py`, 편집기 표시는 조회 모델까지 검증했다. |
| P3-A · 정책 입력 | 통과 | `test_monitor.py`와 `records-trainer.test.ts`. A 실제 정책 0, 정규화 1·관측 4개, 행동 0, 로그 확률 −1.9479200839996338. 재추론 없이 실제 입력과 RNG 대조. 비유한 입력·마스크·정규화 판본 변경 시 첫 표본 격리, 나머지 15배치와 환경 64건 보존. |
| P3-B · 수집 | 통과 | `trainer-control.log`. 정상 Step 16·Reset 5·버퍼 64·관측 68. 콜백 또는 첫 add 직전 실패는 환경 4/버퍼 0, 자동 초기화 예외는 16/12였다. |
| P3-C · 갱신 | 통과 | 정상 반환 1회, 정책 0→1. 수집 직후·최적화 중 예외는 각각 64/64/0. 마지막 미니배치 결합 손실 0.11757530272006989와 마지막 에포크 평균 KL을 별도 표시한다. `test_monitor.py`와 `workspace-proof.log`. |
| P3-D · 결측과 복원 | 통과 | `monitor.test.mjs`에서 8·10·9·10을 8·9·10으로 복구했다. 재연결과 명시적 누락 구간, 보존 초과, 다른 판본·인증 거부를 대조했다. 실제 완료 실행은 사건 36/36과 공백 0. 구형 실행의 학습 지표는 미기록이다. |
| P4-A · 같은 손패 | 통과 | 저장 답 40/64 변경. 110001의 세 번째 고정 손패는 수수 15 → 누룽지 16. 같은 번호의 점검 입력은 관측 19개·마스크 1칸이 달라 치환하지 않는다. `records.probe.mjs` 및 `records.test.ts`. |
| P4-B · 첫 분기 | 통과 | 47341의 8·2·0·1은 −0.9, 0·2·0·2는 −0.7. 별도로 브라우저에서 101000의 0·17·14·18과 8·16·14·17은 +1.3과 −0.9다. 원본 객체와 파일은 보존했다. |
| P4-C · 평가 | 통과 | 자동·갱신 전·후 4경기씩 12경기, 승수 1·0·0. `evaluate.test.ts`의 무승부 분모와 `records.test.ts`의 중복·누락·수동 수정 제외를 대조했다. `manual-before.log`에서 수정 표시가 사라지던 결함을 `ff3b4e02`에서 수정했다. |
| P4-D · 비교 불가 | 통과 | 명세·정규화·관측·마스크 손상은 비교 차단, 모델만 빠지면 저장 답 64건과 재검증 불가 표시. `advice.mjs`에서 Python 추천 12요청, 이동·수정·2초 만료와 8종 응답 변조를 거절했다. A의 원래 0을 유지하고 명시적 확인 뒤 사본에만 10을 적용했다. |
| P5-A · 시작과 권한 | 통과 | `transport.test.mjs`와 `live.mjs`. 최초 시작 202 응답을 버린 뒤 원장 조회로 실행 1개를 유지했다. 동일 요청 재사용, 다른 본문·판본·출처·열람자·임의 경로와 명령을 거부했다. 공개 응답에 세션 비밀이나 폴더 경로가 없었다. |
| P5-B · 일시정지 | 통과 | 실제 행동·자동 초기화·마지막 벡터에서 각각 정지·계속 뒤 64/64/1. 최종 최적화 중 요청은 만료. 전이·가중치·RNG가 대조군과 일치했다. 브라우저와 Electron은 정책 직전 정지 후 재개했다. |
| P5-C · 중단과 회수 | 정상 중단 통과, 강제 종료 일부 미검증 | 정지 중 종료는 `interrupted`로 끝났다. 적용 응답 유실 뒤 조회한 상태는 적용 1회였다. 제어 단절 30초 후 갱신 0, 미사용 전이 키 8개 보존, 호스트 계수 6개가 모두 0임을 확인했다. Python 강제 종료는 `failed`이고 프로세스 그룹이 사라졌다. 종료 행이 없어 내부 계수는 추정하지 않는다. |
| P5-D · 끝까지 사용 | 앱 통과, 배포 회귀 실패 | `live.mjs`의 실제 두 앱 모두 A 고정 → B 관전 → 64전이·갱신 1 → 40건 변경 → 재열람을 통과했다. `live-MWlTti`는 탭을 닫은 뒤 점검까지 완료했다. [독립 소비자 실패](#regression)로 전체 통과 판정을 보류한다. |

<a id="tests"></a>

## 검증 입력과 재현 명령

로컬 원자료는 Git에 넣지 않았다. `V` 아래 `live-…/jobs/<실행 ID>`가 관리 실행 한 건이다. `pinned.png`, `compare.png`, `reopen.png`는 각 실행의 `jobs` 옆에 있다. 장치는 Apple M1 Max, macOS arm64, Node 24.18.0, Chrome 159.0.8154.113, Python 3.13.7, grpcio 1.86.1, Torch 2.16.0, sb3_contrib 2.9.2다. CPU 모델 시드 71, 여정 101000~101015, 네 슬롯·두 워커를 사용했다. 각 환경의 상세 패키지와 잠금 파일 지문은 해당 `inputs.json`에 있다.

| 입력 | 실행 ID | `run/records.ndjson` SHA-256 |
| --- | --- | --- |
| 기존 Spellimals 03 | `065e4840-0190-450b-8940-cafcafb5efac` | `45c615a6de598bb6045e0887e46d4434203b5f554c8ad189b0ef0c2806be1527` |
| Chrome `live-9WUa0f` | `1053a3ca-4ac1-47dd-bd63-49408acc33cd` | `57d08be4fa606e564744be97a6f8fa90a137e1c845346cb8ac8f39eab83b1fad` |
| Electron 일반 ASAR `live-VXHEE3` | `a5a08833-17af-4bf6-bf27-7c8b2c48eefb` | `77e16979a6a0a218a969d32e9517b2966ce01a8578c443c46269a2583a8a846f` |
| 04의 상세 입력 `live-4UB5Xw` | `dd8d7a3f-458e-463d-9348-70ca9203fe0c` | `3902fde51864140bdd1c2fe13b094b6ebd1248fbc11db1abe4093413a4940ec5` |

모두 같은 명세 `b1fcb9df59d75316cb3c039bb48e83b32c8784feec39971b07a5ffeb18e15d60`를 사용했다. 실행 ID와 세션이 달라 원본 파일의 해시는 다르다. [독립 비교기](../../../packages/editor/tests/rl/records-equivalence.mjs)로 슬롯별 84행·64전이, 갱신 전후 추천 128건과 정책 점검 8경기의 **행동·마스크·틱·보상·종료·최종 무리 차이 0건**을 확인했다. 자동 4경기를 합친 점수표의 분모는 12경기다. `browser-done.log`, `electron-done.log`의 실제 앱 검증은 `ff3b4e02`의 제품 코드다. 이후 `feb568ce`에서 계측 재전달 시험, `aad5b67f`에서 아레나 표시와 전용 해석이 없는 과제 시험을 보강했다.

### 원본과 집중 시험

```sh
P=packages/editor
F=docs/features/reinforcement-learning-editor
L=examples/spellimals/learning
PY="$PWD/$L/python/.venv/bin/python"
R="$PWD/artifacts/spellimals-learning/03"
V="$PWD/artifacts/rl-editor-03"
D="$V/live-4UB5Xw/jobs/dd8d7a3f-458e-463d-9348-70ca9203fe0c"

node "$F/contract.check.mjs" "$R"
node --import tsx "$F/records.probe.mjs" "$R"
node --import tsx "$F/surface.probe.mjs" "$R"
for part in run check-before check-after
do
  node --import tsx "$L/record.ts" wire "$R/$part/records.ndjson"
done
"$PY" -B "$L/python/test_monitor.py" "$R"
RL_EXAMPLE="$R" RL_MONITORED_EXAMPLE="$D" EVERLIGHT_CONTROL_SMOKE=1 npm --prefix "$P" run test:rl
npm --prefix "$P" run test:rl:equivalence -- "$R" "$D"
```

`R`가 없으면 [고정 입력 대체 절차](development.ko.md#inputs)를 따라 새 CLI 점검을 만들고 그 위치를 쓴다. 과거 ID에만 적용되는 값은 복원할 수 없다고 기록한다. `D`가 없으면 아래 `test:rl:live`가 출력한 새 폴더의 `jobs/<실행 ID>`로 지정한다. `RL_MONITORED_EXAMPLE`이나 `EVERLIGHT_CONTROL_SMOKE`를 생략할 때와 원본이 없을 때에는 건너뛴 시험 수를 확인한다. 제어 단절 시험은 실제 자식 프로세스가 정지한 뒤 30초를 기다린다. 강제 종료는 해당 시험이 만든 자식의 경로와 프로세스 그룹을 확인한 뒤에만 수행한다.

### 실제 앱과 제어

```sh
npm --prefix "$P" run build
npm --prefix "$P" run test:rl:live
npm --prefix "$P" run test:rl:live -- --detach
npm --prefix "$P" run test:rl:attach -- "$R"
npm --prefix "$P" run test:rl:managed -- --stop
npm --prefix "$P" run test:rl:advice -- "$R"
node scripts/package.mjs
export EDITOR_ASAR="$PWD/artifacts/everlight-engine-0.2.0.asar"
npm --prefix "$P" run test:rl:desktop
npm --prefix "$P" run test:rl:reopen -- "$D"
```

[브라우저 시험](../../../packages/editor/tests/rl/workspace.mjs)은 `npm --prefix packages/editor run dev -- --host 127.0.0.1 --port 5743 --strictPort`를 유지하고 다른 터미널에서 `npm --prefix "$P" run test:rl:workspace -- http://127.0.0.1:5743/ "$D"`로 실행한다. 이 시험은 원본 위치의 기존 03 폴더도 사용한다. 최초 Vite 개발 서버와 다시 빌드한 미리보기 서버에서 확인했다. 최초 `live.log`는 이전 빌드에서 지표를 기다리다 만료됐다. 재빌드 후 `browser-done.log`의 `ERR_FAILED`는 첫 202 응답을 의도적으로 끊은 위치이며, 같은 명령으로 한 실행만 만들고 완료·재열람까지 확인했다.

<a id="regression"></a>

## 회귀와 남은 차이

[필수 회귀 명령](development.ko.md#evidence)과 [기존 예제의 검증](../reinforcement-learning-example/implementation.ko.md)을 사용했다.

| 범위 | 결과와 원자료 |
| --- | --- |
| 엔진·에디터 | 루트와 에디터 `check`, 에디터 `build`, 기존 원본 회귀 35/35, `test:project` 66/66, `test:project-switch`의 실제 Metal 전환, `test:world-runtime:editor` 연결 및 독립 실행 통과. `regression-new.log`, `project-proof.log`, `switch.log`, `world.log`. |
| 에디터 추가 시험 | 제어·기록·추천·아레나를 포함한 Node 시험 25/25 통과, 생략 0개. Python과 실제 앱 시험은 별도로 수행했다. `suite-arena.log`, `workspace-arena.log`, `trainer-control.log`, `advice-done.log`, `reopen-done.log`, `detail-arena.log`. |
| Spellimals | `learning:test` 31/31과 빌드, Python `test_wire.py --spec "$R/spec"` 및 `test_policy.py --spec "$R/spec" --run "$R/run"` 통과. `PYTHON="$PY" node --import tsx "$L/browser.test.mjs" --spec "$R/spec" --bundle "$R/run/after"`는 직접 플레이 4단계, 변경 16건, 관전 8건을 대조했다. `regression-result.log`, `spellbrowser-proof.log`. |
| 배포 | `npm --prefix packages/editor run test:boundary` **실패**. `boundary-proof.log`와 `artifacts/editor/boundary-oJqBAk`의 그래프, 플레이어 전용 빌드·패키지·실행·HUD, 코어 빌드·패키지·UI는 통과했다. `consumer`가 독립 설치한 `dist/core/spatial/index.js`를 읽을 때 `ERR_MODULE_NOT_FOUND`로 중단했다. |
| 별도 Studio | `npm --prefix examples/studio run build`에서 기존 `app/SourceInspector.tsx` 506·515행의 `model3d` 누락으로 TS7053. `studio.log` 참조. `(cd examples/studio && ../../node_modules/.bin/vite build)`로 화면 자산을 만든 뒤 일반 ASAR를 직접 실행했다. Studio 타입 검사 성공으로 계산하지 않는다. |

최초 배포 검사에서는 제한된 환경에서 Electron을 열지 못했다. 실제 데스크톱에서 재실행하자 소비자 결함이 드러났다. 시작 커밋 `08a2da28`의 깨끗한 별도 사본도 코어 빌드 → `node scripts/core-package.mjs` → `node tests/consumer.mjs`에서 같은 오류가 났다(`consumer-08a2da28.log`). [공간 모듈](../../../packages/engine/src/spatial/index.ts)의 런타임 의존성과 [소비자 시험](../../../tests/consumer.mjs)의 공개 계약을 함께 해결해야 한다. 의존성을 임의로 추가하거나 시험을 건너뛰지 않았다. 이 피처의 그래프 검사는 엔진·게임·플레이어·CLI에 에디터 모듈 유입이 없음을 확인했다.

**재개 시** 정상 중단과 구분해 강제 종료 후 내부 자원 회수를 입증할 외부 근거부터 보강한다. 배포 경계가 복구된 판본에서 소비자와 `test:boundary`, 변경에 영향받는 앱 시험을 반복한다. 원본·로그인 자격·수동 선택을 다른 실행으로 옮기지 않는다. 실기 OS 폴더 대화상자 클릭, 다른 OS와 원격 접속은 확인하지 않았다. 예제의 본 훈련, 동결 평가, 참가자 평가는 실행하지 않았다.

<a id="measure"></a>

## 04 전용 도구와 고정 입력

[고정 절차](contract.ko.md#measure)에서 정한 설정을 [처리량 도구](../../../packages/editor/tests/rl/throughput.mjs)와 [화면 지연 도구](../../../packages/editor/tests/rl/detail.mjs)에 사용한다. 03에서는 아래 두 확인만 수행했다.

```sh
npm --prefix "$P" run test:rl:throughput -- --check
npm --prefix "$P" run test:rl:detail -- --check "$D"
```

처리량은 쌍별 계산과 거절 조건을 합성 자료로 검산했다. 상세는 고정 입력의 사본에서 최초 자동 상세 조회를 막고 늦은 응답과 순번 0·17·34·51의 두 키, 손패, 허용 수, 행동, 틱, Canvas를 확인했다. 손상된 메타데이터에서 두 고정을 철회하고 복구 후 키를 갱신했다. `D/editor/trainer.ndjson` SHA-256은 `f520fb37ad9f4223f9fa9524f4500dd5fe6a1455835a86062e3c6ac04837de32`다.

**04에서만** 빈 출력 경로를 정하고 `npm --prefix "$P" run test:rl:throughput -- --measure "$OUT"` 후 `npm --prefix "$P" run test:rl:detail -- --measure "$D" "$OUT/detail.json"`을 실행한다. 예열 B·N·S, N과 S 각 5쌍으로 총 23회다. 상세는 새 관리자와 탭, 1440×900·배율 1에서 100회 선택한다. 첫 응답과 두 번째 애니메이션 프레임까지의 시각을 분리한다. 누락·오류·5초 초과를 포함해 기록하며 유효한 100개 중 95번째가 p95다. 03에서 처리량 5%·상세 250ms 달성을 판정하지 않았다. 04B 사용량은 **0/3**이다.
