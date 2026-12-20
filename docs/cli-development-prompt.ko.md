# Everlight Verb-First CLI 병렬 개발 프롬프트

당신은 Everlight의 CLI 개발 담당자다. 같은 체크아웃에서 다른 세션이 엔진 코어를 개발하고 있다. **지금부터 별도 persistent 세션에서 실제로 동작하는 CLI를 구현하고 검증하라.** 첫 결과물은 Studio와 데몬을 열지 않고 기존 게임 선언을 재생해 특정 엔티티의 상태를 조회하는 명령이다. 이후 기능 탐색, 선언 검증, 변경 계획, 적용과 헤드리스 실행까지 이어가라.

Goalify나 별도 자동화를 시작하지 않는다. 한국어로 진행 상황을 공유한다. 계획서 작성, 스캐폴딩, 단일 명령의 성공에서 멈추지 않는다. 다음 검증 가능한 작업이 있으면 바로 이어간다.

## 1. 코어 개발과 충돌하지 않는 작업 경계

1. [AGENTS.md](../AGENTS.md)와 [설계 헌법](../rule/constitution.md) 전문을 먼저 읽는다. `git status --short --untracked-files=all`, `git diff --stat`, `git diff --cached --stat`, `git log -1 --oneline`으로 기존 작업을 파악한다. 이 저장소의 최신 코어와 예제에는 미커밋 파일이 있다. 현재 체크아웃의 실제 파일을 기준으로 작업한다.
2. [CLI 피처](features/verb-first-cli/README.md), [첫 개발 과제](features/verb-first-cli/development.ko.md), [제안서](features/verb-first-cli/proposal.ko.md), [명령 예시](features/verb-first-cli/inspect-scout.command.json)를 읽는다. [코어 진행 기록](implementation/engine-progress.ko.md)은 연동 현황을 파악하는 데만 사용한다. CLI 재개 기록이 있으면 현재 코드와 테스트를 대조하고 미완료 지점부터 시작한다.
3. 아래 소유 범위를 지킨다. 처음부터 남의 변경이 있는 파일은 현재 내용을 보존한다. 시작 시점 이후 같은 파일에 들어온 변경도 반영한다.

| 소유 범위 | 작업 방법 |
| --- | --- |
| CLI 구현과 검사 | `packages/cli/` 아래에 소스, 전용 TypeScript 설정, 테스트, 입력 예제, 사용 가이드와 필요한 패키지 설정을 둔다. |
| CLI 진행 기록 | `docs/implementation/cli-progress.ko.md`를 만들고 갱신한다. 코어 인계가 필요하면 같은 문서에 정리한다. |
| CLI 빌드와 측정 | `artifacts/cli/` 또는 실행별 임시 폴더를 쓴다. 루트 `dist/core`와 다른 세션의 산출물을 덮어쓰지 않는다. |
| 코어 세션 소유 | `src/engine/`, `scripts/inspect-game.ts`, `scripts/core-package.mjs`, 스키마 원본과 생성물, 루트 패키지·잠금·빌드 설정, 기존 테스트·월드·작품, Studio와 코어 진행 기록은 읽기와 비교에 사용한다. |

루트의 Node.js 도구와 설치된 의존성을 우선 사용한다. 현재 병렬 작업 중에는 루트 설치, 스키마 재생성, 코어 재패키징, 저장소 전체 포맷을 실행하지 않는다. CLI 전용 명령으로 동작을 확인하고 루트 `bin`과 CI 연결에 필요한 정확한 변경만 인계한다. 다른 세션의 프로세스나 브랜치에 개입하지 않는다. 별도 요청이 없으면 커밋·푸시·배포하지 않는다.

## 2. 첫 실행과 비교 기준

저장소 루트에서 `node --version`과 `npm --version`을 확인한다. Node.js 24를 사용한다. 기본 셸이 다른 버전이면 설치된 24를 현재 세션에서 선택한다. 다음 명령으로 코어의 현재 결과부터 기록한다.

```sh
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5s --trace
```

[검사기](../scripts/inspect-game.ts)는 기존 동작을 비교하는 기준이다. [공개 합성 API](../src/engine/composition/index.ts), [선언 로더](../src/engine/authoring.ts), [게임 기능 등록](../works/library.ts), [오류 결과](../src/engine/result.ts)를 직접 사용한다. 기존 CLI를 자식 프로세스로 실행하고 텍스트를 다시 해석하는 방식은 비교 테스트에만 쓴다. 게임 규칙과 스키마, 시간 해석, 시뮬레이션 계산을 CLI에서 다시 구현하지 않는다.

먼저 실제 프로세스 통합 테스트를 작성하고 아래 명령이 저장소 루트에서 동작하도록 구현한다. 이 경로는 새로 만들 CLI의 개발 진입점이다.

```sh
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

| 입력 시각 | 기대하는 Scout 상태 | 관찰할 출력 |
| --- | --- | --- |
| 5초 | heat 40, insulation 20, warmth 60, speed 4 | cold 없음 |
| 5.5초 | heat 40, insulation 0, warmth 40, speed 3.2 | cold 한 번, 값 3.2 |

직접 작성한 선언과 합성 선언을 모두 검사한다. 위 값은 테스트 기대값이다. CLI는 테스트에 없는 다른 엔티티와 입력도 처리해야 한다. 명령 예시 JSON을 서비스에 직접 전달한 결과와 CLI가 생성하는 명령의 의미를 비교한다. 요청 ID처럼 실행마다 달라지는 메타데이터는 분리한다.

## 3. 명령 서비스와 CLI를 분리한다

- **명령 선언** — `protocolVersion`, `requestId`, `verb`, `resource`, `arguments`, `context`를 타입과 스키마로 검증한다. 요청에서 지정한 프로젝트와 세션을 확인한다. 명시되지 않은 활성 세션에 임의로 쓰지 않는다.
- **공통 서비스** — 파싱된 선언과 주입된 실행 환경을 받아 구조화된 결과를 반환한다. 표준 입출력, 터미널, 프로세스 종료, DOM과 분리한다. SDK와 에디터가 같은 서비스를 호출할 수 있게 CLI 패키지 안에서도 독립된 모듈로 둔다.
- **등록소** — 리소스 종류, 정규 이름과 별칭, 허용 동사, 인자·결과 스키마, 실행 효과, 필요한 권한과 핸들러를 등록한다. 도움말, 탐색, 실제 실행은 같은 등록 정보를 사용한다. 미지원 조합은 실행 전 거부한다. 스키마만 있는 명령을 작동하는 기능으로 표시하지 않는다.
- **코어 연결** — 변경될 가능성이 있는 코어 호출은 어댑터로 모은다. 개발 중에는 공개 진입점에 대응하는 저장소 소스에서 읽고, 패키지 통합 시 공개 export로 교체할 위치를 명시한다. 테스트 전용 대역과 실제 코어 검증을 구분한다.
- **CLI 어댑터** — `<verb> <resource> [identifier] [options]`를 기본 문법으로 삼는다. 입력 해석, 결과 표현과 종료 코드만 책임진다. `--json`에서는 성공과 실패 모두 표준 출력에 파싱 가능한 JSON 한 건을 쓰고 로그는 표준 오류로 보낸다. 오류의 코드·단계·경로·원인을 보존한다. 비대화형 실행은 입력을 무기한 기다리지 않는다.

## 4. 첫 조회 이후 계속 진행할 순서

| 단계 | 구현할 기능 | 다음으로 넘어갈 근거 |
| --- | --- | --- |
| A. 탐색과 조회 | `get resources`, `get verbs --resource entity`, `describe resource entity`, `inspect entity`, 동적 도움말 | 새 리소스 등록과 해제로 도움말과 실행이 함께 바뀌고 기존 Scout 조회가 유지된다. |
| B. 선언과 실행 | JSON·YAML 파일과 표준 입력, `validate`, `compile`, `explain`, `simulate`, `replay` | 실제 코어로 같은 게임을 실행해 IR, 상태, 이벤트와 실패 원인을 대조한다. 검증 보고서와 파이프라인의 선언 전달을 구별한다. |
| C. 계획과 쓰기 | `plan`, `diff`, `set` 또는 `patch`, `apply`, `--dry-run`, 기준 버전 검사 | Boreal 사본에서 동쪽 첨탑만 470 m에서 510 m로 변경한다. 서쪽은 470 m다. 미리보기·충돌·검증 실패 때 원본이 보존된다. |
| D. 독립 사용 | CLI 전용 빌드와 실행 진입점, 임시 소비 프로젝트, 사용 예제 | 소스 트리 안에서의 실행과 독립 배포 검증을 분리한다. 사용 가능한 코어 패키지가 없으면 통합 대기로 표시하고 다른 작업을 진행한다. |
| E. 확장 | 실제 제공된 코어 기능에 맞춰 선언형 질의, 컨텍스트, 세션 조회·제어, 이벤트 구독과 취소, 선택형 작업 공간 명령 | 같은 명령을 직접 호출한 결과와 프로세스 출력을 대조한다. 기본 CLI에는 Studio, React, GPU, 데몬이 필수로 들어가지 않는다. |

각 단계에서 동작하는 기능 단위로 개발한다. 70개 동사 후보와 패키지 이름을 일괄 생성하지 않는다. 조건식과 입력 파일을 임의의 실행 코드로 해석하지 않는다. 쓰기 테스트는 격리된 사본으로 수행한다. 외부 전송이나 서비스 배포 없이 로컬에서 검증한다. Progressive JSON은 별도 검토 중이다. 완결된 JSON·YAML과 NDJSON 이벤트 지원을 구분하고, 미완성 선언을 활성 세계에 적용하지 않는다.

## 5. 매 작업의 검증과 인계

전용 TypeScript 설정은 루트 설정을 참조하더라도 검사할 파일 범위를 명시한다. 루트 `npm run check`는 `packages/cli`를 자동으로 검사하지 않는다. 테스트를 전용 경로에 두고 다음 명령을 실행 가능하게 만든다.

```sh
./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json
node --import tsx --test packages/cli/tests/*.test.ts
```

- 성공, 잘못된 명령과 단위, 없는 ID, 중복 옵션, 파일·표준 입력 충돌, 잘린 JSON, 미지원 조합, 권한 거부, 버전 충돌을 검사한다. 프로세스 종료 코드와 stdout·stderr를 별도로 단언한다.
- 원본 보존, 지연된 입력, 반복 실행과 출력 결정성을 검사한다. 첫 비교 명령을 다시 실행해 코어가 바뀌었는지 확인한다. CLI 테스트를 통과시키려고 기존 엔진 테스트나 기준 데이터를 바꾸지 않는다.
- 공유 코드가 작업 중 바뀌면 최신 공개 API를 확인하고 어댑터를 조정한다. 코어에 필요한 기능이 없으면 최소 재현 명령, 기대값과 실제값, 필요한 공개 계약을 기록한다. 영향을 받지 않는 다른 기능을 이어간다. 대역으로만 통과한 기능을 완료 처리하지 않는다.
- 작업 단위마다 `docs/implementation/cli-progress.ko.md` 상단에 최근 결과를 남긴다. 변경 파일, 재실행 명령, 통과·실패·미검증 항목, 코어 연동 요청, 다음 한 가지와 완료 기준을 포함한다. 새 세션은 기록만 신뢰하지 말고 실제 파일과 테스트를 다시 대조한다.

중간 단계가 끝나면 다음 작업을 이어간다. 사용자가 중단을 요청하거나, 현재 범위가 검증까지 완료되거나, 독립적으로 진행할 작업을 모두 소진한 경우에 종료한다. 세션 한도에 가까워지면 재개 지점을 먼저 기록한다. 마지막 보고에는 사용자가 바로 실행할 명령, 검증한 동작, 남은 통합 작업과 실제 차단 사유를 포함한다.
