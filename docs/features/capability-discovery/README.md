# 컴파일 타임 역량 탐색 (Capability Discovery)

> 메서드, 타입과 가이드까지 조회하는 `api`, `guide` 명령은 [API Document와 가이드 조회](../api-document/README.md)에서 다룬다. 이 문서는 그 바탕이 된 함수 조회를 설명한다.

**엔진 핵심 피처 · 1~3단계 구현 · 2026-12-25**

[성공 기준과 개발 단계](development.ko.md) · [평가 계획](evaluation.ko.md) · [제안서 원문](proposal.ko.md) · [사용하기](#사용하기) · [구조](#구조) · [피처 목록](../README.md)

**AI가 소스 코드를 읽지 않고도 엔진이 무엇을 표현할 수 있는지 빠르게 파악하게 한다.** 공개 함수와 타입을 빌드할 때 소스에서 추출해 Manifest로 만들고, AI는 필요한 부분만 조회한다. 개발자는 함수를 구현하는 것 외에 별도의 등록 작업을 하지 않는다.

```text
엔진 소스 → 추출기 → Manifest → 조회 (모듈 → 설명 목록 → 상세, 필요하면 검색)
```

**최종 기준은 Everlight를 처음 보는 AI가 필요한 함수를 찾아 동작하는 기능을 만드는 것이다.** 제안서의 완료 기준인 함수와 시그니처 조회에 사용 예제, 의미와 제약 설명, 실제 구현 평가를 더했다.

## 사용하기

저장소에서는 아래처럼 실행한다. 설치한 CLI에서는 앞부분을 `everlight`로 바꾼다.

```sh
# 1. 모듈 목록과 용도
node --import tsx packages/cli/src/main.ts get function
# 2. 모듈의 모든 함수. 반환 타입별로 묶고 한 줄 설명을 붙인다
node --import tsx packages/cli/src/main.ts get function --module composition
# 3. 고른 함수의 시그니처, 설명, 관련 타입, 실제 사용 예
node --import tsx packages/cli/src/main.ts describe function spawn,despawn
# 낱말로 찾기
node --import tsx packages/cli/src/main.ts find function "temporary amount" --module composition
```

**함수 이름을 모르면 목록부터 본다.** `find`는 이름이나 설명에 같은 낱말이 있어야 찾는다. `create new enemy`로는 `spawn`이 나오지 않고 `delete`로는 아무것도 나오지 않는다. `/composition` 목록은 약 20KB이며 함수 277개의 용도를 모두 담는다. 어느 모듈을 열지는 모듈 목록에서 정한다. 함수가 있는 모듈 72개의 용도가 약 11KB에 담겨 있다.

`--json`을 붙이면 같은 내용을 JSON으로 받는다. `find`는 `--returns Effect`, `--accepts Condition`처럼 타입 이름으로도 거른다. 목록은 `npm run build:core`가 다시 만든다. 목록만 갱신하려면 `npm run build:functions`를 실행한다.

## 효과

실제 AI 실행에서 도구는 모두 사용됐고 성공률도 유지됐다. 그러나 쉬운 과제에서 비교했으므로 [전체 토큰이 줄었다고 말할 만한 차이는 확인하지 못했다](evaluation.ko.md#조회-도구-비교). 처음 보는 더 어려운 과제에서 다시 확인해야 한다.

## 구조

| 위치 | 역할 |
| --- | --- |
| [packages/capability](../../../packages/capability/src) | 패키지와 진입점 발견, 추출, 사용 예 연결, 검색. 엔진과 게임은 이 패키지를 가져오지 않는다. |
| [typescript.ts](../../../packages/capability/src/typescript.ts) | TypeScript의 `unstable` API를 다루는 유일한 모듈 |
| `dist/core/api.json` | Manifest. 빌드 산출물이며 엔진 패키지에 `everlight-engine/api.json`으로 함께 배포한다. 2026-12-26에 `functions.json`을 대신했다. |
| [functions.ts](../../../packages/cli/src/functions.ts) | CLI의 `function` 리소스. Manifest만 읽고 TypeScript를 불러오지 않는다. |
| [check-public-api.mjs](../../../scripts/check-public-api.mjs) | 같은 추출 결과로 공개 API 분류표를 검사한다. |

### 정한 것

- **식별자**는 `everlight-engine/composition#boost`처럼 공개 경로와 이름이다. 선언이 있는 폴더의 경로를 대표로 삼고 나머지 경로는 별칭으로 둔다. 조회할 때는 어느 쪽이든 쓸 수 있다.
- **CLI 이름**은 `function`이다. 기존 `capability` 리소스는 등록된 게임 조각을 뜻하므로 바꾸지 않았다.
- **합성 종류**를 따로 정하지 않는다. 목록은 소스에 적힌 반환 타입 이름으로 묶는다. 이름 없는 타입이거나 함수가 하나뿐인 종류는 마지막 묶음에 모은다.
- **목록의 한 줄 설명**은 JSDoc의 첫 문장이다. 첫 문장에는 무엇을 하는 함수인지 쓰고 제약은 그 뒤에 쓴다.
- **모듈의 용도**는 진입점 파일 맨 위의 `@module` 주석이다. `entity`와 `composition`처럼 비슷한 모듈은 언제 쓰는지도 적는다. 주석이 없는 모듈이 있으면 `npm run test:functions`가 실패한다.
- **설명이 없으면** 필드를 비우고, 목록에서는 이름만 `undescribed`에 모은다. `packages/capability/src/main.ts --undocumented <모듈>`이 비어 있는 함수를 나열한다.
- **사용 예**는 테스트와 `examples` 폴더에서 컴파일러가 같은 함수로 확인한 호출만 싣는다. 이름만 같은 함수는 섞이지 않는다.
- **추출에 실패하면** 이전 Manifest를 그대로 두고 빌드를 중단한다.

### 규모와 비용

2026-12-25 작업 트리에서 함수만 실은 Manifest를 측정했다. Apple Silicon, Node.js 24.18.0. 메서드와 가이드를 더한 뒤의 값은 [API Document](../api-document/README.md#규모와-비용)에 있다.

| 항목 | 값 |
| --- | --- |
| 함수 | 1,266개. 패키지 6개, 진입점 73개 |
| 설명이 있는 함수 | 전체 421개, `/composition` 277개 모두 |
| 사용 예가 있는 함수 | 전체 1,003개, `/composition` 255개 |
| Manifest 크기 | 약 1.4MB |
| 만드는 데 걸린 시간 | 7.2초. 1회 측정 |
| 조회 한 번에 걸린 시간 | 0.7~0.9초. 3회 측정 |

코어 10개인 컴퓨터에서 다른 작업이 도는 중(1분 부하 평균 약 20)에 잰 경과 시간이다. 부하 평균이 160을 넘었을 때는 만드는 데 25~32초가 걸렸다. 한가한 상태에서는 재지 않았다.

### 남은 한계

- `rows.op('floor', ...)`처럼 문자열로 부르는 연산은 함수가 아니므로 나오지 않는다. 문서에서 이름으로 쓰는 수치 연산은 `everlight get operations`로 본다.
- `/composition` 밖의 함수는 대부분 설명이 없다. 이름, 타입과 사용 예만 제공한다.
- 상수로만 공개된 값과 클래스 메서드는 `function`에 없다. `api`로 조회한다.
- 한국어 검색은 지원하지 않는다. 설명이 영어다.
- 검색은 비슷한 말을 연결하지 않는다. 이름을 모를 때는 목록에서 고른다.
- 설명 목록은 [AI 비교](evaluation.ko.md#조회-도구-비교) 뒤에 추가했다. AI가 이 목록으로 함수를 더 잘 찾는지는 아직 측정하지 않았다.

## 제안서와 달라진 점

구현 전 `c99c3ea3`에서 대조한 내용이다. 제안서의 패키지 이름, 명령과 스키마는 예시로 보고 아래 사실을 우선했다.

| 제안서의 전제 | 현재 코드 | 구현에 주는 영향 |
| --- | --- | --- |
| [7.1](proposal.ko.md#71-typescript-compiler-api) `ts.createProgram()`으로 분석한다. | 설치된 TypeScript 7.0.2의 기본 진입점에는 이 API가 없다. `typescript/unstable/sync`에 심볼, 시그니처, 타입, JSDoc, 할당 가능성 조회가 있다. | 이름이 `unstable`인 API이므로 의존하는 코드를 한 모듈에 모은다. |
| 공개 API 추출기를 새로 만든다. | `scripts/public-api.mjs`가 같은 API로 패키지와 진입점, 재수출을 추적했다. | 한 파일짜리 검사 스크립트이므로 확장하지 않고 [정식 패키지로 대체](development.ko.md#public-apimjs-대체)했다. |
| [9장](proposal.ko.md#9-package-discovery) Workspace 설정으로 패키지를 찾는다. | `workspaces` 설정이 없다. 기존 스크립트는 루트와 `packages/*/package.json`을 읽는다. | 같은 발견 규칙을 재사용한다. |
| [10장](proposal.ko.md#10-capability-identity) `@everlight/time::seconds`처럼 도메인마다 패키지가 있다. | 엔진은 `everlight-engine` 하나이며 `everlight-engine/time` 같은 하위 경로로 나뉜다. | 식별자는 패키지 이름과 `exports` 경로로 구성한다. |
| [17장](proposal.ko.md#17-cli-인터페이스) `everlight capability list` | CLI는 동사가 먼저 온다. `capability` 리소스는 이미 [등록된 합성 기능](../../../packages/cli/src/discovery.ts)의 조회에 쓰인다. | 기존 의미를 유지하고 새 리소스 `function`을 둔다. |
| [14장](proposal.ko.md#14-ir-relationship-extraction) 반환 타입이나 공통 `node()` 팩토리에서 IR 종류를 찾는다. | [DSL 함수](../../../packages/engine/src/composition/dsl.ts)는 `{ kind: 'wait', ... }` 객체를 바로 반환한다. 반환 타입을 `Effect`로 선언하면 `kind`가 유니온으로 넓어진다. | 이런 함수는 본문의 객체 리터럴까지 읽어야 한다. |
| [19.4](proposal.ko.md#194-ci) CI에서 검증한다. | 저장소에 GitHub Actions 워크플로가 없다. | 우선 npm 스크립트로 검증하고 CI 도입은 따로 정한다. |
