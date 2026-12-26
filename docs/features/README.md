# Everlight 개발 피처

개발하기로 한 피처입니다. 아직 검토 중인 것은 [아이디어](../ideas/README.md)에 있습니다.

| 피처 | 문서의 범위 |
| --- | --- |
| [선언형 공개 API](declaration-api/README.md) | 월드 정의·목표 상태·연산·조회를 데이터로 구성하고 SDK, CLI, MCP와 에디터에서 함께 사용한다. [제안서](declaration-api/proposal.ko.md) · [공개 API 분류표](declaration-api/public-api.json) · [측정과 검증](declaration-api/measurements.ko.md) |
| [컴파일 타임 역량 탐색](capability-discovery/README.md) | 공개 함수와 타입을 빌드할 때 자동으로 추출해 AI가 CLI에서 엔진의 역량을 조회하게 한다. [성공 기준과 단계](capability-discovery/development.ko.md) · [평가 계획](capability-discovery/evaluation.ko.md) · [제안서](capability-discovery/proposal.ko.md) |
| [API Document와 가이드 조회](api-document/README.md) | **구현**. 함수뿐 아니라 메서드, 타입, 필드와 사용 가이드를 CLI에서 조회한다. 엔진 소스를 열지 않고 새 게임을 시작하게 한다. [제안서](api-document/proposal.ko.md) |
| [Engine Skills](engine-skills/proposal.ko.md) | **검토용 제안**. 하나의 Everlight Skill에서 만들려는 규칙에 필요한 합성 방법과 검증 근거만 찾아 읽게 한다. |
| [Entity Modeling Language](entity-modeling-language/README.md) | **엔진 핵심 피처 설계안**. 스키마와 인스턴스를 분리하고 상태·관계·연산을 합성한다. [리팩토링 계획](entity-modeling-language/refactoring.ko.md) · [선언 예제와 완료 기준](entity-modeling-language/development.ko.md) · [Persistent 리팩토링 프롬프트](entity-modeling-language/prompt.ko.md) |
| [Composable Operation](composable-operation/README.md) | 컬렉션·수치·능력치·지형 계산을 한 번 선언하고 여러 월드에서 실행한다. [v1 구현과 검증](composable-operation/v1/README.md) · [v2 컬렉션 최적화 제안](composable-operation/v2/proposal.ko.md) · [단계별 구현 계획](composable-operation/v2/development.ko.md) · [검증 결과](composable-operation/v2/progress.ko.md) |
| [선언형 집계와 반응형 질의](aggregation/README.md) | **엔진 핵심 피처**. 엔티티·관계·레코드를 그룹별로 집계하고 그 결과를 다른 질의, 게임 규칙, UI에서 재사용한다. [Saltwake 적용 예제](../../examples/saltwake/game.ts) · [집계 검증](../../tests/composition-aggregation.test.ts) |
| [메트릭 시스템](metrics/README.md) | **엔진 핵심 피처**. 확정된 게임 사건에서 퀘스트 진행도와 시간 구간별 DPS를 계산하고, 월드 복원과 화면 구독을 연결한다. [실행 예제](../../examples/metrics/headless.mjs) · [공개 API](metrics/api.ko.md) · [제안서](metrics/proposal.ko.md) |
| [반응형 컨텍스트와 로컬라이징](reactive-context/README.md) | **엔진 핵심 피처**. 하나의 게임과 인벤토리에서 범위별 언어·테마·배율·음성·자막을 바꾼다. [실행 예제](../../examples/reactive-context/README.md) · [공개 API](reactive-context/api.ko.md) · [CLI와 편집기](reactive-context/tools.ko.md) · [측정 결과](reactive-context/measurements.ko.md) · [개발 프롬프트](reactive-context/prompt.ko.md) |
| [멀티 월드 런타임](multi-world-runtime/README.md) | 전투를 멈춘 채 장비를 바꿔 보고 공격과 방어의 결과를 비교한다. `npm run demo:world-runtime`으로 게임·에디터·CLI를 함께 실행한다. [공개 API](multi-world-runtime/api.ko.md) · [인수 결과](multi-world-runtime/progress.ko.md) · [제안서](multi-world-runtime/proposal.ko.md) · [강화학습 제안서](multi-world-runtime/multi-world-reinforcement-learning.md) |
| [Gameplay Ability System](gameplay-ability-system/README.md) | **게임플레이 피처 설계안**. Everfense의 `gas-ts`를 이식하고 Foxglove, 타워 디펜스, 턴제 전략 로그라이크로 검증한다. [개발과 완료 기준](gameplay-ability-system/development.ko.md) · [Persistent 개발 프롬프트](gameplay-ability-system/prompt.ko.md) |
| [선언형 테스트 프레임워크](testing-framework/README.md) | **1~2단계 구현**. SDK와 CLI에서 계산·게임의 기대값과 불변식을 선언하고, 격리된 실행에서 실패를 재현한다. [검증 기록](testing-framework/progress.ko.md) · [제안서](testing-framework/proposal.ko.md) · [실행 예제와 완료 기준](testing-framework/development.ko.md) · [Persistent 개발 프롬프트](testing-framework/prompt.ko.md) |
| [지속 평가 벤치마크](benchmark/README.md) | **설계 제안**. [기존 AI 평가 실행기](../../evals/capability/run.ts)와 [조회 도구 비교 기록](capability-discovery/evaluation.ko.md)을 바탕으로 같은 품질에 도달하는 시간과 변경 비용을 비교한다. [원문](benchmark/proposal.ko.md) · [설계안](benchmark/design.ko.md) · [Spellimals 실험](benchmark/spellimals.ko.md) · [개발 계획](benchmark/development.ko.md) · [모드별 개발 프롬프트](benchmark/prompt.ko.md) |
| [Verb-First CLI](verb-first-cli/README.md) | **핵심 개발 피처**. 공통 엔진 연산을 CLI로 먼저 검증하고 Studio와 SDK에서 재사용한다. [첫 개발 과제](verb-first-cli/development.ko.md)는 GUI 없이 Scout의 실행 상태를 조회하는 것이다. [개발 프롬프트](verb-first-cli/prompt.ko.md) · [개발 기록](verb-first-cli/progress.ko.md) |
| [공간형 게임 에디터](spatial-editor/README.md) | **핵심 개발 피처**. 무한 캔버스, 탭과 분할 화면에서 같은 도구를 합성한다. [첫 개발 과제](spatial-editor/development.ko.md)는 두 인스펙터로 한 월드를 편집하고 작업 공간을 복원하는 것이다. |
| [데스크톱 통합과 Project Explorer](project-explorer/README.md) | **공간형 에디터 후속 피처**. [M1](project-explorer/development.ko.md)은 로컬 프로젝트 열기부터 YAML 원본 저장과 재시작 복원까지다. [Persistent 실행 프롬프트](project-explorer/prompt.ko.md) |
| [선언형 캔버스 합성](composable-canvas/README.md) | **에디터 후속 피처**. 엔진 기본 캔버스를 사용자가 데이터로 편집하고 함수로 다시 합성한다. [설계](composable-canvas/design.ko.md) · [첫 개발 과제와 검증](composable-canvas/development.ko.md) · [패널 시스템부터 사용자 정의 패널 제작까지 · Persistent 프롬프트](composable-canvas/prompt.ko.md) · [개발 기록](composable-canvas/progress.ko.md) |
| [렌더링](rendering/README.md) | **엔진 핵심 피처 · 개발 중**. 렌더링 기술을 선언하고 합성하고 교체하고 관측한다. 렌더 그래프부터 대규모 월드까지 P0–P4를 구현한다. [제안서](rendering/proposal.ko.md) |
| [자연환경 TA](ta/README.md) | 지형, 표면, 식생, 대기, 렌더링의 구현 근거와 실험·검증 가이드 |
| [Interface & Intent](interface-intent/README.md) | **개발 계획**. 회복과 구매에서 관측·행동·목표 판정과 사람·AI 간 위임을 검증한다. [첫 구현 03 Ultra](interface-intent/prompt.ko.md#첫-구현-03-ultra) · [P0~P5 개발 계획](interface-intent/development.ko.md) · [모드별 프롬프트](interface-intent/prompt.ko.md) · [제안서 보강본](interface-intent/proposal-v2.ko.md) · [판정 사례와 검증](interface-intent/verification.ko.md) · [01 분석과 실험](interface-intent/analysis.ko.md) · [제안서 원문](interface-intent/proposal.ko.md) |
| [게임 UI](ui/README.md) | **첫 단계 구현**. 씬과 독립적인 화면 흐름, 레이어, 바인딩, 입력과 좌표 투영을 합성한다. 현재 Saltwake의 주문과 도움말에 적용했다. [실행 규약](ui/design.ko.md) · [Saltwake와 React DOM·Tailwind CSS 검증 계획](ui/development.ko.md) |
