# 반응형 컨텍스트와 로컬라이징 검증 기록

[실행 예제](../../../examples/reactive-context/README.md) · [공개 API](api.ko.md) · [도구 사용법](tools.ko.md) · [실측 기록](measurements.ko.md) · [커밋별 진행 기록](../../implementation/reactive-context-progress.ko.md)

**검증 기준은 하나의 게임에서 세 화면을 동시에 조작하는 것이다.** [인벤토리](../../../examples/reactive-context/inventory.ts)는 `Forge.count` 한 개를 구독한다. `play`, `previewEn`, `previewJa`는 같은 화면 선언과 게임을 참조한다. 편집기와 CLI는 이 게임의 예시 값을 담은 문서를 별도 사본으로 연다.

## 재현 환경과 입력

2026-12-23 KST에 Apple M1 Max, Darwin 25.2.0 arm64, Node.js 24.18.0, npm 11.16.0, ICU 78.3, tz 2026b, Asia/Seoul에서 검증했다. 날짜 형식 시험은 미국 동부 시간대와 그레고리력을 따로 지정한다. Chrome은 159.0.8154.113이다. 설치한 글꼴 후보는 [예제 코드](../../../examples/reactive-context/main.ts)의 `faces`를 따른다. 한국어는 Apple SD Gothic Neo, 영어·독일어는 Arial, 일본어는 Hiragino Sans, 아랍어는 Geeza Pro부터 시도한다.

작업 시작점은 `dfb75c50`이다. 공유 출력물을 덮어쓰지 않도록 실행 코드 `aeb68e97`을 별도 디렉터리에서 검증했고, 이후 추가한 차등·문서·브라우저 검사는 해당 파일을 반영한 결과로 구분했다. 현재 작업 트리의 재검사는 `bdec3673` 시점의 미커밋 변경을 포함한다. 아래 로그명은 당시 로컬 `artifacts/reactive-context/run.wgCidorp/final/` 기준이다. 다른 컴퓨터에서는 명령으로 새 증거를 만든다. 합성 음성, 설치 파일, 화면 캡처와 로그는 Git에 넣지 않았다.

`release-code.json`에서 이 작업으로 변경한 엔진·예제·패키지·스키마·빌드 관련 파일 64개를 `git show aeb68e97:<경로>`와 격리본 사이에 비교했다. SHA-256이 64개 모두 일치했다. 이후 작업 트리에서 달라진 세 파일은 `package.json`, `scripts/core-package.mjs`, `src/engine/schemas/index.ts`다. 다른 기능이 같은 파일에 등록된 상태에서도 컨텍스트 공개 계약을 다시 검사했다.

### 세 화면에서 확인한 변화

1. `npm run demo:context`를 실행하고 `artifacts/reactive-context/demo/index.html`을 연다. 시드 19127, 철검 2개로 시작한다. 한·영·일 버튼은 각각 장착·Equip·装備다. 표시 크기는 16·16·20px다.
2. 상단 **−**를 한 번 누른다. 한 번의 질의 갱신으로 **남은 아이템 1개**, **1 item left**, **残り1個**가 된다. 이름과 테마를 다시 계산하지 않는다.
3. **미리보기 2**의 세부 설정에서 English·밝게·150%를 한 번에 적용한다. 마지막 화면만 24px가 된다. 초기 상태에서 이 조작만 별도 실행한 경우에도 화면별 추가 배치 횟수는 0·0·1이고 확정은 1회다.
4. 일시정지 중 플레이 표시 언어를 바꾼 뒤 이어서 진행한다. 장착 버튼에 둔 포커스와 게임 스냅샷은 유지된다. Enter 한 번에 `equip` 한 건이 전달된다. 표시 언어를 영어, 음성을 한국어, 자막을 일본어로 따로 두면 `Equip`에서 `鉄の剣を装備しました。`가 나온다.

변경 전 [기준선](../../reactive-context-development-prompt.ko.md)은 기존 문자열 화면의 `equip` 한 건과 Impact 입력 9건(월드 시드 741)을 기록했다(`../before.json`). 발사·방어막·발사 세 번·냉각·발사 세 번 순서로 체력 100 → 75 → 50 → 25 → 0과 거절 코드 `target.shielded`, `emitter.fault`, `target.depleted`를 대조했다. 언어를 중간에 바꾼 실행의 모든 명령·사건·오류·스냅샷이 기존 실행과 일치했다.

## 1~9단계의 독립 판정

아래 58건은 `npm run test:context` 안에서 실행한다. 각 시험은 독립적인 초기 상태에서 시작하며, 입력 이력 시험은 한 실행의 매 단계에서 결과를 비교한다. 표의 건수에는 별도 브라우저·CLI·편집기·성능 검사를 포함하지 않았다.

| 단계 | 통과 | 판정 근거 |
| --- | ---: | --- |
| 1. [평가](../../../tests/context-evaluation.test.ts) | 7 | [독립 참조 평가기](../../../tests/context-reference.ts)와 시드 19127의 500회 변경 대조. 비활성 입력, 다이아몬드 의존성, 동일 결과, 정적·동적 순환, 단위와 연산 버전 검사 |
| 2. [상속](../../../tests/context-scope.test.ts) | 5 | 시드 17로 250회 변경. 같은 값 고정은 공급자만 바꾸고 상위 변경을 차단한다. 중간 부모·0·false·unknown·세대 교체도 검사 |
| 3. [일괄 변경](../../../tests/context-transaction.test.ts) | 8 | 지연·취소·재시도·대체·실패·뒤늦은 완료와 화면 추가 양쪽 순서 검사. 최신 수량을 반영하고 확정 뒤 그리기 오류에서는 이미 실행한 효과를 반복하지 않는다 |
| 4. [로컬라이징](../../../tests/context-localization.test.ts) | 8 | 원문 추출·제외 목록, 익명 ID·이동·복제·삭제, 재검수, 오래된 시트의 원자적 거절, `en-GB → en → ko-KR`, 0·1·2와 형식별 인자 검사 |
| 5. [인벤토리](../../../tests/context-inventory.test.ts)·[표현](../../../tests/context-presentation.test.ts)·[Impact](../../../tests/context-impact.test.ts)·[변경 이력](../../../tests/context-screen-history.test.ts) | 15 | [인수 조건 아홉 행](development.ko.md) 각각 실행. 240단계에서 세 화면의 값·공급자·읽기·문구·자원 등 720개 상태 대조. 수량 변경 24건과 거절 21건 포함 |
| 6. [자원 선택](../../../tests/context-variants.test.ts) | 2 | 언어와 품질의 조합, 우선순위, 동률·도달 불가능한 후보 거절. 실제 로더와 재생 검사는 아래 브라우저 결과에 기록 |
| 7. [도구](../../../tests/context-workbench.test.ts)·[문서 편집](../../../tests/context-authoring.test.ts) | 6 | 미리보기 권한과 기준 버전, 조건부 번역 출처, 번역 교환, 표준 계약 10개의 JSON·YAML 진단 위치와 자동완성 검사 |
| 8. [관측](../../../tests/context-observation.test.ts) | 2 | 전체·증분에서 통지 순서 일치. 후보 조회가 가려진 자식 범위와 폐기한 세대를 구분한다 |
| 9. [권한·저장·재생](../../../tests/context-network.test.ts) | 5 | 로컬 프로필과 게임 저장 분리, 서버 전용 변경, 두 클라이언트와 게임 사건, 틱 전후 복원과 SQLite 재개, 복제 필드 묶음 검사 |

### 재생과 권한

시드 19127에서 `250000 → 999999 → 1000000 → 1000001 → 1500000`틱을 차례로 관측했다. Ada가 한국어에서 일본어·150%로 바꿔도 Bo의 영어 화면, 서버 상태, 게임 사건과 난수 기록은 유지됐다. 난이도가 1,000,000틱에서 1 → 2로 한 번 바뀐 뒤 같은 틱의 공격에 쓰였다. 체력은 30 → 28 → 22 → 20이었다. 변경 직전과 직후 저장한 커서는 각각 1과 3이었다. 두 저장본을 새 실행에서 복원하고 이후의 사건과 스냅샷을 연속 실행과 대조했다.

사용자 프로필은 직접 지정한 가변 설정만 저장한다. 시뮬레이션은 서버 권한의 틱 입력만 연결한다. 현재 복제 어댑터는 사건당 숫자 필드 1~32개를 지원한다. 표시 설정을 경유한 규칙 의존성, 잘못된 권한, 중복 쓰기는 거절한다.

## 반복 실행

저장소 루트의 Node.js 24 셸에서 실행한다. 각 명령은 이전 명령이 끝난 뒤 실행한다. 편집기·CLI·패키지 빌드가 고정 경로를 사용하므로 다른 빌드가 진행 중이면 검증할 코드를 별도 작업 디렉터리에 준비한다. 실제 음성 5개와 Chrome이 필요하다. [자산 안내](../../../examples/reactive-context/README.md)에 파일명과 사용 조건이 있다.

```sh
mkdir -p artifacts/reactive-context
out="$(mktemp -d "$PWD/artifacts/reactive-context/run.XXXXXXXX")"
printf '%s\n' "$out"

npm run test:context
node --import tsx --test tests/composition-persistence.test.ts
node --import tsx --test tests/composition-document-types.test.ts tests/composition-schema-set.test.ts
node --import tsx --test packages/cli/tests/context.test.ts
OUT="$out/bench" npm run bench:context
```

예제는 macOS에서 `VOICE_DIR`가 없으면 로컬 음성을 합성한다. 두 경로는 동일한 음성 파일을 사용해야 한다. 아래 명령은 다섯 파일을 미리 지정한 경우와 macOS에서 한 번 합성한 경우를 모두 처리한다. 첫 실행은 가속 Canvas가 가능한 환경에서 수행한다.

```sh
OUT="$out/demo" npm run demo:context
if [ -z "${VOICE_DIR:-}" ]; then
  VOICE_DIR="$(find "$out/demo" -type d -name 'voices-*' -print -quit)"
  export VOICE_DIR
fi
SOFTWARE_GPU=0 OUT="$out/accelerated" npm run test:context:browser
SOFTWARE_GPU=1 OUT="$out/software" npm run test:context:browser
node tests/context-browser-compare.mjs "$out/accelerated" "$out/software"
```

### 기존 회귀 검사와 배포본

```sh
node --import tsx --test tests/composition-signal-observation.test.ts tests/composition-aggregation.test.ts tests/composition-tasks.test.ts tests/game-data.test.ts tests/ui-impact.test.tsx tests/ui-renderer.test.tsx
npm run check
npm run test:schemas
npm run test:composition
npm run test:tasks
npm run test:ui
npm run test:network
npm run test:consumer
npm --prefix packages/cli run check
npm --prefix packages/cli test
npm --prefix packages/cli run test:schemas
npm --prefix packages/cli run test:consumer
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
OUT="$out/player" npm run test:ui:player
OUT="$out/impact" npm run test:ui:impact
OUT="$out/network" npm run test:network:browser
npm --prefix packages/cli run test:studio
PRODUCTION=1 npm --prefix packages/editor run test:browser
PRODUCTION=1 npm --prefix packages/editor run test:context
git diff --check
```

## 회귀 결과와 증거 위치

**1~9단계와 최종 검증을 모두 통과했다.** 아래 숫자는 명령별 결과다. 기준선과 개별 회귀에 같은 시험이 포함될 수 있어 합산하지 않았다. 최종 Node 시험에서 실패·취소·생략·미완료는 각각 0건이었다. 설치·렌더링·빌드처럼 건수를 보고하지 않는 명령은 종료 코드와 검사 결과를 대조했다.

| 검사 | 확인한 결과 | 로컬 증거 |
| --- | --- | --- |
| 변경 전·후 기준선 | 동일한 38건 모두 통과 | `../baseline.log`, `baseline-after.log` |
| 컨텍스트·로컬라이징 | 58/58, 별도 문서 검사 18/18, 저장·복원 9/9 | `workspace-context.log`, `workspace-documents.log`, `context-persistence.log` |
| 루트 타입·스키마 | 격리본 계약 75개·정상 86·거절 155. 병행 변경이 포함된 작업 트리 계약 80개·정상 95·거절 174. 두 환경 모두 통과 | `root-types.log`, `schemas.log`, `workspace-check.log`, `workspace-schemas.log` |
| 기존 합성·작업·UI·네트워크 | 각각 1,054/1,054, 5/5, 48/48, 47/47 | `composition.log`, `tasks.log`, `ui.log`, `network.log` |
| 엔진 소비자 | 설치된 공개 TypeScript 예제 14개 중 컨텍스트 4개, 계약 10개. 네 예제를 현재 문서와 대조한 뒤 별도 소비자에서도 타입 검사와 실행 통과 | `core-consumer.log`, `installed-sdk.log` |
| CLI 타입·명령·스키마 | 타입 통과, 피처 전용 2/2, 첫 격리본과 최종 격리본 각각 949/949. 계약 1,159개·정상 1,760·거절 1,967 | `cli-types.log`, `workspace-cli.log`, `cli-tests1.log`, `cli-tests.log`, `cli-schemas.log` |
| 설치형 CLI | 안내서 명령 197블록·SDK 3개·링크 156개·프레임 9개. [도구 예제](tools.ko.md)의 출력 14개와 발췌 5개가 SDK와 일치 | `cli-consumer.log`, `installed-guide.log`, `installed-sample.log`, `installed-output/` |
| 편집기 | 타입, 115/115, 제작용 빌드, 새 프로필에서 저장·재개와 컨텍스트 패널 검사 통과 | `editor-types.log`, `editor-tests.log`, `editor-build.log`, `editor-browser.log`, `editor-context.log` |
| Player·Impact | 19개 프레임·픽셀 비교, 실제 입력 12건, 음향·표시·각도 확인. 최대 방향 오차 약 0.276° | `player/measurements.json`, `impact/play.json`, `impact/angles.json` |
| 네트워크 브라우저 | WebSocket·로컬 WebRTC 데이터 채널의 참여·전달·종료 통과 | `network/results.json` |
| Studio | WebGL 2 소프트웨어 실행. 결과 7,950바이트 일치, 소스 구간 224개 비교. `exact` 222개, `generated` 1개, `syntax` 1개 | `cli/studio-VCJSOK/report.json`, `studio.log` |

`everlight-engine` 0.2.0과 `@everlight/cli` 0.1.0을 저장소 밖에 오프라인 설치했다. 설치된 `forge.context.json`은 데모의 `context.json`과 실행 전후 바이트가 같았다. `packages/checksums.txt`에 검사한 두 설치 파일의 SHA-256을 남겼다. 두 제품을 배포하거나 외부 번역 서비스에 파일을 보내지 않았다.

### 실제 Chrome에서 확인한 화면

- [브라우저 시험](../../../tests/context-browser.mjs)은 가속 Canvas(Apple M1 Max, ANGLE Metal, `enabled`)와 소프트웨어 Canvas(SwiftShader, `disabled_software`)에서 각각 6/6을 통과했다. `browser-metal/browser.json`과 `browser-software/browser.json`은 실제 렌더러·뷰포트·글꼴 로드 상태·텍스트 경계·명령 결과를 기록한다.
- [동일 입력 비교](../../../tests/context-browser-compare.mjs)는 같은 HTML과 예제 문서에서 15개 상태의 문구·줄바꿈·방향·버전·접근성 이름과 자막·음성 순서를 대조했다. 버튼과 입력 영역의 최대 좌표 차이는 0 CSS px였다(`browser-compare.log`). 비교한 PNG 11개의 파일 바이트는 달랐다. 픽셀 동일성을 통과 조건으로 사용하지 않았다.
- 기본 화면은 1440×934, 좁은 화면은 360×844 CSS px와 DPR 2로 검사했다. 독일어 150%, 아랍어·숫자 혼합 RTL, 일본어 200%를 함께 표시했다. 글꼴 로드를 지연한 동안 마지막 화면을 유지하고 수량 변경 뒤 독일어 단수형으로 확정했다. 고장 난 이미지에서는 `context.resource` 오류와 기존 화면 유지를 확인했다.
- 한국어 재생 시작 → 한국어 종료 → 한국어 자원 해제 → 영어 재생 시작 → 영어 종료 순서를 확인했다. 음성 파일이 없는 자막 전용 경로도 별도로 통과했다. 글꼴과 합성 음성은 [로컬 자산 조건](../../../examples/reactive-context/README.md)을 따른다.
- `inventory.png`, `settings.png`, `pending.png`, `after.png`, `narrow.png`, `rtl.png`와 `text-only.png`를 직접 열어 확인했다. 좁은 화면의 한국어 줄바꿈과 자막 정렬, 전환 중 선택기 표시를 고치고 다시 검사했다. 별도 원어민 번역 검수와 다른 실기기에서의 품질 평가는 수행하지 않았다.
- [편집기 통합 검사](../../../packages/editor/tests/context.mjs) 결과는 `editor/browser-9Qffgp/parity.json`에 있다. 설치형 CLI와 비교한 두 번의 추적, 재정의, 상속, 거절의 응답이 일치했다. `ui.textScale = 9`는 `context.range`와 `changes[0].value` 경로를 반환했고, 플레이 상태와 편집기 언어는 그대로였다. 일반 편집기의 새 프로필 복원 결과는 `editor/browser-ssl9Qo/`에 있다. 원래 출력 위치는 `artifacts/editor/browser-*`와 `artifacts/cli/studio-*`다.

### 비용과 실험의 한계

[측정 원자료와 해석](measurements.ko.md)은 `bench/context.json`에 대응한다. 33개 범위에서 공유 수량 변경 1건의 전체 → 증분 평가는 363 → 33회, 중앙값은 0.8796 → 0.3556ms였다. 모든 입력을 바꾸면 양쪽 모두 363회이고 중앙값은 1.0527 → 1.0834ms였다. 실측한 개선은 무관한 계산 생략과 여러 범위의 후보 조회 색인이다. CPU 병렬 실행을 도입하지 않았다. 브라우저 렌더링, 음성 디코딩이나 네트워크 속도로 일반화할 수 없다.

### 실패를 재현하고 해결한 경로

- 최초 실패 `../red-scope.log`에서 시작해 같은 값 고정, 화면이 준비 중에 추가되는 두 순서, 같은 결과가 나오는 조건부 메시지의 출처, 통지 순서를 각각 회귀 시험으로 고정했다. 무효화와 화면 수명을 고친 뒤 인수 시험을 반복했다.
- 초기 네트워크 검사는 샌드박스의 로컬 소켓 제한으로 실패했다. 루프백이 허용된 환경에서 변경 전후 모두 47건을 통과했다. 최초 소비자에서 공개 API 문서가 빠졌던 문제는 패키지에 안내서를 포함하고 설치된 문서의 코드를 실행해 확인했다.
- `demo-match.log`의 격리본과 작업 트리 HTML 해시가 달랐다. 번들 입력 229개 중 월드·시간·투영 관련 입력 5개의 차이를 확인했다(`demo-diff.log`). 두 버전 모두 Chrome에서 검증했고 최종 데모는 두 렌더러에서 각각 검증한 작업 트리 HTML과 바이트 단위로 같다.
- `red-software.log`는 소프트웨어 실행 요청에도 Chrome이 Metal을 선택한 초기 검사다. 실행 인자를 수정한 뒤 브라우저가 보고한 실제 장치와 2D Canvas 상태를 검사한다. 같은 Metal 결과를 두 번 넣으면 비교 검사가 실패한다.
- `results.txt`는 초기 실패와 재시도를 포함한 실행 이력이다. `check-evidence.mjs`는 명령 종료 상태와 건수, 두 소비자와 실제 화면, 복제·저장, 성능 자료, 로그와 설치 파일의 해시를 모아 `verified.json`을 작성한다. 선별한 명령 37개가 모두 종료 코드 0이었고, 별도로 증거 파일 40개의 해시를 기록했다. 초기 비정상 종료인 `red-installed`, `demo-match`, `red-software`는 해결 근거와 함께 구분했다. 단계별 원인과 수정 커밋은 [진행 기록](../../implementation/reactive-context-progress.ko.md)에 남겼다.
