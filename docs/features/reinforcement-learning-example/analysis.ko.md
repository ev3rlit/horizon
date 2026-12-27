# Spellimals의 첫 보상을 학습기에 넘기려면

[제안서](proposal.ko.md) · [P0~P5 인수 시험](development.ko.md#phases) · [진행 기록](progress.ko.md) · [02 통합 설계](contract.ko.md)

**01 Ultra · 2026-12-27 · `main`의 `c2e5538e` 기준.** 최초로 새로 작성할 부분은 **전투가 끝난 여정을 한 자리의 학습 입력으로 바꾸는 함수**다. 게임에는 이미 카드와 대상을 검증하고 다음 전투를 끝내는 연산이 있다. 공개 호스팅 세션은 사용자 정의 입력을 받는다. 둘 사이에서 무엇을 보여 주고, 몇 장을 확정하고, 어떤 전투를 채점할지는 게임 작성자가 정해야 한다.

가장 위험한 오류는 숫자는 정상이고 선택의 뜻만 달라지는 경우다. 시드 `47341`의 **행동 8**을 기준으로 읽는다.

| 경로 | 실제로 일어난 일 |
| --- | --- |
| 원본 보상 화면과 여정 | 두 번째 카드 삼중 분열을 식빵(ID 0)에게 준다. 2라운드에서 1,413틱 만에 패한다. |
| 공개 세션의 기록 대조 | 한 자리의 `[8]`을 허용한다. 미리 계산한 다음 관측은 `decision`, −0.1점, 23,550,000 µs로 수락된다. |
| 기존 아레나 서버 | 한 자리 명세는 협상 단계에서 거부된다. 아레나 명세에서 `[8]`은 거부되며 `[8, 0]`은 북동쪽 돌진과 대기로 실행된다. 12틱, 100,000 µs다. |

같은 입력의 경계를 조사했다. 기록을 돌려주는 시험용 객체, 실제 아레나, 원본 게임을 구분한다. 아직 모델이 선택한 Spellimals 경기는 없다. 아래 실행은 macOS 26.2 arm64, Node.js 24.18.0에서 저장소 루트를 기준으로 한다.

<a id="discovery"></a>

## 공개 패키지를 찾고 읽는 단계

```sh
node --import tsx packages/cli/src/main.ts find guide 강화학습 --limit 3 --json
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/hosting#trainingSessions' --json
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/hosting#trainingSessions' --json
node --import tsx packages/cli/src/main.ts get example --json --limit 1
npm --prefix examples/spellimals run prepare-engine
(cd examples/spellimals && node --input-type=module -e "console.log(import.meta.resolve('everlight-engine/hosting'))")
```

- 프로젝트 색인 `dist/core/api.json` 형식 3에서 가이드 0건, API 상세와 사례 필터 모두 `api.missing`이었다. 설치 후에는 예제의 `node_modules/everlight-engine/dist/core/hosting/index.js`로 해석되고 실제로 함수를 호출할 수 있었다. [공개 선언](../../../packages/engine/src/hosting/index.ts)과 [기존 시험](../../../tests/world-hosting-training.test.ts)을 함께 찾은 이유다.
- 아래 두 명령으로 타입 경로를 비교한다. 원래 설정은 그대로 두고, 대조용 설정에서만 경로 별칭을 비운다. 첫 검사는 오류가 예상되므로 두 번째도 별도로 실행한다.

```sh
T=$(mktemp -d)
ln -s "$PWD/node_modules" "$T/node_modules"
printf '{"extends":"%s/examples/spellimals/tsconfig.json","compilerOptions":{"paths":{}}}\n' "$PWD" > "$T/public.json"
node node_modules/typescript/bin/tsc --noEmit --traceResolution -p examples/spellimals/tsconfig.json > "$T/default.log"
node node_modules/typescript/bin/tsc --noEmit --traceResolution -p "$T/public.json" > "$T/public.log"
rg "Module name 'everlight-engine/gameplay(/spells)?' was successfully resolved|error TS" "$T"/*.log
```

TypeScript 7.0.2에서 [기본 설정](../../../examples/spellimals/tsconfig.json)은 [루트 별칭](../../../tsconfig.json)을 상속한다. `gameplay`는 `packages/engine/src/gameplay/index.ts`, `gameplay/spells`는 설치본 `dist/core/gameplay/spells/index.d.ts`로 간다. [battle.ts 439~441행](../../../examples/spellimals/battle.ts#L439)에서 서로 다른 `abilities/runtime`의 `AbilityRuntime.#private` 때문에 TS2741 한 건과 `ChainTarget.u` TS2339 두 건을 관측했다. 설치본의 `dist/core/gameplay/index.d.ts`와 같은 패키지의 `spells/index.d.ts`를 읽은 대조에서는 오류 0건이다. 다른 별칭까지 비우는 방법을 제품 수정안으로 확정하지 않았다.

<a id="game"></a>

## P0 · 같은 선택을 게임과 화면 상태에서 재현하기

```sh
(cd examples/spellimals && node --import tsx --input-type=module < ../../docs/features/reinforcement-learning-example/game.probe.mjs)
```

[게임 대조 스크립트](game.probe.mjs)는 [카드 규칙](../../../examples/spellimals/cards.ts), [여정](../../../examples/spellimals/journey.ts), [수동 세션](../../../examples/spellimals/session.ts)을 직접 호출한다. 표준 입력으로 실행하는 이유는 공개 엔진을 게임의 설치 위치에서 찾기 위해서다.

1. `start(47341) → simulate → verdict`로 첫 패배 1,662틱, 피해 338·439를 얻었다. 게임이 주는 손패는 순서대로 `recruit, split, pact-grand`다. 행동 번호는 예제가 제안한 표현이다. `7 × 1 + (0 + 1) = 8`은 `{card:'split', target:0}`이 된다.
2. 첫 손패와 행동 8 직후 손패에서 `offer → requiresTarget → accepts`의 판정을 `applyDraft`와 대조했다. 빈 위치에는 존재하지 않는 카드 ID를 넣어 확인했다. 첫 42칸 중 0·8·9·10·15·16·17만 허용한다. 행동 1은 대상이 필요 없는 새 친구에 ID 0을 붙여 `Invalid card`가 된다. 거부를 포함한 대조 뒤 최초 여정은 그대로였다.
3. 두 경로 모두 각 보상에서 `choose → target(필요한 경우) → advance` 결과와 `next` 결과가 일치했다. 첫 선택 뒤에는 각자 자기 상태에서 `autoDraft`를 다시 실행했다. 세 번째의 `pick`은 다음 선택 장수를 2로 만든다. 네 번째에 첫 카드만 주면 `Wrong pick count`다. 게임은 누락된 두 번째 카드를 채워 주지 않는다.

| 첫 선택 | 2~5라운드 승패와 틱 | 네 번째 묶음 순서 | 5라운드 아침·저녁 피해 | 기본 합계 → 중간 점수 제외 |
| --- | --- | --- | --- | --- |
| 8 | 패 1,413 · 승 1,778 · 승 1,953 · 패 1,754 | ice 0 → pact-frenzy 2 | 385·341 | −0.9 → −1 |
| 0 | 승 1,126 · 승 2,100 · 승 2,100 · 패 2,100 | ice 1 → pact-frenzy 3 | 236·753 | −0.7 → −1 |

**상한이 적용되는 시점**도 중요하다. 시드 `102`에서 새 친구를 네 번 선택한 `[14,0,14,0]`의 직전 인원은 3·4·5·6이다. 5라운드에는 일곱 마리가 참가해 636틱에 아침이 이겼다. 피해는 492·365다. [성장과 무리](../../../examples/spellimals/gas.ts)의 일반 한도와 이 과제에서 선택할 수 있는 여섯 대상 칸을 구별해야 한다. 이번 대조가 모든 시드와 여러 장 조합의 유효성을 입증하지는 않는다.

<a id="point"></a>

## P1 · 첫 관측이 수락되는 경계

[공개 세션](../../../packages/engine/src/hosting/training.ts)의 `trainingSessions(space, limits, acquire)`에 한 슬롯 A와 시험용 `TrainingLease`를 준다. 위 명령의 후반부에서 같은 게임 기록을 고정값으로 돌려준다. 과제 이름 `spellimals-draft-v1`, protocol 1, 필드 `[round, partySize]`, 자리 `dawn`, 행동 이름 `a0…a41`은 **협상용 최소 사례**다. 이 두 필드만으로 학습하지 않는다.

| 입력을 하나씩 바꾼 위치 | 결과와 상태 소유자 |
| --- | --- |
| `openSession` 뒤 `resetBatch`의 반환값에 원본 전투 보고서 전체를 넣음 | 보고서는 `TrainingPoint` 형식과 다르다. 대여 객체가 이미 실행됐으므로 행은 `training.unknown`이다. |
| 정상 초기값에서 각각 ticks만 1,662, 마스크만 41칸, 관측만 1칸 | 세 경우 모두 `training.unknown`이다. 다음 입력은 `training.isolated`로 차단된다. 행이 실패해도 배치 자체는 완료될 수 있다. |
| 관측 [1,3], 마스크 42칸, 보상·틱·시각 0, 이유 initial | 세션이 `ready`와 세대 1·에피소드 1·결정 0을 발급한다. 준비 전투는 게임 쪽 기록에만 남는다. |
| 같은 토큰으로 요청 2에 [1], 요청 3에 [8] | [1]은 `training.action`으로 대여 객체 호출 0회다. [8]은 호출 1회, 기록된 [2,3]과 1,413틱을 수락하고 결정 1을 발급한다. 각 실험에서 반납은 1회다. |

세션이 검사하는 것은 배열 길이·유한값·이유·시각 증가와 직전 마스크다. 보상 귀속, 공개 가능한 정보와 실제 카드 일치는 예제 책임이다. 잘못된 결과가 모두 같은 오류로 바뀌므로 **대여 객체가 반환하기 전**에 진단할 위치가 필요하다. 2~4라운드 패배도 다음 결정을 요구한다. 2,100틱은 [전투 규칙](../../../examples/spellimals/battle.ts)의 정상 판정이다. 2라운드부터 누적 틱을 60 Hz로 한 번씩 환산한 종료 시각은 각각 114,966,667 µs와 123,766,667 µs다. 실제 학습 시계와 종료 관측은 아직 연결하지 않았다.

<a id="workers"></a>

## P2 · 네 슬롯을 가진 쪽과 경기를 실행하는 쪽

```sh
(cd examples/spellimals && NODE_OPTIONS='--import tsx' node --input-type=module - --rooms < ../../docs/features/reinforcement-learning-example/hosting.probe.mjs)
```

[워커 대조](hosting.probe.mjs)는 설치본의 `hosting`, `simulation`, `simulation/pool`, `hosting/workers`를 호출한다. 앞부분은 실제 **아레나** 네 경기, 마지막은 기존 **상점** 한 곳이다. 게임별 연산을 어디에 넣을 수 있는지 확인했다.

| 시도 | 실제 실행과 첫 제약 |
| --- | --- |
| 직렬과 워커 대조 | A~D에 차례로 시드 47341~47344를 넣었다. 슬롯 4개, 직렬 thread 0, 워커는 서로 다른 양수 ID 두 개(실행 예 1·2)였다. A·C와 B·D가 짝을 이룬다. 풀별 월드 이름을 제외하고 초기 프레임과 첫 결정 전체가 일치했다. |
| 게임 교체 | [풀](../../../packages/engine/src/simulation/pool.ts) → [실행 경로](../../../packages/engine/src/simulation/pool-lane.ts) → [워커](../../../packages/engine/src/simulation/pool-thread.ts) → [상주 슬롯](../../../packages/engine/src/simulation/pool-resident.ts)에서 새 슬롯은 `new Simulation`을 만들고 [드라이버](../../../packages/engine/src/simulation/driver.ts)가 `new Arena`를 호출한다. 초기 설정에 task를 추가하면 `simulation.config`, 행동에 `{dawn:8}`을 주면 `simulation.action`이다. |
| 게임 모듈을 받는 호스팅 방 | [roomWorkers](../../../packages/engine/src/hosting/workers.ts)에 [기존 상점 모듈](../../../tests/world-hosting/worker-game.ts)을 주면 실제 다른 스레드에서 열린다. [방의 연산](../../../packages/engine/src/hosting/worker-protocol.ts)에는 `control`이 있지만 `reset`과 `step`은 없다. 상점에 reset 제어를 보내면 `hosting.invalid`다. JS에서 이 방을 그대로 대여하면 첫 초기화가 `training.unknown`, 다음은 `training.isolated`, 상점 진행은 0회다. |

방 제어의 거부는 상점의 입력 규칙 때문이다. 새 프로그램을 등록할 여지는 있다. 이 경로는 기존 시험 모듈 내부에서 엔진 소스를 사용하므로 외부 패키지만으로 게임을 배포할 수 있다는 증거는 아니다. 워커가 둘이라는 사실도 처리량 개선의 증거가 아니다.

### 응답 유실과 워커 유실은 복구 절차가 다르다

| 세션 요청 | 실행 결과 |
| --- | --- |
| 1·2 | 네 경기를 초기화했다. 두 자리 아레나에 A만 한 자리 입력을 준 배치는 `training.shape`로 거부되고 B도 전진하지 않았다. |
| 3 | D·B·A·C 순서로 `[8,0]`을 보냈다. 호출 직후 조회는 pending, 완료 후 조회와 같은 요청의 재전송은 동일했다. 전이는 총 4건이다. 같은 번호로 순서만 바꾸면 `training.conflict`다. |
| 4·5 | 12틱 제한을 둔 B만 끝나 시드 102로 재시작했다. B 세대는 2, A·C·D는 그대로였다. 옛 B 토큰은 `training.stale`이다. 보관 한도 4에서 요청 1 조회는 `training.expired`다. |
| 6·7 | 유휴 워커 0을 종료한 뒤 A와 D를 함께 보냈다. 풀은 A를 복구하면서 세대를 바꿨다. 대여 객체가 저장한 이전 프레임 토큰으로는 `simulation.stale`이 발생했다. 세션 결과는 A unknown, D ready였다. 조회·재전송 뒤 누적 전이는 5건이다. A를 다시 초기화해도 `training.isolated`다. |

C까지 조회하면 복구한 슬롯은 2개다. 풀의 A~D 세대는 [2,2,2,1], 결정은 [1,0,1,2]였다. **세션 토큰과 풀 토큰은 소유자와 수명이 다르다.** [기존 서버](../../../examples/training/server.mjs)처럼 직전 `frame.token`을 저장한 대조용 대여 객체에서 재현했다. 풀의 경기가 돌아와도 미확정 세션 행을 그대로 재전송해 복구할 수 없다. 세션 종료 뒤 조회는 `training.session`이다. 동기 `TrainingLease.close` 외에 비동기 반납 4건을 기다렸다. 두 풀 종료 뒤 월드·워커·구독·대기·대여가 모두 0이었다.

<a id="wire"></a>

### 같은 한 자리 명세를 두 gRPC 서버에서 대조하기

[기존 Python 준비 절차](../../../examples/training/python/README.md)를 실행한 터미널에서 아래를 실행한다. `P`는 생성한 Python 인터프리터 경로다. 두 시험은 각각 IPv4 루프백에 임시 포트를 열고 종료한다. 이번에는 기존 world-hosting 가상환경의 의존성만 재사용하고, 바인딩은 현재 [training.proto](../../../packages/hosting-grpc/training.proto)에서 임시 경로에 다시 생성했다. Python 3.13.7, grpcio 1.86.1, protobuf 7.37.1, torch 2.16.0, SB3와 sb3-contrib 2.9.2를 사용했다.

```sh
export PYTHONPATH="$PWD/examples/training/python:$PWD/examples/training/python/generated"
PY="$(cd "$(dirname "$P")" && pwd)/$(basename "$P")"
(cd examples/spellimals && node --import tsx --input-type=module - --wire "$PY" < ../../docs/features/reinforcement-learning-example/game.probe.mjs)
"$PY" -B docs/features/reinforcement-learning-example/python.probe.py
H6_PYTHON="$PY" npm run test:simulation:grpc
```

1. **기록을 넣은 공개 세션.** [기존 gRPC 서버](../../../packages/hosting-grpc/server.mjs)의 `listenTraining`을 P1 대조 세션에 연결하고 [Python 대조](python.probe.py)에서 생성된 `EnvironmentStub`을 직접 썼다. 첫 관측 [1,3]과 허용 7칸이 일치했다. 행동 1은 거부되고 토큰은 유지됐다. 8의 결과 [2,3]·−0.1·1,413틱·23,550,000 µs는 `GetResult`와 같았다. 새 세션의 step 호출과 반납은 각각 한 번이다. **두 기록은 전송 전에 이미 계산돼 있었다.** Python이 전투를 실행하거나 모델이 선택한 결과는 아니다.
2. **기존 아레나 서버.** 동일 명세를 보내자 `OpenSession`에서 `INVALID_ARGUMENT / training.spec`이었다. [서버](../../../examples/training/server.mjs)가 [arenaSpace](../../../packages/engine/src/simulation/space.ts)를 지정하고 `blue,red` 두 자리의 관측·마스크를 합친다. 아레나로 정상 협상한 A의 초기 관측은 38개, 마스크는 54개였다. 요청 2의 `[8,0]`은 `ne.dash, idle.wait`였다. 확정 직후 응답 하나를 버리자 StepBatch 1회, GetResult 1회로 결정 1을 회수했다. 요청 3의 `[8]`은 `training.shape`였다. 최종 전이 1건, 빈 슬롯 4개, 월드·워커·대여 0개를 확인했다.
3. **기존 Python 검증기.** 위 실제 응답의 사본에서 마스크만 42칸으로 줄이거나 틱만 1,413으로 바꿨다. [Session.receive](../../../examples/training/python/client.py#L191)는 둘 다 거부했고 토큰·관측을 게시하지 않았다. 코드상 관측 범위도 [−1,1], 일반 전이는 1~12틱이며 요청 순서로 응답을 대조한다. 원시 라운드와 인원수를 그대로 보내면 범위도 맞지 않는다. 일부 행이 실패한 배치 전체를 Python에서 버리더라도 이미 진행한 다른 슬롯을 다시 실행하면 안 된다.

이 대조에서 한 자리와 긴 전투를 실어 나르는 데 프로토콜 변경은 필요하지 않았다. 실제 전체 관측의 메시지 크기, 요청 분할과 다중 슬롯 회복은 미검증이다. 전송 계층을 재사용해도 승인한 과제의 순서·폭·시간 단위 검사는 유지해야 한다.

<a id="python"></a>

## P3 · 정책 시드가 훈련 여정에 새어 들어가는 지점

두 번째 Python 명령은 아레나 네 개에서 **학습하지 않은** CPU MaskablePPO를 생성한다. `learn` 호출 0회, 모델의 환경 전이 0건이다.

| 기존 기능 | 그대로 가져올 때 달라지는 의미 |
| --- | --- |
| [ArenaVec](../../../examples/training/python/adapters.py)의 시드 배정 | 모델에 71만 지정해도 `env.reset()` 뒤 실제 여정 시드는 [71,72,73,74]였다. 초기화한 시드에서 슬롯 수씩 증가한다. 모델 시드만 바꿔 공정하게 비교하려면 여정 목록을 따로 주입하고 실제 순서를 기록해야 한다. |
| 정책 입력과 종료 처리 | 현재는 청팀 19개 필드, 27개 행동을 쓰고 적팀 행동도 Python이 합친다. Spellimals의 저녁 선택은 게임의 `next`가 이미 처리한다. 종료 관측을 복사하고 끝낸 슬롯만 초기화하는 순서는 유용하다. 마지막 자동 초기화로 추가된 시작 시드는 완료 여정에서 제외해야 한다. |
| [snapshot과 FrozenPolicy](../../../examples/training/python/train.py) | 저장 직전과 동일 프로세스 재로딩 뒤 네 개의 결정적 행동이 일치했다. 메타데이터의 task만 바꾸자 로딩이 거부됐다. 현재 포맷은 아레나의 필드·행동과 인코딩에 고정돼 있다. 새 프로세스와 학습 후의 일치 여부는 남아 있다. |
| [평가 코드](../../../examples/training/python/evaluate.py) | 양 진영의 정책을 따로 호출하고 적팀 점수를 아레나 보상과 시간 비용으로 복원한다. 같은 입력을 묶고 끝난 행을 제외하는 방식은 쓸 수 있다. Spellimals에서는 실제 5라운드 판정으로 승수를 세야 한다. |

[기존 훈련 설정](../../../examples/training/python/train.py#L72)은 월드당 16결정을 모으며 배치 16, 학습 반복 2회다. 네 월드의 **64전이는 수집 한 묶음**이다. 최적화기 실행 횟수와 구별해야 한다. 정규화 통계를 저장할 시점과 추론 시 동결 여부, 첫 갱신 전후 가중치와 해시, 16여정이 정확히 종료됐는지는 03에서 측정한다.

<a id="screen"></a>

## P4 · 추천을 읽는 순간과 카드를 소비하는 순간

```sh
node --import tsx docs/features/reinforcement-learning-example/ui.probe.mjs
node --import tsx docs/features/reinforcement-learning-example/ui.probe.mjs --browser
```

[화면 대조](ui.probe.mjs)의 첫 명령은 세션 상태를, 두 번째는 같은 상태와 실제 [연속 전투 화면](../../../examples/spellimals/demo.ts)을 검사한다. 두 번째에는 Chrome과 WebGL 2가 필요하다. [독립 빌드](../../../scripts/standalone-game.mjs)와 [오프라인 실행](../../../scripts/offline-play.mjs)으로 만든 임시 사본에서만 클릭했다. 기본 타입 검사는 별도로 실행했다.

| 입력 | 바뀐 것과 유지된 것 |
| --- | --- |
| `session.auto()`로 기존 추천 조회 | `split/0`을 받았고 저장 문자열은 같았다. 그러나 [자동 진행](../../../examples/spellimals/demo.ts#L305)은 결과 뒤 `apply(current.auto())`를 호출한다. 이 경로를 추천 조회에 연결하면 다음 여정으로 넘어간다. |
| 추천 뒤 `split → pact-grand`로 손을 바꾸고 앞서 받은 `target(0)`만 전달 | 같은 시드, 같은 라운드인데도 `pact-grand/0`이 수락됐다. [대상 지정](../../../examples/spellimals/session.ts#L43)은 현재 대기 중인 카드만 본다. 이는 동기 호출로 순서를 바꾼 최소 반례다. |
| `recruit`를 임시 선택한 채로 앞서 받은 선택을 `advance(suggestion)`에 전달 | 반환된 새 여정은 split, 인자 없는 `advance()`의 새 여정은 recruit다. 두 호출 뒤에도 원본 기록은 0건이다. 화면에서 실제로 원본을 교체하고 저장하는 곳은 [apply → replace](../../../examples/spellimals/demo.ts#L260)다. |

**실제 클릭 결과** · Chrome 159.0.8154.113, 1280×800, WebGL 2에서 프레임 진행을 제어했다. 4배속으로 1,662틱 뒤 삼중 분열을 고르면 적용이 비활성화됐다. 새로고침 후 미지정 카드와 허용 대상 세 개가 복원됐다. 대상 0을 클릭해도 `spellimals.v1.journey`의 확정 기록은 0건이었다. 다시 보기에서 Escape로 복귀하면 임시 입력이 유지됐다. 같은 카드를 다시 눌러 취소하고 새 친구로 바꿔 적용을 더블클릭하자 2라운드 0틱, 확정 1건이었다.

현재 [프로토콜](../../../packages/hosting-grpc/training.proto)의 GetResult는 이미 접수한 요청의 결과만 읽는다. 신규 추천을 구하는 호출은 없다. StepBatch는 결정을 진행한다. [동결 추론](../../../examples/training/python/train.py#L38)은 전달받은 관측과 마스크로 행동을 반환한다. 이를 어디에서 호출하고 어떤 화면 상태와 묶을지가 남았다. 실제 비동기 추천, 연결 유실, 느린 관전 화면과 모델 비교는 미실행이다.

<a id="evaluation"></a>

## P5 · 무엇을 다시 검증할 수 있는가

[게임 대조](game.probe.mjs)와 [화면 대조](ui.probe.mjs)는 저장된 사실과 다시 계산한 결과를 따로 확인한다.

| 자료 | 대조 결과 | 평가에 남는 일 |
| --- | --- | --- |
| 진행 중 저장 | `restore → resume`은 선택을 다시 적용한다. 1라운드 피해 338을 339로 바꾼 저장도 열렸다. 같은 로그를 `replay`하면 1라운드에서 거부됐다. | 복원 성공과 경기 검증을 분리한다. 손패·대상·다시 뽑기는 임시 상태다. |
| 네 선택이 있는 [여정 로그](../../../examples/spellimals/journey.ts) | 각 항목에는 **선택 직전** 전투 판정이 있다. 4라운드 피해만 바꾸면 `resume`의 무리는 같고 `replay`는 4라운드에서 실패했다. 정상 로그의 반환값은 5라운드 시작 상태다. | [내보내기](../../../examples/spellimals/demo.ts#L346)만으로 5라운드 결과를 입증할 수 없다. 마지막 전투를 별도로 실행해 판정·틱·양쪽 피해를 대조한다. |
| 선택 후 판정 네 건 | 5라운드 결과를 따로 보관하고 아침 피해에 1을 더한 사본은 원본 판정과 달랐다. 판정만 읽어 중간 점수를 제거하면 두 경로 모두 −1이었다. 재채점 중 전투 실행은 0회다. | 선택 1~3은 로그의 다음 항목, 선택 4는 별도 보관한 판정에 연결한다. 실제 저장 형식과 독립 검산기는 미구현이다. |
| 사용성 | 자동 클릭으로 상태 변화는 확인할 수 있다. 프레임을 제어한 시간으로 사람의 이해도와 완료 시간을 계산할 수 없다. | [평가 절차](development.ko.md#usability)에 따라 첫 이식자, 개발자 3명, 별도 플레이어 3명을 분리한다. |

[벤치마크의 시간 측정](../benchmark/design.ko.md#L101)처럼 한 제출에서 과제 전체를 채점하고 대기 구간을 분리할 수 있다. 이 실험에서는 안내를 처음 읽을 때부터 설치·계산 대기를 총시간에 포함한다. 도움, 미참여, 시간 초과는 따로 기록한다. 이번 분석에는 첫 이식과 독립 참여자가 없어 비용과 사용성은 미측정이다. 448여정 승률, 변경 전후 성능, 모델 채택도 판정하지 않았다.

<a id="design"></a>

## 01에서 나온 질문과 02에서 정한 답

| 범위 | 결정할 질문과 판별할 입력 |
| --- | --- |
| [P0](contract.ko.md#draft) | 여러 장 보충을 누가 담당하고, 첫 카드와 자동 묶음이 겹칠 때 어떤 순서가 남는가? 47341의 네 번째 선택에서 두 대상과 순서를 보존하고 빈 칸·중복·대상 오류 뒤에도 다음 정상 선택이 같아야 한다. |
| [P1](contract.ko.md#space) | 설치본과 개발 소스의 타입 경계를 어디서 일치시킬 것인가? 공개 필드·단위·빈 칸·마스크·시계는 어떻게 버전으로 묶는가? 102의 일곱 번째 동물은 최종 기록에 보존하면서 고정 폭 종료 관측과 어떻게 구분할 것인가? |
| [P2](contract.ko.md#workers) | 기존 풀의 생성 부분을 분리할지, 예제에서 공개 워커 기능을 조합할지 비교한다. 누구에게 여정·토큰·비동기 반납 책임이 있는가? 워커가 사라진 A와 이미 진행한 D의 결과를 각각 어디까지 복구할 수 있는가? |
| [P3](contract.ko.md#training) | 과제별 입력 검사와 공통 전송·복구를 어디서 나눌 것인가? 71·72·73 모델이 동일한 여정 순서를 받으며 마지막 자동 초기화가 평가에 들어가지 않음을 어떻게 확인하는가? |
| [P4](contract.ko.md#play) | 추천 조회에 어떤 관측과 판본을 전달할 것인가? 새 여정, 임시 카드·대상 변경, 재추첨과 취소가 앞선 응답을 어떻게 무효화하는가? `pact-grand/0` 반례와 중복 클릭으로 검사한다. |
| [P5](contract.ko.md#evidence) | 원본 로그, 별도 최종 판정, 모델의 단독 선택, 사람의 수정과 도움 기록을 무엇으로 연결할 것인가? 중복·누락과 마지막 피해 한 칸의 오류를 각각 검출해야 한다. |

먼저 직렬 대조의 입력과 출력을 확정한다. 워커·gRPC와 브라우저가 그 결과를 보존하는지 같은 기록으로 판정할 수 있어야 한다. 현재 근거로는 별도 강화학습 런타임이나 전송 규격 변경이 필요한 사례를 찾지 못했다. 02에서는 [공개 방 워커](contract.ko.md#workers)와 [관측 1,694개](contract.ko.md#space)를 선택했다. 실제 연결은 [03의 시험](contract.ko.md#acceptance)에서 검증한다.

## 회귀 시험과 재현 범위

```sh
(cd examples/spellimals && node --import tsx --test *.test.ts)
node --import tsx --test tests/world-hosting-training.test.ts
npm run test:simulation
node --import tsx --test tests/world-hosting-workers.test.ts
node --import tsx --test tests/world-hosting-worker-integration.test.ts
```

원본 게임 117개, 학습 세션 5개, 시뮬레이션 49개, 방 워커 7개와 HTTP 통합 1개가 통과했다. 위의 gRPC 회귀 시험도 응답 유실 복구 3회와 두 설정의 어댑터 검사를 통과했다. 루프백 권한이 필요한 HTTP·gRPC는 바인딩이 허용된 환경에서 확인했다. 이 결과는 기존 구성의 회귀 근거다. 03의 예제 인수 시험 결과는 [진행 기록](progress.ko.md)에서 구분한다.
