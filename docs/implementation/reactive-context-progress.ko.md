# 반응형 컨텍스트와 로컬라이징 진행 기록

## 2026-12-23 04:45 KST · 완료 · 1~9단계 구현과 최종 검증 통과

- 첫 실행은 `npm run demo:context` 후 `artifacts/reactive-context/demo/index.html`을 여는 것이다. 별도 음성이 없으면 `npm run demo:context -- --text-only`로 시작한다. [피처 개요](../features/reactive-context/README.md)와 [검증 결과·재현 명령](../features/reactive-context/verification.ko.md)을 연결했다.
- 시작 `dfb75c50`, 실행 코드 `aeb68e97`, 브라우저 비교 `2c31fa8d`. 빌드·엔진·예제·패키지·스키마 관련 경로 64개의 격리본이 실행 코드와 바이트 단위로 같았다. 다른 세션이 같은 트리에서 수정한 파일과 커밋은 보존했다. 로컬 작업별 커밋만 남겼고 푸시·배포하지 않았다.
- 신규 58/58, 기존 기준선 38/38, 합성 1,054/1,054, 작업 5/5, UI 48/48, 네트워크 47/47, CLI 최종 949/949, 편집기 115/115 통과. 최종 Node 명령별 실패·취소·생략·미완료 0건이다. 타입·스키마·빌드, 격리된 SDK·CLI 설치본, 편집기 실사용, Player·Impact·네트워크·Studio 및 새 브라우저 검사도 모두 통과했다.
- Chrome의 Metal과 SwiftShader에서 각각 6/6, 화면 상태 15개와 입력 좌표 대조 통과. 데모는 두 경로에서 검사한 파일과 같다. 시드 19127로 720개 화면을 독립 해석기와 대조했고 서버 틱 전후 복원과 SQLite 재개가 연속 실행과 일치했다. [측정 결과](../features/reactive-context/measurements.ko.md)에 전체 변경에서의 비용도 남겼다.
- `artifacts/reactive-context/run.wgCidorp/final/` 아래 `cli-tests.log`, `browser-{metal,software}/`, `editor/browser-9Qffgp/`, `cli/studio-VCJSOK/`, `bench/context.json`, `verified.json`에 결과가 있다. `node artifacts/reactive-context/run.wgCidorp/final/check-evidence.mjs`로 명령 37개와 증거 파일 40개를 확인했다. 초기에 종료 코드가 0이 아니던 설치 문서·번들 차이·소프트웨어 렌더러 확인은 각각 후속 검사로 해결했다.
- 프롬프트의 필수 검사 중 미실행 항목은 없다. 별도 번역 담당자의 검수, 다른 물리 기기의 렌더링 및 합성 음성 재배포는 수행하지 않았다. 소스 변경 후에는 `npm run test:context`부터 [전체 순서](../features/reactive-context/verification.ko.md)를 반복한다.

## 2026-12-23 04:37 KST · 6단계 · 동일한 인벤토리를 Metal과 SwiftShader에서 대조

- `e69c09e8`에서 `SOFTWARE_GPU=1`을 전달해도 새 인벤토리 시험은 Metal로 실행됐다(`final/red-software.log`). `tests/context-browser.mjs`가 Chrome 실행 시 소프트웨어 렌더러와 비가속 2D Canvas를 지정하게 하고 실제 경로를 확인했다. `examples/reactive-context/README.md`에 실행법을 추가했다.
- 같은 Chrome 159.0.8154.113과 `VOICE_DIR`, 바이트가 동일한 배포본·검사용 HTML·자막 전용 HTML과 예제 문서로 `npm run test:context:browser`가 각 6/6, 생략 0, 종료 0이었다. `final/browser-metal`은 Apple M1 Max Metal과 Canvas `enabled`, `final/browser-software`는 SwiftShader와 `disabled_software`다. 소프트웨어 경로의 좁은 화면 `rtl.png`도 열어 확인했다.
- `node tests/context-browser-compare.mjs "$out/browser-metal" "$out/browser-software"`로 15개 화면의 문구·줄바꿈·버전, 접근성 이름·자막·음성 순서가 일치하고 입력 좌표 차이가 최대 0 CSS px였다. 비교한 PNG 11개의 파일 바이트는 달랐다. Metal 결과를 두 번 넣은 잘못된 비교는 거절됐다. 다음은 최종 `npm --prefix packages/cli test`와 검증 보고서 대조다.

## 2026-12-23 04:31 KST · 7단계 인도 · 설치형 SDK·CLI 대조 명령과 실제 소비자 검증

- `e59de06c` 이후 `docs/features/reactive-context/tools.ko.md`에 저장소 밖의 소비자에서 두 배포본을 오프라인 설치해 비교하는 Bash 블록을 추가했다. 블록 전체를 실행해 `play`, `previewEn`, `previewJa`의 응답이 일치했다(`final/installed-sample.log`).
- 최신 엔진 0.2.0과 CLI 0.1.0을 설치해 도구 안내서 출력 14개, JSON 발췌 5개와 SDK 판정을 대조했다. 원본은 실행 전후 동일했다. 설치한 안내서의 코드 4개와 현재 예제가 바이트 단위로 같고, 엄격한 타입 검사·읽기 제한 프로세스의 실행과 10종 스키마 비교를 통과했다(`final/installed-{guide,sdk}.log`, `installed-output/`, `packages/checksums.txt`).
- `npm --prefix packages/cli run test:consumer`가 명령 197블록, SDK 3개, 링크 156개, 프레임 9개를 검증하고 종료 코드 0을 반환했다. 첫 격리본 전체 CLI는 949/949, 생략 0. 다음은 최종 격리본의 `npm --prefix packages/cli test` 종료 상태 확인이다.
- 동시 작업 중인 `bdec3673` 작업 트리도 루트·편집기·CLI 타입 검사, `test:context` 58/58, CLI 기능 2/2, 문서 유형·스키마 18/18, 루트 계약 80개(정상 95, 거절 174)를 통과했다. 다른 기능의 계약이 추가돼 격리본과 개수가 다르다(`final/workspace-*`).

## 2026-12-23 04:25 KST · 6단계 추가 검증 · 음성 없이 장착과 자막 사용

- `c0ec3ff8`에서 `tests/context-browser.mjs`와 `examples/reactive-context/README.md`에 자막 전용 경로를 추가했다. 없는 음성 폴더를 지정하고 `node --test --test-name-pattern=text-only tests/context-browser.mjs`를 실행해 Chrome 새 프로필에서 1/1 통과했다(`final/silent`).
- 음성과 검사 핸들이 없는 배포본에서 음성 선택이 잠겼고 영어 표시와 일본어 자막을 따로 설정했다. Tab → Enter로 `Equip`을 누르면 `鉄の剣を装備しました。`와 장착 1회가 표시됐다. `text-only.png`도 직접 확인했다.
- 실제 다섯 WAV 파일과 `OUT="$out/browser-complete" npm run test:context:browser`로 전체 6/6, 생략 0, 종료 0. `final/browser-complete/index.html`과 기본 데모가 바이트 단위로 같다. 다음은 설치형 CLI의 예제와 `npm --prefix packages/cli test` 진행 확인이다.

## 2026-12-23 04:23 KST · 8단계 인도 · 최종 코드 실측과 비용 대조

- `aeb68e97` 실행 코드에서 `OUT="$out/bench" npm run bench:context`의 결과를 `docs/features/reactive-context/measurements.ko.md`에 반영했다. 시드 19127, 33개 범위, 각 모드 180표본이다. `final/bench/context.json`의 5행·시간 쌍 16개·평가 횟수·힙 요약 3개와 문서가 일치했다.
- 공유 수량 1건에서 평가 363 → 33회, 중앙값 0.8796 → 0.3556ms였다. 전체 변경 시 양쪽 모두 363회, 중앙값 1.0527 → 1.0834ms였다. 2,048개 범위의 후보 조회 6,144건은 중앙값 0.8913ms였다. 렌더링이나 자원 로더를 포함한 시간으로 해석하지 않는다.
- 다음은 `npm run demo:context -- --text-only`의 실제 자막 동작과 진행 중인 전체 CLI 검사를 확인한다.

## 2026-12-23 04:19 KST · 인도 문서 · 실제 진입점과 제안 문법 구분

- 피처 개요를 실행 순서·소유권·구현 파일·공개 진입점 중심으로 갱신했다. 설계 문법, 상속 적용 단위, 실제 번역 대체 순서와 서버 숫자 필드 제한을 명시했다. 공유 피처 목록은 대상 행만 반영한다.
- 첨부 원문과 `proposal.ko.md`의 바이트 일치를 확인했다. 피처 문서와 진행 기록·예제·프롬프트·목록의 해당 부분에서 문서 11개, 로컬 링크 151개, 코드 블록의 열고 닫힘과 `git diff --check`를 검사했다.
- 다음은 `npm --prefix packages/cli test`의 결과와 설치한 배포본의 명령 안내서 검사를 점검하고 실측과 최종 검증 기록을 연결한다.

## 2026-12-23 04:17 KST · 표준 편집 지원 · JSON과 YAML 진단 및 자동완성 통과

- `tests/context-authoring.test.ts`가 `languageTools()`에 표준 계약 10개를 각각 JSON과 YAML로 전달한다. 문서·시트 최상위 키 자동완성, 한국어 파일명, 잘못된 `program.inputs[0].type`에 정확히 일치하는 소스 구간을 검사했다. 별도 언어 서버나 규칙은 추가하지 않았다.
- `npm run test:context` 58/58, `npm run check`, `node --import tsx --test tests/composition-document-types.test.ts tests/composition-schema-set.test.ts` 18/18(`final/context-authoring.log`, `final/authoring-check.log`, `final/document-types.log`).
- 첫 격리본의 CLI 소비자 검사는 기존 안내서의 명령 블록 197개, SDK 예제 3개와 새 인벤토리 동작을 포함해 통과했다. 다음은 `npm --prefix packages/cli test` 및 최신 배포본 소비자 실행의 종료 코드 확인이다.

## 2026-12-23 04:15 KST · 1·5단계 추가 검증 · 세 화면의 변경 이력 차등 시험

- `tests/context-screen-history.test.ts`에서 시드 19127의 설정·상속·자막·음성·수량·오류 입력 240개를 같은 게임에 순서대로 적용했다. `tests/context-reference.ts`는 매 단계 원본 선언과 별도 보관한 입력에서 새로 계산한다. 시험의 고정 원문과 복수형은 제품 카탈로그나 포맷터를 사용하지 않는다.
- 720개 화면 상태에서 값·공급자·활성 읽기, 이름·문구·레이블·배율·테마와 자원 3개를 대조했다. 실제 수량 변경 24건과 잘못된 일괄 변경 21건이 포함됐다. 화면은 마지막까지 9개 자원을 참조했고 종료 뒤 참조와 수량 구독은 0이었다.
- 최신 격리본의 `npm run test:context` 56/56, `npm run check` 및 `OUT="$out/bench" npm run bench:context` 통과(`final/history-{context,types}.log`, `final/bench/context.json`). 모든 비교에서 두 평가 방식의 결과와 통지 순서가 일치했다. 다음은 `npm --prefix packages/cli test`와 최종 문서 대조다.

## 2026-12-23 04:12 KST · 7단계 인도 문서 · 실제 CLI 출력과 편집기 조작법

- `aeb68e97`에서 `npm run demo:context`로 `artifacts/reactive-context/demo/index.html`을 만들었다. 격리본과 작업 트리의 번들 크기가 달라 입력 229개를 비교했다. 별도 편집 중인 월드·투영 관련 입력이 달랐다(`final/demo-diff.log`). 두 빌드 모두 새 Chrome 프로필에서 5/5 통과했고 작업 트리에서 동일 음성으로 다시 검증한 HTML과 기본 경로의 HTML이 바이트 단위로 같다(`final/demo-hashes.txt`).
- `docs/features/reactive-context/tools.ko.md`의 Bash 블록을 추출해 두 번째로 실행했다. CLI 응답·문서 14개와 가이드의 JSON 발췌 5개를 SDK와 대조해 일치했다(`artifacts/reactive-context/tools.CligaslO/`, `final/tools-check.log`). `api.ko.md`에 선택된 호출만 기록하는 진단 옵션을 설명했다.
- 격리 환경에서 `test:ui:player` 19건, `test:ui:impact` 12입력, `test:network:browser`, `test:studio` 224위치와 `PRODUCTION=1 npm --prefix packages/editor run test:browser`를 통과했다. Studio는 SwiftShader, 다른 Chrome 예제는 Metal 환경이다. 증거는 `final/{player,impact,network,cli/studio-VCJSOK,editor/browser-ssl9Qo,editor/browser-9Qffgp,forge,demo-workspace}/`에 모았다.
- 최신 격리본의 `npm run test:consumer`와 CLI 타입·스키마 1,159종(정상 1,760, 거절 1,967) 통과. 다음은 `npm --prefix packages/cli test` 및 설치형 CLI 전체 명령의 종료 상태를 확인한다.

## 2026-12-23 04:08 KST · 7·8단계 추가 검증 · 조건부 메시지의 실제 선택 언어

- `60fcda26`에서 자막 언어를 `follow`로 두면 조건식 안의 요청 언어를 찾지 못해 추적에 `undefined`가 나왔다(`final/red-trace.log`). 선택된 결과를 만든 등록 연산의 ID·버전·인자를 도구에서만 `captureCalls`로 기록한다. 최종 값이 같아도 확정된 분기를 따라가며, 검사 시 콜백을 재실행하지 않는다. 호출 정보는 저장본에서 제외한다.
- 일본어 화면에서 자막만 영어로 변경하고, 다른 메시지의 `en-GB → en-US` 대체 및 선택 분기를 검사했다. 새 시험의 선택적 `derived` 배열에 명시적 단언을 추가해 타입 검사를 통과했다. `npm run test:context` 55/55, CLI 프로세스 2/2, `npm run check`, `npm run test:schemas` 75종과 저장·복원 9/9 통과.
- `60fcda26` 격리본에 이 커밋의 여덟 코드·테스트 파일을 복사하고 바이트 일치를 확인했다. 편집기 `check`, `test` 115/115, `build`, `PRODUCTION=1 npm --prefix packages/editor run test:context` 통과(`browser-9Qffgp/parity.json`). SDK·CLI·편집기가 자막을 포함해 일치했다.
- 기존 격리본의 `npm run test:consumer`, 합성 1,054/1,054, 작업 5/5, UI 48/48, 네트워크 47/47 통과. 다음은 `OUT="$out/player" npm run test:ui:player` 등 브라우저와 최신 배포본의 전체 결과를 확인한다.

## 2026-12-23 04:04 KST · 7단계 배포 검증 · 설치형 CLI의 세 언어 예제

- CLI 빌드가 `examples/reactive-context/workbench.ts`에서 `@everlight/cli/examples/forge.context.json`을 생성한다. 에디터·브라우저와 같은 선언을 사용한다. 음성이나 브라우저 런타임은 패키지에 넣지 않는다.
- `npm --prefix packages/cli run check` 통과. 별도 임시 폴더에서 `npm install --offline --ignore-scripts`로 실제 엔진·CLI 압축 파일을 설치했다. `packages/cli/tests/context-consumer.mjs`에서 세 수량 문구, 일본어 화면만 변경, 표준 입출력으로 상속 복구, 범위 오류, 영어 번역 교환과 원본 동일성을 확인했다(`final/cli-example.log`).
- 전체 소비자 검사와 별도로 확인한 결과다. 다음은 `node --import tsx --test tests/context-workbench.test.ts`로 자막을 독립 설정했을 때 선택 언어 추적도 검증한다.

## 2026-12-23 04:02 KST · 5단계 추가 검증 · 잘못된 화면 연결 거절

- `e7c613ba`에서 추가 감시 키에 `missing`을 넣으면 기존에는 첫 화면을 그린 뒤 등록이 끝났다(`final/red-bind.log`). `bindScreen`이 모든 감시 키를 조회하고 번역 계층의 언어 태그 검사기를 공유한다.
- `node --import tsx --test tests/context-presentation.test.ts tests/context-inventory.test.ts tests/context-impact.test.ts` 14/14 및 `npm run check` 통과(`final/bind*.log`). `context.missing`과 `ui.context` 경로를 각각 확인했다. 거절 시 첫 프레임·배치·구독 수에 변화가 없다.
- 다음은 `npm --prefix packages/cli run test:consumer`에서 배포한 인벤토리 예제와 CLI 결과를 대조한다.

## 2026-12-23 04:01 KST · 패키지 검증 · 설치된 SDK의 공개 예제 네 개

- 격리본에서 기존 배포 파일의 스키마 10개를 확인한 후 문서 부재로 실패했다(`final/red-installed.log`). `scripts/core-package.mjs`의 문서 목록에 `docs/features/reactive-context/api.ko.md`를 추가했다.
- `npm run test:consumer`가 만든 임시 프로젝트에서 설치된 문서와 원문 바이트를 대조하고, 스키마 10개의 공개 검증기와 파일을 확인했다. 범위와 복수형·자원 소유권·도구 권한·서버 입력의 네 블록을 포함한 공개 TypeScript 예제 14개가 타입 검사 및 실행을 통과했다(`final/core-consumer1.log`). 이 실행은 `b9f35a70` 전 소스를 사용했다.
- 기존 소비자 나머지 항목은 실행 중이다. 다음은 `npm --prefix packages/cli run test:consumer`의 공개 예제와 전체 결과를 확인한 뒤 최신 전환 수정까지 포함해 재검증한다.

## 2026-12-23 04:00 KST · 3·6단계 추가 검증 · 전환 도중 화면 열기

- `0c0854c2` 기준 격리본에서 `npm run check`, `npm run test:context` 50/50, `npm run test:schemas` 75종(정상 86, 거절 155) 통과. 같은 출력 폴더를 쓰지 않도록 `git archive`와 의존성의 로컬 복사본을 사용했다. 로그는 `artifacts/reactive-context/run.wgCidorp/final/` 아래에 있다.
- `node --import tsx --test tests/context-transaction.test.ts`에 전환 중 이미 존재하는 자식 범위에 화면을 붙이는 시험을 추가했다. 이전에는 값과 실제 자원이 `ja/ko`로 달랐다(`red-mount.log`). 화면 준비 완료·해제도 따로 추적해 확정 직전 필요한 핸들을 갱신한다. 반대 순서로 부모가 먼저 바뀌면 준비 중인 첫 화면이 새 값을 따라간다.
- 두 순서 모두 `ja/ja`이고 각 핸들은 마지막 사용자 이후 한 번씩 해제된다. 전환 8/8, `npm run test:context` 52/52, `npm run check` 통과(`mount*.log`). 다음은 `npm run test:consumer`에서 발견한 문서 누락의 재검사와 CLI 배포 검증이다.

## 2026-12-23 03:54 KST · 최종 검증 준비 · 선언·요청·응답 스키마 10개

- `a153ee4a` 이후 `npm run test:schemas`에 10종 정상·오류 대조 사례를 추가해 표준 목록에 `context`가 없던 문제를 재현했다(`red-schema.log`). 실제 공개 Zod 선언을 레지스트리에 등록하고 해당 JSON Schema만 생성했다.
- 현 작업 트리는 다른 작업의 장면·월드 편집을 포함한다. 76종 컴파일, 정상 입력 90건과 잘못된 입력 165건의 판정 일치. `node --import tsx --test tests/composition-schema-set.test.ts tests/composition-document-types.test.ts` 18/18(`schema-final{1,2}.log`). 외부 작업의 스키마와 테스트 변경은 이 커밋에서 제외한다.
- 다음은 `npm run test:consumer`다. 문서의 공개 예제를 임시 설치에서 타입 검사하고 실행한 뒤 CLI 배포본과 격리 회귀 검사를 진행한다.

## 2026-12-23 03:49 KST · 9단계 · 권한 틱, 네트워크와 저장·복원 통과

- `plan.simulation(keys)`가 틱 전용 폐쇄 부분 그래프를 만든다. `everlight-engine/network`의 `replicatedContexts`는 서버 숫자 입력을 기존 타입 열·원자 이벤트·서버 전용 복제 선언으로 내리고 `replay`로 같은 틱의 게임 입력 앞에 넣는다. 전용 스케줄러나 저장 형식을 추가하지 않았다.
- `tests/context-network.test.ts` 5/5. 시드 19127, Ada 한국어→일본어·150%, Bo 영어. `1,000,000`틱에 난이도가 1→2로 한 번 바뀌고 같은 틱 공격에 적용됐다. 체력 30→28→22→20과 모든 사건, 난수·커서·스냅샷을 대조했다. `999,999`틱과 `1,000,000`틱 저장본의 커서는 1과 3이다. 별도 SQLite 실파일도 세 실행으로 다시 열어 확인한 발행 내역이 재전달되지 않았다.
- 최초 내보내기 부재(`red-network.log`)와 부분 복제 시 미전송 중력이 기본값으로 보이는 오류(`stage9-db.log`)를 해결했다. 입력뿐 아니라 가능한 분기에서 이 입력을 읽는 모든 파생식도 제외한다. 두 필드 일괄 갱신, 위조된 클라이언트 요청, 표현 의존성, 기존 이벤트 이름 충돌과 잘못된 틱을 검사했다.
- `npm run test:context` 50/50, `npm run test:network` 47/47, `tests/composition-persistence.test.ts` 9/9, 루트 타입 검사와 격리 코어 선언 빌드 통과(`stage9-{all,network,persistence,mirror-check,core}.log`). 다음은 `npm run test:schemas`다. 표준 스키마와 저장소 밖 소비자 예제를 검증하고 전체 회귀를 진행한다.

## 2026-12-23 03:44 KST · 9단계 · 로컬 프로필 복원 통과

- `scope.profile()`은 해당 범위에서 직접 지정한 변경 가능 프로필 입력만 분리한다. `live.open(definition, { profile })`이 저장 정책·역할·범위·값을 재검사하고 처음부터 파생식과 색인을 구성한다. 상속값과 같은 배율 1은 계속 고정되고 다른 미리보기, 디버그 값과 구독은 따라오지 않는다.
- `tests/context-network.test.ts`에서 `memoryStore`로 저장했다. 미구현 메서드로 먼저 실패한 뒤(`red-profile.log`) 위조된 난이도, 파생값, 일시값, 범위 밖 배율을 거절하고 새 실행의 원본을 보존했다. `npm run test:context` 46/46과 `npm run check` 통과(`stage9-profile*.log`).
- 다음은 `node --import tsx --test tests/context-network.test.ts`에서 실제 서버와 두 복제본의 틱별 시험을 확장한다.

## 2026-12-23 03:41 KST · 8단계 · 후보 조회 최적화와 재측정 통과

- 여러 범위가 바뀐 후보를 처음 조회할 때만 범위별 색인을 구성한다. 단일 범위·조회 없는 확정은 별도의 맵을 만들지 않는다. `npm run test:context` 45/45, `npm run check` 통과(`stage8-tests.log`, `stage8-check.log`). 재개방·상속 차단·후보 만료와 미지정 키도 확인했다.
- `OUT=artifacts/reactive-context/run.wgCidorp/bench-after npm run bench:context`와 `bench-after2` 통과. [측정 기록](../features/reactive-context/measurements.ko.md)을 기준으로 전후 trace와 시나리오별 계수를 별도 비교했다. 2,048개 범위의 6,144회 조회 중앙값은 전 15.239/32.426ms, 후 1.115/1.468ms다. 실제 로딩 경과와 구분한다.
- 다음 명령은 `node --import tsx --test tests/context-network.test.ts`다. 권한 설정을 기존 네트워크 게임 입력에 결합하고 틱 전후 저장·복원과 두 클라이언트의 결과를 대조한다.

## 2026-12-23 03:38 KST · 8단계 · 같은 입력의 전체 및 증분 경로 기준 측정

- `OUT=artifacts/reactive-context/run.wgCidorp/bench-before2 npm run bench:context` 통과. `tests/context-bench.mjs`는 실제 인벤토리 식에 게임 범위 1개와 표시 범위 32개를 연결한다. 두 모드에 동일한 시드 19127과 다섯 변경열을 적용하고 각 단계의 순서·값·공급자·활성 분기를 먼저 비교한다. 준비 12회, 측정 60회씩 3묶음이다. 참조 인터프리터는 시간 비교에서 제외했다.
- `tests/context-trace.mjs`에서 수량 변경을 `Forge.count → loc_0003 → remaining`까지 추적하고 대체 요청 1건을 취소했다. 마지막에 자원, 참조, 구독과 대기 요청이 0이다. 개별 ID는 trace에만 둔다.
- 2,048개 범위당 세 자원 키 확인 시 `preview.read`가 매번 변경 목록을 처음부터 찾았다. 두 실행의 조회 중앙값은 15.239ms와 32.426ms(`bench-before`, `bench-before2`)로 편차가 컸다. 별도 인덱스 갱신 측정은 두 번째부터 포함했다. 다음 명령은 `node --import tsx --test tests/context-observation.test.ts`다. 후보 조회를 개선하고 같은 프로그램을 다시 측정한다.

## 2026-12-23 03:35 KST · 8단계 · 공개 통지 순서 수정

- `node --import tsx --test tests/context-observation.test.ts`에서 입력 장치·배율·언어·수량을 역순으로 바꾸면 전체와 증분의 구독자 호출 순서가 달랐다(`red-order.log`). 최종 값만으로 드러나지 않는 차이다. 컴파일 시 선언 순번을 보존하고 변경된 키와 공급자만 정렬한다. 내부 평가·무효화 경로는 그대로 관측할 수 있다.
- `npm run test:context` 44/44와 `npm run check` 통과(`stage8-order*.log`). 다음은 처음에 등록돼 있지 않았던 `npm run bench:context`(`red-bench.log`)를 구현하고 동일 시드로 전후를 측정한다.

## 2026-12-23 03:34 KST · 7단계 · 편집기와 세 경로 일치 통과

- `packages/editor`에서 ‘도구 추가 → 컨텍스트 · 번역’으로 분리한 사본을 연다. 범위 계층·공급자·활성/비활성 입력·영향 경로, 언어별 결과, 원문과 번역 이력, JSON/YAML 입력과 JSON 다운로드를 제공한다. 사본 수명은 패널 인스턴스와 같다.
- 첫 실패는 도구 미등록(`red-editor.log`)이다. 첫 통과 캡처에서 전역 header 스타일 때문에 밝은 카드 제목이 어두워졌다. 이를 수정하고 회귀 검사를 추가했다. `npm --prefix packages/editor run test:context` 두 번 통과. `artifacts/editor/browser-w8miln`의 `contexts.png`, `translations.png`, `parity.json` 등에서 확인한다. 첫 캡처는 `browser-meAcUj`다. 언어 ko, 플레이 정지, 입력 0, 월드 버전 0, 세대·설치·뷰 인스턴스 1이 모두 유지됐다.
- SDK·CLI·편집기에서 v1 배율 9의 `context.range`와 경로, 일본어 범위 영문 재정의 결과가 같다. 상속 복원, 중복 거절, 검수본 가져오기 후 사본을 대조했다. 파일 읽기 중 닫기와 세대 교체 등 패널 검사 4/4, 편집기 타입 검사 통과. ES2023에 없는 시험용 `Promise.withResolvers`는 실제 파일 비동기 읽기로 대체했다.
- 다음 명령은 `npm run bench:context`다. 8단계에서 동일 입력에 대한 전체/증분 경로와 실제 자원·화면 계측을 대조한다. 9단계 및 최종 배포 빌드 회귀는 남아 있다.

## 2026-12-23 03:28 KST · 7단계 · CLI 연동과 교환 형식 통과

- `packages/cli/src/context-tools.ts`가 기존 `get context`를 유지하면서 컨텍스트·번역 작업을 공통 서비스로 넘긴다. 별도 문서에만 적용하고 `--pass-through`로 다음 명령에 전달한다. 원본 파일과 실행 세션의 바이트를 비교했다.
- `node --import tsx --test packages/cli/tests/context.test.ts packages/cli/tests/ui.test.ts` 6/6, CLI 스키마 검사 1,159개 컴파일·정상 1,760건·거절 1,967건, CLI·루트 타입 검사 통과. 최초 미지원 명령을 해결했고 병행 중이던 worlds 타입 오류도 재검사에서 해소됐다. `stage7-cli-recheck{1,2,3}.log`, `stage7-checked-schemas.log`, `tools/{inspect,trace,override,reject}.json`에 근거를 남겼다.
- 다음 명령은 `npm --prefix packages/editor run test:context`다. 실제 편집기와 SDK·CLI의 판정을 비교한다.

## 2026-12-23 03:22 KST · 7단계 · 공통 검사 서비스 통과

- `everlight-engine/context-tools`의 `openContextTools`가 불변 문서, 기준 버전과 호스트 권한을 분리한다. 미리보기 변경은 지정한 범위와 영향을 받는 자손이 모두 미리보기일 때만 허용한다. 검수본 가져오기는 새 실행 전체가 정상적으로 연결된 뒤에 교체한다.
- 최초 모듈 누락(`red-workbench.log`)을 재현한 뒤 SDK 3/3, `npm run test:context` 43/43과 대상 타입 검사 통과. `OUT=artifacts/reactive-context/run.wgCidorp/tools npm run demo:context -- --text-only`로 같은 예제의 `context.json`을 내보냈다. 전체 검사에는 병행 중인 `worlds/manager.ts`의 입력 타입 오류만 남았다(`stage7-check.log`).
- 다음 명령은 `node --import tsx --test packages/cli/tests/context.test.ts`다. 기존 `get context`와 호환되는 CLI를 추가하고 편집기에서 같은 요청과 응답을 검증한다.

## 2026-12-23 03:18 KST · 6단계 · 실제 브라우저와 자원 수명 통과

- [실행 예제와 자산 출처](../../examples/reactive-context/README.md), `src/game-ui/media.ts`, `tests/context-browser.mjs`를 추가했다. `npm run test:context` 40/40, 예제·컨텍스트 타입 검사 통과. 전체 타입 검사는 새 병행 시험 `multi-world-workers`의 아직 없는 모듈·타입 참조로 다시 실패해 최종 검사에서 재시도한다(`stage6-check.log`).
- `OUT=artifacts/reactive-context/run.wgCidorp/browser npm run test:context:browser` 5/5를 두 번 확인했다. Chrome 159.0.8154.113, Apple M1 Max ANGLE Metal, 2D Canvas enabled, Asia/Seoul. `browser/index.html`은 배포 형식 로컬 실행본이고 `browser/browser.json`은 환경, 크기, 음성 사건과 실패 경로다. 첫 합성 후 같은 `VOICE_DIR`을 재사용했다.
- `inventory.png`, `settings.png`, `pending.png`, `after.png`, `narrow.png`를 직접 열어 보았다. 360px에서 한국어 안내 줄바꿈과 자막 정렬, 준비 중 선택기의 표시 시점을 고친 뒤 다시 캡처했다. 독일어 150%, 아랍어·숫자, 일본어 200%, 로드 실패와 대체, 터치·키보드·접근성 트리, 발화 끝까지 자원 유지와 마지막 참조 반납을 확인했다. 언어별 전문 번역 검수와 사람의 음질 평가는 하지 않았다.
- 다음 명령은 `node --import tsx --test tests/context-workbench.test.ts`다. 7단계의 공개 서비스와 CLI·편집기, 8~9단계 및 전체 검증이 남아 있다.

## 2026-12-23 03:08 KST · 6단계 · 자원 변형 선택 통과

- `variant`가 유한한 조건 조합을 검사하고 구체성 → 우선순위 → 대체 순으로 기존 `select` 식에 결합한다. 가장 높은 순위가 같으면 해당 선언 경로와 일치한 조합을 빌드 오류로 돌려준다. 예제 이미지에 언어와 품질 축을 사용했다.
- `node --import tsx --test tests/context-{variants,inventory,presentation}.test.ts` 14/14, 대상 타입 검사 통과(`red-variants.log`, `stage6-variants.log`). macOS의 `say`는 샌드박스에서 0초 WAV를 반환했다. 로컬 음성 서비스 접근을 허용해 Yuna 1.729초를 확인했다. 합성본은 로컬 증거 폴더에만 둔다.
- 다음은 `node examples/reactive-context/build.mjs`로 독립 실행 예제를 생성해 실제 폰트·이미지·음성 로더와 화면을 검사한다.

## 2026-12-23 03:06 KST · 5단계 · 게임 질의와 세 화면 통합 통과

- `examples/reactive-context`의 Forge 게임에서 `iron_sword` 수량 뷰 하나를 구독한다. `localizeUI`로 같은 원문·참조를 공개 선언과 기존 UI 트리로 낮추고 `bindScreen`이 화면당 한 번 구독한다. Screen과 Canvas가 같은 버전의 글자 배치·포커스·접근성 이름·입력 영역을 사용한다.
- 첫 실행은 예제 모듈 누락으로 실패(`red-inventory.log`). `npm run test:context` 38/38, `npm run test:ui` 48/48 통과(`stage5.log`, `stage5-ui.log`). 인벤토리 1~9는 각각 세 화면에서 출발한다. 지연 시험은 영어 자원을 먼저 반납해 콜드 로드를 재현한다. Impact는 언어 전환 유무에 따라 아홉 명령, 4건의 접촉, 오류와 전체 저장본이 같았다. 세 선언 형식과 글자 묶음·줄바꿈도 대조했다.
- 병행 변경 중 발생했던 testing 모듈 참조·타입 오류는 현재 작업 트리에서 해소됐다. `npm run check`와 격리한 코어 선언 빌드도 재통과했다(`stage5-recheck.log`, `stage5-core-recheck.log`).
- 여기까지는 메모리 화면과 통제된 공급자를 썼다. 다음 명령은 `node --import tsx --test tests/context-variants.test.ts`다. 6단계 실제 자원과 브라우저 입력·렌더링, 7~9단계 및 최종 검증은 남아 있다.

## 2026-12-23 02:58 KST · 4단계 · 카탈로그와 문장 검증 통과

- `src/engine/localization`과 패키지 진입점에 의미별 추출, 명시적 공유·이동, 영구 ID와 버전 이력, 번역 교환·검수, 언어 대체, 인자별 문장 연산을 추가했다. 잘못된 가져오기는 원본을 전혀 바꾸지 않는다.
- 모듈이 없던 최초 재현은 `red-catalog.log`다. `npm run test:context` 25/25(로컬라이징 8건), `tests/game-data.test.ts` 6/6 통과. Node 24.18.0, ICU 78.3, tz 2026b, 미국 동부 시간대와 그레고리력으로 확인했다.
- `stage4-check.log`의 잘못된 시험 인자 타입을 고쳐 컨텍스트 시험 전체의 타입 검사를 통과했다. 같은 시점의 `testing/calculation` 누락과 `multi-world-scenes` 참조 오류는 병행 변경으로 분리하고 전체 검사와 코어 빌드는 다시 확인한다.
- 다음 명령은 `node --import tsx --test tests/context-inventory.test.ts`다. 한 게임의 수량 질의와 실제 Screen 세 개를 연결한다.

## 2026-12-23 02:52 KST · 3단계 · 일괄 변경과 자원 수명 통과

- `scope.preview`에서 준비한 후보를 안전한 경계에서 확정한다. `transitions`는 마운트별 자원과 진행 중인 요청을 관리한다. `runTask` 재시도, 대체 후보, 마지막 소비자 해제, 확정 후 통지 실패, 늦은 응답, 표시 준비 중 게임 입력 변경, 별도 범위와 대기열을 시험했다.
- `npm run test:context` 17/17, `node --import tsx --test tests/composition-tasks.test.ts` 4/4 및 코어 선언 빌드 통과(`stage3.log`, `stage3-tasks.log`). 로더와 시간은 통제된 시험용이다. 실제 자원과 브라우저는 6단계에서 확인한다.
- 다음 명령은 `node --import tsx --test tests/context-localization.test.ts`다. 원문과 영구 ID 대응표, 가져오기 거절과 언어별 문장 선택을 구현한다.

## 2026-12-23 02:48 KST · 2단계 · 범위와 상속 통과

- `everlight-engine/context`가 입력, 파생식과 분리된 실행을 제공한다. 공급자 변경은 스냅샷에 남기고 같은 값의 관찰자 통지는 억제한다. 기존 구독 해제·진단과 단위 연산을 사용했다. 단순 수치 신호는 동일 값 고정과 해제에 따른 공급자 변경을 나타낼 수 없어 범위별 지역 값의 존재를 따로 보존한다.
- `npm run test:context` 11/11 통과(`stage2.log`). 기준선의 첫 실패 재현을 포함해 생성 세대, 잘못된 부모·권한, 0과 false, 프로필 복원, 시드 17의 상속 변경 250회 확인. `npm run check`와 임시 출력 폴더를 쓴 코어 선언 빌드 통과.
- 다음은 `tests/context-transaction.test.ts`로 비동기 준비, 취소·확정, 통지 실패와 정리를 검증한다. 3~9단계와 최종 검증은 남아 있다.

## 2026-12-23 02:45 KST · 1단계 · 반응형 평가 통과

- `src/engine/context/{schema,compile,graph}.ts`에 의미 타입·단위, 등록 연산 버전, 조건부 읽기, 실패 시 기존 연결 보존을 구현했다. `tests/context-reference.ts`는 원본 선언을 매번 해석한다. 시드 19127의 변경 500회에서 분기·값·제공자와 순환 거절을 대조했다.
- `node --import tsx --test tests/context-evaluation.test.ts tests/composition-{signal-observation,aggregation}.test.ts` 24/24 통과(`stage1.log`). 코어와 해당 시험 타입 검사 통과. 프로필과 자원 효과는 아직 연결 전이다.
- 다음 명령은 `node --import tsx --test tests/context-scope.test.ts`다. 부모와 같은 값의 재정의와 출처만 바뀌는 경우를 검증한다.

## 2026-12-23 02:41 KST · 변경 전 기준선

- 시작 커밋 `dfb75c50`, Node.js 24.18.0, npm 11.16.0. 작업 트리의 씬·렌더러·게임 예제·헌법 등 기존 변경과 이 피처의 기획 문서를 구분했다. [실행 지시](../reactive-context-development-prompt.ko.md)의 1~9단계와 최종 검증은 아직 진행 전이다.
- 증거는 `artifacts/reactive-context/run.wgCidorp/`에 둔다. 변경 전 `baseline.status`와 `baseline.head`, 기준선 시험 38/38, `npm run check`, `test:schemas`(64개), `test:ui`(48/48), CLI·에디터 타입 검사를 확인했다. `test:network`는 샌드박스의 루프백 차단으로 5건 실패한 뒤 로컬 서버를 허용해 47/47 통과했다.
- `before.json`에 [기존 화면](../features/reactive-context/development.ko.md)의 철검·수량 2·장착 이름과 포커스 확인 후 보낸 `equip` 한 건, Impact 명령 9건을 기록했다. 체력 순서는 100, 100, 75, 50, 50, 50, 25, 0, 0이다. 접촉 사건은 75, 50, 25, 0이며 거절과 실패 코드는 `target.shielded`, `emitter.fault`, `target.depleted` 순이다.
- 첫 재현 명령은 `node --import tsx --test tests/context-scope.test.ts`다. 부모와 같은 값의 고정 시험은 `src/engine/context`가 없어 실패했다(`red-scope.log`). 다음 작업은 선언 컴파일과 증분 평가, 범위별 값의 출처 확인이다.
