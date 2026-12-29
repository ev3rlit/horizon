# Everlight Live Runtime · 진행 기록

2026-12-29 · **03 Ultra에서 P0~P5를 구현했다. 실기 재개 후 22/27 통과. 두 화면과 직접 대화·독립 관람이 필요한 5개가 남았다.** [사용법](../../guides/tools/live-runtime.ko.md) · [구현과 27개 판정](implementation.ko.md#results) · [근거](verification/03/hardware.json) · [원래 계약](contract.ko.md#matrix)

**[04 측정과 개선](measurements.ko.md)** · 최종판의 회귀 179건, 모델·CLI 관련 38건, 실통신 통합 16건이 통과했다. [검증 기록](verification/04/verification.json)과 [남은 조건](#resume)을 함께 본다.

## 03 Ultra · 실제 통합본

새 워크트리의 기준은 `fd76a002`다. 실행 환경은 Node.js 24.18.0, macOS arm64다. [재현 명령](implementation.ko.md#reproduce)과 [다음 확인 범위](#resume)를 함께 본다.

- P0에서 게임과 문서가 요청 번호와 결과를 공유하는 범위를 대상·세대·작성자로 고정했다. CLI 세 프로세스 전송과 stdio의 별도 fd 두 개를 모두 시험했다. 최초 전송과 재전송을 교차한 16조합에서 중복 실행이 없었다.
- P1과 P2에서 설정·현재값·사건을 분리하고 양쪽 호출에 부분 적용·본문 교체를 연결했다. 32가지 함수 변경 경로와 예약 입력·효과·복원 대조가 통과했다.
- P3과 P4의 모델·위젯 편집, 실제 Vite 접속권과 WebSocket, 에디터 투영, 제작 명령, 기록 장치 출력·반납을 확인했다. 장치 확보 후 Chrome의 WebGPU·WebGL 2에서 복귀와 장치 교체를 재현했다. 새 관람 예제로 [모터사이클](../../guides/tools/live-runtime.ko.md#ember)을 조립하고 새 에디터에서 다시 편집했다.
- P5의 출력을 별도 프로젝트에 설치한 공개 패키지로 읽고 재편집했다. 일치하지 않는 체크포인트와 위젯 의존성, 권한 없는 쓰기와 저장 충돌은 거절했다.
- 루트·CLI·에디터 타입 검사와 빌드가 통과했다. 회귀 166건, 실통신 통합 15건이 통과했다. 전역 API 감사는 기존 미분류 등 411건으로 실패했다. 기준판과 이번 판의 실패 목록이 순서까지 같다.

### 03에서 발견하고 다시 시험한 차이

기존 구조 변경을 기록하는 CLI가 새 함수 변경에도 개체 ID를 요구했다. 함수 이름과 순서를 기록하도록 수정했다. 8 MiB 초과 HTTP 입력은 나머지 본문까지 비운 뒤 거절한다. Vite의 종료 처리보다 늦게 호스트를 닫아 접속 파일이 남았던 사례는 서버 종료 훅에서 정리를 기다리도록 고쳤다. 브라우저가 연결을 끊으면 해당 창의 표시 기록을 회수한다.

아래 01·02 결과는 **구현 전 비교 기준**이다. 현재 상태는 [03 결과표](implementation.ko.md#results)에 기록한다.

<a id="design"></a>
## 02에서 정한 구현 기준과 추가 재현

| 구간 | 확정한 설계와 다음에 입증할 일 |
| --- | --- |
| [P0](contract.ko.md#protocol) | 하나의 [JSON-RPC 2.0 처리기](contract.ko.md#rpc)에 HTTP, WebSocket, Unix Socket, stdio를 연결한다. 대상별 소유자와 `CommandLedger`의 순서·중복·기한 처리를 공유하고 권한·구독·종료를 전송별로 검증한다. |
| [P1](contract.ko.md#game) | `runtime.manage`에는 현행 설정과 실행 명령을 맡긴다. 게임이 허용한 체력 설정과 일회 피해를 구별한다. |
| [P2](contract.ko.md#rebind) | `Simulation.edit`에 이름 있는 수치 함수 교체를 합성한다. 틱 경계에서 파생값만 갱신하며 실패하면 기존 실행을 유지한다. |
| [P3](contract.ko.md#document) | 열린 문서의 확정 경로에 필드·외부 편집·이력·보기와 원본 저장을 연결한다. UI 입력과 원본판, 준비 실패와 늦은 실패를 구분한다. |
| [P4](contract.ko.md#canvas) | TALUS를 전체 화면으로 보여 준다. 일반 대화 중에도 마감을 허용하고 최신 길이로 다음 부품을 만든다. 장치만 잃으면 뷰만 복구한다. |
| [P5](contract.ko.md#export) | 선언과 함수는 JSON·YAML·게임용 TypeScript로, 모델·UI는 전용 전달본으로 내보낸다. 체크포인트, 저장 충돌과 다른 프로세스에서의 재편집을 따로 검증한다. |

<a id="transports"></a>
### 전송 어댑터 설계 개정 · 2026-12-29

로컬 `3371aa99`와 기존 작업본에서 `help apply live-world`와 [CLI 세션 파일](../../../packages/cli/src/live-world.ts), [현재 호스트](../../../examples/multi-world-runtime/serve.mjs), [에디터 연결](../../../packages/editor/src/live-world/client.ts), [MCP의 줄 단위 입출력](../../../scripts/runtime-mcp.mjs)을 대조했다. 기존 월드 CLI의 HTTP, 에디터 소켓과 MCP의 stdio는 서로 다른 명령을 처리한다. 새 [어댑터 4종](contract.ko.md#adapters)에는 동일한 Live Runtime 프로토콜을 적용한다.

Node.js 24.18.0에서 아래 기존 회귀 4파일 20건이 통과했다. 실패·취소·건너뜀 0건이다. 이 가운데 MCP 자식 프로세스는 현재 작업 폴더의 기존 빌드를 사용했다. 새 어댑터와 [전환 16조합](contract.ko.md#transport-tests)의 실연·성능은 미실행이다.

```sh
node --import tsx --test --test-concurrency=2 \
  packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts \
  tests/world-hosting-ledger.test.ts tests/interface-mcp.test.mjs
```

### 초기 02 설계의 검산

**2026-12-29 · 로컬 `5b20bee7`과 기존 작업본 · Node.js 24.18.0.** 공개 CLI의 `help apply live-world`와 `describe api`, 구현·내보내기·기존 시험을 대조했다. 현행 소켓 통합은 [이전 실행 근거](analysis.ko.md#runtime)를 사용했다. 02에서 다시 실행한 범위는 다음과 같다.

- [기준 실험](verification/02/baseline.probe.mjs)이 로컬 100 → 75 → 65, 두 호출 위치, 배율·본문 양쪽의 `contract` 재컴파일, `snapshot.plan` 및 `schema.invalid` 거절 뒤 기존 실행의 60/120, JSON·YAML의 70/210과 79/237을 확인했다. 80을 유지한 실제 함수 교체는 03에 남아 있다.
- [문서 템플릿 실험](verification/02/module.probe.mjs)은 임시 TypeScript 모듈을 새 프로세스에서 가져와 70/210·79/237과 재편집한 80/160을 확인했다. 저장소의 경로 별칭을 사용했다. 세션에서 실제 파일 내보내기와 독립 설치 시험은 남아 있다.
- [계획의 기준 명령](development.ko.md#baseline) 중 CLI·에디터·게임·모델·UI 회귀 14파일 92건과 추가 장부·복원·저장 회귀 5파일 35건이 통과했다. 실패·취소·건너뜀은 0건이다. 아래 두 묶음을 사용했다. 이전 01 회귀와 합산하지 않는다.
- [04 장치와 목표](contract.ko.md#measure)를 고정했다. 기존 빌드 `help apply live-world`의 독립 호출은 6회 1,414~2,410 ms였다. 04의 실제 편집 측정은 시작하지 않았다. 브라우저·GPU·실제 대화·관람 시험도 02에서 실행하지 않았다.

```sh
node --import tsx docs/features/live-authoring/verification/02/baseline.probe.mjs
node --import tsx docs/features/live-authoring/verification/02/module.probe.mjs
node --import tsx --test --test-concurrency=2 \
  packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts \
  tests/multi-world-declaration-reconcile.test.ts tests/multi-world-declaration-operations.test.ts \
  tests/composition-functional.test.ts tests/composition-game-functions.test.ts \
  tests/composition-function-edits.test.ts tests/composition-processor-edits.test.ts \
  tests/composition-entity-state.test.ts tests/model-project-source.test.ts \
  tests/model-project-document.test.ts examples/procedural-modeling/pickup/project-edits.test.ts \
  examples/procedural-modeling/pickup/project-cache.test.ts tests/v3-public-review.test.ts
node --import tsx --test --test-concurrency=2 \
  tests/world-hosting-ledger.test.ts tests/world-hosting-commands.test.ts \
  tests/composition-snapshot.test.ts tests/composition-structural-restore.test.ts \
  packages/editor/tests/project/save.test.mjs
```

<a id="runtime-checks"></a>
## 02 이전 기준 · 공통 기술과 게임 LR01~12

[시험의 입력과 목표](development.ko.md#runtime-checks) · [실행한 월드 명령과 소스](analysis.ko.md#runtime). 아래 판정은 기존 제품을 해당 시험 전체에 대조한 결과다. 미달은 현재 경로에 확인된 제약이 있고, 미실행은 제안한 통합 조건으로 아직 시험하지 못했다는 뜻이다.

| ID · 구간 | 판정 | 현재 근거와 남은 검증 |
| --- | --- | --- |
| LR01 · P0 | 미실행 | [로컬 CLI·소켓](../../../tests/multi-world-live.mjs)의 별도 프로세스와 같은 소유자에 대한 요청이 통과했다. 새 JSON-RPC 단건·배치의 네 경로 교차 검증, 일반 편집기와 연속 두 패치, 파일 무변경 대조가 남았다. |
| LR02 · P0 | 미실행 | [월드 권한과 세대](../../../packages/cli/tests/live-world.test.ts)를 검사했다. 제작·저장 권한, 타 문서 격리와 소켓·파이프 경계 검증는 남았다. |
| LR03 · P0 | 미달 | [기존 CLI와 UI](analysis.ko.md#external)의 재전송 결과가 다르다. 최초 요청과 재시도 16조합에서 RPC `id`만 바꿔 재시도하고, `changeId`별 결과 보존과 만료를 검증한다. |
| LR04 · P1 | 통과 | [기존 월드 조정 시험](../../../tests/multi-world-declaration-reconcile.test.ts)에서 실제 상태 복귀, 선언판 0, 10틱, 체력 90과 독립 실행 100을 확인했다. 새 경로에서도 재검사한다. |
| LR05 · P1 | 통과 | [소켓 시험](../../../tests/multi-world-live.mjs)의 0 → 1판과 30 Hz, [조정 시험](../../../tests/multi-world-declaration-reconcile.test.ts)의 잘못된 두 번째 변경·과거 판 일괄 거절을 확인했다. 새 경로의 회귀 기준이다. |
| LR06 · P1 | 미달 | [게임 자체의 선언](verification/02/baseline.probe.mjs)으로 100 → 75 → 65를 확인했다. 외부 상태 권한·피해 재시도와 실제 적용 틱을 연결해야 한다. |
| LR07 · P2 | 미실행 | [02 기준](contract.ko.md#evidence)은 두 종류의 함수 변경과 두 호출 위치를 확인했다. 기존 `edit`은 정의 교체를 거절한다. 진행 중인 게임의 80/240 → 50/150 검증이 남았다. |
| LR08 · P2 | 미실행 | [구조 편집 대조군](../../../tests/composition-function-edits.test.ts)은 기존 함수의 호출을 검증했다. 정의 교체 중의 입력·난수·효과와 실패 복구를 시험해야 한다. |
| LR09 · P3 | 미달 | [UI의 동기·비동기 출력 차이](verification/01/ui.ko.md)를 확인했다. 모델·UI·게임 동시 관찰과 종료 격리가 남았다. |
| LR10 · P5 | 미실행 | [코드 템플릿](verification/02/module.probe.mjs)의 새 프로세스 실행은 성공했다. 실제 호스트의 선택 내보내기와 독립 설치 검증이 남았다. |
| LR11 · P5 | 미실행 | [기존 초기값과 실행 상태](../../../tests/composition-entity-state.test.ts)의 차이를 확인했다. 같은 작업에서 원본·체크포인트·저장 실패를 교차해야 한다. |
| LR12 · P5 | 미실행 | 게임 소유자 연결을 끊으면 진행 중 요청이 종료됐다. 독립 실행·실제 에디터·화면 없는 실행을 같은 입력으로 비교해야 한다. |

## 기존 Live Canvas 01 조사와 환경

열린 문서에 CLI의 저장이 도달하지 않았다. 문서만 직접 고치면 다음 일반 편집에서 이전 값이 돌아왔다. [두 반례](analysis.ko.md#display)를 P3의 우선 회귀 기준으로 둔다. 아래 환경과 개별 관찰은 최초 조사 당시의 기록이다. 구간 번호는 [현재 계획](development.ko.md#phases)에 대응시켰다.

| 대상 | 01에서 확인한 결과 |
| --- | --- |
| 기준 | 로컬 `main` `5b20bee7976cfba27f8949c6b46cba096479093a`와 실행 당시 작업본. 로컬 추적 참조와 비교했으며 원격 최신 상태는 조회하지 않았다. 기존 변경이 있던 `packages/editor/src/main.tsx`와 `packages/editor/vite.config.ts`가 포함된 환경이다. 커밋 간 비교와 작업본 실행을 구별한다. |
| 공개 API와 합성 | [색인과 병합 내역](analysis.ko.md), [연산 검산](development.ko.md#operation)과 [TALUS 기준](talus.probe.mts) 재현. 프로젝트 색인 3,132개, 임시 재생성 3,267개 함수. 공유 색인 보존. |
| CPU·도구 | Node.js 22.16.0 및 24.18.0. [외부 CLI·MCP](verification/01/transport.ko.md), [편집기 입력](verification/01/editor.probe.mts), [모델과 지연 응답](verification/01/model.probe.mts), [한 뷰 연속 제출](verification/01/rendering.ko.md), [UI 입력과 실패](verification/01/ui.ko.md)를 개별 실행했다. |
| 회귀 | [기준 4파일](development.ko.md#baseline) 22개 통과. 기준을 포함한 [통합 회귀 22파일](analysis.ko.md#run)은 Node.js 24.18.0, 동시 실행 수 2에서 186개 통과, 실패·취소·건너뜀 0개. 분석 코드의 [TypeScript 검사](verification/01/tsconfig.json)와 외부 도구 스크립트의 구문 검사 통과. |
| 실기 | 기존 에디터의 임시 Vite 빌드 성공. 2,500 kB 초과 청크 경고가 있었다. [실기 대조 코드](verification/01/viewport.probe.mts)는 다른 GPU 작업의 단독 실행 잠금으로 브라우저 시작 전 중단했다. WebGL 2·WebGPU는 모두 미실행이다. |
| 남은 관찰 | 실제 Codex 대화 도중 도구 호출이 가능한 시점, 포커스와 숨김, 실장치 복구, 처음 보는 사람의 관찰은 미실행이다. 측정용 장치나 모의 응답 결과로 대체하지 않는다. |

<a id="checks"></a>
## 01 조사 당시 LC01~15 판정

[각 시험의 전체 조건](development.ko.md#acceptance)을 기준으로 **미달**은 현행 경로에서 관찰한 차이가 있다는 뜻이다. **미실행**은 통합 조건으로는 실행하지 못했다는 뜻이다. 개별 검산에 성공한 부분을 같은 행에 기록했다. 01 완료는 최초 단절과 재현 근거를 찾았다는 의미이며 LC 시험은 아직 통과 처리한 항목이 없다.

| ID · 구간 | 판정 | 입력과 기대 | 실제로 확인한 결과와 남은 일 |
| --- | --- | --- | --- |
| LC01 · P3 | 미달 | A에만 편집을 한 번, 읽기 전용·다른 세대에는 0번 적용 | [외부 도구](verification/01/transport.ko.md)에서 읽기 전용은 거절됐다. 두 번의 파일 변경에도 A는 0판이었다. 열린 세대 간 격리와 별도 저장 권한은 남았다. |
| LC02 · P3 | 미달 | 응답 유실 뒤 같은 요청 결과를 조회하고 다른 내용과 이전 세대는 거절 | [CLI](analysis.ko.md#external)는 `revision.conflict`, [UI](verification/01/ui.ko.md)는 `apply`에서만 결과 재사용을 확인했다. 취소 재시도는 `ui.history`였다. 종료한 세대의 응답은 미실행이다. |
| LC03 · P3 | 미달 | 새 부품 뒤 최신 문서에서 길이만 한 번 변경 | [모델](analysis.ko.md#model)에서 오래된 기준은 거절되고 마감 후 새 치수는 적용됐다. [일반 편집기](analysis.ko.md#display)에서 깊이만 5 mm 늘리면 외부에서 바꾼 길이가 1,780 → 1,580으로 돌아갔다. |
| LC04 · P4 | 미실행 | 빈 장면부터 유효한 그룹만 늘리고 틀린 선언은 무시 | [기록 장치](verification/01/rendering.ko.md)에서 첫 5그룹부터 27그룹까지 확인했다. 빠진 함수 거절 시 원본이 유지됐다. 빈 장면에서의 첫 표시, 잘린 입력·단위와 화면 대응이 남았다. |
| LC05 · P4 | 미달 | 전체 화면에서 조작과 도구 노출 0회, 다른 앱과 전환 후 최신 화면 | [일반 확대 경로](analysis.ko.md#display)에 도구와 입력이 남는다. 창 전환·두 화면·숨김 복귀 실기는 미실행이다. |
| LC06 · P4 | 미달 | 2판 확인을 늦추고 4판까지 편집, 장치 교체 뒤 4판 복원 | [모의 출력](analysis.ko.md#display)은 마지막 4판과 늦은 응답 반납 1회를 확인했다. 실제 TALUS의 장치 손실 경로는 모델도 닫는다. 실장치 재연결과 누수 검증이 남았다. |
| LC07 · P4 | 미실행 | 조립 중 실제 대화로 300 mm 단축, 마감과 새 위치 유지 | [자동 입력](analysis.ko.md#model)에서 마감 26그룹을 보존한 채 2,080 → 1,780, 뒤 차축 1,950. [가로대 검산](development.ko.md#operation)은 1,500 / 2,580이다. 실제 대화와 화면의 교차 시점이 남았다. |
| LC08 · P4 | 미실행 | 화면보다 앞선 원본에서 이어 작업하고 명시 정지·재개 구별 | [지연 시험](analysis.ko.md#display) 중 표시 1판과 원본 4판을 구별했다. 실제 12·13판의 지시, 정지·재개와 이력은 미실행이다. |
| LC09 · P4 | 미실행 | 임의 유효 치수는 허용하고 1,581 및 캐빈 훼손은 거절 | [치수 시험](analysis.ko.md#model)에서 1,581 거절. [공유 함수 변경](verification/01/preserve.probe.mts)은 1,870을 유지하면서 캐빈 뒤쪽이 960 → 980으로 이동했다. `validateCandidate`를 붙이면 960을 지켰다. 실제 지시에서 보존 범위를 적용하는 과정은 남았다. |
| LC10 · P4 | 미실행 | 가로대 하나의 두 배치를 추가하고 외부에서 취소·재적용 | [동일 문서](analysis.ko.md#model)에서 26 → 27 → 26 → 27그룹, 1,830 유지, 두 배치 메시 공유와 재적용 바이트 일치. 외부 대화는 미실행이다. |
| LC11 · P5 | 미달 | 새 모듈과 잠금표를 한 번에 변경하고 실패 시 보존 | [모듈 시험](analysis.ko.md#model)에서 기존 경로 편집은 가능하나 새 경로를 추가하면 `model.project.conflict`다. 삭제·참조 순환·경로 이탈과 다중 파일 쓰기 실패를 통합하지 않았다. |
| LC12 · P5 | 미달 | 복원 후 길이 1,580, 가로대 1,500 / 2,380, 새 원본 탐색 | [전달본 복원](analysis.ko.md#model)에서 두 좌표가 맞았다. 일반 편집기 트리는 고정 목록이다. 전체 파일 저장·재개방 후 독립 형상 대조와 연결 정보 검사가 남았다. |
| LC13 · P3 | 미실행 | 같은 외부 연결로 UI를 바꾸고 입력값 갱신은 이력 제외 | [논리 프레임](verification/01/ui.ko.md) 10 → 40 → 60 → 10 → 60, 원본판 0 → 1 → 1 → 2 → 3. 모델 문서 없이 동작했다. 공유 접속과 실제 출력은 미실행이다. |
| LC14 · P3 | 미달 | 준비 실패는 원본을 유지하고 늦은 실패도 미표시로 관찰 | [UI 실패 주입](verification/01/ui.ko.md)에서 준비 실패는 0판 유지, 동기 실패는 C 기록, 비동기 실패는 빈 목록이다. 두 도메인의 동일 복구·재접속 절차는 남았다. |
| LC15 · P5 | 미실행 | 처음 보는 사람이 실제 대화로 개입하고 달라진 부분과 후속 영향을 설명 | 독립 관람 기록이 없다. [실제 관람 조건](development.ko.md#acceptance)을 지키고 자동 재생 및 제작자 설명과 구분한다. |

<a id="resume"></a>
## 재개 지점과 남은 한도

1. **[02 Max](contract.ko.md) · 설계 완료.** P0~P5 소유자·인터페이스·실패·복구·시험과 측정 조건을 확정했다. 기존 실기 대조와 통합 실기는 03에서 장치를 확보한 뒤 진행한다.
2. **[03 Ultra](prompt.ko.md#implementation) · 자동 검증과 장치 시험을 마쳤다.** [판정표](implementation.ko.md#results)의 LC05·07·08·10·15에 두 화면, 실제 대화와 참여하지 않은 관람자의 관찰을 추가해야 한다.
3. **[04 Persistent](measurements.ko.md) · 후보 3개로 측정과 개선 종료, 전체 인수 미완료.** 2026-12-29 09시 49분 10초부터 10시 43분 17초 KST까지 54분 7초에 걸쳐 세 후보를 검증했다. [기준 54회](verification/04/summary-a.json)에서 단발 CLI와 상세 화면이 미달했고 [최종 54회](verification/04/summary-final.json)는 모두 수치 목표를 지켰다. [누적 한도](development.ko.md#measure)에 따라 후보는 0개 남았다. 03의 관람과 대화 5건은 미완료다.
4. **[05 Ultra](prompt.ko.md#verification) · 미착수.** 새 세션에서 CLI·게임·에디터와 코드 출력을 대조한다. 두 API의 실제 화면, 외부 피드백, 저장 재개방, 처음 보는 사람의 관찰과 성능을 각각 판정한다.
