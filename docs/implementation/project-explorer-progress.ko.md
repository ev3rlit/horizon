# Everlight Editor · Project Explorer 개발 기록

## 2026-12-20 14:24 KST · M1.5 · 통과

- `desktop/project-profile.cjs`, `src/model/personal.ts`, `src/host/{projects,project-host}.ts`, `src/session.tsx`, `ui/ProjectActions.tsx`와 좁은 인스펙터 스타일을 연결했다. 종료 때 공유 파일을 수정하지 않고 마지막 한 프로젝트의 개인 배치·문서·탭·선택·탐색기만 보관한다. 재시작은 별도 프로세스에서 Manifest·경로·디스크를 다시 읽고 새 권한을 받는다. 비정상 종료 초안 복구, 카메라·실행 이력의 영구 보관은 범위 밖이다.
- Apple Silicon / Electron 45.7.0 / WebGPU apple metal-3. `build=$(cat artifacts/editor/project-explorer/05-resume/snapshot.txt)` 이후 [명령](../../artifacts/editor/project-explorer/05-resume/standalone-repeat.cmd)으로 재현. [두 프로세스의 배치, 개인 상태와 화면](../../artifacts/editor/project-explorer/resume-standalone-i5SfeN/)에서 JSON을 다시 읽어 584/470 복원. [여섯 복구 사례](../../artifacts/editor/project-explorer/recovery-standalone-TNQZLy/outcomes.json)는 루트 이동·권한 상실·설정 손상·고정 대상 삭제·배치 손상·마지막 문서 삭제에 대응했다. 파일 보존, 재선택, 기본 배치와 [사라진 고정 대상 명시](../../artifacts/editor/project-explorer/recovery-standalone-TNQZLy/missing.png) 확인. 14 PID 모두 종료 코드 0, 오류 없음.
- 개발판의 이전 실패를 `RECOVERY_CASE=missing npm --prefix packages/editor run test:project-recovery`로 [재시험](../../artifacts/editor/project-explorer/recovery-dev-8898cJ/electron.json)했다. PID 91766은 앱 quit 이벤트 2409ms, 프로세스 종료 관측 33734ms, PID 92573은 2075ms와 5642ms였다. 둘 모두 종료 코드 0이다. 종료 이벤트 이후 대기 원인은 확정하지 않았다. 개발판 전체 재실행도 이어간다. [타입 및 단위 시험](../../artifacts/editor/project-explorer/05-resume/final-units.log) 75+52 통과. 기존 병렬 작업의 코어·CLI 및 main 플래그는 포함하지 않았다.
- 다음 명령은 `EDITOR_BUILD_ROOT="$build" NATIVE_GPU=1 node packages/editor/tests/project/acceptance.mjs`다. 독립 앱에서 저장 전후의 전체 선언과 완전 종료 후 탭 및 510/470을 비교한다.

## 2026-12-20 14:20 KST · M1.5 · 진행 중

- [독립 앱 반복](../../artifacts/editor/project-explorer/05-resume/standalone-repeat.log)에서 정상 재개와 여섯 복구 시험 전체가 성공했다. [재개 2회](../../artifacts/editor/project-explorer/resume-standalone-i5SfeN/electron.json)와 [복구 12회](../../artifacts/editor/project-explorer/recovery-standalone-TNQZLy/electron.json) 모두 GPU 오류 없이 정상 종료했다. Node 24.18.0 에디터 타입 검사, 기본 75개·프로젝트 52개 [통과](../../artifacts/editor/project-explorer/05-resume/final-units.log).
- 개발판을 다시 실행한 결과 폴더 이동, 권한, 손상 설정 복구는 통과했다. 사라진 고정 대상은 [복원과 초기화](../../artifacts/editor/project-explorer/recovery-dev-I7UP6k/missing-recovered.png) 이후 창은 닫혔지만 PID 88745가 60초 후에도 남아 [실패](../../artifacts/editor/project-explorer/recovery-dev-I7UP6k/electron.json)했다. 중복 종료를 제거해도 지연이 발생한다. 1초 동안 수집한 [스택](../../artifacts/editor/project-explorer/05-resume/missing-dev.sample)의 주 스레드는 mach_msg 대기 중이었다. 다른 시험 PID 89108은 창 닫힘 121ms, 종료 43242ms 후 코드 0이었다. 단일 원인 추정은 유보한다.
- 시험에서만 Electron의 before-quit / closed / will-quit / quit 관찰값을 추가한다. 창 45초와 별도로 프로세스가 정상 종료하는지 120초까지 측정한다. 강제 종료는 언제나 실패다. 다음 명령은 `RECOVERY_CASE=missing npm --prefix packages/editor run test:project-recovery`다. 종료 이벤트와 프로세스 종료 간 대기 시간을 확인하고 개발판 전체 사례를 재실행한다.

## 2026-12-20 14:15 KST · M1.5 · 진행 중

- 이전 종료 경로에서 독립 앱 PID 72631도 창 닫힘(135 ms) 이후 45초 안에 프로세스가 끝나지 않아 강제 종료했다. [실패](../../artifacts/editor/project-explorer/resume-standalone-svRHsG/electron.json). 로컬 Playwright의 ElectronApplication.close 구현이 이미 app.quit을 호출하는 것을 확인했다. tests/project/steps.mjs에서 이중 요청을 없애고 한 번만 종료를 요청한다. 창 닫힘과 PID 종료를 둘 다 기다리며 타임아웃 강제 종료는 계속 실패로 처리한다. 당시 전체 시스템 부하도 높아 단일 원인으로 단정하지 않는다.
- `EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$build" NATIVE_GPU=1 DEBUG=pw:browser npm --prefix packages/editor run test:project-resume` [재시험](../../artifacts/editor/project-explorer/05-resume/single-quit.log)에서 디버거 분리 및 PID 80805 → 81039의 코드 0 종료(각 6782 / 4234 ms)를 확인했다. 앱이 꺼진 사이 JSON을 바꿨고 [복원 화면](../../artifacts/editor/project-explorer/resume-standalone-90UExc/resumed.png)에 584/470, 서로 다른 선택 범위, 활성 탭, 두 그룹, 270px 탐색기와 접은 worlds가 보인다. 폭이 좁은 Inspector에서 east-guard와 west-guard가 잘리지 않게 조정했다.
- 다음 명령은 `EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$build" NATIVE_GPU=1 npm --prefix packages/editor run test:project-recovery`다. 여섯 사례에 대해 사용자 선택 복구와 파일 보존을 확인한다.

## 2026-12-20 14:11 KST · M1.5 · 진행 중

- `RECOVERY_CASE=denied npm --prefix packages/editor run test:project-recovery`의 [재검증](../../artifacts/editor/project-explorer/recovery-dev-aiwNfp/electron.json)에서 준비 PID 71736의 창은 171 ms 후 닫혔고 프로세스 종료까지 9,228 ms가 걸렸다. 권한을 제거하고 PID 72086에서 [재선택 안내](../../artifacts/editor/project-explorer/recovery-dev-aiwNfp/denied.png)를 확인한 뒤 접근 복구 및 폴더 선택을 거쳐 정상 종료했다. 두 프로세스 모두 코드 0, 시그널 없음이다. 이전 강제 종료의 정확한 원인은 확정하지 않았다.
- 프로필 파일 처리와 ASAR 포함 경로를 별도 커밋한다. `npm run package:desktop`은 [격리 사본](../../artifacts/editor/project-explorer/05-resume/snapshot.txt)에서 성공했다. 기존 main 렌더 옵션은 건드리지 않았다.
- 다음 명령은 `EDITOR_MODE=standalone EDITOR_BUILD_ROOT="$build" NATIVE_GPU=1 npm --prefix packages/editor run test:project-recovery`다. 여섯 가지 복구 원인과 PID별 정상 종료를 모두 확인한다.

## 2026-12-20 14:10 KST · M1.5 · 진행 중

- `desktop/project-profile.cjs`가 main 전용 userData에 마지막 루트와 디렉터리 식별값, Manifest ID, 문서 ID, 개인 배치만 보관한다. 새 프로세스는 임의의 렌더러 경로를 받지 않고 루트를 재검증해 새 세션을 발급한다. `src/model/personal.ts`가 상대 경로, 탭, 배치, 탐색기 및 선택 범위를 확인하고 누락된 고정 대상을 알린다. `src/host/projects.ts`, `session.tsx`, `ProjectActions`가 복원과 재선택·기본 배치 복구를 제공한다.
- [최소 실패](../../artifacts/editor/project-explorer/05-resume/red.log) 후 `node --import tsx --test packages/editor/tests/project/{profile,personal}.test.mjs` [7/7](../../artifacts/editor/project-explorer/05-resume/state.log). 시작과 선택의 응답을 합친 뒤 state 타입을 명시해 [타입 오류](../../artifacts/editor/project-explorer/05-resume/wire.log)를 해결했다. [검사와 기존 75건, 프로젝트 49건](../../artifacts/editor/project-explorer/05-resume/wire-fixed.log) 통과 후 개인 배치 시험 3건을 추가했다.
- `npm --prefix packages/editor run test:project-resume` [실제 WebGPU 개발 실행 67617 → 67933](../../artifacts/editor/project-explorer/resume-dev-KTy3TV/electron.json). [정상 종료 전](../../artifacts/editor/project-explorer/resume-dev-KTy3TV/before.png) 활성 두 번째 탭·분할·별도 선택·270 px 탐색기 및 접힌 worlds를 [재실행](../../artifacts/editor/project-explorer/resume-dev-KTy3TV/resumed.png)에서 비교했다. 프로세스 사이에 JSON 원본을 584 m로 바꿔 최신 584/470을 확인했다.
- `npm --prefix packages/editor run test:project-recovery`에서 [이동한 루트 재선택](../../artifacts/editor/project-explorer/recovery-dev-5D9ICU/moved.png) 성공 후 권한 변경 전 준비용 PID 69741이 20초 종료 제한에 걸렸다. [SIGKILL로 실패한 기록](../../artifacts/editor/project-explorer/recovery-dev-5D9ICU/electron.json)을 보존했다. 창이 닫힌 시간과 Playwright 디버거 연결 해제 후 PID 종료를 구분해 측정한다.
- 다음 명령은 `RECOVERY_CASE=denied npm --prefix packages/editor run test:project-recovery`다. 두 PID 모두 0으로 종료하고 권한 복구 후 같은 루트를 선택할 수 있어야 한다.

## 2026-12-20 14:02 KST · M1.4 · 통과

- 원본·초안 저장은 a5047f7, 756c5e2다. `desktop/{project-io,project,editor-preload}.cjs`와 `src/{host/projects,model/reconcile,model/editor,ui/ExternalChange}`에서 감시 이벤트 묶기, 목록과 원본 재대조, 검증 후 장면 갱신, 취소와 비교·명시적 교체·사본 저장을 연결했다. 원래 경로 부재, 유일한 파일 식별값과 호환되는 확장자를 확인한 이동만 다시 연결한다. 편집기가 파일이나 Manifest를 이동·수정하는 기능은 없다. 월드 쓰기는 명시적인 원본 저장 또는 사본 저장만 수행한다.
- [초기 감시 실패 5건](../../artifacts/editor/project-explorer/04-watch/red.log) 수정 후 `node --import tsx --test packages/editor/tests/project/external.test.mjs` [5/5](../../artifacts/editor/project-explorer/04-watch/reconcile.log). `npm --prefix packages/editor run test:project-watch` [개발](../../artifacts/editor/project-explorer/watch-dev-upLGBx/watch.json)·[독립 앱](../../artifacts/editor/project-explorer/watch-standalone-BwgoiT/watch.json)에서 별도 Node 프로세스로 파일 생성·수정·이동·삭제했다. 510 저장 직후 520 외부 변경은 한 번만 컴파일했다. [545와 535 비교](../../artifacts/editor/project-explorer/watch-standalone-BwgoiT/compare.png), 취소, 편집본 사본 저장, 검토 중 555로 다시 변경, 재검토 후 교체, [570 초안으로 이동](../../artifacts/editor/project-explorer/watch-standalone-BwgoiT/moved.png), 삭제 후 [장면 유지](../../artifacts/editor/project-explorer/watch-standalone-BwgoiT/deleted.png)까지 확인했다.
- `EDITOR_BUILD_ROOT="$build" EDITOR_MODE=standalone NATIVE_GPU=1`을 export하고 [명령](../../artifacts/editor/project-explorer/04-watch/standalone-transfer.cmd)으로 재생성한다. [격리 빌드](../../artifacts/editor/project-explorer/04-watch/build.log) 후 첫 시험의 [브라우저 download 대기](../../artifacts/editor/project-explorer/04-watch/standalone.log)는 Electron에서 만료됐다. 제품 변경 없이 시험에서 Electron DownloadItem 대상 지정과 완료를 관찰했다. [재실행](../../artifacts/editor/project-explorer/04-watch/standalone-transfer.log) WebGPU 실기 성공. Cmd+Shift+S의 [공유 배치](../../artifacts/editor/project-explorer/save-standalone-MnKoqF/shared.workspace.json)에 상대 경로만 남고 원본 510과 미저장 520을 유지했다. [종료 6건](../../artifacts/editor/project-explorer/leave-standalone-tZtSFM/outcomes.json)도 통과했다.
- [에디터 검사·75건·프로젝트 45건·빌드](../../artifacts/editor/project-explorer/04-watch/regression.log), `export PROJECT_EVIDENCE=1 PRODUCTION=1` 후 `npm --prefix packages/editor run test:leave`와 roundtrip, drafts, position, tools의 [Chrome 회귀 시험](../../artifacts/editor/project-explorer/04-watch/browser.log) 통과. 마지막 검사와 교체 사이의 경쟁 가능성은 남는다.
- 다음 명령은 `node --import tsx --test packages/editor/tests/project/profile.test.mjs`다. 같은 프로필로 정상 종료 후 다시 열고 디스크 변경과 잘못된 복원 입력을 검증한다.

## 2026-12-20 13:54 KST · M1.4 · 진행 중

- `src/model/{pending,editor}.ts`에서 도구가 만든 초안을 기존 명령으로 합성해 한 번에 검증한다. 원본 교체 실패 시 시각화와 이력을 이전 리비전으로 유지하며 초안도 보존한다. `App`, `ProjectActions`, `Explorer`, `host/projects`, `desktop/editor-{window,preload}.cjs`에서 저장 경로, 새 파일 전용 사본 저장, 정상 닫기·종료 승인을 연결했다. 확인되지 않은 게임 UI 선언은 별도 저장이 필요하다.
- [첫 실패](../../artifacts/editor/project-explorer/04-save/drafts-red.log) 후 `node --import tsx --test packages/editor/tests/project/drafts.test.mjs` 6/6, 타입·기존 단위 75/75·[빌드 성공](../../artifacts/editor/project-explorer/04-save/early-regress.log). 실제 단축키 저장 뒤 같은 높이 칸에서 다음 수정을 시도하니 [이전 포커스의 리비전](../../artifacts/editor/project-explorer/04-save/save-dev.log)이 남았다. 초안이 사라질 때 Inspector와 속성 입력 기준을 갱신했다.
- `npm --prefix packages/editor run test:project-save` [재실행](../../artifacts/editor/project-explorer/save-dev-3ZV3ht/electron.json). 510→520→530, 잘못된 숫자, 권한 복구 후 재시도, [주석 보존](../../artifacts/editor/project-explorer/save-dev-3ZV3ht/comments.png), 사본 취소·기존 경로 거부·새 사본 성공 뒤에도 원본 미저장을 확인했다. OS 파일 대화상자 응답만 대체했다.
- `npm --prefix packages/editor run test:project-leave` [6개 프로세스](../../artifacts/editor/project-explorer/leave-dev-AVAYFg/outcomes.json) 모두 WebGPU 하드웨어, 정상 종료 코드 0. 파일 전환·창 닫기·[앱 종료](../../artifacts/editor/project-explorer/leave-dev-AVAYFg/quit-save.png)마다 취소, 권한 거부 후 514 m 초안 유지, 적용 후 저장 또는 폐기로 원래 경로 514/470을 구분했다. macOS의 마지막 창 닫기 뒤에는 앱 종료까지 별도 확인했다.
- 다음 명령은 `node --import tsx --test packages/editor/tests/project/external.test.mjs`다. [기준 실패 5건](../../artifacts/editor/project-explorer/04-watch/red.log)에서 감시가 목록까지만 반영된다. 실제 파일 내용과 변경 상태를 대조하고 충돌 비교·다시 읽기를 추가한다.

## 2026-12-20 13:47 KST · M1.4 · 진행 중

- 원본 저장 트랜잭션을 `src/model/storage.ts`, `src/host/{projects,project-host}.ts`와 `desktop/{files,project,project-io}.cjs`에 연결했다. [최소 실패](../../artifacts/editor/project-explorer/04-save/red.log) 후 저장한 리비전과 현재 리비전을 분리했다. 직렬화·재해석으로 선언 전체를 대조하고 YAML 주석·태그·지시문·앵커가 있으면 중단한다. 디스크 SHA-256과 파일 식별값을 임시 파일 생성 전과 교체 직전에 검사한다. 마지막 검사와 rename 사이에는 외부 쓰기를 막을 원자적 조건부 교체가 없어 경쟁 가능성이 남는다.
- [실패 주입 12건](../../artifacts/editor/project-explorer/04-save/io-red.log)에서 단계별 진단과 주석·같은 바이트의 교체 감지가 빠졌다. 추가 수정을 거친 뒤 연속 저장에서는 [다음 입력을 이전 요청에서 감지](../../artifacts/editor/project-explorer/04-save/transaction.log)했다. 저장 명령 시점에 초안 여부를 판정하도록 바꿨다. `node --import tsx --test packages/editor/tests/project/{save,files}.test.mjs` [19/19](../../artifacts/editor/project-explorer/04-save/transaction-fixed.log). 510 응답 지연 중 520 편집, 3회 연속 저장, 권한·읽기 전용·임시 파일 생성·쓰기·동기화·교체 실패와 재시도, 원본 바이트와 임시 파일 정리를 확인했다. 에디터 타입 검사와 `test:project` 34/34, `node --test tests/files.test.mjs` 2/2.
- 아직 원본 저장 UI, 초안과 종료 처리, 외부 변경 안내는 미완료다. 다음 명령은 `node --import tsx --test packages/editor/tests/project/drafts.test.mjs`다. 두 도구의 초안을 함께 적용하고 실패 시 편집 값과 원본을 보존한다.

## 2026-12-20 13:43 KST · M1.3 · 통과

- 에디터 내부의 `src/model/explorer.ts`가 경로 트리와 이동 명령을 계산한다. `ui/Explorer.tsx`, `explorer.css`, `App.tsx`, `ProjectActions.tsx`, `host/projects.ts`가 메뉴·키보드와 기존 세션 교체를 연결한다. 같은 파일을 누르면 기존 문서를 사용한다. 서로 다른 파일에 별도 문서 ID를 부여하며 한 번에 하나만 편집한다. 엔진과 CLI는 수정하지 않았다.
- [최초 실패](../../artifacts/editor/project-explorer/03-explorer/red.log) 이후 `npm --prefix packages/editor run check`, `test:project` 15/15, `test` 75/75, `run build` [성공](../../artifacts/editor/project-explorer/03-explorer/editor.log). Chrome 프로덕션의 `test:responsive`, `test:canvases`와 Electron `test:project-switch` [회귀 성공](../../artifacts/editor/project-explorer/03-explorer/responsive.log).
- `npm --prefix packages/editor run test:explorer` [개발 WebGPU](../../artifacts/editor/project-explorer/explorer-dev-Sj0g0b/electron.json)와 `EDITOR_BUILD_ROOT="$build" EDITOR_MODE=standalone GL=1 npm --prefix packages/editor run test:explorer` [독립 앱 WebGL 2](../../artifacts/editor/project-explorer/explorer-standalone-SkwfjB/electron.json) 모두 실제 Apple GPU, 코드 0. [새 빌드](../../artifacts/editor/project-explorer/03-explorer/build.cmd)는 M1.1 격리 절차로 만든다. [선택 전](../../artifacts/editor/project-explorer/explorer-standalone-SkwfjB/start.png) → [동명 검색](../../artifacts/editor/project-explorer/explorer-standalone-SkwfjB/duplicates.png) → [North Pass](../../artifacts/editor/project-explorer/explorer-standalone-SkwfjB/north.png)의 [경로·문서 ID](../../artifacts/editor/project-explorer/explorer-standalone-SkwfjB/explorer.json)를 대조했다.
- 빈 폴더, 결과 없음, 방향키와 Enter, Escape 포커스 복귀, [970×650에서 접기와 폭 조절](../../artifacts/editor/project-explorer/explorer-dev-Sj0g0b/compact.png), [비월드 JSON·오류 YAML](../../artifacts/editor/project-explorer/explorer-dev-Sj0g0b/invalid.png), 재시도 후 취소, 원래 DOM·카메라·선택·510 m 이력·506 m 초안 보존, 실행 취소 뒤 470/470까지 확인했다. 아직 프로젝트 원본 저장 UI는 연결 전이다.
- 다음 명령은 `node --import tsx --test packages/editor/tests/project/save.test.mjs`다. YAML과 JSON 저장, 지연된 510 m 응답, 520 m 재편집과 실패 보존을 확인한다.

## 2026-12-20 13:35 KST · M1.2 · 통과

- Manifest/샘플은 a2f72c8이다. `desktop/{entry,files,project,project-io,editor-window,editor-preload,main}.cjs`, 에디터의 `host/{project-host,projects}`, 세션과 메뉴를 연결했다. 선택한 후보는 검증 중에 읽기만 가능하다. 기존 초안을 버리기로 한 경우 새 월드 준비와 활성화까지 끝나야 뷰를 교체한다. 창·프레임·URL·세션·상대 경로·실제 디렉터리 식별값을 확인한다. 링크는 탐색 대상에서 제외한다. 검증된 파일에 대한 저장 명령의 호스트 부분도 연결했으며 원본 저장 UI는 M1.4에서 진행한다.
- `npm --prefix packages/editor run test:project-switch` [실제 dev](../../artifacts/editor/project-explorer/switch-dev-EiBxSU/electron.json), `EDITOR_BUILD_ROOT="$build" EDITOR_MODE=standalone npm --prefix packages/editor run test:project-switch` [독립 앱](../../artifacts/editor/project-explorer/switch-standalone-HTMRI5/electron.json) 모두 WebGPU, 코드 0. OS 응답만 대체했다. 취소·진입점/Manifest 누락·[519 m 초안 보호](../../artifacts/editor/project-explorer/switch-standalone-HTMRI5/keep.png) 후 기존 DOM·선택·문서 ID 유지, 명시적 폐기 뒤 새 ID를 확인했다. [빌드](../../artifacts/editor/project-explorer/02-contract/build.log)는 M1.1과 동일하게 사본을 만들고 `npm run package:desktop`으로 재생성한다.
- 지연 시험에서 macOS 임시 루트의 /var 별칭을 비교해 대기했다. 해당 테스트 워커 2개만 종료하고 생성한 폴더를 증거에 옮겼다. 실제 경로 비교와 지연 진입 검증을 추가했다. `npm --prefix packages/editor run test:project` [재실행 12/12](../../artifacts/editor/project-explorer/02-contract/regress-fixed.log). 외부 파일 바이트, 늦은 읽기·감시, 만료된 참조와 창 위조를 확인했다. 에디터 check·75건 및 `node --test tests/files.test.mjs` 2/2는 [앞선 실행](../../artifacts/editor/project-explorer/02-contract/regress.log)에서 통과했다.
- 웹·워커 그래프에서 Electron 및 Node 모듈 유입을 거부하는 [빌드 검사](../../artifacts/editor/project-explorer/02-contract/browser-build.log)를 추가했다. `export PROJECT_EVIDENCE=1 PRODUCTION=1` 후 `npm --prefix packages/editor run test:imports`, `test:roundtrip`, `test:leave`의 [Chrome 검증](../../artifacts/editor/project-explorer/02-contract/browser.log) 통과.
- 다음 명령은 `npm --prefix packages/editor run test:explorer`다. Explorer로 같은 이름의 다른 월드를 구분하고 잘못된 문서에서 현재 작업이 보존되는지 확인한다.

## 2026-12-20 13:25 KST · M1.2 · 진행 중

- 기존 `validate project`가 정상 Manifest를 `everlight.cli-project`의 kind 오류로 거부하는 [실패](../../artifacts/editor/project-explorer/02-contract/red.log)를 재현했다. CLI의 `src/{manifest,project}.ts`와 에디터 `src/model/project.ts`가 구조·실제 참조 검사를 공유한다. 기존 합성 recipe의 실행과 컴파일 연산을 유지하고 루트의 `everlight.project.json` 검증 경로를 추가했다.
- `npm --prefix packages/editor run sample:project -- "$PWD/Forest Lab"`은 새 폴더에만 생성한다. `node --import tsx packages/cli/src/main.ts validate project --project "$PWD/Forest Lab" -f everlight.project.json --json`으로 확인한다. [샘플](../../artifacts/editor/project-explorer/02-contract/Forest%20Lab/)과 [결과](../../artifacts/editor/project-explorer/02-contract/sample.log). 에디터·CLI 타입 검사와 기존 에디터 단위 75/75 성공.
- `npm --prefix packages/editor run test:project` 7/7. 별도 CLI 프로세스와 에디터에서 정상·오류 23개 입력의 성공·코드·경로가 같았다. 외부 링크 거부와 원본 보존도 검사했다. `node --import tsx --test packages/cli/tests/project.test.ts packages/cli/tests/project-locations.test.ts` 9/9. [결과](../../artifacts/editor/project-explorer/02-contract/matrix.log).
- 다음 명령은 `node --test packages/editor/tests/project/host.test.mjs`다. 창별 권한, 검증 전 전환 금지, 범위 밖 접근 거부를 확인한다. 아직 UI에는 폴더 열기가 없다.

## 2026-12-20 13:21 KST · M1.1 · 통과

- 개발 `npm run dev -- --editor` (기본 5743, 사용 중이면 `--editor-port=5744` 추가), 제품 `npm run package:desktop` 뒤 macOS의 `Editor.command` 또는 실행 파일에 `--editor`를 준다. `desktop/{entry.cjs,dev.mjs,main.cjs}`와 `scripts/{package,standalone}.mjs`를 연결했다. Studio·Player 전용 경계 시험만 전용 패키징 옵션을 쓴다. 다른 세션의 main 렌더 옵션 5개와 루트 package.json을 커밋에서 제외한다.
- `npm --prefix packages/editor run test:project` 4/4. 새 공통 Electron 시험은 `npm --prefix packages/editor run test:electron`, `EDITOR_MODE=standalone` 및 `EDITOR_MODE=asar GL=1`로 실행했다. `EDITOR_BUILD_ROOT`에는 [별도 빌드 루트](../../artifacts/editor/project-explorer/01-entry/snapshot.txt)를 지정했다. 격리 빌드는 `build=$(node packages/editor/tests/project/snapshot.mjs) && (cd "$build" && npm --prefix packages/editor run build && npm run package:desktop)`으로 재생성한다. 해당 사본은 기존 테스트 실행기에 고유 프로필 인자만 추가한다.
- Electron 45.7.0 / Chromium 156. [개발 WebGPU](../../artifacts/editor/project-explorer/render-dev-SU8Uy7/electron.json), [독립 앱 WebGPU](../../artifacts/editor/project-explorer/render-standalone-iNCSjM/electron.json), [ASAR WebGL 2](../../artifacts/editor/project-explorer/render-asar-J4fhsH/electron.json) 모두 실제 Apple GPU, 콘솔·워커 오류 없음, 샌드박스·컨텍스트 격리 켬, Node 접근 끔. 별도 Vite의 3D 화면과 [독립 앱의 탭·분할](../../artifacts/editor/project-explorer/render-standalone-iNCSjM/split.png), 첨탑 고정 해제→선택→재고정과 두 높이 470 m를 확인했다. 렌더 시험 정리 시 창을 폐기한 뒤 Playwright가 연결을 해제하며 세 프로세스 모두 코드 0으로 끝났다. 사용자 정상 종료 검증은 M1.4~M1.6에서 따로 수행한다.
- 같은 빌드에서 `npm run smoke && npm run test:player && BOOTS=1 npm run test:desktop` 성공. [실행 로그](../../artifacts/editor/project-explorer/01-entry/studio-player.log)와 [빌드 및 HTML 해시](../../artifacts/editor/project-explorer/01-entry/build.log)를 남겼다. 독립 앱이 로드한 app.asar와 원래 ASAR의 SHA-256이 일치했다. Studio/Player 1200×500 비교에서 평균 오차 0이다.
- 다음 명령은 `npm --prefix packages/editor run test:project`다. Forest Lab Manifest와 기존 CLI recipe가 서로 다른 선언으로 검증되는지 확인한다.

## 2026-12-20 13:20 KST · M1.1 · 진행 중

- 실행 분기 부재를 [최소 실패](../../artifacts/editor/project-explorer/01-entry/red.log)로 확인했다. `desktop/entry.cjs`를 dev/main에서 공유하고 패키징의 임시 루트에 Vite 에디터 출력을 별도로 만든다. `npm --prefix packages/editor run test:project`는 기준 경로를 테스트 파일에 고정한 뒤 4/4를 통과했다.
- `node packages/editor/tests/project/snapshot.mjs` 출력 루트에서 두 dist가 없는 상태로 에디터 빌드 → `npm run package:desktop` 후 에디터 HTML 해시와 Studio·Player 파일을 확인했다. [명령과 로그](../../artifacts/editor/project-explorer/01-entry/). 원래 ASAR와 기존 프로필은 그대로 뒀다.
- 첫 Electron dev 및 standalone에서 WebGPU 화면·고정·선택·분할 검사와 app.asar 해시 일치는 확인했다. [dev](../../artifacts/editor/project-explorer/render-dev-qyt4LG/electron.json)와 [standalone](../../artifacts/editor/project-explorer/render-standalone-UcMt5J/electron.json) 종료 기록에는 SIGKILL이 남았다. 테스트가 Playwright의 디버거 연결 해제 전에 프로세스 종료를 기다렸다. 종료 검사를 추가하고 Playwright의 close 경로로 재시험한다.
- 다음 명령은 `npm --prefix packages/editor run test:electron`이다. 렌더링과 종료 코드 0, 시그널 없음까지 대조한다.

## 2026-12-20 13:16 KST · M1.1 · 진행 중

- 헌법 전문과 새 프롬프트, 피처 검토·작업표·제안서, 이전 에디터 기록과 사용법을 확인했다. Node 24.18.0 / npm 11.16.0, macOS arm64. 최초 HEAD ac49289. 기존 공간형 에디터 117개 파일과 시작에 쓰이는 원본 배치 한 개는 5c302e3에 별도로 기록했다. 다른 세션의 스테이징과 코드, 5743의 기존 Vite, 루트 dist·ASAR를 유지한다.
- 첫 기준선 `npm --prefix packages/editor run check`와 `npm --prefix packages/editor test`는 성공했다. 단위 75/75. [실행 및 변경 목록](../../artifacts/editor/project-explorer/00-baseline/)에 명령·로그·종료 코드 및 파일 해시를 남겼다. 기존 main은 Studio와 Player만 선택하고 루트 패키저에 에디터가 없다.
- **상태·관계**는 창에 귀속된 프로젝트 세션 하나, 상대 경로로 찾는 활성 문서 하나, 문서의 논리 ID에 연결된 여러 탭과 도구로 둔다. 선언의 심볼 ID는 그 안의 객체를 가리킨다. 월드·배치·개인 상태와 초안의 변경 여부를 구분한다.
- **이벤트·제약**은 후보 검증과 기존 초안 처리 후에만 전환, 만료된 응답 폐기, 저장한 리비전까지만 승인, 원본 변경 시 충돌로 정의한다. JSON과 YAML의 의미를 검증한 뒤 동일 형식으로 쓴다. 명령 데이터와 순수 변환은 렌더러와 CLI에서 공유하고, 선택기·경로 확인·감시·파일 교체·창 종료는 호스트만 실행한다.
- 다음 명령은 `node --test packages/editor/tests/project/entry.test.mjs`다. dev와 제품이 각각 올바른 에디터 URL을 선택하는지 먼저 재현한다.
