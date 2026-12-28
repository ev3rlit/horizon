# Everlight 스킬 사용과 검증

2026-12-27 KST · [스킬 원본](../../../skills/everlight/SKILL.md) · [설계 제안](proposal.ko.md) · [개발 배경](../api-document/v2/discovery.ko.md) · [조회 규칙](../../../rules/engine-usage/README.md)

**2026-12-29 추가 검증** · [VAST WILDERNESS 제작 노하우를 화산섬에 옮긴 평가](wilderness-evaluation.ko.md)에서 영어 우선 검색, 새 에이전트의 CPU 실험과 실시간 D21 대조를 확인한다. 아래의 03~05 수치는 2026-12-27 당시 기록이다.

[D22 제작 가이드](../../guides/rendering/basalt.ko.md)와 [제작 경험을 반영한 후속 제안](basalt-reach-proposal.ko.md)에서 D21 평가 이후 보강한 검색어, 셰이더 합성 예제, 전송 비교와 실기 검산을 확인한다.

이 저장소에서 게임이나 실시간 장면을 만들 때 `$everlight`를 지정해 기존 합성 사례와 검증 근거를 찾을 수 있다. 예를 들어 아래처럼 요청한다.

> $everlight 수면과 구름을 유지한 채 지형을 끄고 시간축 복원을 적용하고 싶습니다. 기존 예제에서 무엇을 유지하고 교체할지 찾고, 이 조합의 동작을 확인해 주세요.

저장소 안의 [등록 링크](../../../.agents/skills/everlight)는 하나의 원본을 가리킨다. 프로젝트 밖 사용자 설정은 바꾸지 않는다. Codex가 시작할 때 이미 열려 있던 세션에서는 새 프로젝트 세션을 열거나 스킬 원본을 직접 지정할 수 있다.

## 구현 범위

| 필요한 답 | 출발점 | 확인할 근거 |
| --- | --- | --- |
| 구성 방법이나 오류 원인 | `find guide`와 선택한 절의 `describe guide` | 어떤 입력을 생산하고 무엇을 교체하는지 |
| 알려진 함수의 실제 호출 | `describe api`와 `find example --api` | 공개 ID, 수신자, 호출 위치, 도달 조건 |
| 특정 변형의 실행 결과 | `describe example`과 [요약 필터](../../../skills/everlight/scripts/brief.mjs) | 선택한 프로필, 관측 범위와 상태, 원본 검사 기록 |
| 다른 게임 규칙으로 옮길 패턴 | [선언과 실행](../../../skills/everlight/references/fundamentals/index.md), [패턴](../../../skills/everlight/references/patterns/index.md), [과제](../../../skills/everlight/references/guides/index.md), [검증](../../../skills/everlight/references/verification/index.md) | 소유권, 조건 변화, 시간, 실패 시 남는 상태 |

**03 구현.** 엔진의 사용법·API·호출·실행 결과는 기존 CLI를 사용한다. 스킬 메모 12편은 4개 목차와 8개 본문이다. Markdown 링크만으로도 접근할 수 있다. [메모 조회 도구](../../../skills/everlight/scripts/references.mjs)는 YAML의 ID와 소속으로 직계 항목을 계산한다. 같은 문서를 물리적으로 옮겨도 ID가 유지된다. 관련 문서를 재귀적으로 펼치지 않는다.

```sh
node skills/everlight/scripts/references.mjs get
node skills/everlight/scripts/references.mjs get patterns
node skills/everlight/scripts/references.mjs get --depth 2 --json
node skills/everlight/scripts/references.mjs find 채집
node skills/everlight/scripts/references.mjs describe guides/resource-gathering
node --import tsx packages/cli/src/main.ts describe guide 'gameplay/gameplay#gather' --json
```

제안서의 깊이 옵션은 스킬 메모 도구에 적용했다. 엔진의 기존 `get guide` 응답 형식은 유지했다. 메모의 `guideRefs`와 `exampleRefs`가 정식 가이드와 예제에 연결된다. 전역 지식 저장소, MCP와 에디터 통합은 이번 스킬에 포함하지 않았다.

## 04 측정과 개선

[04A의 관측 제한](../api-document/v2/discovery.ko.md)은 14,000자였다. 이 범위 안에서 두 변형의 판정과 관측을 함께 볼 수 있게 하는 것을 목표로 삼았다. 원래 CLI는 그대로 사용하고, 셸에서 JSON을 모델에 전달하기 전에 줄인다.

```sh
node --import tsx packages/cli/src/main.ts describe example shore@base,shore@default --json --read-only | node skills/everlight/scripts/brief.mjs --api '@everlight/rendering/features#temporalResolve'
```

같은 검사 포함 색인에서 얻은 일반 JSON과 요약을 비교했다. 단위는 줄 끝 개행을 제외한 문자열 길이이며 경로와 요청 ID 등에 따라 달라진다. 표는 `--api` 없이 호출 목록을 생략한 경우다.

| 입력 | 전체 | 요약 | 보존한 관측 |
| --- | ---: | ---: | --- |
| `shore@base,shore@default` | 96,683 | 8,613 | 계획 4건과 기록 장치 제출 2건 |
| `calm,shore@open` | 70,812 | 6,655 | 계획 4건 |
| `passage@temporal,passage@frame-temporal` | 23,973 | 3,899 | 의도한 거부 4건과 진단 대상 |
| `gather@default,gather@idle` | 239,189 | 2,745 | 채집과 무명령 재생 2건 |

해안 두 변형에 `--api`로 시간축 복원의 호출과 조건을 남기면 9,383자다. 두 변형 모두 같은 정적 호출이 나온다. 실행된 구성은 각 변형의 검사 결과로 구분한다. `omittedCalls`는 생략한 호출 수이고 `omittedCount`는 생략한 패스 목록의 길이다. 특정 패스의 포함·제외를 확인하려면 전체 응답이나 원본 시험을 연다. 긴 결과가 모두 이 한도 안에 든다고 보장하지 않는다. 셸 없이 호스트가 직접 CLI 응답을 자르는 04A 환경에서는 별도로 필터를 연결해야 한다.

**개선 중단 기준.** 대표 네 비교가 14,000자 미만이고 검증 상태·관측 범위·진단과 원본 참조가 남는지 검사했다. 두 독립 과제에서 관찰한 사용상 문제를 안내에 반영한 뒤 회귀 검사에서 멈췄다. 04A 기록과 판정기는 변경하지 않았고 실측을 추가하지 않았다.

## 05 독립 과제와 회귀 검사

- **장면 합성.** 독립 에이전트에게 스킬 설명과 경로를 제공하고 사용할 도구를 직접 선택하게 했다. 에이전트는 스킬을 열고 `find guide` → `describe guide` → `get example` → `describe example`과 공개 API 조회를 사용했다. [해안 정의](../../../examples/rendering/water/shore.ts)와 대조해 `shore@open`의 기본 보간과 원하는 조합의 차이를 찾았다. [추가 시험](../../../tests/everlight-skill-coast.test.ts)은 지형과 기본 보간이 빠지고 수면·구름·깊이·반응값·시간축 복원·블룸이 연결된 계획을 두 프로필에서 확인한다. 두 프레임 제출 근거는 기존 `shore@default`에만 해당한다.
- **장비 수명.** 다른 에이전트에게 스킬을 지정하고 같은 능력을 주는 반지 두 개의 해제를 요청했다. 공개 API에서 슬롯별 핸들을 보관하고 좌우 해제 순서, 다른 착용자, 재장착을 임시 시험으로 확인했다. 전체 API ID 여섯 개를 붙인 조회가 길이 제한을 넘어 모듈과 짧은 이름으로 다시 조회했다. [상시 회귀 시험](../../../tests/everlight-skill-gameplay.test.ts)은 실제 DESK WAR의 명령 반복과 거리 경계, 속박 중 지급 억제, 장비의 해제·재장착과 서로 다른 부여 출처의 격리를 확인한다.
- **등록.** [Codex 등록 검사](../../../scripts/check-everlight-registration.mjs)가 임시 홈에서 `skills/list`를 호출했다. Codex 0.144.6과 0.180.0-alpha.5.1에서 루트와 `examples/passage`가 각각 활성화된 저장소 스킬 `everlight` 하나를 같은 파일로 해석했다. 설치 전 대조는 0개였다. 이 검사는 로그인과 모델 실행을 요구하지 않는다.
- **자동 검사.** [메타데이터와 링크](../../../tests/everlight-skill.test.mjs), [요약·오류 처리](../../../tests/everlight-skill-brief.test.ts), [장면](../../../tests/everlight-skill-coast.test.ts), [게임플레이](../../../tests/everlight-skill-gameplay.test.ts) 시험 11건을 포함해 통합 48건, Passage 22건이 통과했다. 스킬 생성기의 형식 검사와 Prettier도 통과했다.
- **설정 변경과 재실행.** 첫 검사에서 렌더링 예제 프로젝트가 모션 패키지 4개의 경로를 찾지 못했다. 병행 작업으로 프로젝트 설정이 갱신된 뒤 루트·DESK WAR·Passage·렌더링의 기본 타입 검사가 모두 통과했다. 이 변경으로 이전 보고서의 렌더링 18건은 시효가 만료되고 게임플레이 2건만 일치했다. 별도 출력 경로에서 검사 20건을 다시 실행하니 모든 관측값이 이전과 같았고 새 입력과 일치했다. 두 번 생성한 최종 색인이 바이트까지 같았으며 이 색인으로 70건을 다시 통과했다.

최종 색인의 내부 해시는 `sha256:881358a7cf0324d0ce1b34d59783c480a63d59e746d28e8cf7d4f84f40a265cb`다. 별도 출력 디렉터리에 남긴 근거와 로그는 로컬 `artifacts/engine-skills/validation/`에서 확인할 수 있다. 기존 저장소용 색인과 04A의 측정 파일은 덮어쓰지 않았다.

자동 발견과 실제 선택은 분리해야 한다. 이 두 실습은 같은 모델·같은 과제의 스킬 유무 비교가 아니다. 명시하지 않았을 때의 자동 선택률, 전체 작업 토큰과 성공률 개선, 실기 GPU 화질·프레임 비용은 측정하지 않았다. 저장소 전체 `npm test`도 이번 검증 범위에 포함하지 않았다.

## 재현

Node 24.18.0, macOS arm64에서 실행했다. 저장소 루트에서 의존성이 설치된 상태로 시작한다. 일반 색인에 실행 근거가 없으면 요약도 `unverified`를 유지한다. 아래 검사는 독립 출력 디렉터리에서 검사 결과와 색인을 만들어 기존 배포 파일을 보존한다.

```sh
set -e
out="$(mktemp -d)"
# 새 체크아웃에서는 합성 패키지의 엔진 의존성과 가이드 예제가 불러올 코어를 먼저 빌드한다.
npm --prefix packages/compose run prebuild
npm run build:core
node --import tsx scripts/check-api-examples.mjs --output "$out/checks.json"
node --import tsx packages/capability/src/main.ts --checks "$out/checks.json" --output "$out/checked.json"
node --import tsx packages/capability/src/main.ts --checks "$out/checks.json" --output "$out/rebuilt.json"
cmp "$out/checked.json" "$out/rebuilt.json"
export EVERLIGHT_CHECKS="$out/checks.json"
export EVERLIGHT_CHECKED_INDEX="$out/checked.json"
export EVERLIGHT_API_INDEX="$out/checked.json" EVERLIGHT_TEST_INDEX="$out/checked.json"
old="$PWD/artifacts/api-document/v2/public/B/artifacts/cli/dist/everlight.mjs"
if test -f "$old"; then export EVERLIGHT_OLD_CLI="$old"; fi
node --import tsx --test --test-concurrency=2 --test-reporter=spec \
  tests/everlight-skill*.test.* tests/api-example-{evidence,gameplay}.test.ts \
  packages/cli/tests/{shore-guide,example,example-loader}.test.ts \
  packages/rendering/tests/{shore,temporal}.test.ts examples/deskwar/{gather,battle}.test.ts
npm --prefix examples/passage test
npm run check
npm --prefix examples/deskwar run check
npm --prefix examples/passage run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node scripts/check-everlight-registration.mjs
```

위의 파일 목록은 Bash 또는 zsh 기준이다. 구버전 CLI 호환 시험 한 건에는 03의 로컬 보존본이 필요하다. 해당 파일이 없으면 `EVERLIGHT_OLD_CLI`를 지정하지 않고 건너뛴 시험을 따로 집계한다. Codex가 PATH에 없으면 마지막 명령에 실행 파일 경로를 인자로 넘긴다. Passage는 자체 프로젝트 설정으로 렌더링 모듈을 해석하므로 해당 패키지에서 시험한다.
