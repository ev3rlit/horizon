# Saltwake · 소금등대

북쪽과 남쪽 두 물길이 한 등대로 모입니다. 암초에 포대를 세우고 다섯 번째 밀물이 끝날 때까지 불빛을 한 칸 이상 지키세요. 왕관고래가 닿으면 불빛 여덟 칸을 잃습니다.

## 출항

저장소 루트에서 처음 한 번 `npm ci`로 준비한 뒤 실행합니다.

```sh
npm --prefix examples/saltwake run dev
```

[항해 시작](http://127.0.0.1:5187/) · 마우스와 터치로 같은 명령을 내릴 수 있습니다. 화면을 세로로 두면 아래에서 위로 배가 올라옵니다. 북쪽 물길은 왼쪽, 남쪽은 오른쪽입니다.

| 입력 | 행동 |
| --- | --- |
| 황금빛 + 또는 1~8 | 암초 선택. 건물과 비용, 사거리, 지원 대상 확인 |
| 주문 중 1~3 · Enter | 항목을 고른 뒤 확인합니다. Tab으로 옮겨 간 버튼에서는 그 버튼의 동작을 실행합니다. |
| 포대 다시 선택 | 강화, 선두와 높은 체력 중 우선순위 지정, 투자액의 65%를 받고 판매 |
| 밀물 맞이 또는 P | 출항, 일시정지, 계속하기 |
| ×1 | 진행 속도를 1·2·3배로 순환 |
| 북쪽 역류 Q, 남쪽 역류 E | 전체 전장을 3초 앞서 본 뒤 종을 울릴지 선택 |
| Esc | 주문 취소. 선택 중에는 시간이 흐르지 않습니다 |
| 저장 | 항해를 멈추고 현재 브라우저에 한 곳을 기록. 같은 주소나 같은 HTML 파일에서 항해 이어가기 |

첫 은화 98개로 작살탑과 불항아리를 하나씩 살 수 있습니다. 갈치 날개는 빠릅니다. 길이 겹치는 곳에서 기다렸다 종으로 되돌리세요. 철갑선이 몰려오면 작살로 갑주를 깎거나 집광경을 두 개 겹쳐 위력과 사거리를 늘려 보세요.

종소리는 다섯 척 격침마다, 밀물을 막을 때마다 한 개씩 얻습니다. 세 개를 내면 한 물길을 3초 동안 거슬러 보냅니다. 다음 종까지는 4초가 필요합니다. 왕관고래는 제자리에 멈추고 왕관을 4초간 잃습니다. 포대가 닿는 자리에서 울리는 것이 중요합니다.

## 독립 실행과 검사

```sh
npm --prefix examples/saltwake test
npm --prefix examples/saltwake run build
npm --prefix examples/saltwake run smoke
npm --prefix examples/saltwake run playtest
npm --prefix examples/saltwake run balance
```

- `build`는 타입을 검사하고 `artifacts/saltwake/Saltwake.html`에 그림·음향·라이선스가 포함된 게임을 만듭니다. 이 파일 하나를 열면 서버 없이 실행됩니다.
- `smoke`는 Chrome에서 프레임 시계를 빠르게 돌리고 실제 클릭과 키, 터치로 플레이합니다. 시드 73의 3차 밀물과 마지막 위기에서 저장하고 브라우저를 종료합니다. 이어서 종 하나로 갈라지는 승패와 재시작을 확인합니다. 포대를 반대로 놓은 두 번째 항해에서는 양쪽에 27척이 몰렸을 때 저장해 다시 열고, 종을 세 번 울려 다음 밀물까지 진행합니다.
- `playtest`는 같은 저장 지점에서 정상 속도 계측 두 번과 화면·게임 소리 녹화 한 번을 분리합니다. 녹화에 `ffmpeg`가 필요합니다. 두 검사 모두 `CHROMIUM_PATH`로 Chrome 실행 파일을 지정할 수 있습니다. 결과는 `artifacts/saltwake-runs/`의 실행별 하위 폴더에 남습니다.
- `GAME_OUT`으로 빌드 폴더를 바꿀 수 있습니다. 이때 검사 명령에는 해당 HTML의 절대 경로를 `GAME_HTML`에, 별도 증거 폴더를 `GAME_OUTPUT`에 지정합니다. `balance`는 시드 73~84에서 무대응, 작살 반복, 교차 사격, 집광경의 주문과 결과를 기록합니다.

[선언](charter.ts)의 `Pierce`와 `Ignite`는 공통 `impact`에서 각각 갑주와 화상 효과를 파생합니다. `Ring`은 등대가 비용을 내고 선택한 물길에 `Return`을 적용합니다. [예측](forecast.ts)은 같은 저장에서 두 항해를 분기하여 실제 전투를 계산합니다. [재현 시험](replay.test.ts)은 조류만 정지시키는 파생 선언과 원본을 비교합니다. 배·포대·해도와 표지는 직접 그린 Canvas 2D 그림이며 [종과 합주](chimes.ts)는 Web Audio로 합성합니다.

## 항구 규칙을 읽고 실행하기

[charter.ts](charter.ts)의 `program`에 항구의 동작과 입력 조건, 저장 불변식이 들어 있습니다. [harbor.ts](harbor.ts)는 화면과 기존 호출부가 쓰는 타입, 명령, 조회, 저장 파일 로딩을 연결합니다. 게임 실행에는 다음 세 선언을 사용합니다.

| 선언 | 역할 |
| --- | --- |
| [decisions.ts](decisions.ts) | 출항과 일시정지, 주문 견적과 거절 사유, 건설·강화·판매, 집광경 지원 관계, 종소리의 항로별 왕관 파괴 |
| [artillery.ts](artillery.ts) | 사거리와 우선순위 질의, 주 표적 기준 폭발, 모든 포대의 표적과 피해량 확정, 재장전과 실제 피해 집계 |
| [voyage.ts](voyage.ts) | 시드별 시간표, 출현과 이동, 사망과 보상, 등대 돌파, 밀물 전환과 승패, 저장 상태 검사 |

[엔진 단독 테스트](engine.test.ts)처럼 선언을 JSON으로 옮겨 다시 컴파일할 수 있습니다. 같은 공개 프로세서 등록이 필요합니다. GAS 연산은 `gameplayPorts`가 제공하고, 항구는 경로 보간과 입력 스키마 검사를 읽기 전용 연산으로 등록합니다. 해도 좌표와 누적 거리, 함선과 포대 수치, 출현 목록은 모두 선언에 포함됩니다.

```ts
import { compileGame } from 'everlight-engine/composition'
import { book, options, plan } from './charter'

const source = JSON.parse(JSON.stringify(plan.ir))
const run = compileGame(source, options).create({ seed: 73 })
const port = run.processor(book)
port.command('start')
run.advanceToTick(4_000_000)
console.log(port.state.fleet.length) // 5
console.log(port.read('quote', { op: 'ring', lane: 'north' }))
run.dispose()
```

한 단계는 50,000마이크로초입니다. `clock.before`는 이전 시각에 함선을 생성하고 이동합니다. GAS가 시간을 갱신해 화상과 쿨다운을 처리한 뒤 `clock.after`가 화상 사망 → 일제 사격 → 포격 사망 → 돌파 → 승패 순으로 실행됩니다. 두 포탑이 같은 배를 겨누면 둘 다 재장전하고 격침 보상은 한 번만 지급합니다. 화면에서는 `port.step()`을 호출합니다. 이 함수는 계획·일시정지·종료 중에 시간을 진행하지 않습니다. 절대 시각을 직접 지정하는 `run.advanceToTick()`은 시뮬레이션 전체의 시계를 이동하므로 항해 중에만 사용합니다.

### 합성과 실패 처리

`rows.rules`는 기존 `records`의 저장 스키마에 이름 있는 질의와 명령을 연결합니다. `rows.select`와 `rows.view`의 결과는 다른 질의나 `rows.each`의 입력으로 다시 사용할 수 있습니다. 반복은 시작할 때의 목록을 순회합니다. 행 참조는 실시간 값을 가리키며, `fields`로 계산한 수치는 계산 당시의 값입니다. [파생 규칙 테스트](rules.test.ts)는 `rows.replaceStage`로 이동만 교체하고 원본이 그대로 실행되는지 검사합니다.

컴파일러는 선언 스키마, 참조와 지역 변수 범위, 질의 순환, 연산의 인수 개수, 읽기와 쓰기 구분을 검사합니다. 동적으로 선택한 행의 필드와 GAS 소유자·능력은 실행할 때 확인합니다. 주문 거절은 첫 효과 전에 결정합니다. 허용된 명령은 선언 순서대로 효과를 확정합니다. 외부 연산이 도중에 예외를 던지면 이미 확정된 효과가 자동으로 되돌아가지는 않습니다.

### 이전 빌드와 대조하기

[parity.test.ts](parity.test.ts)는 `7406f906`의 시드 73 네 전략에서 매 틱의 항구 상태·이벤트·등대 자원·쿨다운과 주기적인 전체 실행 상태를 기록한 기준값을 검사합니다. 저장되는 정적 선언은 새 규칙이 포함되어 달라졌습니다. [saves.ts](saves.ts)는 기존 저장의 초기 레코드를 새 선언에 연결하고 원래 GAS와 모든 동적 상태를 유지합니다. 엔진은 복원 시 전체 선언의 일치 여부와 항구 불변식을 다시 검사합니다.

이전 버전의 패키지를 별도로 준비한 체크아웃을 지정하면 전환 전 게임과 매 틱의 이벤트, 저장 전후의 실행 상태와 표적을 대조합니다.

```sh
EVERLIGHT_BASELINE=/absolute/path/to/old-checkout npm --prefix examples/saltwake run restores -- 973 24
```
