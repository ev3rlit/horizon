# Everlight Engine 작업 원칙

**[Everlight 설계 헌법](rule/constitution.md)은 이 저장소의 모든 구현과 절차에 적용되는 최상위 설계 기준이다.** 작업을 시작하기 전에 헌법 전문을 읽고, 설계·구현·테스트·리뷰·문서화·배포 전 과정에서 준수한다. 어떤 도메인에도 예외를 두지 않는다.

## 헌법을 적용하는 방법

1. **설계** — 도메인의 원자료를 확인하고 상태, 관계, 규칙, 이벤트, 효과와 제약의 의미를 먼저 정의한다. 선언하기 어려운 기능은 도메인을 다시 분석하고 재사용 가능한 기본 요소와 합성 연산을 찾는다.
2. **구현** — 기능을 데이터로 선언하고 함수로 합성한다. 합성 결과도 다시 합성할 수 있어야 한다. 사람과 AI가 같은 타입과 스키마로 선언을 이해하고 검증할 수 있도록 의존성과 부수 효과를 명시한다.
3. **실행** — 선언의 의미를 특정 언어나 실행 환경에 묶지 않는다. 컴파일러와 런타임이 의미를 보존하면서 데이터 배치와 실행 계획을 최적화하도록 한다.
4. **검증과 리뷰** — 헌법 제14장의 원칙에 비추어 변경을 검토한다. 변경한 동작과 불변식은 재현 가능한 테스트로, 성능 주장은 측정값으로 검증한다. 확인하지 못한 사항은 명시한다.

기존 구현이나 관행이 헌법과 충돌하면 헌법에 맞게 설계와 절차를 수정한다. 헌법에 나온 API, IR 규격, 컴파일러 구조와 패키지 경계는 아직 확정되지 않았으며, 생산성과 성능 수치는 검증할 장기 목표다.

## 이미 정한 내용

작업을 시작하기 전에 [결정 이력](docs/records/history.ko.md)을 읽는다. 렌더링 제안서의 성격, 기존 실시간 렌더러와 Studio의 위치, 호환성 범위, 지원할 그래픽 API, 폴더 구조와 커밋 방식이 정리돼 있다. **여기에 있는 결정은 사용자에게 다시 묻지 않는다.** 사용자가 새로 결정하거나 기존 결정을 바꾸면 같은 작업에서 이력을 갱신한다.

## 엔진 사용법 찾기

새 게임이나 데모는 [새 게임 시작하기](docs/guides/start.ko.md)의 파일에서 출발한다. 기능을 구현하기 전에 엔진에 이미 있는 것을 조회한다. 목록은 빌드할 때 소스에서 자동으로 만들어지므로 소스 전체를 검색하기 전에 먼저 사용한다. 저장소 루트에서 실행한다.

```bash
# 1. 어떻게 쓰는지 읽기. 주제별 가이드 목록, 본문 검색, 가이드나 절 읽기
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts find guide 충돌
node --import tsx packages/cli/src/main.ts describe guide gameplay
# 2. 어느 모듈을 볼지 고르기. 모듈마다 용도를 보여 준다
node --import tsx packages/cli/src/main.ts get api
# 3. 무엇이 있는지 보기. 모듈의 함수, 메서드가 있는 객체, 타입과 상수를 한 줄 설명과 함께 보여 준다
node --import tsx packages/cli/src/main.ts get api --module composition
# 4. 고른 것의 시그니처, 관련 타입, 실제 사용 예. 이름을 쉼표로 이어 한 번에 조회한다
node --import tsx packages/cli/src/main.ts describe api spawn,AbilitySystem.grant
# 낱말로 찾기. 이름이나 설명에 있는 영어 낱말만 찾고 비슷한 말은 찾지 못한다
node --import tsx packages/cli/src/main.ts find api "temporary amount" --module composition
```

게임 규칙은 `composition` 목록부터 한 번 읽는다. 함수 이름을 모르면 검색어를 추측하지 말고 목록에서 고른다. 고른 다음 `describe`로 사용 예까지 확인하고, 그래도 부족할 때 소스와 테스트를 연다. 목록이 없거나 함수나 가이드를 추가·수정했으면 `npm run build:core`로 다시 만든다. 공개 함수와 메서드를 추가할 때는 용도와 타입에 드러나지 않는 제약을 함수 바로 위의 JSDoc에 영어 한두 문장으로 쓴다. 목록에는 첫 문장만 나오므로 첫 문장에 무엇을 하는 함수인지 쓴다. 공개 진입점을 추가할 때는 파일 맨 위에 `@module` 주석으로 모듈의 용도를 쓴다.

## README

README에서는 엔진 이름 바로 아래에 헌법 제18장의 영문 다섯 문구를 원문 순서대로 배치한다. 이어서 제18장의 [Engine Philosophy](README.md#engine-philosophy)와 제2장의 [Core Paradigms](README.md#core-paradigms)를 영어로 싣는다.
