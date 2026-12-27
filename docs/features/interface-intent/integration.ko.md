# Interface & Intent 워크트리 통합 기록

**2026-12-26 · 작업 기준은 `feat/interface-intent` 한 곳이다.** [전체 설계 확인표](development.ko.md#전체-설계-확인표) · [통합 실행 지침](prompt.ko.md) · [P0~P3 구현 이력](progress.ko.md) · [공개 연결과 재현 기록](bound-progress.ko.md)

## 무엇을 합쳤나

두 작업은 `708aa0f9`에서 갈라졌다. `interface-intent-03`은 `f3e3d7e7` 위의 미커밋 변경 118개 경로다. `feat/interface-intent`에는 공통 조상부터 `27ea33c4`까지 150개 경로의 변경이 있었다. 경로 이름이 겹치는 88개, 전자에만 있는 30개, 후자에만 있는 62개를 대조했다. 같은 경로가 같은 동작을 뜻하지는 않는다.

| 영역 | 통합한 동작 | 확인할 근거 |
| --- | --- | --- |
| 관측과 목표 | 입력 ID와 행동 이름, 비어 있는 증거, 세대·시계·판본을 검사한다. 조회 중 구독이 해제되면 전달하지 않는다. | [관측 포트](../../../packages/engine/src/interface/ports.ts) · [목표 판정](../../../tests/interface-goals.test.ts) |
| 회복과 구매 | 승인 직전 실제 견적을 검증한다. 재진입·저장본 교환을 검사하고 원래 주문의 확정 시각과 전달 결과를 구분한다. | [정찰병](../../../examples/interface-intent/scout.ts) · [상점](../../../examples/interface-intent/shop.ts) |
| HUD·CLI·MCP | 두 종류의 요청과 응답을 유지한다. 연결 종류는 호스트가 정한다. 플레이어 전용 연결에서 작업 공간이나 작성 도구를 열지 않는다. | [실행 예제](p2-implementation.ko.md) · [도구 시험](../../../tests/interface-transport.test.ts) · [MCP 격리](../../../tests/interface-mcp.test.mjs) |
| 편집과 위임 | 계획 검토·재승인, 제한된 대체 행동, 공유 예산과 SQLite 복원을 유지한다. | [편집기](../../../packages/editor/src/ui/PlanReview.tsx) · [공동 예산](../../../tests/interface-shared-budget.test.ts) · [복원](../../../scripts/interface-intent/p3-restart.mjs) |

[입력 파일별 대조표](../../measurements/interface-intent/integration/inputs.json)에는 미커밋 118개 경로의 원본 SHA-256과 통합 위치가 있다. 38개는 같은 경로에서 일치하고 44개는 내용 그대로 이동했다. 32개는 의미와 시험을 함께 반영했고, 3개는 서로 다른 기반의 Execution 참조를 구분했다. 1개는 양쪽에 이미 같은 공개 모듈과 예제 경로가 있는 TypeScript 설정이다. 기존 브랜치의 150개 경로도 남아 있다. 엔진의 다른 작업인 Execution·Collections 전체나 `main`의 미커밋 변경은 이 피처에 합치지 않았다.

## 하나의 주문을 두 연결에서 확인하는 방법

공개 진입점은 [`everlight-engine/interface`](../../../packages/engine/src/interface/index.ts)다. [생성 함수](../../../packages/engine/src/interface/create.ts)가 신뢰하는 호출자가 제공한 인수로 연결을 구분한다. 실행별로 공개 토큰·기준 시점·권한을 분리한다.

| 호출 | 공개 경계 | 동작 |
| --- | --- | --- |
| `createInterfaceHost(sources, allocateBasis)` | [실행별 원본과 주체별 정책](p2-contract.ko.md) | `setPolicy`, `attach`로 접근한다. 기존 요청은 `read`로 읽고 권한이 있을 때만 `resolve`한다. |
| `createInterfaceHost(descriptions)` | [설명과 인증된 연결](bound-p2-contract.ko.md) | `connect`, `track`으로 연결한다. `get`, `request`, `events`는 조회다. 원래 대리인만 `confirm`한다. |

[통합 시험](../../../tests/interface-integration.test.ts)은 같은 상점 위에 두 연결을 연다. 구매 응답을 잃은 뒤 다른 연결의 실제 CLI에서도 보유량 0→2, 잔액 20→12를 확인한다. 읽기 전용 사용자가 정산하려 하면 거절된다. 도우미가 두 번 확인해도 공급은 한 번, 지출은 8코인이다. 구독자가 첫 주문 처리 도중 다시 주문해도 두 확정 번호는 1과 2다. 공개 요청 형식과 토큰은 서로 바꿔 쓸 수 없다.

## 검증 재현

워크트리 루트에서 Node.js 24.18.0과 설치된 의존성을 사용한다. 예제의 `sample:interface:live`는 응답 유실과 전달 실패를 의도적으로 넣는다. 서버의 구매 확정과 알림 전송 실패가 함께 표시되어야 한다.

```sh
npm run build:core
npm --prefix packages/cli run build
npm run check
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run check:public-api
npm run test:interface
npm run sample:interface:live
npm run sample:interface:reads
node scripts/interface-intent/verify-examples.mjs
node scripts/interface-bound/verify-examples.mjs
node --import tsx scripts/interface-intent/p3-restart.mjs
node --import tsx scripts/interface-intent/p3-panels.mjs
npm --prefix packages/editor run test
npm --prefix packages/editor run build
PRODUCTION=1 GL=1 SOFTWARE_GPU=1 node packages/editor/tests/plan-review.mjs
node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts
```

| 확인 항목 | 통합 시점의 결과 |
| --- | --- |
| 타입·빌드·배포 | 엔진·CLI·에디터 통과. 공개 진입점 94개 통과. `npm run package:core` 산출물을 별도 폴더에 풀어 두 생성 방식, 위임 API와 CLI·MCP 공용 모듈을 불러왔다. |
| 인터페이스·에디터·루트 | 각각 251건, 125건, 2,216건 통과. 묶음 사이에 겹치는 시험이 있다. |
| 브라우저 | 프로덕션 빌드와 헤드리스 소프트웨어 WebGL 2에서 수량 2→1 변경 후 재승인, 지출 4코인, 콘솔 오류 0건을 확인했다. |
| 재현 자료 | 패널 이동 8회에서 계획 재생성 0회, 수량 변경 1회에서 재생성 1회. 프로세스 4개가 같은 SQLite 주문을 이어받아 복원했다. 저장한 두 JSON과 필드별로 일치했다. |

첫 합동 시험에서 격리한 CLI의 도움말이 기본 작성 도구를 찾았고, 이전 측정 도구의 해시 검사가 동명 파일을 읽었다. 도움말은 해당 연결의 리소스를 사용하고 해시 검사는 원래 도구의 새 경로를 읽도록 수정했다. 판정 기준과 원자료는 보존했다.

## 과거 자료와 다음 작업

[기존 측정 자료](../../measurements/interface-intent/)와 [분리한 원자료 31개](../../measurements/interface-intent/bound/)는 각각 당시 실행의 증거다. 같은 파일 이름을 가진 두 실험의 시각과 상한을 섞지 않는다. 보관한 도구의 해시 검증을 위해 `scripts/interface-bound/`의 원래 측정 스크립트는 유지했다. 이전 기록의 실행 경로 대신 아래 읽기 전용 검산 명령을 사용한다.

```sh
node scripts/interface-bound/verify.mjs 04a
node scripts/interface-bound/verify.mjs 04b-1
node scripts/interface-bound/verify.mjs p2-04a
```

**P0~P3 구현과 검증 자료를 합쳤다.** P4·P5의 제품 인수와 [후속 피처](../semantic-spatial-interface/development.ko.md#두-피처의-선후-관계)는 남아 있다. 02에서 전 범위의 계약과 기대값을 확정하고 03 한 번에 나머지를 구현한다. 전체 29개 조건과 통합 경로가 통과한 뒤 04에서 측정과 필요한 개선을 함께 한다. 05는 전체 결과를 독립 검증한다. 이번 통합에서는 성능 측정이나 외부 지급, 실기기 접근성 검증을 수행하지 않았다.
