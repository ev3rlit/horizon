# Everlight Editor · 게임 제작 패널 개발 기록

## 2026-12-20 18:47 KST · P7 · 통과

- **바로 실행** · [로컬 macOS arm64 Editor.command](../../../artifacts/editor/game-authoring-panels/build-Ok9JcY/source/artifacts/everlight-engine-0.2.0-darwin-arm64/Editor.command)를 실행하고 [완성 예제](../../../artifacts/editor/game-authoring-panels/p7-distribution/Everlight-Panels.zip)를 새 폴더에 푼다. **폴더 열기 → Completed/B → 캔버스 → 실험실 화면 → 새 탭에서 열기**. ⌘K에서 `vitals-1`을 찾고 **플레이 시작 → 피해**를 한 번 누르면 Skiff 80, Raft 100이다. **재시작** 후 100. [처음부터 만들기](../../../packages/editor/AUTHORING.ko.md) · [공유 파일](../../../packages/editor/examples/vitals.library.yaml) · [개발 구조](../../../packages/editor/PANELS.ko.md).
- **인수 완료** · P1~P7 및 C1~C5 통과. [단계별 증거와 재현 명령](../../../artifacts/editor/game-authoring-panels/p7-verified/README.ko.md) · [실제 패널 제작](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/A/composer-ready.png) · [프로젝트 B에 재연결](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/B/rebound.png) · [원본과 v2](../../../artifacts/editor/game-authoring-panels/panel-examples-standalone-ZSgZ4T/B-version.png) · [초기값을 115로 저장하고 다시 연 결과](../../../artifacts/editor/game-authoring-panels/panel-launcher-standalone-BAwruL/resumed-damage.png). 초기값과 실행값을 분리하고, 한 번의 입력·두 개 구독·닫은 뒤 구독 0개를 확인했다. 프로젝트 폴더·개인 프로필·공유 파일을 분리한다. 브라우저에서는 월드와 배치를 각각 저장하고 연다.
- **검증** · [고정본](../../../artifacts/editor/game-authoring-panels/p7-verified/build.log)은 루트·에디터·CLI 타입, 에디터 105, 프로젝트 65, 엔진 861, CLI 17로 총 1,048개와 빌드·패키징 통과. [현재 체크아웃 교차 검사](../../../artifacts/editor/game-authoring-panels/p7-verified/live.log)는 동일 3종 타입과 105+65+877+17=1,064개 통과, 실패·건너뜀 0개. 에디터 및 수정 호스트 소스가 고정본과 일치했다. 병렬 변경으로 검사 시작 HEAD e11929f와 종료 674479c가 다르다. [인수 결과](../../../artifacts/editor/game-authoring-panels/p7-verified/proof.json)에서 동일 ASAR의 9종 23개 성공 프로세스를 검증했다. [호스트 확인](../../../artifacts/editor/game-authoring-panels/p7-verified/host.json)에서 WebGPU와 WebGL 2 각각 A→B 4프로필·단일 이벤트·동일 YAML, [320px](../../../artifacts/editor/game-authoring-panels/build-Ok9JcY/source/artifacts/editor/game-authoring-panels/browser-Ers1uI/damage-320.png)부터 1200px과 로컬 서명을 대조했다. 에디터 브라우저 기본 6종, 프로덕션 8종, WebGL 2 추가 3종 통과. Studio·Player 각 3회, 같은 장면의 최대 픽셀 차이는 0이다.
- **작업 범위** · packages/editor 및 desktop/{editor-preload,files,project,project-io}.cjs와 이 기록. 기본·사용자 패널은 같은 선언·등록·버전·구성 경로를 사용한다. 호스트 전용 GPU·원문 렌더러는 어댑터로 유지하고 파일에서 포함할 수 있는 패널은 공통 컨트롤로 선언한 패널로 한정한다. 엔진·CLI·desktop/main.cjs의 다른 세션 변경은 보존했다. 이번 요청에서 커밋·푸시·배포를 하지 않았다.
- **잔여 위험** · 고정본의 초기 실행 3건은 quit 후 120초 내 프로세스가 끝나지 않아 실패했고 해당 명령은 변경 없이 재통과했다. 원인은 미확정이다. [화면 잠금](../../../artifacts/editor/game-authoring-panels/p7-verified/session-lock.log)으로 해당 빌드의 시스템 선택창 직접 조작, Windows·Linux 실기와 배포 서명·공증은 미실행이다. 파일 바꾸기 직전 검사와 기존 파일 rename 사이의 경쟁 가능성은 남는다. 사용자 프로필과 실행 파일을 유지하려면 같은 실행기를 사용한다.
- **다음 세션** · 이 체크아웃에서 `node artifacts/editor/game-authoring-panels/p7-verified/verify.mjs && node artifacts/editor/game-authoring-panels/p7-verified/check-host.mjs`로 재판독할 수 있다. 새 인수는 `PANELS_EVIDENCE=1 NATIVE_GPU=1 EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-Ok9JcY/source" npm --prefix packages/editor run test:panel-acceptance`. 새 증거의 verified.json에서 PID 5개와 profiles 3, A·B의 headless.json에서 100 → 80 → 100을 확인한다. 산출물이 없으면 [격리 빌드 절차](../../../packages/editor/PANELS.ko.md#재현)부터 시작한다.

## 2026-12-20 18:42 KST · P7 · 진행 중

- [고정본 독립 재판독](../../../artifacts/editor/game-authoring-panels/p7-verified/proof.json)에서 에디터 독립 앱 9종 23개 PID가 모두 같은 서명된 로컬 패키지의 ASAR를 로드한 것을 확인했다. 창 닫힘은 117~157ms. 23개 모두 종료 코드 0, 신호 없음, 수집한 오류 0. [대조 스크립트](../../../artifacts/editor/game-authoring-panels/p7-verified/verify.mjs)와 [명령](../../../artifacts/editor/game-authoring-panels/p7-verified/audit.cmd)으로 재검사한다. 이전 세 번의 120초 초과를 earlierFailures에 남겼다. p7-verified-serial/game-authoring.log에서 YAML 저장 이후 종료가 다시 지연됐고, [별도 실행](../../../artifacts/editor/game-authoring-panels/p7-verified-isolated/game-authoring.log)은 YAML·JSON 각각 별도 프로세스에서 100 → 80 → 100과 미편집 원본을 확인하고 986ms·1074ms로 종료했다.
- [일반 실행](../../../artifacts/editor/game-authoring-panels/panel-launcher-standalone-BAwruL/observed.json)에서 100 → 80, 초기값 115로 바꿔 저장 후 [다시 실행](../../../artifacts/editor/game-authoring-panels/panel-launcher-standalone-BAwruL/resumed-damage.png)하면 115 → 95이고 Raft는 계속 100이었다. [완성 예제](../../../artifacts/editor/game-authoring-panels/panel-examples-standalone-ZSgZ4T/examples.json)와 [프로젝트 B v2](../../../artifacts/editor/game-authoring-panels/panel-examples-standalone-ZSgZ4T/B-version.png)도 사용자가 실행하는 Editor.command와 깨끗한 프로필 2개로 검증했다. p7-verified/compare-examples.log에서 기존 ZIP과 새 실행본의 프로젝트 파일 7개가 모두 같다. 측정용 창과 일반 실행 창을 구분했다.
- 별도 대조로 [프로젝트 없는 시작 화면](../../../artifacts/editor/game-authoring-panels/empty-profile-standalone-34q15x/idle.json)에서 미저장·게임·구독이 없을 때의 종료도 확인했다. OS의 quit 뒤 약 10.4초 후 코드 0. 잠긴 사용자 화면에 접근하지 않았다. [세션 상태](../../../artifacts/editor/game-authoring-panels/p7-verified/session-lock.log). 프로젝트 선택창 응답과 다운로드 대상만 지정했고 실제 앱 UI, IPC, 테스트 폴더와 개별 프로필을 썼다.
- 다음은 고정본에서 GL=1 NATIVE_GPU=1 PRODUCTION=1 PANELS_EVIDENCE=1 npm --prefix packages/editor run test:library-browser. WebGL 2에서도 대상 두 개가 [80, 100]이고 원본과 v2가 모두 남아야 한다.

## 2026-12-20 18:37 KST · P7 · 진행 중

- [인수 5회](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/electron.json)는 기존 시한과 GPU 옵션을 유지해 순차 실행한 p7-verified-serial/panel-acceptance.log에서 통과했다. PID 59422, 59519, 59537, 59601, 59623. 창을 닫고 349~5330ms 내 정상 종료했다. A와 프로필을 다른 위치로 옮긴 상태에서 B와 세 번째 프로필로 재실행했다. [A의 실행값](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/A/after-restore.json)과 [B의 실행값](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/B/rebound.json)은 각 2개 구독에 1회 입력, 대상별 [80, 100]. 저장 파일은 원본 100이고 [B의 새 버전](../../../artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1/B/versions-after-restart.json)은 이전 버전과 함께 유지된다.
- p7-verified/project-acceptance.log에서 두 형식 모두 분할·활성 탭·대상·저장 후 값 510/470과 정상 종료를 검증했다. p7-verified/recipe-resume.log의 C5는 3회 실제 시작, 재실행과 다른 프로젝트 대상 교체까지 통과했다. 가장 긴 종료 시간은 115817ms였다.
- p7-verified/published-example.cmd의 zsh 변수 path가 PATH와 겹쳐 파일 비교를 중단했다. 변수명을 바꾼 [zip-and-projects.log](../../../artifacts/editor/game-authoring-panels/p7-verified/zip-and-projects.log)에서 실제 인수 원본과 프로젝트별 월드·패널, CLI 프로젝트 검증, 캔버스 입력 2개, ZIP 8개 항목을 검증했다. ZIP의 SHA-256은 211fc7adec0bdcb6e2e14a2bfe69550af5bb29eb44fd3b1288c4faa24ca0db40.
- 다음 재현은 PANELS_EVIDENCE=1 EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-Ok9JcY/source" npm --prefix packages/editor run test:panel-examples -- "$PWD/artifacts/editor/game-authoring-panels/acceptance-standalone-7fL6p1". 측정 모드 없이 A·B에서 각각 [80, 100]과 B의 v2를 확인한다.

## 2026-12-20 18:34 KST · P7 · 진행 중

- [고정본의 브라우저 기본 회귀](../../../artifacts/editor/game-authoring-panels/p7-verified-regression/dev.log) 6/6. [제작 화면](../../../artifacts/editor/game-authoring-panels/build-Ok9JcY/source/artifacts/editor/game-authoring-panels/browser-Hp9vQF/A/composer-ready.png)과 [B의 실행값](../../../artifacts/editor/game-authoring-panels/build-Ok9JcY/source/artifacts/editor/game-authoring-panels/browser-Hp9vQF/B/rebound.png)을 직접 비교했다. 4개 프로필, 실제 Chrome 159.0.8154.108. WebGPU의 Skiff 80, Raft 100, 편집·실행 리비전이 모두 4다. p7-verified/format.log는 변경 범위 Prettier, git diff --check, 격리본과의 에디터 소스 및 변경한 호스트 4개 파일 비교 통과.
- [npm run test:desktop](../../../artifacts/editor/game-authoring-panels/p7-verified/desktop.log) 성공. 정식 패키지에서 Player와 Studio 각 3회, 1200×500 픽셀 차이 평균·최대 0. p7-verified/panel-debug.log에서 읽은 값은 100, 80, 100, 100, 125다. 별도 game-authoring은 YAML 독립 실행 100 → 80 → 100 뒤 종료 시한 초과라서 다시 시험한다.
- p7-verified/{45613,52656}.sample.txt와 해당 open.txt는 각각 Studio와 Editor의 종료 대기 시점 표본이다. 프로필에 DIPS 및 Code Cache 파일이 열려 있었고, workload.log의 1분 평균 부하는 153.53이었다. Studio도 창 닫기 후 4분을 넘겨 종료했으며 여러 경로가 지연된 원인은 확정하지 않았다. 다른 세션·시스템 설정·종료 제한은 변경하지 않았다. 병행 실행이 끝나면 같은 바이너리로 실패한 명령만 하나씩 반복하고, p7-verified/verify.mjs에서 기존 실패도 별도로 검증한다.

## 2026-12-20 18:30 KST · P7 · 진행 중

- build-Ok9JcY/source 고정본에서 [검사와 빌드](../../../artifacts/editor/game-authoring-panels/p7-verified/build.log)를 실행했다. 루트·에디터·CLI 검사, 에디터 105/105, 프로젝트 65/65, 엔진 861/861, CLI 17/17, 에디터 빌드와 독립 앱 패키징 통과. [프로덕션 Chrome 8종](../../../artifacts/editor/game-authoring-panels/p7-verified-browser/production.log)에서 별도 프로필 4개로 제작·재연결·버전 업그레이드 통과. 직전 고정본의 p7-final-browser에서 기존 공간형 에디터 25종 통과. [제작자 사용법](../../../packages/editor/AUTHORING.ko.md)과 [확장 및 영속화 구조](../../../packages/editor/PANELS.ko.md)에 구현 경계와 재현 방법을 적었다.
- 직전 build-ZlXa7k의 p7-distribution/project-acceptance.log와 현재 p7-verified/panel-acceptance.log에서 각각 JSON 재실행, A 재실행의 값 검증 후 종료 코드 검사 실패. acceptance-standalone-fqDKv2, acceptance-standalone-qQX6tS 하위 electron.json을 보면 창 닫기 157ms, 121ms 후 quit 이벤트까지 발생했지만 120초 내 프로세스가 끝나지 않아 기존 시험이 SIGKILL 처리했다. 정상 종료로 계산하지 않는다. P7 설정·충돌은 p7-verified/panel-conflicts.log에서 두 번 정상 종료.
- 다음 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-Ok9JcY/source" npm --prefix packages/editor run test:panel-acceptance. 별도 프로필로 앱 5회 모두 exit code 0과 ASAR 일치, A·B에서 각각 [80, 100]을 확인한다. 병렬 GPU 시험과 종료 대기 시간을 따로 살핀다.

## 2026-12-20 18:23 KST · P7 · 진행 중

- 갱신된 물리 구현에서 p7-release-checks/physics-current.log 11/11, p7-current/{root,engine}.log 루트 검사 및 858/858. build-ZlXa7k/source 복사 시점에 새 접선 테스트 한 건이 추가돼 p7-distribution-checks/engine.log 858/859, 이후 p7-current/physics.log에서 해당 건을 포함한 19/19 통과. 엔진 소스와 시험은 다른 세션이 작성했다. 소스 일치를 위해 build-Ok9JcY/source를 고정하고 p7-verified/build.cmd 순서로 재검사한다.
- p7-release-browser/production.log의 직전 빌드에서 PRODUCTION=1과 NATIVE_GPU=1의 Chrome 8종 성공. p7-release/electron.log의 독립 앱 6종 성공. 기존 Project Explorer의 YAML, JSON 저장과 분할·탭·고정 복원도 통과. p7-distribution/desktop.log에서 npm run test:desktop 실기 Studio와 Player 각 3회, 1200×500 비교의 최대 픽셀차 0. launchers.log에 측정 기능을 끈 Editor.command 4회 통과. panel-launcher-standalone-ui6NPr/observed.json에서 100 → 80, 저장 후 115 → 95, Raft 100.
- [바로 쓰는 두 프로젝트와 공유 파일](../../../artifacts/editor/game-authoring-panels/p7-distribution/Everlight-Panels.zip)은 tests/panels/examples.mjs가 실제 저장본을 사용해 복원했다. 새 프로필 두 개에서 파일을 그대로 유지한 채 두 게임을 실행하고 B의 v2도 추가했다. [실행값과 정상 종료](../../../artifacts/editor/game-authoring-panels/panel-examples-standalone-1341yA/examples.json), [재현](../../../artifacts/editor/game-authoring-panels/p7-distribution/examples.cmd), [프로젝트별 CLI 검증과 압축 무결성](../../../artifacts/editor/game-authoring-panels/p7-distribution/complete-files.log). 두 프로세스 종료 시간은 79초와 10초였다. 실습용 원본과 완성 예제 폴더를 분리한다.
- 다음은 p7-verified/build.cmd로 고정한 빌드의 인수와 프로덕션 브라우저를 반복하고 일반 회귀 명령·종료 코드, 증거와 사용법을 한 곳에 정리한다.

## 2026-12-20 18:17 KST · P7 · 진행 중

- CanvasLibrary의 캔버스 제작본 내보내기, 프로젝트 파일이 열기 시점에 읽기 전용일 때의 안내와 저장 시점 권한 재검사를 연결했다. p7-canvas-recovery-red/app.log에서 누락된 내보내기를 재현하고 p7-canvas-recovery/app.log에서 검토 화면이 뜨기 전에 대상 목록을 읽는 시험 문제를 찾았다. 대상 항목을 기다려 west-guard로 지정한 p7-canvas-recovery-retry/app.log 통과. panel-conflicts-dev-URmNwt/{canvas.library.json,before-import.png,recovered.json}에 패널 v1·v2, 새 캔버스와 대상 설정이 남는다.
- p7-release/build.log에서 build-7nxKKH/source의 npm --prefix packages/editor run build 및 npm run package:desktop 성공. p7-release-checks에 루트·에디터·CLI tsc, 단위 105/105, 프로젝트 65/65, CLI 17/17, 가이드의 canvas check → tabs → check, 포맷 수정 후 format.log와 git diff --check 통과.
- p7-release-checks/engine.log에서 854/857. 새로 추가된 병렬 물리 테스트의 좌표 오프셋, 먼 거리의 서로 다른 벽, 접선 처리 3건 실패. 격리본에서 node --import tsx --test tests/composition-controller*.test.ts만 실행한 physics-isolated.log에서도 8/11로 동일하다. 엔진은 읽기만 하고 변경된 최신 작업 트리로 별도 회귀한다.
- p7-release/panel-acceptance.log 독립 앱 5회, 프로필 3개, 등록·공유·재연결·새 버전과 A 경로 분리 통과. acceptance-standalone-DqDJmb/electron.json에서 모든 ASAR와 로드 해시가 같고 종료 코드와 오류 수는 0이다. p7-release/panel-conflicts.log, panel-debug.log도 통과했다. 재현은 EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-7nxKKH/source" PANELS_EVIDENCE=1 NATIVE_GPU=1 EDITOR_MODE=standalone npm --prefix packages/editor run test:panel-acceptance. 다음은 일반 실행과 완성본 검증, 프로덕션 브라우저 및 npm run test:desktop이다.

## 2026-12-20 18:11 KST · P7 · 진행 중

- p7-compatibility-red/chrome.log에서 대상 Pier에 Hull이 없어도 등록 버튼이 활성화되는 문제를 재현했다. src/ui/LibraryExchange와 panels/library에서 입력 완료 시 대상별 검토를 선행했다. p7-compatibility/chrome.log와 p7-missing-red/model.log에서 사라진 대상의 배열 위치 -1이 진단 경로에 사용돼 schema.invalid로 표시됐다. panels/{controls,game}는 누락된 이름으로 위치를 가리킨다. p7-compatibility-fix/model.log 11/11, chrome.log에서 test:authoring-responsive와 test:library-browser 통과. browser-ljDB58/incompatible-320.png에 vitals-2-target · Pier · Hull 오류, browser-0VEoOp/{A,B}에 Chrome 별도 프로필 4개 재현 결과가 있다.
- p7-inspection/red.log의 반복 컴파일을 재현하고 panels/{definition,controls}에서 선언 검증을 통과한 불변 객체의 읽기 계획만 약한 참조로 재사용했다. Node 24.18.0에서 내장 패널 8개 × 50회, 값 1,600회 읽기 7표본 중앙값은 p7-inspection/numeric-before.log 22.074ms, numeric-after.log 1.461ms. 렌더링·GPU는 측정 범위 밖이다. 첫 before.log의 문자열 합산 오류 후 명시적으로 숫자로 변환한 동일 스크립트를 전후에 사용했다. checks.log에서 타입과 에디터 단위 105/105 통과.
- 재현은 node --import tsx --test packages/editor/tests/{composer,controls,library}.test.ts. 다음은 소스가 겹치지 않는 새 격리 빌드와 독립 앱·프로덕션 브라우저·전체 요구 회귀다.

## 2026-12-20 18:08 KST · P7 · 진행 중

- p7-settings-red/{models,inputs,close}.log에서 값 표시 순서에 따른 속성 타입 충돌, 잘못된 범위 입력의 미리보기 부재, 미완성 패널을 월드와 함께 저장할 수 있는 것처럼 보이는 닫기 안내를 재현했다. p7-settings-typed/model.log에서 타입과 범위 검증 후 남은 설정 초안 경로를 분리했다.
- src/panels/{settings,composer,controls}, src/model/{registry,editor,pending}, src/ui/{ControlPanel,ProjectActions}에 입력별 제약과 미리보기·취소·적용, 포함된 패널의 속성 보존, 보호되는 초안의 닫기 안내를 반영했다. p7-settings/model.log 14/14, checks.log 타입과 103/103 통과. p7-settings/chrome.log의 test:panel-settings, test:composer, test:controls 성공. browser-V3rNut/{design.png,incomplete.png,preview.png,isolated.png,settings.editor.json}에 숫자·토글·목록·문자 설정, 두 인스턴스 격리와 배치 저장. close.log의 test:panel-conflicts와 panel-conflicts-dev-ZAecLF/pending-close.png에서 실제 창 닫기 취소와 실패 후 복구 검증.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:panel-settings. 다음은 연결 입력이 모두 채워져도 실제 선택한 대상과 속성이 맞지 않으면 등록 전에 표시하는지 확인한다.

## 2026-12-20 18:04 KST · P7 · 진행 중

- tests/panels/{steps,acceptance,author,conflicts}.mjs에서 별도 Node 프로세스로 디스크의 게임만 재실행하고, 작성 중인 패널 위에서 실제 BrowserWindow.close 및 취소를 검증했다. p7-independent/dev.log 통과. acceptance-dev-IOYdvd/{A,B}/headless.json에 관찰 PID 6025·6410, 100 → 80 → 100, 다른 대상 100, 원본 바이트 유지. panel-conflicts-dev-WOaVdu/pending-close.png에서 취소 후 초안 유지.
- 기존 독립 빌드 build-2OLtgf/source로 일반 사용자의 Editor.command를 측정 전역 없이 2번 시작했다. p7-independent/launcher.log, panel-launcher-standalone-DQrUmh/{import.png,pending.png,observed.json,resumed-damage.png,harbor.world.json,electron.json}. PID 8124에서 실습 B에 공유 파일을 연결해 100 → 80, 초기값을 115로 편집·저장. PID 8841에서 복구 후 115 → 95, 다른 쪽 100. 저장된 전체 JSON은 첫 초기값만 다르다.
- 재현은 PANELS_EVIDENCE=1 EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-2OLtgf/source" npm --prefix packages/editor run test:panel-launcher. 다음은 작성 중 닫기 안내와 사용자 패널 자체 설정의 제약 검증, 최종 빌드·회귀다.

## 2026-12-20 18:01 KST · P7 · 진행 중

- packages/editor/AUTHORING.ko.md에 코드 없이 실습하는 A·B 제작·복원·문제 해결과 배포 예제를 정리했다. p7-pins-red/model.log에서 엔티티와 월드 구조물 고정 대상 혼용 시 손실, 구형 배치를 열면 프로젝트 패널이 사라지는 사례를 확인했다. panels/{definition,composer,sheets,library}, model/{imports,editor,package,personal}, ui/{transfer,ComposerProperties}, host/projects에서 타입과 프로젝트 선언을 보존했다. p7-pins-retry/model.log 8/8.
- p7-portable-red/model.log의 공유 묶음 변환·자유 텍스트 문제를 scripts/canvas.mjs, src/panels/library.ts와 LibraryExchange에서 수정했다. p7-portable/model.log 6/6. p7-layout/responsive.log에서 320px 상단 38px 넘침, p7-mobile-red/browser.log의 제작기 본문 겹침을 확인했다. composer.css, library.css와 tests/panels/responsive.mjs 반영 후 p7-mobile/browser.log의 test:responsive와 test:authoring-responsive 통과. browser-2L121D/{damage-320.png,composer-start-320.png,review-320.png,geometry.json}에서 320·375·768·960·1200px 너비의 헤더와 본문 간격 24px, 입력 4개 연결, 80/100, v2 저장까지 확인했다.
- p7-root-regression/{root,cli,engine,author}.{cmd,log,exit}에 npm run check, npm --prefix packages/cli run check와 지시문 5절 엔진 843/843, CLI 17/17. p7-editor-regression/{editor,unit,project}에서 에디터 타입 검사, 단위 101/101, 프로젝트 65/65. p7-desktop-web/regression.log에서 Chrome test:tools, special, play, commands, canvases, roundtrip 모두 종료 코드 0.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:authoring-responsive. 다음은 A·B 저장 파일의 별도 프로세스 실행 검증과 일반 실행 파일로 예제 가져오기·편집·재실행이다.

## 2026-12-20 17:49 KST · P7 · 진행 중

- p7-relink/{app,conflicts}.log, acceptance-dev-N5f9m2와 panel-conflicts-dev-u4m7XF에서 앱 7회 정상 종료. p7-package/build.log의 격리 빌드 build-2OLtgf/source에서 npm --prefix packages/editor run build, npm run package:desktop 통과. p7-package/acceptance.log의 test:panel-acceptance 및 test:panel-conflicts 독립 앱 모두 통과. macOS arm64, Electron 45, 네이티브 WebGPU. 자동 시험은 OS 폴더 응답과 다운로드 목적지만 지정했다.
- acceptance-standalone-6Ws8dk/electron.json에서 독립 ASAR 일치, 오류 0, PID 78986 → 82230 → 82767 → 83124 → 83221, 종료 코드 모두 0. A/{before,after,before-save,after-restore,everlight.library,personal}.json, B/{mapped.png,rebound.json,saved.world.json,everlight.authoring.json,versions-after-restart.json,clean-profile.json}. 완전히 종료한 뒤 복원 시 구독 0, 실행 시 2개, 피해 1회에 해당 대상만 80, 양쪽 원본 100. A와 개인 프로필을 옮긴 후 B에서 새 버전과 원본 재실행. panel-conflicts-standalone-gClUiZ/{readonly.png,conflict.png,draft.library.json,recovered.json}에 충돌 후 내보내기와 새 프로필 복구.
- 개발 앱 종료 최대 75.9초, 독립 인수 5회 중 창 닫기 127~181ms, 종료 최대 63.3초. 마감 시간 변경이나 앱 강제 종료 없이 완료했다. p7-package/78986-{sample,second}.txt의 두 관찰에서 macOS 파일 속성 조회와 fsync 대기가 있었으나 원인은 미확정. 독립 실행 재현은 EDITOR_BUILD_ROOT="$PWD/artifacts/editor/game-authoring-panels/build-2OLtgf/source" EDITOR_MODE=standalone NATIVE_GPU=1 PANELS_EVIDENCE=1 npm --prefix packages/editor run test:panel-acceptance.
- packages/editor/examples/vitals.library.yaml은 Chrome GUI로 내보낸 파일이다. p7-example-red/example.log에서 도구 부재 확인 후 scripts/authoring-sample.mjs 구현. p7-example/{example,exercise}.log에 생성·덮어쓰기 거절·엔진 검증과 CLI validate project 2회 성공. 다음은 npm --prefix packages/editor run sample:authoring -- "$PWD/Panel Lab"으로 새 실습 폴더 생성, 사용 가이드와 전체 회귀 검증이다.

## 2026-12-20 17:44 KST · P7 · 진행 중

- src/ui/{LibraryExchange,PanelComposer,CanvasLibrary}와 src/panels/{library,candidates}에서 단일 캔버스·패널의 의존성 내보내기, 공유 검토, 이름 재연결, 등록 전 대상별 속성·이벤트 검증을 구현했다. p7-scoped-red/test.log의 선택 내보내기 부재를 재현한 뒤 p7-scoped/test.log 3/3, p7-share/checks.log 에디터 타입과 97/97, p7-share/restore.log Electron 기존 C5 재시작 통과.
- p7-gui/browser.log에서 저장 이름 변경으로 월드 참조 확인이 나타났고, app.log에서 탐색기 뒤로 이동한 복제 버튼을 확인했다. 월드 연결을 명시적으로 승인하고 도구 찾기로 다시 표시하도록 실제 입력 절차를 보완했다. p7-relink/browser.log Chrome 프로필 4개에서 전체 시나리오 통과. browser-UX17w4/A/{before-save.json,everlight.library.json,everlight.library.yaml,restored.png}, B/{mapped.png,rebound.json,collision.png,versions-after-restart.json}. Skiff/Hull/impact 1회 80, Raft 100, 원본과 새 버전 재실행.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:library-browser. 다음은 EDITOR_MODE=dev PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:panel-acceptance 및 test:panel-conflicts. 앱 5회 시작과 3개 프로필, A 경로 제거 후 B 단독 재실행, 실패한 저장 초안 복구를 확인한다.

## 2026-12-20 17:31 KST · P7 · 진행 중

- p7-red/{host,model}.log에서 패널 파일과 공유 명령 부재를 재현했다. src/panels/library, model/{package,personal,editor}, host/{project-host,projects}, desktop/{project,project-io,editor-preload,files}.cjs에서 프로젝트 고정 파일, 공개 선언 묶음, 월드별 대상·필드·이벤트 연결, 개인 탭을 분리했다. main.cjs와 엔진·CLI의 병렬 작업은 건드리지 않았다.
- p7-first/{checks,model,host}.log에서 tsc 및 96건, 공유·제작·캔버스 8건, 신규 파일 호스트 3건 통과. 저장 직전 매니페스트와 활성 세션, 파일 해시·식별자·권한을 확인했다. 심볼릭 링크, 다른 창이 만든 첫 파일, 읽기 전용, 디스크 부족, 다른 파일 지정과 외부 수정에 원본·등록 상태 유지.
- 재현은 node --import tsx --test packages/editor/tests/library.test.ts packages/editor/tests/project/library.test.mjs. 다음은 GUI에서 실제 저장·가져오기와 독립 앱 A → B 재연결을 검증한다.

## 2026-12-20 17:26 KST · P6 · 통과

- 도구 목록에서 새 패널·기존 선언 복제·새 버전을 열고 컨트롤과 부모 그룹, 크기, 입력과 명령을 편집한다. src/ui/{PanelComposer,ComposerProperties,Tools,ControlField,ControlPanel}, composer.css, src/panels와 미저장 보호를 연결했다. 특수 GPU 뷰·코드 도구는 어댑터를 유지하며 직접 포함은 공통 컨트롤로 작성한 패널에 허용한다.
- p6-gui/chrome.log에서 원본이 공간 가상화 범위 밖으로 이동한 뒤 조회가 실패했다. 실제 도구 찾기로 다시 연다. 스타일 충돌을 제거하고 포함 패널의 입력명을 표시했다. p6-retry/{checks,chrome}.log 에디터 타입 검사, 94/94, Chrome test:composer, test:controls, test:tools 통과.
- browser-zGpdfP/{composer-invalid.png,composer-ready.png,isolated.png,v2.png,nested-play.png,composed.json,original.world.json,composed.editor.json}. 입력 초안과 미리보기 보존, 제작 취소와 키보드 입력, Player 80 / Enemy 100, v4 입력 1회·구독 2개, 재시작, 초기값 검토·적용·되돌림, v1·v2·장비 점검 중첩을 확인했다. 아직 프로젝트 간 독립 공유는 P7 과제다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:composer. 다음은 node --import tsx --test packages/editor/tests/library.test.ts 및 node --test packages/editor/tests/project/library.test.mjs. 원본과 프로젝트 연결·개인 설정을 분리하고 외부 변경을 거부해야 한다.

## 2026-12-20 17:20 KST · P6 · 진행 중

- p6-red/model.log의 미구현 사례를 기준으로 src/panels/{composer,candidates,interaction} 및 ui/{ControlField,ControlPanel}에서 공통 요소, 편집 전용 이력, 입력·실행 분리, 버전 고정 의존성과 초기값 검토를 구현했다. P6에서는 패널을 메모리의 목록에 등록하고 P7에서 프로젝트 저장을 연결한다.
- p6-first/model.log 11건 통과, tsc에서 시험의 이전 단언으로 타입이 고정된 오류를 수정했다. p6-interaction/checks.log 에디터 타입 검사 및 94/94. 헤드리스에서 손상되지 않은 미리보기, 잘못된 입력, 간접 순환, Skiff 80 / Raft 100, 재시작 100을 확인했다.
- 재현은 node --import tsx --test packages/editor/tests/composer.test.ts. 다음은 도구 추가에서 빈 제작기를 열고 실제 GUI로 만들고 열기, 변경·중첩 저장을 확인한다.

## 2026-12-20 17:15 KST · P5 · 통과

- src/ui/{CanvasLibrary,BindingEditor,Tools}, library.css, scripts/canvas.mjs에서 캔버스 목록·미리보기·파생·독립 사본·포트 연결·교체와 같은 스키마의 오프라인 CLI를 제공한다. 도구를 선택해 기존 자유 배치·탭·도킹·그룹·포커스를 계속 쓴다. 설명선·선택 관계·게임 규칙의 저장 위치를 분리했다. 외부 CLI/엔진 수정 없음.
- C1~C4. p5-ui/checks.log에서 tsc와 91/91, p5-pass/chrome.log에서 test:recipes, test:canvases, test:roundtrip 통과. browser-oWHqZs/{roundtrip.json,twin.canvas.*,studio.canvas.*,all-tabs.yaml,studio-flat.json,graph.png,incompatible.png,compact.png}. GUI 저장본 두 종류 모두 JSON·YAML → scripts/canvas.mjs check 및 tabs → GUI에서 로컬 ID·탭 순서·선택 연결 대조. 서쪽 523과 동쪽 470, 배치 undo 후 게임 v1 유지, 잘못된 연결 거부. 좁은 창에서 7개 패널에 접근했다.
- C5. p5-resume/electron.log, canvas-resume-dev-WloweW/{electron.json,before.json,resumed.json,rebound.json,resumed.png}. Electron dev WebGPU 27882 → 28416에서 재시작 복원, 프로필이 다른 B 28670에서 두 대상을 서로 바꿔 재연결했다. 자동 시험은 폴더 선택 응답만 대체했다. 지금은 프로필 및 배치 파일로 재개하며 패널과 프로젝트별 설정의 별도 저장은 P7에서 검증한다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:recipes 와 test:recipe-resume. 다음은 node --import tsx --test packages/editor/tests/composer.test.ts 에서 구성 초안·중첩·출처와 실행 격리를 확인한다.

## 2026-12-20 17:10 KST · P5 · 진행 중

- p5-red/model.log에서 캔버스 합성 미구현을 확인했다. src/panels/{recipes,sheets}에 기본 월드·Gameplay 및 월드에서 파생한 첨탑 비교를 추가했다. 등록한 도구 스키마와 CLI Workspace를 재사용한다. 공개 입력은 이름으로만 공유하고 실제 대상과 도구 ID는 인스턴스 생성 시 결정한다.
- p5-first/model.log의 선택 격리 시험이 기존 Boreal 첫 선택과 같은 값을 지정하고 있어, 한쪽을 반드시 다른 값으로 바꾸고 반대쪽의 전후 값을 비교했다. p5-selection/model.log에서 C1~C4 모델·공통 패널 11/11 통과. 단위 검사는 앱 재실행을 포함하지 않는다.
- 다음 재현은 node --import tsx --test packages/editor/tests/recipes.test.ts 와 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:recipes. GUI로 저장한 원본을 에디터의 오프라인 CLI로 다시 읽고 탭 순서를 대조한다.

## 2026-12-20 17:05 KST · P4 · 통과

- src/panels/{playback,problems}, host/play-clock, ui/DebugPanels와 Editor·세션 수명에 문서별 실행 사본, 명령 입력 검증, 문제 위치 이동을 연결했다. 기본 재시작은 실행 당시 선언, 최신 적용은 지금 편집본을 쓴다. 엔진·CLI 소스 변경 없음.
- p4-red/debug.log의 기능 부재 후 헤드리스와 비교했다. 첫 Electron 실행에서 전환 확인창 처리 누락, 두 번째 실행에서 오류 전체가 선택되는 문제를 확인했다. p4-range/model.log의 최소 실패를 규칙 내부의 엔진 source.span으로 수정했다.
- p4-fix/{model,checks,electron}.log에서 에디터 tsc, 88/88, Electron WebGPU 통과. debug-dev-D2puhT/{recording.json,after.png,source.png,electron.json}에서 실행 100 → 한 번 전달 80 → 재시작 100, v3 유지와 최신 v4 125, 디스크 100, 마지막 닫기 및 문서 전환 후 구독 0, 잘못된 피연산자만 선택됨을 확인했다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:panel-debug. 다음은 node --import tsx --test packages/editor/tests/recipes.test.ts 에서 기본본 보존, 재합성, 버전과 배치 오류를 검증한다.

## 2026-12-20 16:57 KST · P3 · 통과

- 빈 게임에서 엔티티·초기값·조건부 효과를 GUI로 생성했다. Electron 45 dev / Apple WebGPU 두 프로필에서 실제 Cmd+S 저장 후 별도 엔진 프로세스가 YAML과 JSON을 각각 읽고 100 → 80 → 100을 확인했다. 비편집 월드의 전체 의미와 대조군·Manifest 바이트 및 배치가 유지됐다. 원문에 없는 컴포넌트를 입력하면 입력 상태와 이전 이력이 남고, 참조 중인 삭제에는 사용처가 나타난다.
- p3-gui/electron.log, author-dev-pz4UOV/{electron.json,yaml/,json/}의 visual-rule.png, bad-rule.png, saved.world.*, proof.json. 앱 96581·96754 / 판독 96747·96821. 두 앱 모두 정상 종료했다. 자동 시험은 OS 폴더 선택 응답만 대체했다.
- p3-gui/chrome.log, browser-1ornLJ/{copy.png,derive.png,alternate.world.json,editing.json}. 검색 입력의 세로 팽창을 고친 뒤 Skiff를 Raft로 복제하고 Hull을 60으로 변경한 뒤 계산값 120, 규칙 값 변경과 규칙·컴포넌트·엔티티 삭제까지 확인했다. 원본 Skiff.Hull 100과 기존 구조물 유지. 복잡한 규칙과 식은 보존 가능한 JSON 원문으로 편집한다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:game-edit 및 test:game-authoring. 다음은 node --import tsx --test packages/editor/tests/debug.test.ts 로 한 실행 사본의 입력 횟수와 재시작을 확인한다.

## 2026-12-20 16:55 KST · P3 · 진행 중

- p3-red/model.log에서 게임 편집 명령 부재를 재현했다. src/panels/{game,forms,game-tools}, ui/{GamePanels,GameFields}, model/{edit,editor,pending}에 도메인 합성, 폼, 게임 선택과 검증 경로를 연결했다. 게임 명령은 기존 Editor.edit/planWorld와 엔진 dsl·defineWorld로 검증한다. 이름이 같은 구조물과의 독립성 및 참조 중인 항목 삭제 차단을 확인했다.
- p3-forms/checks.log에서 병렬 작업으로 변경된 내부 expandParts 인수를 발견했다. 공개 compileInspector로 출처 추적을 전환하고 p3-form-fix/checks.log, p3-ui/checks.log에서 에디터 타입 검사와 85건을 재확인했다. 엔진과 CLI에는 쓰지 않았다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:game-authoring. YAML·JSON 두 원본을 새 프로필에서 만들고 저장한 뒤 별도 프로세스가 초기 100, 이벤트 후 80, 새 실행 100과 미편집 부분을 대조해야 한다.

## 2026-12-20 16:50 KST · P2 · 통과

- 환경 속성 패널을 공통 컨트롤로 구성했다. 미리보기에서 변경 전후 값과 출처를 확인하고 취소 또는 적용할 수 있다. 다른 편집 후 오래된 초안은 보존하되 적용을 막는다. 현재 구조물 선택 포트와 속성만 연결되며 엔티티 편집·실행 명령은 P3~4로 이어진다.
- packages/editor/src/panels/{controls,bindings,definition}, ui/ControlPanel, authoring.css와 기존 모델. 엔진 inspection의 읽기 계획과 expandParts, units의 명시적 변환을 재사용했다. 쓰기는 Editor의 유효성 검사와 리비전 검사를 거친다. 설명선과 편집기 입력 연결은 분리했다.
- p2-red/controls.log의 미구현 실패 후 잘못된 방향·타입·단위·시계, 순환·중복·삭제·해제와 읽기 전용 쓰기를 검사했다. Chrome에서 미리보기와 출처가 동시에 보이도록 조정했다. p2-pass/checks.log 에디터 tsc 및 83/83 통과, p2-pass/chrome.log와 browser-Hlf4ab/{preview.png,stale.png,provenance.json,environment.json-copy.json}에 적용 전 v0, 취소, v1, 되돌린 v2와 파일 안개 1을 남겼다.
- 재현은 PANELS_EVIDENCE=1 NATIVE_GPU=1 npm --prefix packages/editor run test:controls. 다음은 node --import tsx --test packages/editor/tests/game-authoring.test.ts 로 엔티티와 규칙의 원본·이력 보존을 확인한다.

## 2026-12-20 16:44 KST · P1 · 통과

- 기존 13종과 사용자 패널을 같은 레지스트리로 등록·조회·이동·복제·복원한다. 정의·버전과 인스턴스 설정은 엄격한 스키마, 렌더러는 브라우저 어댑터로 분리했다. 게임·CLI 소스 변경 없음. packages/editor/src/panels/definition.ts, model/{registry,package,editor,canvases,commands,imports,share,palette}, ui/{Tools,Docking,transfer}, App, session, tests/{panels.test.ts,launch.mjs}.
- Workspace v1·everlight.editor v1은 그대로 기록하고 표현할 수 없는 정의·속성은 v2로 보존한다. 손실이 있는 v1 저장과 검토가 필요한 사용자 정의 자동 병합은 거부한다. P2에서 컨트롤과 선택 연결을 추가한다.
- p1-red/registry.log에서 declarePanel 부재를 확인했다. p1-first/models.log 8건, 시험 입력 타입 수정 후 p1-pass/checks.log 에디터 tsc 및 78/78 통과. Chrome 159, PANELS_EVIDENCE=1 NATIVE_GPU=1, npm --prefix packages/editor run test:tools, test:special, test:play 통과. p1-first/browser.log 및 browser-{y3tEN5,Du2hRF,GRwTwg}. 마지막 lifecycle.json은 독립 플레이 폐기 후 남은 구독·프레임 0개를 검사한다.
- 재현은 node --import tsx --test packages/editor/tests/panels.test.ts, 다음은 packages/editor/tests/controls.test.ts에서 읽기 전용 연결과 단위·시계 불일치, 출처·초안을 확인한다.

## 2026-12-20 16:38 KST · P1 · 진행 중

- 기준선 bc7e81d, Node.js 24.18.0. 기존 엔진·CLI·데스크톱 변경과 미추적 설계 문서를 보존한다. 편집 정책은 packages/editor, 파일 권한은 desktop, 게임 의미는 공통 엔진에서 처리한다.
- npm run check, npm --prefix packages/editor run check, npm --prefix packages/cli run check, npm --prefix packages/editor test 통과(75/75). 원문 명령·로그·종료 코드는 artifacts/editor/game-authoring-panels/p1-baseline/checks.{cmd,log,exit}. 이후의 증거 경로도 이 패널 폴더 기준이다.
- 먼저 확인할 실패는 기본 패널과 사용자 패널의 공통 등록·생성 경로 부재다. 정의는 버전과 타입, 인스턴스는 대상과 구독, 배치는 위치와 순서, 게임은 초기 선언, 실행은 사본을 소유한다. 이동은 참조를 유지하고 복제는 세션을 분리하며 닫기는 구독을 해제한다.
- 재현 명령은 node --import tsx --test packages/editor/tests/panels.test.ts. 공통 등록 이후 기존 13종 및 사용자 선언의 이동·복제·복원과 잘못된 입력 거부를 검증한다.

### 최종 인수 시험의 관찰값

1. 별도 프로젝트 A에서 Gameplay를 열고 빈 게임에 Player, Health 100, damage 시 20 차감 규칙을 GUI로 만든다. JSON과 YAML을 각각 독립 프로세스에서 검사한다.
2. GUI와 헤드리스에서 100 → 80 → 재시작 100, 전달 횟수 1, 디스크 초기값 100을 비교한다.
3. 제작자가 빈 패널에 초기값 입력·현재값·진행 막대·피해·재시작을 배치하고 연결한다. 제작 미리보기는 실행에 영향을 주지 않는다.
4. 같은 목록에서 체력 실험실 두 개를 열어 Player와 Enemy를 연결한다. 한쪽에서 한 번 실행하면 그 대상만 한 번 바뀐다.
5. Gameplay 파생 배치를 저장하고 서버 없는 독립 앱을 종료·재실행한다. 위치·순서·연결을 복원하고 실행값이 저장되지 않았는지 확인한다.
6. 정의만 내보내고 별도 프로필 B에서 가져와 다른 이름에 재연결한다. 표시를 추가한 새 버전과 원본을 재실행 후 각각 확인한다.
