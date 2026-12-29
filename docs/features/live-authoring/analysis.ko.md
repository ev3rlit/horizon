# Everlight Live Runtime · Live Canvas 01 분석과 런타임 보충 근거

[현행 계획 P0~P5](development.ko.md#phases) · [검증 현황](progress.ko.md) · [02 통합 설계](contract.ko.md) · [03 구현 요청](prompt.ko.md#implementation) · [Canvas 원조사](#canvas-analysis)

<a id="runtime"></a>
## 2026-12-29 · 범위를 게임과 에디터로 확대한 근거

**이미 열려 있는 게임에 CLI 프로세스 여러 개가 명령을 이어 보내는 경로가 있다.** 현재 명령과 패치가 허용하는 범위부터 확장할 수 있다. 아래는 로컬 `main` `5b20bee7` 기준이다. [기존 01 조사](#canvas-analysis)는 Live Canvas에서 모델과 UI를 다뤘다. 그때의 P0~P4는 당시 문맥으로 보존하고, 구현 순서와 모드 요청은 [상위 기술의 개발 계획](development.ko.md)에서 관리한다.

### 실제 CLI가 처리하는 범위

[명령 가이드](../../../packages/cli/guides/live-world.ko.md) · [CLI 소스](../../../packages/cli/src/live-world.ts) · [중계 호스트](../../../examples/multi-world-runtime/serve.mjs) · [에디터 연결](../../../packages/editor/src/live-world/client.ts) · [게임 연결](../../../examples/multi-world-runtime/bridge.ts)

다음은 `runtime.manage`를 쓰는 로컬 시험 호스트에서 `game`의 선언판이 0일 때의 **기존 명령**이다. `LIVE`는 해당 호스트가 발급한 프로젝트 상대 세션 경로다. 다른 실행에 이 값을 재사용하지 않는다. `--file -`는 표준 입력을 뜻한다. 관찰한 대상과 기준이 다르면 먼저 해당 값에 맞춰 변경을 구성한다.

```sh
everlight observe live-world --live "$LIVE" --read-only --json
everlight apply live-world --live "$LIVE" --file - --json <<'JSON'
{
  "baseRevision": 0,
  "patch": [
    { "op": "replace", "path": "/instances/game/state", "value": "paused" },
    { "op": "replace", "path": "/instances/game/clock/hz", "value": 30 }
  ]
}
JSON
everlight observe live-world --live "$LIVE" --read-only --json
```

- **실제 통신 시험.** `node --import tsx tests/multi-world-live.mjs`를 Node.js 24.18.0에서 실행해 종료 코드 0을 확인했다. [시험](../../../tests/multi-world-live.mjs)은 빌드된 CLI를 별도 프로세스로 실행하고 로컬 HTTP와 WebSocket, `runtime.manage`를 연결한다. 정지와 에디터 역할의 명령, 저장·복원, 0 → 1판 적용 뒤 추가 전진과 조회에서 30 Hz와 누적 16틱을 확인했다. 게임 소유자 연결이 사라지면 진행 중 요청은 `world.offline`이 됐다. 브라우저 화면이나 범용 JSON-RPC 호출을 실행한 시험은 아니다.
- **현재 제한.** [스키마](../../../packages/engine/src/declaration/schema.ts)의 `baseRevision + patch`는 `test/replace`와 `/instances/<id>/state`, `clock` 및 해당 시계의 `hz/scale/mode/source`에 한정된다. [선언 조정](../../../packages/engine/src/declaration/reconcile.ts)은 별도로 `world.configure`도 받는다. 체력이나 함수 경로를 위 패치에 넣어도 지원되지 않는다. 제어 권한이 들어 있는 로컬 세션 파일은 소스나 저장물에 포함하지 않는다.
- **판과 실제 상태의 차이.** [기존 시험](../../../tests/multi-world-declaration-reconcile.test.ts)에서 `world.pause`는 실행을 잠시 멈추고 목표 선언은 계속 `running`이었다. `event.post`와 10틱 뒤 목표 상태를 다시 적용하면 실제 실행이 돌아오면서 선언판은 0, 체력은 90으로 유지됐다. 에디터와 CLI는 현재 선언과 실행 결과를 각각 읽어야 한다.

### 함수와 구조 편집의 경계

| 검증한 근거 | 재사용할 범위와 한계 |
| --- | --- |
| [게임 함수 검산](development.ko.md#functions) | 이름 기반 호출과 부분 적용이 JSON·YAML 재컴파일 뒤에도 보존된다. 서로 다른 새 실행에서 배율 2와 3을 비교했다. **한 실행의 피격 사이에서 교체하는 동작은 LR07의 구현 목표다.** |
| [구조 편집 대조](../../../tests/composition-function-edits.test.ts)와 [실행기](../../../packages/engine/src/composition/simulation.ts) | `Simulation.edit`이 기존 함수를 호출하는 개체 등 지원 대상의 변경에 부분 갱신을 시도한다. 11건에서 `structuralWork()`는 `revised=8`과 `relinked.refused=3`을 기록했다. 매번 전체 재연결을 강제한 대조군과 결과·저장본·출력·오류를 비교했다. 이 시험에서 함수 정의 자체를 교체하지는 않았다. |
| [초기값 대조](../../../tests/composition-entity-state.test.ts) | 피격으로 120 → 100이 된 실행에서 `withInitial`로 새 초기값 110을 지정해도 현재 실행은 100이다. 다른 계획의 저장본은 호환성을 확인해야 한다. |
| [일반 편집기](../../../packages/editor/src/model/editor.ts)와 [TALUS 입력](#display) | 일반 편집의 확정과 `reload`는 이력 처리 방식이 다르다. 외부 입력도 기존 소유자의 편집을 거쳐 원본·편집 필드·뷰가 함께 따라가야 한다. |

[추가 회귀 8파일 59건과 초기값·모델 원본 2파일 11건](development.ko.md#baseline)이 통과했다. 기존 Canvas 186건과 겹치는 시험이 있다. 02에서는 공통 대상 탐색과 권한, 적용 경계, 함수 교체의 상태 호환성, 실제 코드 출력과 재실행 방식을 결정한다. [아직 통합하지 않은 항목](progress.ko.md#runtime-checks)을 구분해 뒀다.

<a id="canvas-analysis"></a>
## Everlight Live Canvas · 기존 01 Ultra 전체 시스템 분석

2026-12-29 · 로컬 `main` `5b20bee7`과 당시 작업본 · [첫 경험](proposal.ko.md#canvas) · [15개 인수 조건의 현재 판정](progress.ko.md#checks) · [재현](#run) · [당시의 설계 제안](#next)

**차가 길어 보인다고 말하는 사이 뒤 범퍼가 붙어도, 그 차를 그대로 줄이고 가로대를 달 수 있다.** 현재 엔진에서 마감 완료, 치수 변경, 가로대 생성과 취소·재적용까지 한 문서로 재현했다. 한 뷰로 차대부터 마감까지 이어서 제출할 수도 있었다. 외부 대화에서 전체 화면까지 이어지려면 두 곳을 연결해야 한다.

1. **외부 변경 → 열린 작업본.** CLI가 저장한 길이 2,080과 1,780을 파일 감시자가 모두 감지했다. 같은 폴더에서 열어 둔 문서는 여전히 1,580 mm였다. 기존 문서에 변경을 직접 전달하자 1,780으로 바뀌었다.
2. **확정한 작업본 → 편집기와 화면.** TALUS 문서만 고치면 편집기 입력과 화면 요청이 갱신되지 않는다. 길이 변경 후 깊이만 5 mm 늘려도 원래 길이로 되돌아갔다. 같은 편집을 기존 편집기 경로에서 하면 새 길이가 유지됐다. UI에서는 원본판이 그대로인데도 표시할 값이 바뀐다.

첫 구현에서는 일반 편집의 입력 경로와 동일한 문서에 외부 변경을 전달하고, 관람 화면이 최신 유효 결과를 따라가도록 하는 방식을 권한다. **사용자는 전체 화면에서 작품만 보고 Codex에서 계속 대화한다.** 피드백이 와도 진행 중인 결과가 화면을 덮을 수 있다. 도구 호출이 다음 프레임을 기다리거나 사용자가 판마다 승인할 필요가 없다.

## 1. 최근 병합에서 실제로 달라진 것

[직전 모델링 실기 기준](../procedural-modeling/performance-v5.ko.md) `27c715d4`와 `5b20bee7` 사이에 `packages/rendering`은 83개 파일이 바뀌었다. 같은 두 커밋의 `packages/engine/src/{operation,modeling,execution,ui}`, `packages/cli/src/model-project.ts`, `examples/procedural-modeling/pickup`에는 차이가 없었다. 새 기능의 이점은 **작업을 표시하고 실행의 출처를 확인하는 데** 집중돼 있다.

| 변화와 근거 | 가져올 수 있는 기능 | 옮길 때 주의할 점 |
| --- | --- | --- |
| `93df1ede` Procedural World · [문서](../../../packages/procedural-world/src/authoring/document.ts)와 [문서 시험](../../../packages/procedural-world/tests/document.test.ts) | 대상·경로·이전값을 검사하는 편집 묶음, 일시적 후보와 확정본 구분, 이력, 파일 충돌과 표시 확인을 분리하는 선례다. | 프로젝트마다 정지 상태, 지면 지지, 이동 중 교체 조건이 다르다. 차량 본체의 제작에 주행 시뮬레이션을 열 필요가 없다. |
| [Red Mesa 호스트](../../../packages/procedural-world/src/host.ts)와 [표시 시험](../../../examples/procedural-world/red-mesa/display.test.ts) | 동일한 확정본에서 표시 입력을 고정한 뒤 장치 완료와 제출 여부를 확인해 `seen`을 기록한다. 두 기록 장치 설정에서 취소한 두 번째 출력은 첫 확인값을 유지했고 재시도 뒤에만 2가 됐다. | 입력 고정과 출력 추적을 참고한다. 게임의 `WorldCommit`이나 틱을 모든 문서의 필수 인자로 삼지 않는다. |
| `dd8edc7c` Graphics v3 · [표시 그룹](../../../packages/rendering/src/integration/group.ts)과 [TALUS 교차 실행](verification/01/rendering.ko.md) | 한 순번과 입력을 여러 출력에 묶고 수락한 제출을 `onAccepted`로 관찰할 수 있다. 기본 단일 뷰와 그룹 경로 양쪽에서 같은 조립 순서가 동작했다. | 제출 수락, 장치 완료, 실제 픽셀과 관람자의 인지는 서로 다른 증거다. 첫 데모에는 단일 뷰가 충분했다. |
| `9e367f2f` [불변 래스터 입력 보존](../../../packages/rendering/src/host/context.ts) · `a7d193cf`, `5b20bee7` [초원 사례](../../../examples/rendering/meadow/scene.ts) | 공간 필드와 같은 입력의 출처를 유지하고, 같은 장면에서 시간에 따라 입력을 바꾸는 사용처가 늘었다. | 이 변경이 TALUS의 구조 편집이나 파일 감시를 자동으로 연결해 주지는 않는다. 비용은 측정하지 않았다. |

### 소스 기준으로 색인을 다시 비교했다

기본 CLI는 이 작업본의 `dist/core/api.json`을 선택했다. [공개 색인 생성기](../../../packages/capability/src/main.ts)로 임시 위치에 별도 색인을 만들었다. 기존 색인은 보존했다. 아래 차이는 두 색인 사이의 차이이며 특정 한 번의 병합에서 새로 생긴 함수 수와 구별한다.

| 조회 대상 | 프로젝트에 있던 색인 | 현행 소스에서 새로 생성 |
| --- | --- | --- |
| 해시 앞자리 · 모듈 · 함수 | `20d67e2b` · 141 · 3,132 | `2c16b555` · 146 · 3,267 |
| `createDisplayGroup` | 인자 없음 | `hooks?: GroupHooks` |
| `bindFarScene` | 검색되지 않음 | `@everlight/rendering/host`에서 확인 |
| 도메인별 추가 함수 ID | 기준 | 렌더링 features 72, host 48, 절차적 월드 15 |

공개 API로 호출한 결과와 코드를 함께 대조했다. 예를 들어 `find example`의 `openModelProject` 결과는 0건이었지만 `describe api`는 [문서 시험](../../../tests/model-project-document.test.ts)을 제시했고 실제 호출도 성공했다. 02에서 검색만으로 새 동작의 존재 여부를 판정하면 안 되는 이유다.

<a id="model"></a>
## 2. 마감 중 도착한 의견을 같은 작업에 잇기

[검증 코드](verification/01/model.probe.mts) · [입력 선언](verification/01/fixtures.ts) · [계산식 독립 검산](development.ko.md#operation) · [원본](../../../examples/procedural-modeling/pickup/talus/project.yaml)

첫 재현은 긴 차체의 16개 그룹에서 시작한다. `stageSource`로 마감을 준비하고, 완료하기 전에 “30cm 줄여 줘”를 시험 입력으로 넣었다. 마감을 그대로 확정하고 **그때의 길이에서 300을 한 번 뺀 절대값**을 `propose → stage → complete`에 전달했다. 실제 메시지 도착과 에이전트의 자연어 해석은 모의하지 않았다. 시험 코드가 순서와 수치를 지정했다.

| 같은 문서에서 일어난 변화 | 문서판 | 그룹 / 배치 | 길이 mm | 뒤 바퀴 Z | 가로대 Z |
| --- | ---: | ---: | ---: | ---: | ---: |
| 적재함이 붙은 차체 | 0 | 16 / 122 | 2,080 | 2,250 | 없음 |
| 진행 중이던 마감 확정 | 1 | 26 / 198 | 2,080 | 2,250 | 없음 |
| 의견을 반영한 길이 | 2 | 26 / 198 | 1,780 | 1,950 | 없음 |
| 출력 확인을 늦춘 채 1,810을 거쳐 1,830으로 수정 | 4 | 26 / 198 | 1,830 | 2,000 | 없음 |
| 가로대 원형 하나를 두 곳에 배치 | 5 | 27 / 200 | 1,830 | 2,000 | 1,500 / 2,630 |
| 가로대만 취소 → 재적용 | 6 → 7 | 26 / 198 → 27 / 200 | 1,830 | 2,000 | 없음 → 1,500 / 2,630 |
| 전달본을 새 문서로 열어 다시 편집 | 새 문서 1 | 27 / 200 | 1,580 | 1,750 | 1,500 / 2,380 |

검산한 상태에서 앞 차축 Z는 −1,650, 캐빈 길이는 2,210 mm였다. 뒤 가로대 Z는 `1,040 + 길이 − 240`이다. 두 배치가 같은 메시를 참조했고, 취소한 원본의 지문과 재적용한 전달본의 바이트가 각각 비교 기준과 일치했다. [기존 재현](talus.probe.mts)의 마감과 가로대 동시 추가보다 한 단계 더 나누어 한 번의 취소가 사용자의 의도에 맞는지 검증했다.

### 같은 치수 변경도 전달 방식에 따라 재사용량이 다르다

26그룹, 길이 2,080 mm의 같은 원본에서 두 독립 문서를 열었다. A에서 길이 하나를 1,780으로 바꾼 후, **그 결과와 같은 루트 원문**을 B에 파일 변경으로 보냈다. 두 결과의 전달본 전체 바이트, 메시 107개의 내용과 배치 198개의 메시 참조 인덱스·변환이 일치했다.

| 경로 | 기존 계획 | 같은 배치 ID가 직전 메시 객체를 유지한 수 | 유지한 배치 중 위치·변환이 달라진 수 | `rebuilt` 항목 수 |
| --- | --- | ---: | ---: | ---: |
| A · 치수 요청 `propose → stage → complete` | 유지 | 183 / 198 | 63 | 5 |
| B · 같은 편집을 루트 전문 `stageSource → complete`로 전달 | 교체 | 0 / 198 | 0 | 25 |
| 별도 구조 편집 · 가로대 원형과 두 배치 추가 | 교체 | 0 / 200 | 0 | 25 |

`rebuilt`는 엔진이 보고한 항목 수다. 0개 재사용은 이 경로에서 직전 객체를 그대로 참조하는 배치가 없었다는 의미다. 실제로 움직인 개수나 GPU 업로드, 소요 시간과 같지 않다.

- [문서](../../../packages/engine/src/modeling/project-document.ts)의 `commitCandidate`는 계획 객체가 같을 때만 이전 모델을 넘긴다. `stageSource`는 원본 지문이 달라지면 계획을 다시 컴파일한다.
- [계획](../../../packages/engine/src/modeling/project-plan.ts)은 계획 소유자와 품질이 같고 형상 입력이 일치하는 묶음을 재사용한다. A에서 다시 만든 항목은 `frame, inside, quarter, liner, hoop`다. 배치가 바뀌어도 원형은 그대로 쓸 수 있다.
- **02 제안.** 에이전트가 치수만 바꿀 때는 기존 값 편집을 먼저 쓴다. 파일을 관찰한다면 [`setProjectValues`](../../../packages/engine/src/modeling/project-source.ts)로 만든 예상 원문과 변경 파일 집합이 정확히 일치하는 경우에만 같은 경로를 검토한다. 주석·서식·참조까지 바뀌면 원문을 보존하는 구조 경로로 보낸다. 파일 기준 판과 저장 상태도 별도로 일치시켜야 한다.

### 기존 합성의 범위와 새 파일의 경계

1. [공개 함수](../../../packages/engine/src/composition/functional.ts)로 `lambda(delta, anchor)`를 선언했다. `partial`로 460과 −240을 각각 묶고 `invoke` 결과를 `list`에 넣어 한 번 컴파일했다. 길이 2,080 / 1,780 / 1,830 / 1,580에서 뒤 좌표 2,880 / 2,580 / 2,630 / 2,380을 얻었다. [실행 가능한 코드](development.ko.md#operation)는 독립 산식이다.
2. 모델 원본에는 `shape.box@1 → part.place@1`과 두 `sites`를 썼다. 폭은 현재 차체 폭에서 100 mm를 뺀 값, 위치는 적재함 시작과 끝을 읽는 식이다. [모델 인수 연결](../../../packages/engine/src/modeling/project-plan.ts)에서 허용한 산술을 기존 Operation으로 컴파일한다. [모델링 함수](../../../packages/engine/src/modeling/project-functions.ts)의 `result.operation`과 `result.compose`는 서로 다른 입력 형식을 처리한다. 임의의 함수 객체를 YAML에 넣는 방식은 검증하지 않았다.
3. 다른 사본에는 실제 `rack.json`에 폭을 받는 `rack.build` 함수를 선언하고 반경이 있는 단면을 만들었다. 호출과 두 배치, import와 잠금표를 함께 구성했다. **기존 문서에 경로를 추가하면 `model.project.conflict`, 루트만 읽으면 `model.project.missing`, 완결된 15파일을 읽고 묶어 다시 열면 성공**했다. 동일한 배치 관계와 길이 변경을 확인했다. 단면이 달라 두 버전의 메시 일치를 주장하지 않는다.
4. 1,581 mm, 빠진 함수와 오래된 문서판은 각각 `schema.invalid`, `model.project.reference`, `model.stale`로 거절됐다. 문서판 4와 원본 지문이 유지됐다. 현재 [문서의 교체 규약](../../../packages/engine/src/modeling/project-document.ts)은 기존 경로의 지문을 요구한다. 새 파일을 읽을 수 있는 능력과 열린 이력 안에 새 파일을 추가할 수 있는 능력이 다르다.

그룹을 늘릴 때는 임시 루트를 YAML로 다시 직렬화했다. 실제 저장 시 주석 보존이나 폴더 단위 교체, 시각적인 체결 품질까지 검증한 것은 아니다.

### “앞은 그대로”를 어디서 검사할 수 있는가

[공유 함수 변경 대조 시험](verification/01/preserve.probe.mts)에서 적재함을 표에 없던 1,870 mm로 바꾼 뒤 [`design.layout`](../../../examples/procedural-modeling/pickup/talus/design.json)의 `cabEnd` 계산 결과에 20 mm를 더했다. 처음 읽은 루트에 최신 문서판만 붙이면 `model.project.conflict`였다. 현재 원본을 다시 읽어 기존 치수를 유지한 채 함수와 잠금표만 함께 바꾸자 다음 차이가 났다.

| 적용 조건 | 캐빈 길이 입력 | 캐빈 뒤쪽 위치 | 적재함 길이 | 문서판과 결과 |
| --- | ---: | ---: | ---: | --- |
| 일반 검증 | 2,210 | 960 → 980 | 1,870 | 2판에 확정 |
| `openModelProject`의 `validateCandidate`에서 현재 기준점 960을 유지하도록 검사 | 2,210 | 960 유지 | 1,870 | 1판 보존, 시험 오류 `fixture.cabEnd` |

입력 필드를 잠가도 공유 함수가 바뀌면 기준점이 움직일 수 있다. 기존 후보 검증에서 **합성한 결과**까지 검사할 수 있다. 시험에서는 호스트가 960을 직접 지정했다. 02에서 남은 일은 어떤 관측값을 유지할지 원본과 함께 지정하고, 그 조건을 언제 해제할지 정하는 것이다. 자연어로 모든 보존 조건을 자동 추출하거나 캐빈 전체 형상의 동일성을 검증하지는 않았다.

<a id="owners"></a>
## 3. 선언이 실행되고 화면과 파일에 남는 곳

| 책임 | TALUS 모델 | UI 비교 계기판 |
| --- | --- | --- |
| 선언과 합성 | [원본과 의존 파일](../../../packages/engine/src/modeling/project-source.ts)의 함수·호출·그룹·원형·배치 | [비교 위젯](../../../examples/interface-v3/publish.ts)의 `Definition`, `ui.group/use/input`, [눈금](../../../examples/interface-v3/relay.ts)의 `ui.compute`와 기존 수식 |
| 계획과 실행 | `compileModelProject`가 계획을 만든다. [문서](../../../packages/engine/src/modeling/project-document.ts)는 `plan.evaluate`로 후보를 계산·검사하고 [Execution 작업](../../../packages/engine/src/modeling/publication-channel.ts)이 확정할 때 상태와 이력을 바꾼다. | [`editDocument`](../../../packages/engine/src/ui/authoring.ts)가 원본, 제안 검증, 이력과 결과를 관리한다. [위젯 문서](../../../packages/editor/src/panels/widget-document.ts)가 각 뷰의 `ui.compile`과 준비·확정을 담당한다. |
| 표시할 입력 | [편집기](../../../examples/procedural-modeling/pickup/project-edits.ts)가 확정과 임시 표시를 구별한다. [화면](../../../examples/procedural-modeling/pickup/live.ts)이 카메라와 모델을 [장치](../../../examples/procedural-modeling/pickup/viewport.ts)에 보낸다. | [`publish`](../../../packages/engine/src/ui/navigation.ts)가 현재 입력을 갱신하고 [`layoutFrame`](../../../packages/game-ui/src/portable.ts)이 각 뷰의 표시 항목을 만든다. |
| 저장과 복원 | `packModelProject`는 파일을 묶는다. [일반 편집기](../../../examples/procedural-modeling/pickup/project.tsx)는 브라우저 저장·내보내기를 맡는다. [CLI](../../../packages/cli/src/model-project.ts)는 별도 문서에서 파일을 조건부로 교체한다. | `save → ui.pack`은 도달 가능한 정의와 의존성을 묶는다. `restoreWidgetDocument`로 읽은 뒤 외부 입력을 다시 공급한다. 이전 문서의 쓰기 권한과 이력이 자동 복원되지 않았다. |

**공통으로 필요한 정보는 네 가지다.** 어디에 열린 작업인지, 어떤 변경을 이미 처리했는지, 현재 원본과 저장본이 무엇인지, 어느 출력이 어떤 입력까지 보여 줬는지다. 같은 문서에서 바뀔 수 있는 표시 입력을 원본판에 섞으면 UI 갱신을 잃는다. 반대로 매 표시를 편집으로 세면 값 하나가 바뀔 때마다 취소 이력이 생긴다. 권한과 출력 상태는 호스트가, 편집 가능 범위와 합성 결과는 해당 문서가 판단하는 편이 두 사례에 맞는다.

### 편집 작업과 대화는 언제 만나는가

[현재 실행 계획](../../../packages/engine/src/modeling/editing-plan.ts)은 `author` 시계의 `edit` 입력이 바뀔 때 `apply` 작업을 예약한다. [문서](../../../packages/engine/src/modeling/project-document.ts)의 `reserve`가 요청 번호를 먼저 올린다. 이전에 준비해 둔 후보는 번호와 기준 상태가 맞아야 `complete`로 확정할 수 있다. [기준 시험](talus.probe.mts)에서는 **잘못된 과거 원본을 제출해도** 대기 중인 유효 미리보기의 완료가 `model.stale`이 됐다.

따라서 02에서는 일반 대화가 도착해도 진행 중인 문서 작업을 마칠 수 있게 하고, 다음 변경을 구성할 때 현재 원본을 읽는 방식을 권한다. 한 문서의 변경 확정은 순서를 정하되 화면 확인은 별개로 진행한다. 이렇게 하면 기존 편집 작업의 유효성 검사를 그대로 쓰면서 대화 중에도 화면에 새 결과를 보낼 수 있다.

<a id="external"></a>
## 4. 외부 도구가 실제로 닿는 곳

[실행 명령·입력·응답과 소스](verification/01/transport.ko.md) · [독립 프로세스 재현](verification/01/transport.probe.mjs)

| 방법 | 직접 확인한 것 | 02의 선택에 미치는 영향 |
| --- | --- | --- |
| 디스크 변경 관찰 | `subscribeFile`로 두 변경을 각각 받았다. CLI의 후속 조회에서 바뀐 판을 읽었다. 그러나 문서판은 0이다. 마지막 파일만 적용한 뒤 취소하면 1,580으로 돌아가고 디스크는 1,780이다. | 반영한 파일이 두 번째라는 사실만으로 두 편집의 이력이나 저장 전 원본을 복원할 수 없다. 모듈·잠금표가 모두 준비됐는지 다시 검사해야 한다. |
| 기존 데스크톱 폴더 | TALUS를 읽은 뒤 폴더 권한이 반납됐다. 다시 선택해 활성화·감시를 요청하자 `project.document`, `project.expired`가 반환됐다. | 현재 월드 활성화 규약과 모델 폴더의 수명이 다르다. |
| 실시간 월드 접속 | 로컬 세션 찾기, 요청과 응답 연결, 새 구독자에게 최근 결과 전송을 소스와 기존 대체 전송 시험으로 확인했다. | 대상 연결·종료 방식의 선례다. 모델과 UI의 편집 본문을 `WorldCommand`로 바꿔 보내는 기능은 확인되지 않았다. |
| 현행 MCP | 표준 입출력으로 기본 13개, 플레이어 4개, 부모 IPC 환경 18개 도구를 조회했다. 열린 제작 문서 편집 도구가 없었다. `everlight.run`에 모델 전달본을 넣으면 `schema.invalid`다. | 외부 에이전트가 쓸 공개 호출과 인증 범위를 따로 선택해야 한다. 도구 목록 조회로 실제 Codex 대화 중 언제 호출되는지는 알 수 없다. |

**재전송 반례.** CLI는 과거의 같은 편집을 다시 받으면 `revision.conflict`를 낸다. UI는 `apply`의 기존 결과를 돌려주지만 검토자 제안과 취소의 재시도에서는 각각 `ui.conflict`와 `ui.history`가 발생했다. 응답을 잃었을 때 “300 줄이기”를 새 요청으로 해석하면 두 번 줄일 위험이 있다. 기존 결과를 먼저 조회하고 진짜 기준 충돌일 때만 새 원본에서 변경을 다시 구성할 근거다.

<a id="display"></a>
## 5. 화면은 어디까지 따라오는가

**한 뷰에서 조립 가능.** [기록 장치 시험](verification/01/rendering.ko.md)은 실제 원본의 그룹 수를 5 → 11 → 16 → 16 → 26 → 27 → 26 → 27로 바꿨다. 원본에서 아직 만들지 않은 그룹을 제외했다. 바닥 포함 장면 배치는 68 → 105 → 123 → 123 → 199 → 201 → 199 → 201이었다. 길이가 바뀌자 뒷바퀴 접지 입력도 2.25에서 1.95 m가 됐다. 연산 셰이더 지원 여부와 직접·그룹 제출을 조합해 각각 한 뷰를 열었다. 총 32회 제출과 32회 표시 명령을 기록했고 해제 후 핸들은 모두 0이었다.

**문서를 먼저 고쳐도 된다.** [지연 주입](verification/01/model.probe.mts)에서 1판의 10번 프레임을 확인했다. 2판의 확인을 늦추고 3판과 4판을 확정했다. 그동안 마지막 표시 확인은 1판이었다. 4판의 12번 프레임을 먼저 확인한 뒤 2판의 11번 응답을 풀자 `context.cancelled`와 반납 1회가 기록됐다. 무효화한 장치 1에는 `model.staleDisplay`가 반환됐고 새 장치 2에서 4판을 확인했다. 이 규칙은 [늦게 도착한 출력 응답](../../../packages/engine/src/modeling/publication-channel.ts)에 적용된다. 사용자가 말하는 동안 진행 중인 마감이 확정되고 화면을 바꾸는 것은 허용된다.

### 열린 문서에만 연결하면 다음 편집에서 길이가 돌아간다

[일반 편집기 대조 시험](verification/01/editor.probe.mts)은 같은 계획을 두 번 열고 길이를 1,580에서 1,780 mm로 바꿨다. 이어서 일반 편집기로 깊이만 510에서 515 mm로 바꿨다. [ProjectEdits](../../../examples/procedural-modeling/pickup/project-edits.ts)가 화면에 넘기는 입력을 수집했다.

| 길이 변경 경로 | 변경 직후 문서 / 편집기 / 내보내기(mm) | 길이 변경 직후 화면 요청 | 깊이 변경 뒤 문서의 길이 / 깊이(mm) |
| --- | --- | --- | --- |
| 문서에 직접 `document.edit` | 1,780 / 1,580 / 1,780 | 0건 | **1,580 / 515** |
| 편집기의 `ProjectEdits.number` | 1,780 / 1,780 / 1,780 | 1건 | **1,780 / 515** |

첫 경로에서는 문서만 갱신되고 편집기가 저장한 값 묶음은 그대로였다. 다음 `number`가 이 묶음의 깊이를 바꿔 전체를 다시 적용했다. 관람 화면에서 직접 편집할 필요는 없다. 이 반례는 작업을 일반 편집기에서 이어 가거나 에이전트가 같은 편집 경로를 쓸 때 영향을 준다. **외부 도구도 문서 소유자를 통해 한 번만 확정하고 편집기 값과 출력 입력을 같은 결과에서 갱신해야 한다.** 유효한 값의 대조 실험이다. 잘못된 외부 입력은 조절기처럼 자동 보정하지 않고 원본의 검증을 거쳐야 한다.

**현재 일반 편집기의 제약.** 다음은 [작업 공간](../../../examples/procedural-modeling/pickup/project.tsx), [실시간 뷰](../../../examples/procedural-modeling/pickup/live.ts), [요청 큐](../../../examples/procedural-modeling/pickup/queue.ts)를 대조한 결과다.

- 파일 가져오기는 새 문서를 열어 이전 문서를 교체한다. 대상 식별자와 정해진 조절 항목을 확인하고, 부품 트리는 고정 목록을 사용한다. 새 그룹을 실행할 수 있어도 트리에서 찾는 기능까지 따라오지 않는다.
- `last !== task.input`일 때 `edits.state`를 읽어 지역 변수 `body`를 갱신한다. 문서만 외부에서 수정하고 입력 객체를 갱신하지 않으면, 새 후보 정보와 과거 형상이 함께 제출될 위험이 있다. 소스에서 도출한 실패 가능성이다. 같은 평가에서 형상과 판을 함께 가져와 기존 큐를 깨우는 시험이 필요하다.
- `blur`는 진행 중인 직접 편집을 마무리한다. 관람자는 입력하지 않는다. 보이는 창에서 포커스만 잃는 경우와 실제로 숨겨진 뒤 복귀하는 경우를 나눠야 한다. `뷰포트 확대` 경로에는 도구와 포인터 입력이 남는다.
- 현재 장치 오류 처리 `fail → stop`은 모델도 닫는다. [렌더러](../../../packages/rendering/src/host/renderer.ts)의 복구 기능을 쓰려면 문서 수명을 먼저 분리한다. 출력만 새로 열고 최신 결과를 다시 제출할 수 있어야 한다.

**실기 대조는 미실행이다.** [일반 편집기 시험](verification/01/viewport.probe.mts)을 준비하고 Vite로 임시 프로덕션 빌드를 만들었다. 첫 사전 점검은 샌드박스의 프로세스 조회 제한에 걸렸다. 권한을 받아 다시 확인했을 때 다른 GPU 작업이 단독 실행 잠금을 사용 중이었다. 기존 잠금을 유지했고 이 시험으로 브라우저를 열지 않았다. 따라서 실제 WebGL 2·WebGPU 프레임, 포커스 및 숨김 전환, 장치 복구와 관람 품질은 판정하지 않았다.

<a id="ui"></a>
## 6. 모델링 밖에서도 성립하는가

[UI 실행과 실패 주입](verification/01/ui.ko.md) · [검증 코드](verification/01/ui.probe.mts)

- 비교 위젯의 `comparison.inputs.b`만 `current → selected`로 바꿨다. 첫 두 계기는 75를 유지했고 세 번째는 **10 → 40 → 60 → 10 → 60**, 원본판은 **0 → 1 → 1 → 2 → 3**이었다. 복원한 새 문서의 선택값을 37로 바꿔도 원본판은 0이다. 원본과 별도로 표시 입력이 갱신됨을 확인했다.
- 한 뷰가 준비 중 실패하면 이미 준비한 뷰를 폐기하고 원본판 0을 지켰다. 확정 후 동기 실패에는 1판과 `failedViews=['C']`가 남았다. 비동기 실패를 주입하면 `failedViews=[]`여도 실제 소비자가 나중에 실패했다. 표시 상태를 별도로 조회할 근거다.
- TALUS나 모델 문서를 열지 않고 위젯을 실행했다. 의존성 추적에서는 UI가 공용 Operation을 통해 모델링 내부 모듈 4개를 불러왔다. 에디터 프로젝트 진입점까지 불러오면 누적 27개다. 공통 세션이 모델 타입을 요구할 이유는 찾지 못했다. 모델링 코드가 완전히 제외된 배포물과 실제 UI 픽셀은 검증하지 않았다.

<a id="next"></a>
## 7. Canvas 조사 당시의 설계 제안

**추천안은 열린 문서를 한 곳에서 관리하고, 외부 도구가 기존 편집 함수를 요청하도록 하는 것이다.** 기존 CLI의 파일 작업과 편집기의 가져오기는 계속 쓸 수 있다. 저장되지 않은 원본·취소 이력·표시 결과가 필요한 작업에서는 열린 문서에 단 한 번 적용하고 필요할 때만 저장한다. 이번 실험에서 새 수식 연산이나 도메인 공통 IR을 요구하는 반례는 나오지 않았다.

| 후보 | 열린 편집과 저장을 분리 | 현재 원본에 연속 편집 | 추가 비용과 선택 기준 |
| --- | --- | --- | --- |
| 기존 파일 변경 감지 | 쓰는 순간 디스크 변경 | 재조회 가능. 열린 문서와 별개 | 첫 연결은 작다. 원문 손실 없는 동기화, 여러 파일이 갖춰진 시점, 미저장 상태와 이력의 충돌을 해결해야 한다. |
| 열린 문서에 직접 요청 | 현재 문서의 편집과 별도 저장을 활용 | 가설을 두 도메인의 문서 직접 호출로 확인 | 외부에서 소유자를 찾고 대상·권한·재시도와 종료를 확인하는 공개 경로가 필요하다. **우선 설계 후보**다. |
| 두 입력을 함께 받기 | 호스트가 저장 주체를 지정해야 함 | 같은 변경을 두 번 적용할 위험 | 독립 파일 편집이 꼭 필요한 경우에 한해 동일 변경 판별과 충돌 처리를 추가한다. |

| 구간 | 우선 재사용 | 02가 고정할 결정과 검증 순서 |
| --- | --- | --- |
| P0 · 연결 | 로컬 세션 조회와 기존 문서 읽기·검증·이력 | 한 세션에서 모델 치수 한 건과 UI 연결 한 건을 처리한다. 대상 세대, 최소 권한, 요청별 결과 보존, 기준 충돌, 재접속과 종료를 정한다. 외부 진입점은 하나로 시작한다. |
| P1 · 출력 | 모델 `present`, 단일 뷰와 최신 요청 큐 | 배경에서 첫 유효 그룹으로 넘어가는 시점, 원본판·출력 입력·장치 세대의 대응, 장치 손실과 복귀를 정한다. 제작자 도구와 입력 구독이 없는 관람 출력을 같은 문서에 붙인다. |
| P2 · 의견 | 현재 문서 조회, 기존 값 제안과 부분 평가 | 에이전트는 한 번에 완결 가능한 작은 조합을 보낸다. 표시가 늦어도 다음 호출은 현재 원본을 읽는다. 일반 의견, 명시적 정지와 재개, 취소를 구분한다. 실제 대화가 개입할 수 있는 최초 시각을 별도로 기록한다. |
| P3 · 구조 | `stageSource`, 원본 묶음 검증, 전달본 복원 | 새 파일 추가·제거와 잠금표·참조를 한 이력으로 바꾸는 범위를 정한다. 새 그룹 탐색, 실패 시 기존 원문과 디스크 보존, 저장 수단을 검증한다. |
| P4 · 확장 | `editDocument`, 뷰 준비와 입력 갱신 | 동일 연결로 UI의 원본 변경과 입력 갱신을 구별한다. 뷰별 비동기 실패·복구와 문서 간 격리를 확인한 뒤 실제 관람을 검증한다. |

가장 먼저 통합할 장면은 **긴 적재함을 보며 의견을 주는 사이 뒤 범퍼가 붙고, 길이가 줄고, 다음 가로대가 맞춰지는 구간**이다. 실제 요청을 어느 편집 사이에 받았는지, 화면에 무엇이 남았는지, 다음 부품이 어떤 길이를 읽었는지 별도로 기록한다. 01의 입력 순서는 시험 자료다. 제품에서 고정 시나리오를 재생하면 이 검증을 충족할 수 없다.

<a id="run"></a>
## 8. 다른 작업자가 재현하는 방법

저장소 루트에서 의존성이 준비된 Node.js 24.18.0을 사용한다. 개별 시험의 버전 차이는 [진행 기록](progress.ko.md)에 남겼다. 외부 도구 시험은 임시 사본과 자식 프로세스를 쓴다. 실기 시험은 따로 실행한다.

```sh
base=docs/features/live-authoring
cases="$base/verification/01"
out=$(mktemp -d)
for module in operation modeling authoring execution ui/authoring; do
  node --import tsx packages/cli/src/main.ts get api --module "everlight-engine/$module" --read-only
done
node --import tsx packages/cli/src/main.ts describe api openModelProject,ProjectDocument.stageSource,ProjectDocument.present --module everlight-engine/modeling --read-only
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/modeling#openModelProject' --read-only
node --import tsx packages/capability/src/main.ts --output "$out/api.json"
node --input-type=module - dist/core/api.json "$out/api.json" <<'JS'
import {readFileSync} from 'node:fs'
const [a,b] = process.argv.slice(2).map(file => JSON.parse(readFileSync(file,'utf8')))
for (const x of [a,b]) console.log(x.hash, x.modules.length, x.functions.length)
const old = new Set(a.functions.map(f => f.id))
console.log(Object.groupBy(b.functions.filter(f => !old.has(f.id)).map(f => f.id), id => id.split('#')[0]))
JS
git diff --stat 27c715d4 5b20bee7 -- packages/rendering packages/engine/src/{operation,modeling,execution,ui} packages/cli/src/model-project.ts examples/procedural-modeling/pickup
sed -n '/^node --import tsx --input-type=module/,/^JS$/p' "$base/development.ko.md" | /bin/zsh
node --import tsx "$base/talus.probe.mts"
node --import tsx "$cases/transport.probe.mjs"
node --import tsx "$cases/model.probe.mts"
node --import tsx "$cases/editor.probe.mts"
node --import tsx "$cases/preserve.probe.mts"
node --import tsx "$cases/recording.probe.mts"
node --import tsx "$cases/ui.probe.mts"
node_modules/.bin/tsc -p "$cases/tsconfig.json"
node --check "$cases/transport.probe.mjs"
```

[기준 22건](development.ko.md#baseline)을 포함한 회귀 22파일을 아래 명령으로 한 번에 실행했다. **186개 통과, 실패·취소·건너뜀 0개**다. 세부 기록의 개별 실행에는 중복이 있어 합산하지 않는다.

```sh
node --import tsx --test --test-concurrency=2 \
  tests/model-project-document.test.ts examples/procedural-modeling/pickup/project-edits.test.ts \
  examples/procedural-modeling/pickup/project-cache.test.ts tests/v3-public-review.test.ts \
  packages/editor/tests/widget-project.test.ts tests/v3-runtime.test.ts \
  packages/cli/tests/model-project-storage.test.ts examples/procedural-modeling/pickup/project-files.test.ts \
  packages/cli/tests/live-world.test.ts packages/editor/tests/live-world.test.ts packages/editor/tests/project/host.test.mjs \
  examples/procedural-modeling/pickup/queue.test.ts packages/rendering/tests/group.test.ts \
  packages/rendering/tests/far-session-group.test.ts packages/rendering/tests/integration.test.ts \
  packages/rendering/tests/execution-work.test.ts packages/rendering/tests/host.test.ts packages/rendering/tests/scene-pack.test.ts \
  packages/procedural-world/tests/document.test.ts examples/procedural-world/red-mesa/display.test.ts \
  tests/operation.test.ts tests/composition-functional.test.ts
```

### 기존 에디터의 실기 대조

[기존 단독 실행 검사](../../../examples/procedural-modeling/pickup/browser.ts)를 사용한다. 공유 빌드와 원본 파일을 보존하려고 임시 출력 위치를 지정했다. 다른 GPU 실행이 끝난 뒤 같은 임시 위치에서 API별로 한 번씩 실행한다. 재실행은 새 출력 폴더를 지정한다.

```sh
out=$(mktemp -d)
mkdir -p "$out/build/packages/editor"
git rev-parse HEAD > "$out/build/revision"
node node_modules/vite/bin/vite.js build --config packages/editor/vite.config.ts --outDir "$out/build/packages/editor/dist"
for api in webgl2 webgpu; do
  node --import tsx docs/features/live-authoring/verification/01/viewport.probe.mts "$out/build" "$api" "$out/view-$api"
done
```

각 폴더의 `report.json`에서 실제 장치, 입력별 길이·화면 표식, 확대 전후 크기와 남은 UI, 해제 후 상태를 확인한다. 네 입력의 개별 캡처와 `wide-window.png`는 기존 에디터의 비교 자료다. 실기 중단 시 마지막으로 기록한 단계까지만 근거로 쓴다. 전체 화면에서 실제 사용자가 외부 대화에 개입하는 시험은 [LC07·15](development.ko.md#acceptance)에 남는다.
