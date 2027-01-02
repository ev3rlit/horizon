---
name: everlight
description: Everlight 엔진으로 게임·데모·실시간 장면을 만들거나 수정할 때 사용한다. 이 저장소에서 부품과 곡면을 합성하고 생물의 성장과 움직임을 구현하며 사용자가 실시간으로 보면서 제안하는 수정을 반영한다. 절차적 텍스처 IR과 PBR 머티리얼을 합성하고 Spatial Analysis와 Composable Learning으로 관측·개선한다. GPU Compute로 재질을 생성하고 원본 없이 재생한다. Semantic Input으로 키 바인딩과 게임패드 매핑을 선언하고 게임 루프에서 이동과 점프를 처리한다. 월드와 독립 Execution의 멀티코어 실행, CPU 배분과 워커 재사용을 설정하고 검증한다. 기존 기능을 찾아 합성하고, 렌더 패스 충돌이나 게임플레이 규칙의 오작동을 진단하고, 공개 API·예제·입력별 실행 근거를 확인한다. Use for Everlight procedural modeling, organic modeling, Progressive Composition, Live Canvas, scene composition, procedural texture IR, material graphs, large-scale instancing, Virtualized Representation, vegetation, LOD, GPU performance, gameplay, multicore execution policy, worker reuse, and API discovery.
---

# Everlight

요청에서 **바꿀 입력과 관찰할 결과**를 먼저 잡는다. 예를 들어 “지형을 끄면 수면은 남아야 한다”, “장비를 벗은 틱에는 지급이 없다”처럼 실패를 판별할 조건을 잡는다. 조사 요청이면 근거를 찾는 데서 멈춘다.

## 지금 가진 단서로 시작하기

저장소 루트에서 실행한다. 아래는 독립적인 예다. 필요한 행의 검색어·ID만 과제에 맞게 바꾼다. 새 게임은 [시작 가이드](../../docs/guides/start.ko.md)의 진입 파일을 사용한다.

- **원하는 장면·규칙이나 오류만 안다.** 먼저 짧은 영어 기술어로 검색한다. 가이드 검색에 자동 번역이 없으므로 한국어 요청도 `vegetation placement`, `GPU culling`, `temporalResolve`처럼 바꾼다. 결과가 없으면 단어를 줄이거나 공개 심벌, 기존 문서의 원문을 쓴다. 검색 결과의 절 ID를 열고 `links`에서 `apiRefs`와 `exampleRefs`를 고른다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'temporalResolve' --limit 3
node --import tsx packages/cli/src/main.ts describe guide 'rendering/shore#resolve' --json
```

- **함수나 메서드를 안다.** 인자만 묻는다면 상세에서 끝낸다. 실제로 쓴 곳을 찾으려면 공개 ID를 그대로 넘긴다. 게임 규칙을 구현할 때는 `get api --module composition`으로 조합할 선언을 확인한다.

```sh
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/gameplay#AbilitySystem.revoke@instance'
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/features#temporalResolve'
```

- **예제나 소스 경로를 이미 찾았다.** 전용 구현을 추가하기 전에 바꾸려는 입력이 있는 변형을 대조한다. `get example`은 ID와 변형 목록을 준다. 상세가 길면 아래처럼 검사 결과와 관심 API만 먼저 본다. `--api`를 생략하면 개별 호출 목록을 생략한다. 패스 이름과 호출 경로가 필요하면 파이프 앞의 명령만 실행해 원본 JSON을 읽는다.

```sh
node --import tsx packages/cli/src/main.ts describe example shore@base,shore@default --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/features#temporalResolve'
```

셸 없이 행동 JSON만 받는 호스트에서는 제공된 도구 규약을 따른다. 예를 들어 `{"op":"cli","args":["find","guide","vegetation placement","--limit","3"]}`을 보내고, 결과의 ID로 다음 조회를 정한다. 셸 파이프는 CLI 인자가 아니다.

- **기린·모터사이클처럼 모델을 만들거나 조립을 보여 달라고 한다.** [부품과 곡면 합성](references/patterns/parametric-modeling.md)에서 공개 연산을 고른다. 다른 예제의 작성 도구를 가져오기 전에 `get api --module modeling`을 확인한다. 실시간 피드백을 원하면 [Live Canvas](references/guides/live-canvas.md)에서 관람 창과 외부 대화를 이어 가고 [모델 검증](references/verification/modeling.md)에서 저장한 선언과 화면을 각각 확인한다.

- **동물이 자라거나 움직인다.** [성장과 피부 연결](references/patterns/continuous-skin.md)을 따른다. 사용자가 한 부위만 짚어도 같은 피부로 이어져야 할 곳은 전신에서 찾아 함께 점검한다. 전신과 근접 구도를 같은 순간에 비교한다.

- **키 바인딩과 게임패드 입력을 연결한다.** [Semantic Input으로 이동과 점프 처리하기](references/guides/semantic-input.md)에서 장치 없이 한 틱을 실행해 본다. 이동은 `Move`의 현재 값으로, 점프 요청은 `Jump`의 `triggered` 사건으로 읽는다. 브라우저 연결, 상황별 매핑과 입력 추적도 여기서 찾는다.

- **멀티코어를 쓰거나 특정 실행만 싱글 스레드로 고정한다.** [월드와 Execution의 CPU 배분](references/guides/multicore.md)에서 독립 작업과 정책 범위를 고른다. 프로젝트가 공유하는 `execution.host`에 워커를 연결하고 `session.decision()`으로 실제 참여를 확인한다. 기존 동기 호출은 그대로 동기로 실행된다.

- **텍스처나 PBR 머티리얼을 절차적으로 만든다.** [텍스처 제작 순서와 실행 예제](references/guides/procedural-material.md)를 보고 [기존 텍스처 함수 선택과 재합성](references/patterns/material-composition.md)으로 구조·결·표면 반응을 나눠 만든다. 저장한 번들은 [원본 없는 재생과 외관 검증](references/verification/material-reconstruction.md)으로 확인한다.

- **기준 재질을 재현하거나 후보를 개선한다.** [Spatial Analysis](references/guides/spatial-analysis.md)에서 구조·스케일·채널 관계를 관측하고 [Composable Learning](references/guides/composable-learning.md)으로 다음 변경을 정한다. 반복 생성이 느리면 [GPU Compute와 실행 계획 재사용](references/patterns/material-gpu-compute.md)을 확인한다.

- **대규모 자연환경, 도시, 군집 또는 프레임 저하.** [VAST WILDERNESS](references/guides/vast-wilderness.md)에서 필요한 결정 하나를 고른다. `find guide 'large scale instancing'`으로 시작하거나 `node skills/everlight/scripts/references.mjs find 'vegetation placement'`로 메모를 찾는다. 기존 월드 배치와 피복을 고정하고 선별·전송·그리기 중 바뀌는 비용을 구분한다.

- **같은 숲에서 잎을 선택하고 멀리서도 풀밭의 형태를 유지한다.** [Virtualized Representation](references/guides/virtualized-representation.md)의 실행 예제로 메시·복셀·점군·통계가 각각 답할 수 있는 질문을 구분한다. COPPERBEND에서 화면 오차에 따른 선택과 원경 피복을 비교한다.
- **시야를 돌리면 거의 전부 다시 전송되거나 셰이더 연결이 막힌다.** [BASALT REACH](references/guides/basalt-reach.md)에서 증상에 맞춰 `stable instance slots` 또는 `shader pass bindings`를 찾는다. 같은 개체가 어느 버퍼 구간에 남는지, 각 패스가 어떤 자료를 읽고 다음 패스에 넘기는지 추적한다.

## 무엇을 더 읽을지 고르기

- [선언과 실행](references/fundamentals/index.md) · 주체, 상태, 관계, 조건, 비용, 효과와 시간의 경계가 불명확할 때
- [재사용할 패턴](references/patterns/index.md) · 효과의 수명, 군락 배치, 대규모 인스턴싱, 선별 또는 캐시 갱신을 설계할 때
- [과제별 경로](references/guides/index.md) · 여러 렌더 기능을 합치거나 기존 게임 규칙을 다른 과제에 옮길 때
- [검증](references/verification/index.md) · 실행 결과가 없거나, 중복·종료·거부·기기별 지원을 확인할 때

스킬 메모만 좁혀 볼 때는 `node skills/everlight/scripts/references.mjs find 'GPU culling'`으로 ID를 찾거나 `node skills/everlight/scripts/references.mjs describe patterns/conditional-grant`로 바로 연다. 메모의 `guideRefs`와 `exampleRefs`는 위의 엔진 CLI에서 조회한다.

이미 아는 절이나 예제로 바로 간다. 같은 ID는 다시 펼치지 않는다. 선택한 공개 선언의 입력·출력, 적용 조건과 반례를 설명할 수 있으면 광범위한 탐색을 멈춘다.

## 구현과 검증

1. 선택한 예제에서 무엇을 유지하고 무엇을 교체할지 정한다. 상태 소유자, 단위, 실행 순서와 외부 효과가 맞는지 확인한다. 기존 선언을 조합하고 결과도 다시 조합할 수 있게 만든다. 빠진 의미가 있으면 가장 작은 반례로 확인한 뒤 확장 범위를 정한다.
2. `calls`는 예제의 정적 경로다. `candidate`는 실행 가능성, `excluded`는 해당 경로 제외, `unknown`은 판단 보류다. 변형마다 같은 호출이 표시될 수 있다. `checks`에서 변형·프로필·범위·관측을 함께 읽는다. 예상 거부도 `matched`가 된다. 기록 장치에 제출한 결과로 실기 화질·비용을 주장하지 않는다.
3. 변경했다면 해당 프로젝트의 타입 검사와 실제 동작 시험을 실행한다. 선택한 API, 사례와 다른 점, 확인한 결과와 남은 한계를 짧게 남긴다. 실행하지 못한 검사는 분리한다.

## 막힐 때

- 이 저장소의 CPU 실험은 루트에서 `node --import tsx --input-type=module`로 실행한다. 일반 Node에서 `@everlight/rendering/*`를 찾지 못하면 [경로 매핑](../../tsconfig.json)과 로더를 확인한다. CLI는 발행한 색인을 읽고 이 방식의 실험은 현재 소스를 읽는다.
- 빈 목록·동명·`missing`이면 모듈과 전체 ID, `index.origin`·`index.path`를 확인한다. 형식 2에서는 가이드와 API를 쓰고 예제는 원본으로 확인한다. 색인 오류나 빈 검색은 기능 부재의 근거가 되지 않는다. 현재 소스와 선택한 발행본의 차이를 확인한다. 이 저장소의 색인을 갱신할 때는 `npm run build:core`를 쓴다. 기존 검사 결과까지 필요하면 아래의 검사 후 색인 생성 절차를 쓴다.
- 긴 ID 여러 개를 묶어 `schema.invalid`가 `resource.id`를 가리키면 조회를 나누거나 `describe api AbilitySystem.grant,AbilitySystem.revoke --module gameplay`처럼 줄인다.
- `unverified`는 기록 없음, `stale`은 입력 불일치 또는 확인 불가, `failed`는 불일치 또는 오류다. 필요한 경우 [검사 후 색인 생성](../../packages/cli/guides/commands.ko.md#가이드에서-예제의-실행-근거까지-따라가기)을 따른다. 기존 작업을 덮어쓰지 않도록 빌드 위치를 확인한다.
- CLI를 쓸 수 없으면 [가이드 목차](../../docs/guides/README.md), [예제 목록](../../examples/catalog.json), 공개 선언과 해당 시험으로 확인한다. [설계 헌법](../../rules/constitution/README.md)과 [사용법 조회 규칙](../../rules/engine-usage/README.md)을 따른다.
