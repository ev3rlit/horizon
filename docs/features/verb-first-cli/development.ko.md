# Verb-First CLI 개발 순서와 완료 기준

[피처 개요](README.md) · [명령 데이터 예시](inspect-scout.command.json) · [제안서 원문](proposal.ko.md)

첫 목표는 **에디터와 데몬을 띄우지 않고 Scout의 이동 속도가 왜 3.2인지 확인하는 것**이다. 이미 동작하는 시뮬레이션을 기준으로 공통 명령 서비스와 CLI의 결과를 대조할 수 있다.

## 현재 실행할 수 있는 명령

저장소 루트에서 Node.js 24와 설치된 의존성을 사용한다. `-s`는 npm의 명령 안내를 생략해 결과 JSON을 바로 읽을 수 있게 한다.

```sh
npm run -s game:inspect -- --catalog
npm run -s game:inspect -- --operations
npm run -s game:inspect -- --schema=game
npm run -s game:inspect -- --schema=error
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.yaml --replay=works/expedition.replay.json --at=5.5s --trace
```

[라이브러리를 합성한 선언](../../../works/expedition.compose.yaml)과 [직접 작성한 선언](../../../works/expedition.yaml)에 [같은 입력](../../../works/expedition.replay.json)을 재생한다. 2.5초에 대피한 뒤 3초간 적용된 보온 효과가 끝나면 `heat`는 40, `insulation`은 0이다. 이동 속도는 `4 × min(1, 40 × 0.02) = 3.2`가 되고 `cold`가 한 번 출력된다. 두 형식에서 같은 값을 확인한다.

실패 검사는 `npm run -s game:inspect -- --schema=unknown`을 사용한다. 이 입력은 의도적으로 지원 범위를 벗어난다. 2026-12-20에 확인한 결과는 종료 코드 1, `ok: false`, `error.code: "schema.invalid"`다.

| 현재 기반 | 이어서 구현할 부분 |
| --- | --- |
| [검사 스크립트](../../../scripts/inspect-game.ts)와 [배포용 everlight-inspect](../../../scripts/core-package.mjs) | 현재 파일 해석·컴파일·재생 경로에서 공통 서비스를 분리한다. 기존 옵션과 JSON 결과를 회귀 검사한다. |
| [기능 카탈로그](../../../packages/engine/src/composition/library.ts)와 [연산 카탈로그](../../../packages/engine/src/composition/algebra.ts) | 제작 기능과 수치 연산의 명세를 활용한다. 리소스별로 실행 가능한 동사와 처리기를 별도로 등록한다. |
| [오류 결과](../../../packages/engine/src/result.ts)와 [오류 스키마](../../schemas/error.schema.json) | 오류 종류·코드·단계·경로·원인을 보존한다. 터미널용 문장과 기계용 응답을 구분한다. |
| [everlight-data](../../../tools/game-data/README.md) | 기존 데이터 검증·생성·번들 도구의 입력과 종료 코드 계약을 유지한다. 범용 CLI에서 호출할 범위는 따로 정한다. |

## 첫 개발 과제

다음 명령은 제안 문법이다. `engine`은 실행 파일 이름의 자리표시자다.

```sh
engine inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

1. **공통 서비스** — [입력 예시](inspect-scout.command.json)를 파싱한 뒤 등록된 `inspect × entity` 연산을 실행한다. 인자 배열, 표준 입출력, 프로세스 종료와 분리된 함수로 호출할 수 있어야 한다. 입력 파일의 선언을 읽어 별도 실행 인스턴스에서 재생한다.
2. **최소 CLI** — `get resources`, `get verbs --resource entity`, `describe resource entity`로 방금 등록한 연산을 찾게 한다. 위 조회 명령을 같은 서비스에 연결한다. 새로운 도구를 위해 기존 시뮬레이션 계산식을 복제하지 않는다.
3. **결과 비교** — 원래 검사 도구, 공통 서비스 직접 호출, 새 CLI 프로세스에서 같은 개체의 상태를 대조한다. 값이 같은지와 명령의 출력 형식이 계약을 지키는지 따로 검사한다.
4. **첫 쓰기** — [Boreal](../../../examples/studio/worlds/01-boreal.json)의 사본에서 동쪽 첨탑만 510 m로 변경한다. `plan`과 `--dry-run`은 원본을 유지한다. `apply`는 검증한 변경을 한 번만 확정하고, 오래된 기준 버전은 거부한다. Studio의 같은 입력과 저장 결과를 대조한다.

### 자동 검사로 남길 사례

| 조건 | 확인할 결과 |
| --- | --- |
| 정상 조회 | `Scout.speed`가 3.2다. JSON 한 건을 출력하고 종료 코드 0을 반환한다. 원본 파일은 유지된다. |
| 잘못된 대상·단위·지원하지 않는 동사 | 실패 종류와 원본 경로를 기계가 판별한다. 작업 실행 전에 검출할 수 있는 오류는 실행 전에 거부한다. |
| 확장 등록 | 별도로 만든 리소스 하나를 등록하면 파서 수정 없이 탐색·도움말·호출이 가능하다. 등록 해제 뒤에는 노출되지 않는다. |
| 파이프라인 | 검증 보고서와 검증된 입력의 전달 모드를 구분한다. 상류 실패 시 하류에 적용 가능한 선언이 전달되지 않는다. |
| 명령 권한 | 같은 주체의 같은 요청은 CLI, SDK, GUI에서 같은 허용·거부 결과를 받는다. 작업 공간 배치 권한으로 게임 선언을 수정할 수 없다. |
| 독립 실행 | [외부 패키지 소비 검사](../../../tests/consumer.mjs)에 GUI 없이 실행하는 CLI 사례를 추가한다. 에디터 명령을 제외한 구성에서도 엔진 명령이 동작한다. |

## 이후 검증 범위

원문 40~41장의 단계를 이 피처 내부의 개발 순서로 정리했다. 모든 명령과 패키지 후보를 첫 배포에 넣을 필요는 없다.

| 원문 단계 | 통과 기준 |
| --- | --- |
| 0–1 · 명령 기반과 문법 | 리소스와 실행 가능한 동사를 등록하고, 도움말과 실제 호출이 같은 스키마를 사용한다. |
| 2 · 헤드리스 제작 | GUI가 없는 환경에서 프로젝트를 만들고 월드와 엔티티를 합성해 빌드·실행·테스트한다. |
| 3 · 실행 중 제어 | 두 클라이언트가 같은 세션을 조회한다. 버전 충돌, 재연결, 구독 해제, 취소와 관련 없는 상태 보존을 검사한다. |
| 4 · 점진적 입력 | 별도 검토 중인 스트리밍 방식을 채택할 경우 불완전한 JSON, 중단된 변경 그룹, 느린 소비자와 중복 전달을 검증한다. |
| 5 · 에디터 동등성 | GUI를 열지 않고 [작업 공간](../spatial-editor/boreal.workspace.json)을 구성하고 저장한다. Studio로 다시 열어 도구 ID, 대상, 좌표와 배치를 비교한다. |
| 6 · AI 연동 | 같은 제작 과제로 코드 생성과 명령 합성을 비교한다. 최초 결과까지의 시간, 토큰 비용, 수정 횟수, 유효한 최종 결과를 기록한다. |
| 7 · 확장 | 필요에 따라 터미널 UI, SDK, MCP와 원격 어댑터를 연결한다. 다른 어댑터에서도 검증과 실행 의미가 유지되는지 비교한다. |

GUI 동등성은 지원 대상으로 정한 의미적 편집 작업 중 CLI로 같은 결과를 재현한 작업의 비율로 측정한다. 성능은 새 프로세스 시작, 기존 세션 연결, 명령 전달, 실제 엔진 처리, 첫 화면 변화까지의 시간을 구분해 기록한다.
