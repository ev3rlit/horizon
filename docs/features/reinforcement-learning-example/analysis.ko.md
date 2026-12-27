# Spellimals의 첫 보상을 학습기에 넘기려면

[제안서](proposal.ko.md) · [P0~P5 인수 시험](development.ko.md#phases) · [진행 기록](progress.ko.md) · [02 Max 요청](prompt.ko.md#design)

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
