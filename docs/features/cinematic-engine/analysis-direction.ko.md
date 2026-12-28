# 01 Ultra · 연출 권한에서 테이크 편집과 출력까지

[P4·P5 인수 조건](development.ko.md#p4) · [시네마틱](cinematic.ko.md) · [제작과 출력](production.ko.md) · [재현 코드](analysis-direction.probe.mjs)

**재접속한 호스트는 이전 요청의 결과를 알려 준다. 새 순번으로 같은 행동을 보내면 게임이 다시 실행한다.** 연출에서 선택을 한 번으로 제한하려면 게임이 승인한 행동과 원래 요청의 대응을 보존해야 한다. 편집과 출력에서도 같은 108초를 읽을 수 있지만 카메라 키, 미리보기, 영상 프레임은 각각 다른 경로를 거친다.

## 재현 조건

2026-12-27 · `main` 조사 시작 `9a284e23`, 재검사 후 `9d146ca7` · Node.js 24.18.0 · FFmpeg와 ffprobe 8.0.1. 해당 호스트·편집 명령·모션 작성기·CLI 소스와 가게 선언에서 두 판의 차이를 찾지 못했다. 원본은 [가게](../../../tests/network-counter.ts), [스타터 월드](../../../packages/cli/examples/starter.world.json), [제안서의 첫 YAML](proposal.ko.md)이다. 스타터의 종료 키만 메모리에서 30초에서 120초로 옮겼다. 이 검산은 Passage의 에셋이나 그래픽 장치를 사용하지 않는다.

저장소 루트에서 실행했다. 새 검사 5건과 기존 회귀 31건이 모두 통과했다. 새 검사는 현행 거절·차이까지 재현한다. O2는 두 실행 파일이 없으면 건너뛰며 이번에는 실행했다.

```sh
node --import tsx packages/cli/src/main.ts find guide '관전' --limit 3
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/hosting
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/hosting#spectatorView' --json
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/hosting#spectatorView'
node --import tsx packages/cli/src/main.ts get api --module @everlight/motion-authoring
node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-direction.probe.mjs
node --import tsx --test --test-reporter=spec tests/world-hosting-commands.test.ts packages/cli/tests/recording.test.ts packages/cli/tests/camera-playback.test.ts
```

가이드·예제 검색은 각각 0건이었다. 함수 상세에는 [호스트 시험](../../../tests/world-hosting.test.ts)과 [전투 관전 시험](../../../tests/world-hosting-combat-acceptance.test.ts)이 있었다. [루트 공개 경로](../../../package.json)는 `everlight-engine/hosting`, [작성기](../../../packages/motion-authoring/package.json)는 `@everlight/motion-authoring`, [CLI](../../../packages/cli/package.json)는 `@everlight/cli/capture`를 선언한다. 루트에서 `node --import tsx --input-type=module -e "await import('@everlight/cli/capture')"`는 `ERR_MODULE_NOT_FOUND`였다. 검산은 `tsx`로 모션 패키지 이름을 해석하고 엔진·CLI의 공개 함수는 소스에서 불러왔다. E3은 편집기 내부 함수를 호출했다. 새 프로젝트에서 설치한 패키지의 동작은 P5-D에서 별도로 확인해야 한다.

## P4 · 누가 무엇을 보고 실행하는가

[Passage 재생 루프](../../../examples/passage/main.ts)에서 인트로는 오디오 시각을 읽고 도보는 `travel`에 입력과 경과 시간을 넘긴다. 자연 종료는 `await film.drawAt` 뒤 `audio.ended`와 120초를 확인해 `explore`로 넘어간다. 반면 `jump(120)`는 바로 `beginWalk → explore`를 호출한다. `pauseWalk`는 입력과 이전 시각을 지운다. 종료 지점을 탐색하는 편집 도구에서 이 함수를 그대로 호출하면 플레이어가 생긴다. 다른 메뉴가 카메라만 먼저 빌렸을 때 이동·시선·버튼을 소유자별로 반환하거나, 관전자에게 별도 숏을 선택해 줄 입력은 이 함수에 없다.

### H1 · 늦은 참가와 승인 응답 유실

`compileHosting → open → commands.join`으로 연 실제 로컬 호스트에 시드 71, 120 Hz 수동 시계, `beforeStep`, 명령 이력 2건, 휘발성 방을 사용했다. 구매자 Ada가 수량 2를 요청한 뒤 확정 응답을 읽지 않은 채 Bo가 관전하고 Ada가 재접속했다. 네트워크 단절 자체는 주입하지 않았다. [시계 검산](analysis-time.ko.md)의 가게와 같은 규칙을 쓰며 틱 길이는 다르다.

| 조작 | 기대와 관측 |
| --- | --- |
| 같은 순번 1을 두 번 제출 | 두 응답이 `accepted`였다. 스텝 전 재고 8, 효과 0건, 첫 스텝 뒤 재고 6, 현금 12, `supplied(2)` 1건이다. |
| `watch → poll → spectatorView.accept` | 8,333 µs에 읽기 전용 `Counter.stock=6` 한 필드만 도착했다. 비공개 현금은 `undefined`였다. 같은 내용을 복제한 프레임은 `hosting.stale`, 원래 발급한 프레임은 성공이다. |
| `reconnect` 뒤 원 요청을 `lookup` | 이전 연결은 `hosting.stale`, 새 연결은 `final/applied`, 요청 세대 1·현재 세대 2였다. 추가 효과 0건이다. |
| 관전 권한 회수 | 관전자 뷰는 재고를 더 읽지 못했다. 이미 전달한 패킷에는 여전히 6이 남았다. |
| 같은 인자를 순번 2로 제출 | 새 구매가 합법적으로 성립해 다음 스텝에 재고 4, 누적 효과 2건이다. 응답 유실을 이렇게 복구하면 동일 행동을 한 번 더 수행한다. |

[공개 필드 투영](../../../packages/engine/src/network/projection.ts)과 [관전 뷰](../../../packages/engine/src/hosting/spectator.ts)는 다시 쓸 수 있다. 발급 객체를 확인하는 로컬 뷰에 직렬화한 프레임을 그대로 넘길 수 없다. [명령 처리](../../../packages/engine/src/hosting/commands.ts)와 [기록](../../../packages/engine/src/hosting/ledger.ts)의 조회에는 `expired`·`unknown` 등도 있다. 확정 여부가 불분명할 때 자동 재발행할 근거는 없다.

**02의 선택.** P4-A는 전지적 숏을 고른 뒤 표시만 가리는 방식과, 권한별 공개 관측으로부터 후보·확대·자원 요청까지 계산하는 방식을 대조한다. 후자는 이미 나간 패킷을 회수할 수 없다는 조건과 맞는다. P4-B는 두 화면의 렌더 이력과 한 청취자의 대사·자막을 나눠 검증한다. P4-C는 전체 모드 복원과 채널별 이전 소유자·세대가 일치할 때만 반환하는 방식을 중첩 메뉴로 비교한다. P4-D는 공동 넘기기·선택마다 게임이 부여한 업무 키와 최초 요청을 연결할 위치, 보관 기한 뒤 조회 주체를 정한다. 숨긴 배우의 위치만 바꾼 두 중계, 디졸브·대사 중복, 중첩 메뉴·공동 승인과 서버 재기동은 이 가게 시험에서 확인하지 않았다.

## P5-A · 같은 시각을 고치는 두 경로

**E2 · 스칼라 테이크.** [모션 작성기](../../../packages/motion-authoring/src/index.ts)의 `take.revision → trim → undo`에서 2초간 45°에서 49°로 변하는 렌즈와 1초의 `grip`을 사용했다. 0.5~1.5초를 남긴 판 1은 길이 1초였다. 실행 취소는 길이 2초의 원본 판 0을 그대로 돌려줬다. 새 구간의 0.5·0·0.5초를 `animation.preview`로 읽으면 47°·46°·47°, 사건 0건이다. [클립](../../../packages/motion/src/index.ts)의 `event(0, 0.5)` 구간 조회는 후보 1건이다. `animation.capture`에 107·108·109를 요구하고 107만 확정, 108 미확정, 109 누락으로 주면 107만 남고 나머지는 결측이다. 호출자가 승인을 철회하면 `edit.capture`다. 이 입력에는 호스트가 증명하는 역할별 권한과 배우·조명·소리의 동일 판을 확인하는 절차가 없다.

**E3 · 편집기 문서.** [planWorld](../../../packages/editor/src/model/edit.ts)는 월드 판 7에 `at = 108 + 1/60`인 카메라 키를 받았다. [24 fps 변환](../../../packages/engine/src/shot.ts)이 2592.4를 2592로 반올림해 판 8은 0·108·120초 세 키가 됐다. 원본은 두 키 그대로였다. 판 8에서 정확히 108초에 46°를 쓰면 기존 45°를 교체한다. 이 경로로 두 시각의 키를 독립적으로 보존할 수 없다.

| 같은 이전 판 7을 다시 보냄 | 기대 | 실제 |
| --- | --- | --- |
| `at = 108` | `revision.conflict` | 일치 |
| `at = 108 + 1/60` | 같은 충돌과 원래 시각 | `schema.invalid`, 경로 `["path", 1]` |

충돌 진단이 `["camera", edit.at]`을 만들지만 [진단 스키마](../../../packages/engine/src/result.ts)는 문자열과 음이 아닌 정수 인덱스만 받는다. 두 거절 뒤 판 8의 45°는 유지됐다. [편집기 재생 패널](../../../packages/editor/src/panels/playback.ts)은 게임 `timeline`과 `send`를 다룬다. E2로 검증한 미리보기의 효과 0건을 이 패널 전체로 확대할 근거는 없다.

**02의 선택.** 월드 키를 즉시 반올림해 저장할지, 원래 시간·배치·판을 보존하고 출력에서만 투영할지 정한다. 두 시각을 편집해야 하면 후자가 필요하다. 진단은 안정된 명령 인덱스와 요청 시각을 분리한다. CLI와 편집기에서 같은 원본을 재개하는 시험에 분할·롤·슬립·대체와 한 배치만 바뀌었는지 확인할 관측을 추가한다.

## P5-B~D · 108초 재촬영과 120초 경계

[withCapture](../../../packages/cli/src/capture.ts)는 기본 레지스트리를 유지하며 캡처 장치와 선택적 인코더를 붙인다. 인코더를 공급하면 `record viewport main`을 쓸 수 있다. [월드 입력](../../../packages/cli/src/camera-source.ts) → [격리한 뷰포트](../../../packages/cli/src/viewport-output.ts)의 `load → seekFrame → capture` → [녹화](../../../packages/cli/src/recording.ts)의 `write → finish` 순서다. 재현 코드는 메모리 저장소와 `--dry-run --read-only`를 사용했다. 장치 호출은 수행됐고 파일 커밋은 0건이었다.

| 검산 | 입력과 독립 기준 | 관측 |
| --- | --- | --- |
| O1 · 원본 | `cinematic.draft.1`에서 2592번 한 장 요청 | `schema.invalid`로 거절됐다. 인코더 쓰기 0건이다. 이 경로가 받는 입력은 기존 월드다. |
| O1 · 끝점 | 120초 월드에서 2879번부터 2장, 이어서 3장 요청 | 119.958333…초와 120초를 모두 읽어 2880번까지 성공했다. 2881번이 포함되면 `record.range`이며 추가 쓰기는 없었다. 종료 자세 조회가 가능하다. 납품 구간 `[0, 120)`의 마지막은 2879번이다. |
| O2 · 실제 코덱 | `[107, 109)` × 24 fps, 2568~2615번을 차례로 요청 | 48개 번호가 일치했다. 합성 PNG를 FFmpeg로 인코딩하고 ffprobe `-count_frames`로 MP4를 독립 검사했다. 16×16, 24/1 fps, 읽힌 영상 48장, 오디오 0개다. CLI 보고 길이 2초와 맞는다. |

O1은 내용 없는 `ftyp/moov/mdat` 상자로도 성공한다. 기존 검사는 16 MiB 이내의 컨테이너 외형을 확인하고 코덱과 표본표를 인코더에 맡긴다. O2는 검산 코드가 넣은 실제 외부 인코더와 별도 검사기를 쓰며 화면은 합성했다. [E1 산술](verification.ko.md), CLI 성공, 실제 디코딩 결과, 작품의 화질과 음성 동기는 각각 다른 증거다.

[오디오 그래프 CLI](../../../packages/cli/src/audio-timeline.ts)의 JSON 읽기는 1~2채널, 한 번에 최대 65,536 오디오 프레임이다. 이 경로로 48 kHz 120초를 읽으면 최소 88회다. 2592번의 첫 샘플은 채널당 5,184,000번이고 끝 경계는 5,760,000번이다. 이 계산만으로 분할 사이의 효과기 상태나 영상과의 동기를 확인할 수 없다.

**02의 선택.** 기존 단일 MP4 완성 후 게시와 구간별 검증 후 병합을 비교한다. 후자는 판·뷰·에셋·셔터·색 변환을 고정하고 2591번까지 확인한 출력, 2592번 예열에 필요한 이전 상태, 처음 쓸 오디오 샘플을 구분해야 한다. 별도 프로세스에서 게임 없이 테이크·독립 세트를 다시 여는 작업, 1·4회 셔터 표본 대조, 중단·중복 제출, 완성 파일의 2,880장과 채널별 표본 수, 외부 형식 왕복·손실 및 설치한 패키지로의 교체는 미검증이다.
