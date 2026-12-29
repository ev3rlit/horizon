# Everlight Live Runtime · 03 Ultra 통합 구현

2026-12-29 · 기준 커밋 `fd76a002` · [시작 가이드](../../guides/tools/live-runtime.ko.md) · [27개 시험](#results) · [재현](#reproduce) · [진행 기록](progress.ko.md) · [02 계약](contract.ko.md)

**하나의 세션에서 전송을 바꿔도 실행과 편집 이력이 이어진다.** [EMBER 모터사이클](../../guides/tools/live-runtime.ko.md#ember)이 관람 예제다. TALUS는 기존 입력을 재현하는 비교 대상이다. 화면이 없는 게임·월드도 같은 처리기를 쓴다. 작업본은 메모리에 남고 명시적으로 내보낼 때만 파일을 만든다.

## 세션에서 한 변경이 확정되는 과정

1. [실행기](../../../scripts/live-host.mjs)가 실행 중인 소유자를 `openSession().register(owner)`로 등록한다. 기본 개발 프로필은 실제 게임 선언을 컴파일해 인스턴스를 연다. 이미 구동 중인 게임은 `bindLiveGame`, 월드는 `bindLiveWorlds`로 연결한다. 기존 앱이 틱이나 로컬 편집을 처리한 뒤에는 `session.changed(target)`를 호출한다.
2. [전송 호스트](../../../scripts/live/index.mjs)가 선택한 접속점만 연다. HTTP, WebSocket, Unix Socket, stdio는 한 세션의 `dispatch`를 공유한다. [공통 클라이언트](../../../scripts/live/client.mjs)는 단건·배치의 응답을 RPC ID로 연결한다. 구독은 최신 요약만 합치며 영수증을 생략하지 않는다. 브라우저는 에디터의 동일 출처 등록권을 한 번만 사용한다. Canvas 관람 권한은 읽기와 표시 상태 전송만 허용한다.
3. [메서드 선언](../../../packages/engine/src/live/schema.ts)에서 [CLI](../../../packages/cli/src/live.ts)의 동사와 [JSON-RPC](../../../packages/engine/src/live/rpc.ts) 입력 검증, 공개 메서드 설명을 얻는다. `live.list`에서 대상별로 허용된 동작과 현재 작성자, 번호를 확인한다. 호스트가 발급한 권한과 각 소유자의 입력 검사를 모두 통과해야 한다. 접속 파일은 프로젝트 상대 경로만 허용하며 브라우저 정적 제공 경로에서 제외한다.
4. [세션](../../../packages/engine/src/live/session.ts)은 같은 대상의 변경을 순서대로 확정한다. 기존 [CommandLedger](../../../packages/engine/src/hosting/ledger.ts)에서 추출한 [연속 번호와 완료 범위](../../../packages/engine/src/hosting/sequence.ts)를 공유한다. 재시도는 기준판 검사 전에 원래 본문과 대조한다. 접수 전 거절은 번호를 소비하지 않는다. 접수한 요청은 거절도 기록한다. 장부 범위를 벗어난 작업을 자동 재실행하지 않는다.
5. 출력이 끊겨도 요청은 소유자가 처리한다. 열린 소유자를 폐기하면 대기 호출은 `unknown`으로 끝나며 같은 이름을 다시 열 때 세대가 오른다. 새 세대로 이전 권한의 대상 범위나 영수증을 옮기지 않는다. 변경 전후의 지연이 있는 문서 후보는 확정 직전에도 권한·세대·판을 확인한다.

## 엔진을 확장한 부분

| 구간 | 구현과 경계 |
| --- | --- |
| P0 | [공통 장부](../../../packages/engine/src/live/session.ts)와 [프레임 처리](../../../scripts/live/lines.mjs)를 분리했다. 메시지당 8 MiB, 동시 처리 128건, 최근 완료 256건과 대기 요청, 보관 예산 64 MiB를 적용한다. [기존 월드 브리지](../../../scripts/live/legacy.mjs)는 별도 접속권으로 같은 관리자를 본다. 기존 MCP 명령에는 변경이 없다. |
| P1 | [월드](../../../packages/engine/src/live/worlds.ts)의 설정 패치는 세대를 고정하고 `runtime.manage`에 넘긴다. [게임](../../../packages/engine/src/live/game.ts)의 `trainingHealth`는 예상 현재값을 검사해 선언한 사건에 넘긴다. 일반 피격은 기존 입력·효과 경로를 지난다. |
| P2 | [구조 변경](../../../packages/engine/src/composition/structure.ts)의 `replaceFunction`과 [Simulation.edit](../../../packages/engine/src/composition/simulation.ts)가 기존 명명 함수와 부분 적용을 다시 연결한다. 서명·의존성·상태 보존 조건과 진행 중인 대기를 검사한다. 외부 처리기가 있거나 대기 중인 실행의 의미가 바뀌면 거절한다. 미지원 후보로 상태를 재초기화하지 않는다. |
| P3 | [문서 소유자](../../../packages/editor/src/live/documents.ts)는 모델과 위젯의 기존 이력·편집·준비 함수를 사용한다. [stageSource](../../../packages/engine/src/modeling/project-document.ts)는 새 모듈과 기존 원문 변경·삭제, 참조와 잠금표를 한 번에 검증한다. [에디터](../../../packages/editor/src/live/workspace.tsx)는 같은 세션을 구독하고 각 화면에 [현재 판의 표시용 문서](../../../packages/editor/src/live/projection.ts)를 만든다. |
| P4 | [Live Canvas](../../../packages/editor/src/live/canvas.ts)는 기존 TALUS의 스튜디오, 렌더링 큐, 카메라와 출력 장치를 사용한다. [제작 명령](../../../examples/procedural-modeling/pickup/author.mts)은 호출할 때마다 최신 원본을 읽고 한 번만 변경한다. 정지 중에는 명령을 보내지 않는다. 실제 대화 인식이나 재생 시간표는 포함하지 않는다. |
| P5 | [선언 추출](../../../packages/engine/src/live/export.ts)은 함수 호출 그래프를 따라가고 선택한 게임을 재컴파일한다. 범위를 증명할 수 없으면 `live.dependency`로 거절한다. [저장 어댑터](../../../scripts/live/export.mjs)는 허용된 단일 출력을 임시 파일에 쓰고 다시 읽은 다음 기존 파일을 교체하지 않는 링크로 공개한다. 기존 출력 교체와 다중 파일 원위치 저장에는 조건부 원자 교체를 보장하는 별도 호스트가 필요하다. |

## EMBER 관람 예제

[전체 조립 영상](ember/assembly.mp4)과 [명령별 시각 및 재현 방법](ember/commands.ko.md)을 함께 보관한다. 18개 그룹을 순서대로 추가한 [최종 선언](ember/ember.model.package)은 아래 다섯 조립 단계로 만든 결과와 바이트까지 같다. 영상의 명령 패널은 실행 시각과 표시 결과를 바탕으로 편집했다.

사용자는 브라우저에 작품만 띄우고 Codex 대화에서 수정 방향을 정한다. [각 명령](../../../examples/procedural-modeling/author.mts)은 현재 판과 다음 변경 번호를 조회하고 변경 하나를 요청한다. 제작 순서나 재생 시계를 런타임에 심지 않았다. 사용법과 실제 저장 명령은 [가이드](../../guides/tools/live-runtime.ko.md#ember)를 따른다.

| 검토 항목 | 근거와 판정 |
| --- | --- |
| 대상과 비례 | [Royal Enfield 기술 제원](https://www.royalenfield.com/content/dam/open-pdf/royal-enfield-continental-gt-650-technical-specification.pdf)의 축간 거리와 휠 규격, [측면과 사선 사진](https://www.urbanrider.co.uk/royal-enfield/motorcycles/new-bikes/continental-gt-650.html)에서 탱크·프레임·시트와 엔진의 상대 배치를 참고했다. 새 모델은 차축 간격 1,420 mm, 양쪽 쇽과 2기통, 별도의 주황색 외장과 아이보리 띠를 쓴다. |
| 모델과 표현 | [바퀴](../../../examples/procedural-modeling/motorcycle/wheels.ts), [프레임](../../../examples/procedural-modeling/motorcycle/frame.ts), [동력계](../../../examples/procedural-modeling/motorcycle/power.ts), [외장](../../../examples/procedural-modeling/motorcycle/body.ts), [마감](../../../examples/procedural-modeling/motorcycle/fixtures.ts)을 같은 좌표에서 조립했다. 측면·앞뒤 사선으로 포크, 시트, 탱크 경계, 스포크와 배기계를 확인했다. 정적 조립 예제이며 주행과 물리 검증은 범위 밖이다. |
| 엔진과 재사용 | [모듈 합성](../../../examples/procedural-modeling/motorcycle/design.ts)이 기존 `workshop@4` 선언, 원본 위치, 잠금표, 증분 평가, 이력과 동일 스튜디오·장치 수명을 사용한다. 시트 수정 뒤 마감 추가, 전조등만 재생성, 독립 패키지 설치와 화면 재편집을 확인했다. 호스트에 모터사이클 전용 RPC는 없다. |
| 관람과 동작 | [브라우저 시험](../../../tests/live-runtime/motorcycle.mjs)에서 실제 제작 프로세스를 매번 띄우고 HTTP·WebSocket·Unix Socket을 바꿨다. 관람 화면에는 캔버스만 있다. 체감과 개입은 자동 편집이나 이미지를 받은 사실만으로 판정하지 않는다. |

### 조립 도중 수정한 결과

[최종판 실기 기록](verification/04/verification.json)과 [판별 변경 내용](verification/04/ember.json)은 바퀴와 프레임을 유지한 상태에서 추가 지시를 처리하는 경로를 담았다. 3판의 차체에 4판에서 시트만 50 mm 올렸다. 5판의 마감 뒤에도 840 mm가 유지됐다. 6판에서 전조등을 50 mm 올린 뒤 7판에서 취소하고 8판에서 다시 적용했다. 전조등은 815 → 865 → 815 → 865 mm로 움직였고 시트는 그대로였다.

| 검토 항목 | 최종판의 판정과 범위 |
| --- | --- |
| 관람자 경험 | 미실행. 자동 입력으로 녹화했으며 처음 본 사람의 답과 개입 시각은 없다. |
| 표현 품질 | 정적 조립과 시각 확인 통과. 양쪽 API의 전체·앞·뒤 사선에서 시트와 테일 카울, 전조등과 포크, 휠 정렬을 확인했다. 주행과 소리는 해당 없음. |
| 엔진 기여와 재사용 | 통과. [기존 선언과 함수의 증분 평가](measurements.ko.md#화면-계산을-줄인-근거)를 두 모델이 공유한다. 임의 변경값 검증과 실행 취소·재적용, 새 문서에서의 편집이 통과했다. |
| 동작과 성능 | 자동 동작 통과. 두 API가 18그룹·112개 배치를 표시하고 같은 원본 파일을 내보냈다. 고정 성능 시험은 [TALUS 측정표](measurements.ko.md#화면-판정)를 따른다. EMBER의 영상 길이는 지연 성능 판정에 쓰지 않았다. |

이 워크트리의 `artifacts/live-runtime/EMBER-Live-Canvas.zip`에 두 API의 조립 영상과 원본 화면, 편집 가능한 `ember.model.package`, 변경 기록과 실행 안내를 담았다. 같은 원본을 `canvas`와 `editor-game`에서 각각 열고 18그룹·112개 배치와 최종 높이 두 값을 대조했다. 재개방한 문서는 0판에서 시작하며 이전 실행의 취소 기록은 이어지지 않는다.

<a id="results"></a>
## 03 인수 시험

12개 LR과 10개 LC가 통과했다. LC05·07·08·10·15는 실제 관람 또는 대화 조건이 남았다.

각 행의 판정은 [02의 입력과 기대값](contract.ko.md#matrix)에 따른다. 실기·관람·외부 대화가 필요한 행은 자동 입력이나 기록 장치로 대체하지 않는다.

| ID | 판정 | 관찰한 결과와 남은 조건 |
| --- | --- | --- |
| LR01 | 통과 | [빌드 CLI](../../../tests/live-runtime/process.mjs), [전송 시험](../../../tests/live-runtime/transports.mjs), [실제 stdio](../../../tests/live-runtime/stdio-cli.mjs)에서 같은 세대·권한·구독, 역순 응답과 독립 프로세스를 확인했다. |
| LR02 | 통과 | [세션](../../../tests/live-runtime/session.test.ts)과 실제 네 경로에서 잘못된 인증, 재사용한 티켓, 권한 오용, 만료 세대, 크기 경계, 혼합 배치와 알림을 검증했다. |
| LR03 | 통과 | 확정 직후 응답을 유실시킨 4×4조합에서 한 번만 확정됐다. 257건 이후 만료, 같은 번호의 다른 내용 충돌과 대기 영수증을 확인했다. |
| LR04 | 통과 | [월드 조정](../../../tests/live-runtime/game.test.ts)에서 0판, 체력 90, 10틱, 새 실행 100을 확인했다. [기존 브리지](../../../tests/live-runtime/legacy.mjs)에서도 같은 상태를 읽었다. |
| LR05 | 통과 | 정지와 30 Hz를 1판으로 확정한 뒤 60 Hz로 복귀했다. 잘못된 두 번째 필드와 세대는 전체 변경을 거절했다. |
| LR06 | 통과 | 독립 CLI에서 100 → 75 → 65, 피해 1회, 원본판 0을 확인했다. 재전송 뒤에도 체력 65였다. |
| LR07 | 통과 | [함수 시험](../../../tests/live-runtime/functions.test.ts)과 [두 편집 × 16경로](../../../tests/live-runtime/game-transports.mjs)에서 80/160 → 80/240 → 50/150, 취소 50/100, 대조군 60/120을 확인했다. |
| LR08 | 통과 | 누락·인수·순환·반환·서명·의존성·비유한 값과 대기 중인 동작을 검증했다. 예약 입력과 타이머, 난수, 효과 순서는 동일 조건에서 비교했다. |
| LR09 | 통과 | [실제 에디터](../../../tests/live-runtime/editor.mjs)에서 모델·UI·게임·월드의 구독 4개 중 UI만 닫아 3개가 됐다. 게임의 한 번 피격과 문서 편집, 느린 소비자·끊긴 연결의 격리를 확인했다. |
| LR10 | 통과 | [패키지 소비](../../../tests/live-runtime/consumer.mjs)에서 JSON·YAML·TypeScript의 두 호출 위치, 70/210·79/237과 재편집 80/160을 확인했다. |
| LR11 | 통과 | [내보내기](../../../tests/live-runtime/export.test.ts)에서 원본 100, 체크포인트 50, 다른 계획 거절, 저장 충돌·쓰기 실패와 재전송을 확인했다. |
| LR12 | 통과 | 같은 입력의 독립 게임과 연결 실행을 대조했다. 대기 중 종료, 창·파이프 분리, 소유자 폐기, 이전 세대의 늦은 결과와 [실행기 종료](../../../tests/live-runtime/launcher.mjs)를 확인했다. |
| LC01 | 통과 | 브라우저의 열린 문서, 편집기·CLI 이력 공유, 세대가 다른 대상의 거절, 읽기 권한의 편집·저장 차단을 검사했다. |
| LC02 | 통과 | [문서 시험](../../../tests/live-runtime/documents.test.ts)에서 같은 요청의 영수증 재사용과 다른 본문·세대 거절, 중복 없는 이력을 확인했다. |
| LC03 | 통과 | 가로대를 추가한 뒤 이전 판으로 편집하면 거절된다. 다시 읽은 길이 1,780을 유지하며 일반 편집기에서 깊이를 515로 바꿨다. 재로드 후에도 값과 가로대가 남았다. |
| LC04 | 통과 | 두 API의 빈 스튜디오에서 잘린 원본·누락 모듈·잘못된 단위를 거절했다. 5/67 → 11/104 → 16/122를 호스트의 그룹·배치와 화면 판으로 확인했다. |
| LC05 | 미완료 | Chrome에서 [실제 가림과 복귀](../../../tests/live-runtime/visibility.mjs)를 구분했다. 숨긴 탭은 빈 판에 머물고 초점 없는 보이는 출력은 1판까지 갱신됐다. 복귀 즉시 1판을 확인했다. 물리 화면 두 대에 Codex와 뷰포트를 나란히 둔 관람 자료가 없다. |
| LC06 | 통과 | WebGPU에서 13판의 실제 제출 완료 통지를 보류해 화면 12판 동안 원본 15판을 확인했다. 두 API에서 장치 손실 후 장치 2에 최신 18판을 표시했다. 교체된 장치와 마지막 장치의 추적 핸들 수는 0이다. |
| LC07 | 미완료 | 마감·단축·가로대의 자동 편집과 화면을 검증했다. 조립 도중 실제 Codex 대화로 길이를 바꾸는 관찰은 남았다. |
| LC08 | 미완료 | 실제 장치에서 표시 12판과 작업본 13판을 겹치고 2,080에서 300 mm를 한 번 줄였다. 실제 대화로 중지·계속을 지시한 시점의 자료는 없다. |
| LC09 | 통과 | 허용된 임의 길이와 1,581 거절, 캐빈과 앞 기준 보존 및 새 길이에 따른 배치 좌표를 검증했다. |
| LC10 | 미완료 | 두 실제 화면에서 26 → 27 → 26 → 27, 같은 원형의 배치 둘과 취소·재적용 시 원본 일치를 확인했다. 취소·재적용은 외부 시험 코드가 요청했다. 실제 대화로 지시한 관찰이 남았다. |
| LC11 | 통과 | 새 모듈과 잠금표·루트 원문을 한 후보로 검증했다. 잘못된 경로·잠금·참조와 저장 직전 실패에서 기존 원본을 유지했다. |
| LC12 | 통과 | [새 브라우저와 호스트](../../../tests/live-runtime/reopen.mjs)에서 저장본을 다시 열고 길이 1,580, 27/200, 차축 1,750과 가로대 1,500/2,380을 확인했다. 편집기에서 정의를 찾아 [독립 설치본](../../../tests/live-runtime/installed.mjs)의 평가와 대조했다. |
| LC13 | 통과 | 위젯의 10 → 40 → 60 → 10 → 60을 실제 브라우저에서 확인했다. 입력값 60은 원본 이력을 만들지 않았다. 새 호스트는 저장한 연결을 복원하고 입력값 40에서 시작했다. |
| LC14 | 통과 | 준비 취소, 확정 후 실패와 늦은 응답을 [문서 시험](../../../tests/live-runtime/documents.test.ts)에서 검증했다. 실제 창에서 모델·UI의 두 소켓을 함께 끊고 새 권한으로 재접속해 다시 편집했다. 게임 상태는 동일했다. |
| LC15 | 미완료 | 처음 보는 사람의 관람과 피드백 자료가 없다. 자동화 결과와 구분한다. |

<a id="reproduce"></a>
## 재현과 기준판

Node.js 24.18.0과 기존 의존성을 사용했다. 별도 워크트리는 원래 저장소의 `node_modules`를 연결해 사용한다. 실행은 저장소 루트 기준이다.

```sh
npm run check
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run package:core
npm --prefix packages/cli run build
npm --prefix packages/editor run build
npm run test:live
npm run test:live:integration
node --import tsx tests/live-runtime/consumer.mjs
npm run check:public-api
LIVE_HEADED=1 npm run test:live:browser
LIVE_RECORD=1 LIVE_HEADED=1 node --import tsx tests/live-runtime/motorcycle.mjs webgpu frame engine body finish edit
LIVE_RECORD=1 LIVE_HEADED=1 node --import tsx tests/live-runtime/motorcycle.mjs webgpu continue
LIVE_RECORD=1 LIVE_HEADED=1 node --import tsx tests/live-runtime/motorcycle.mjs webgl2 continue
```

**[실기 재개 결과](verification/03/hardware.json)** · 회귀 166건과 실통신 통합 15건이 각각 전부 통과했다. 루트·CLI·에디터 타입 검사, 코어와 CLI 패키지 생성, 에디터 빌드와 별도 설치 시험이 통과했다. 기존 가이드에 쓰인 `aggregation` 색인 경고와 에디터의 대형 번들 경고가 있었다. 새 가이드는 빌드한 CLI의 `find guide 'Live Runtime'`으로 조회했다.

전역 공개 API 감사는 불일치 411건으로 실패했다. 기준 커밋의 소스와 명세를 별도 디렉터리에 풀어 같은 감사 함수를 실행했다. 전후 진단 목록의 SHA-256이 일치했다. 새 `live` 모듈과 `replaceFunction`의 누락은 없다. [첫 실행](verification/03/results.json)에서 GPU 잠금으로 보류한 브라우저 시험은 장치가 반환된 뒤 Chrome 159.0.8154.113에서 재개했다. 콘솔의 세션 파일 접근 거절과 재연결 시험의 `live.disconnected`는 의도한 실패 주입이다.

루프백 시험은 로컬 포트와 Unix Socket을 사용한다. 패키지 시험은 새 임시 폴더에 로컬 tarball과 의존성을 설치한다. `tests/live-runtime/installed.mjs`는 이 시험의 자식 프로세스다. 02의 역사적 검산 파일은 당시 `replaceFunction`이 거절된다는 전제를 포함하므로 새 동작은 [03 함수 시험](../../../tests/live-runtime/functions.test.ts)으로 확인한다.

이 워크트리의 실행 로그는 `artifacts/live/` 아래에 남긴다. 저장소에서 제외되는 경로다. 실제 화면 시험은 [일반 에디터](../../../tests/live-runtime/editor.mjs)와 [관람 화면](../../../tests/live-runtime/canvas.mjs)이 Chrome에서 실행되며 `artifacts/live-runtime/`에 장치별 증거를 쓴다. 같은 장치를 사용하는 다른 실행의 잠금은 제거하지 않는다.

[04 측정 조건](contract.ko.md#measure)은 그대로 유지한다. 03 시험의 총 소요 시간은 p95가 아니다. 단발 CLI·지속 연결·실제 화면의 판정은 [04 기록](measurements.ko.md)에서 구분한다.


### 기록한 원자료

- `artifacts/live/regression-final.log`와 `integration-final.log`가 원래 시험 출력이다. [별도 명령](verification/03/regression.sh)은 기존 게임·월드·CLI·MCP·모델·UI·저장 시험과 새 시험을 함께 실행한다.
- `artifacts/live/checks.log`, `package-final.log`, `cli-final.log`와 `consumer.log`에 타입 검사·패키지·소비 시험 로그를 남겼다. `public-api-final.log`와 `public-baseline.log`에서 진단 차이를, `browser.log`에서 장치 잠금을 확인할 수 있다.
- `artifacts/live/03b/`에 재개 후의 시험 로그가 있다. `artifacts/live-runtime/motorcycle-webgpu/viewport.mp4`는 Chrome의 실제 프레임 304개를 원래 시간 간격으로 인코딩한 무음 관람 자료다. 실행기에서 `LIVE_RECORD=1`을 켜면 로컬 `ffmpeg`를 사용한다. `editor/saddle.png`는 별도 작업 화면이다.
- `artifacts/live-runtime/motorcycle-continuation-webgpu/`와 `motorcycle-continuation-webgl2/`에는 조립 중 수정한 최종판의 실제 화면·무음 영상·`ember.model.package`가 있다. 각 영상은 1,920×1,080 H.264 317프레임이다. 두 파일의 원본 해시와 다시 연 편집기 시험은 [최종 검증표](verification/04/verification.json)에서 확인할 수 있다.
