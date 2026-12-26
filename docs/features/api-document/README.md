# API Document와 가이드 조회

**구현 · 2026-12-26** · [제안서](proposal.ko.md) · [새 게임 시작하기](../../guides/start.ko.md) · [함수 조회의 설계와 평가](../capability-discovery/README.md) · [명령 설명](../../../packages/cli/guides/commands.ko.md#엔진-사용법-찾기)

**엔진 소스를 열지 않고 새 게임을 시작하게 한다.** DESK WAR를 만들 때는 `grant`를 어떤 객체에서 부르는지, 능력 선언에 무엇을 넣는지, 색을 넘긴 인스턴스가 왜 실패하는지 알려고 엔진 소스를 열어야 했다. 이제 CLI가 함수, 메서드, 타입, 필드, 상수와 사용 가이드를 보여 준다.

```sh
everlight() { node --import tsx packages/cli/src/main.ts "$@"; }
everlight describe guide start                   # 처음이라면 여기부터
everlight get guide                              # 가이드 목록
everlight find guide 충돌                         # 가이드 본문과 코드 검색
everlight get api --module gameplay              # 모듈의 함수, 객체, 타입, 상수
everlight find api grant --module gameplay       # 이름과 영어 설명 검색
everlight describe api AbilitySystem.grant,cast  # 시그니처, 관련 타입, 호출 예, 관련 가이드
```

## 무엇이 달라졌나

| 막혔던 질문 | 이전 `function` | 지금 |
| --- | --- | --- |
| `grant`는 어디에서 부르나 | `missing` | `AbilitySystem.grant@instance`의 시그니처, 설명과 호출 예 |
| `cast`의 두 번째 인자에 무엇을 넣나 | `Partial<Omit<…>>`까지만 표시 | `costs`, `cooldown`, `triggers` 등 필드 전체 |
| `state.batch()`가 돌려주는 것은 무엇인가 | 조회할 수 없음 | `InstanceBuffer`의 메서드와 `colors: true` 조건 |
| `webglScene()`으로 무엇을 할 수 있나 | 줄인 타입 문자열 | `resize`, `draw`, `screen`, `dispose`와 `state` |
| 새 게임에는 어떤 파일이 필요한가 | 답하지 않음 | `describe guide start` |

## 구조

```text
엔진 소스 ─ 추출기 ─┐
                    ├─ dist/core/api.json ─ CLI (api · guide · function)
docs/guides ─ 수집기 ┘
```

| 위치 | 역할 |
| --- | --- |
| [extract.ts](../../../packages/capability/src/extract.ts) | 함수, 타입과 멤버, 상수, 이름 없이 반환되는 객체를 추출한다. |
| [guides.ts](../../../packages/capability/src/guides.ts) | `docs/guides`를 제목별로 나누고 예제 코드가 쓰는 공개 이름을 연결한다. 주제와 순서는 [가이드 목차](../../guides/README.md)를 따른다. `studies/`는 싣지 않는다. |
| [api.ts](../../../packages/capability/src/api.ts), [guide.ts](../../../packages/capability/src/guide.ts) | 목록, 검색, 상세 조회 |
| [CLI의 api.ts](../../../packages/cli/src/api.ts) | `api`와 `guide` 리소스 |

### 정한 것

- **식별자**는 공개 경로와 이름이다. 인스턴스 메서드에는 `@instance`를 붙인다. 정적 메서드와 이름이 같을 때 구분하기 위한 표시이며 조회할 때는 생략할 수 있다.
- **타입으로만 공개된 클래스**에는 `Type only`를 표시한다. 가져와서 만들 수 있는 것으로 오해하지 않게 한다.
- **호출 예**는 테스트와 `examples`에서 컴파일러가 같은 메서드로 확인한 것만 싣는다.
- **설명**은 코드 바로 위의 JSDoc이다. 따로 쓰는 문서는 없다.
- **시작 안내의 코드**는 [테스트](../../../tests/start-guide.test.ts)가 문서에서 꺼내 타입을 검사하고 규칙을 실행한다.

## 규모와 비용

2026-12-26 작업 트리에서 한 번씩 측정했다. Apple Silicon, 코어 10개, Node.js 24.18.0. 다른 작업이 도는 중이었다.

| 항목 | 값 |
| --- | --- |
| 공개 타입 | 936개 |
| 호출할 수 있는 멤버 | 1,145개. 호출 예가 있는 것 674개, 설명이 있는 것 95개 |
| 상수 | 320개 |
| 가이드 | 46개, 417절 |
| `api.json` 크기 | 약 4.7MB. 이전 `functions.json`은 약 1.4MB |
| 만드는 데 걸린 시간 | 17.2초(1분 부하 평균 약 24). 이전에는 7.2초(약 20) |
| 조회 한 번에 걸린 시간 | 0.8~1.5초 |

## 확인한 것과 남은 한계

- DESK WAR가 엔진에서 가져다 쓴 이름 41개를 모두 조회할 수 있다.
- 시작 안내의 게임은 타입 검사, 규칙 테스트, 단일 HTML 빌드를 통과했다. 빌드한 화면을 브라우저에서 열어 이동, 불꽃, 우물에서만 쓰는 능력을 확인했다.
- 이 게임은 조회 결과를 보고 작성했지만, 도구를 만든 AI가 직접 썼고 DESK WAR 코드도 일부 참고했다. 그래서 [처음 보는 AI로 따로 시험](#처음-보는-ai로-시험)했다.
- 설명이 있는 메서드는 아직 일부다. 능력 시스템의 주요 메서드, 장면, 모델링처럼 DESK WAR가 쓴 것부터 채웠다.
- API 검색은 비슷한 말을 연결하지 않는다. `give ability at runtime`으로 찾으면 `grant`는 네 번째로 나온다. 이름을 모르면 목록에서 고른다.

## 처음 보는 AI로 시험

**처음 보는 AI가 엔진 소스를 열지 않고 작은 게임을 완성했다.** 2026-12-26에 Codex `0.180.0-alpha.5.1`, `gpt-6.3-astra`, 추론 강도 `medium`으로 한 번 실행했다.

과제는 시작 안내에 없는 양봉 게임이다. 꽃 근처에서만 가진 채집 능력, 비용과 재사용 대기, 기력 회복, 쫓아오는 말벌과 무적 시간, 승패가 있다. 작업 트리의 격리된 복사본을 주고 원래 저장소, 웹과 브라우저를 막았다. 복사본에는 DESK WAR와 평가 문서를 넣지 않았다. 엔진 소스, 테스트, 다른 예제를 열지 말라고 지시하고 실행한 명령을 모두 확인했다.

| 항목 | 결과 |
| --- | --- |
| 숨긴 규칙 검사 | 11개 모두 통과 |
| 화면 | 빌드한 HTML을 키보드로 조작해 채집, 저장, 패배와 새 게임을 확인. 오류 없음 |
| 엔진 기능 사용 | 체력, 기력, 비용, 대기, 무적 시간과 능력 보유를 모두 능력 시스템으로 선언 |
| 금지한 소스를 연 명령 | 0회 |
| 시간과 명령 | 5분 4초, 명령 19회 |
| 토큰 | 새 입력 59,876, 캐시된 입력 987,254, 출력 12,239 |

숨긴 검사는 실행 전에 정했다. 엔진 없이 짠 참조 풀이는 통과하고 일부러 틀리게 만든 풀이 다섯 개는 모두 실패하는 것을 먼저 확인했다.

AI가 헛걸음한 곳은 두 군데다.

- `describe api … --module gameplay`를 썼다가 거부됐다. `get`과 `find`에는 있는 옵션이 `describe`에는 없었다. 이 옵션을 추가했다.
- `package.json`을 새로 쓰면서 `prepare-engine`을 빼 `everlight-engine`을 찾지 못했다. 시작 안내에 이 명령이 하는 일과 오류가 났을 때의 해결 방법을 적었다.

두 곳을 고친 뒤에 다시 시험하지는 않았다.

모델 하나로 한 번 실행한 결과다. 성공률이나 도구가 없을 때와의 차이는 알 수 없다. 소스를 열지 말라는 지시가 있었으므로, 지시가 없어도 소스를 열지 않는지는 확인하지 않았다.

## 제안서와 달라진 점

| 제안서 | 구현 | 이유 |
| --- | --- | --- |
| `functions.json`을 유지하고 `api-document.json`을 새로 만든다. | `api.json` 하나로 합쳤다. 공개 경로 `everlight-engine/functions.json`은 없어졌다. | 같은 내용을 두 번 싣게 된다. 이 파일은 하루 전에 추가했고 저장소에서는 CLI와 평가 도구만 읽었다. |
| 타입을 구조화된 표로 저장한다. | 소스의 타입 표기, 멤버 목록과 관련 타입의 식별자를 저장한다. | 반환값에서 다음 호출을 찾는 데에는 이것으로 충분했다. |
| 등록된 합성 기능도 `api`에서 함께 찾는다. | 기존 `capability` 명령에 둔다. | 가져다 쓰는 선언과 등록된 기능은 사용법이 다르다. |
| 이름 하나가 없으면 요청 전체가 실패한다. | 찾은 것은 보여 주고 없는 이름은 `missing`에 적는다. 하나도 없을 때만 실패한다. | 기존 `describe function`과 같게 했다. |
| 증분 빌드, 캐시, MCP와 에디터 연동 | 넣지 않았다. | [사용자가 정한 범위](../../records/history.ko.md#엔진-사용법-조회)다. |
| 가이드는 다루지 않는다. | `guide` 명령과 시작 안내를 추가했다. | 이름을 찾은 뒤에도 어떻게 조합하는지에서 막혔다. |
