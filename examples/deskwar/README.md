# DESK WAR

책상 한 장을 놓고 싸우는 1인용 3D RTS입니다. 청색 사무국의 목표는 적색 서류 본부를 먼저 파괴하는 것입니다. 병력은 진영당 18개까지, 본부 체력은 각각 420입니다.

## 실행

저장소 루트에 의존성이 설치된 상태에서 실행합니다. 저장소 권장 환경은 Node.js 24와 WebGL 2 지원 데스크톱 브라우저입니다.

```sh
npm --prefix examples/deskwar run dev
# http://127.0.0.1:5192/
npm --prefix examples/deskwar run build
# artifacts/deskwar/DeskWar.html
```

빌드 후에는 단일 HTML을 브라우저에서 바로 열 수 있도록 JS, CSS, 라이선스를 포함합니다. 개발용 진입점은 이 폴더의 `index.html`입니다. 공용 `scripts/web-game.mjs`가 현재 엔진을 예제 전용 `node_modules`에 컴파일합니다. 저장소 내부의 공식 장면 어댑터를 사용하므로 소스 빌드는 저장소에서 진행합니다.

## 첫 작전

첫 생산이나 명령을 내리면 시간이 흐릅니다. 종이클립을 선택해 왼쪽 위 노란 + 메모를 우클릭하세요. 가위를 한 개 생산하고 합류하면 A로 전군을 선택해 적색 본부를 우클릭하세요. 가위가 적진에서 잘릴 것 같으면 먼저 스테이플러를 집중 공격하세요. 가만히 두면 적이 보충 병력을 생산하고 18초부터 진격합니다.

| 입력 | 동작 |
| --- | --- |
| 좌클릭, 드래그, Shift | 아군 한 개, 영역, 기존 선택에 추가 |
| A, Esc | 전군 선택, 선택 해제 |
| 우클릭 | 빈 곳으로 대형 이동, 적 추격 및 집중 공격, 노란 메모에 종이클립 배치 |
| 1~6, 하단 생산 버튼 | 아래 표 순서대로 한 개 생산. 용지를 즉시 지불하고 3초 후 합류 |
| 방향키, 휠, Q/E | 화면 이동, 줌, 수평 회전 |
| C, Home | 첫 선택 대상 위치에서 근접 관찰 / 전략 전환, 전략 시점 초기화 |
| Space, ?, 다시 시작 | 일시정지와 재개, 조작법, 새 전투. 승패 화면에서도 재시작 가능 |

명령이 없으면 사거리 주변에서 자동 교전합니다. 이동 명령은 목적지 도달을 우선합니다. 노란 메모 세 곳은 고갈되지 않으며 채집 중인 종이클립은 공격하지 않습니다. 본부도 4초에 2장씩 받습니다. 커피 얼룩에서는 4초간 방어력이 4 감소합니다. 젖은 근접 유닛은 종이 본부에도 젖음을 옮깁니다.

| 키 | 병종 | 용지 | 전술 |
| --- | --- | ---: | --- |
| 1 | 스테이플러 | 40 | 철심 네 발 후 2.6초 재장전 |
| 2 | 지우개 | 30 | 방어력 9에서 피격마다 1 마모 |
| 3 | 연필 | 30 | 근거리로 0.6초 돌진, 세 번 찌른 뒤 2초간 심 깎기 |
| 4 | 더블클립 | 35 | 1.6초 동안 대상의 이동과 공격을 속박 |
| 5 | 가위 | 45 | 주변 아군의 속박 절단, 서류 본부에 28 추가 피해 |
| 6 | 종이클립 | 15 | 경보병, 채집 시 2초에 6장 획득 |

## 구현 경계

- [arsenal.ts](arsenal.ts)는 `everlight-engine/gameplay`의 `attributeSet`, `effect`, `contribution`, `query`, `cast`로 공통 몸체와 무기 및 생산 단계를 합성합니다. `compileGame(gameplay(...), { processors: [processor] })`의 실제 연결 코드는 파일 하단에 있습니다. `AbilityRuntime.processor()`로 만든 동일한 인스턴스로 런타임을 조회합니다.
- Health, Armor, Load, Stock, Ready.*는 GAS 속성입니다. 피해량은 대상의 현재 Armor를 읽는 Attribute magnitude로 계산합니다. Rubber와 Paper 태그 조건으로 마모와 공성을 구분합니다. Capture는 Tie 효과를 남기며 Release가 태그 질의로 제거합니다. 탄약 소진 시 `send({tag:'Action.Empty'})`가 GameplayEvent 트리거를 깨웁니다. 비용, 잠금, 대기와 지급은 commit, cooldown, wait, apply로 처리합니다.
- [battle.ts](battle.ts)는 20Hz에서 `advanceTo`를 호출합니다. 생산 완료 속성을 한 번 소비한 후 `createSystem`과 `grant`로 병종을 구성합니다. 채집 명령과 거점 범위가 동시에 유효할 때만 Gather를 동적으로 부여하고 이탈 시 `revoke`합니다. 플레이어와 AI가 같은 능력과 비용을 사용합니다. 표적 선정, 이동, 진형, 충돌 분리, 명령, 승패는 샘플 호스트가 담당합니다. [board.ts](board.ts)의 장애물 경계와 가시 경로를 양측이 공유합니다.
- [models.ts](models.ts)와 [stage.ts](stage.ts)는 Everlight의 모델 합성, PBR, 절차적 나뭇결·섬유 텍스처, 방향광 PCF 그림자, 인스턴스 배치, 원근 카메라 및 공식 `@everlight/scene`의 `webglScene`을 사용합니다. [main.ts](main.ts)는 화면 투영 및 마우스 명령, HTML HUD를 연결합니다. 직접 Three.js를 호출하지 않습니다.
- [엔진 조회 기록과 제안](ENGINE.md)에 검증 범위를 기록했습니다. 근접 DOF, 정밀 메시 피킹, 실제 철심 탄도 판정, 변형 물리, 다중 생산 대기열, 터치 전용 조작은 없습니다. 피격은 즉시 판정하며 날아가는 철심은 연출입니다. 커피잔 등은 단순화한 평면 장애물입니다. 밀집 시 서로 겹치거나 이동이 지체될 수 있습니다.

## 검사

```sh
npm --prefix examples/deskwar test
npm --prefix examples/deskwar run check
npm --prefix examples/deskwar run build
npm --prefix examples/deskwar run smoke
```

`test`는 GAS, 전투 결과, 경로, 공식 어댑터의 메시 생성 및 동기화를 검사합니다. `smoke`는 별도로 Chrome 또는 `CHROMIUM_PATH`가 필요합니다. 단일 HTML을 오프라인으로 열어 클릭, 근접 시점, 드래그, 생산, 공격, 승리와 재시작을 확인하고 `artifacts/deskwar/`에 strategy.png, macro.png, victory.png를 기록하도록 작성했습니다. 이 작업 환경에서는 브라우저 실행에 실패했습니다.
