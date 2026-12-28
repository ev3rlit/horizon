# 엔진 사용법 찾기

새 게임이나 데모는 [새 게임 시작하기](../../docs/guides/start.ko.md)의 파일에서 출발한다. 기능을 구현하기 전에 엔진에 이미 있는 것을 조회한다. 목록은 빌드할 때 소스에서 자동으로 만들어지므로 소스 전체를 검색하기 전에 먼저 사용한다. 저장소 루트에서 실행한다.

에이전트가 기존 기능을 조합할 때는 [Everlight 스킬](../../skills/everlight/SKILL.md)에서 지금 가진 단서에 맞는 조회를 고른다. 주제는 가이드에서, 공개 API의 실제 호출은 예제에서, 특정 입력의 동작은 변형별 검사 결과에서 확인한다. Codex에서는 `$everlight`로 직접 지정할 수도 있다.

가이드는 영어 기술어로 먼저 찾는다. 검색어를 자동으로 번역하지 않으므로 한국어로 요청받은 주제도 `vegetation placement`, `GPU culling`처럼 짧게 바꾼다. 결과가 없으면 단어를 줄이거나 심벌명과 문서 원문으로 다시 찾는다.

```bash
# 1. 어떻게 쓰는지 읽기. 주제별 가이드 목록, 본문 검색, 가이드나 절 읽기
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts find guide 'vegetation placement'
node --import tsx packages/cli/src/main.ts describe guide gameplay
# 2. 어느 모듈을 볼지 고르기. 모듈마다 용도를 보여 준다
node --import tsx packages/cli/src/main.ts get api
# 3. 무엇이 있는지 보기. 모듈의 함수, 메서드가 있는 객체, 타입과 상수를 한 줄 설명과 함께 보여 준다
node --import tsx packages/cli/src/main.ts get api --module composition
# 4. 고른 것의 시그니처, 관련 타입, 실제 사용 예. 이름을 쉼표로 이어 한 번에 조회한다
node --import tsx packages/cli/src/main.ts describe api spawn,AbilitySystem.grant
# 낱말로 찾기. 이름이나 설명에 있는 영어 낱말만 찾고 비슷한 말은 찾지 못한다
node --import tsx packages/cli/src/main.ts find api "temporary amount" --module composition
# 5. 실제 호출이 있는 예제와 입력별 검사 결과를 확인한다
node --import tsx packages/cli/src/main.ts get example --module @everlight/rendering/features
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/features#terrain'
node --import tsx packages/cli/src/main.ts describe example rendering/water/calm,rendering/water/shore --json
node --import tsx packages/cli/src/main.ts describe guide 'rendering/shore#resolve'
```

예제를 고를 때는 `guideRefs`로 사용법을 읽고 `exampleRefs`로 호출 위치를 연다. 예를 들어 `calm`의 공통 함수에도 지형 호출은 있지만 이 입력에서는 `excluded`다. `checks`에서 변형·검사 범위·관측 결과를 함께 읽는다. 예상한 거부가 재현돼도 `matched`가 되며 기록 장치 제출만으로 실기 성능을 판단할 수 없다. 조회는 예제를 실행하지 않는다. 근거를 다시 만들려면 [검사와 색인 빌드](../../docs/features/api-document/v2/evidence.ko.md#rebuild)를 따른다.

게임 규칙은 `composition` 목록부터 한 번 읽는다. 함수 이름을 모르면 검색어를 추측하지 말고 목록에서 고른다. 고른 다음 `describe`로 사용 예까지 확인하고, 그래도 부족할 때 소스와 테스트를 연다. 목록이 없거나 함수나 가이드를 추가·수정했으면 `npm run build:core`로 다시 만든다. 공개 함수와 메서드를 추가할 때는 용도와 타입에 드러나지 않는 제약을 함수 바로 위의 JSDoc에 영어 한두 문장으로 쓴다. 목록에는 첫 문장만 나오므로 첫 문장에 무엇을 하는 함수인지 쓴다. 공개 진입점을 추가할 때는 파일 맨 위에 `@module` 주석으로 모듈의 용도를 쓴다.
