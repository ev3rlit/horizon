# Reinforcement Learning Editor · 01 Ultra 전체 시스템 분석

[진행 기록](progress.ko.md) · [제안서](proposal.ko.md) · [인수 시험 24개](development.ko.md#phases) · [02 Max 통합 설계](prompt.ko.md#design)

2026-12-27 · `feat/spellimals-rl` · 제품 소스 `a431c35e` · 분석 기준 문서 `b0a05736`. 이 문서의 P 번호는 **에디터**의 [개발 계획](development.ko.md)을 가리킨다. ‘03 원본’은 [기존 Spellimals 실행](../reinforcement-learning-example/implementation.ko.md) `065e4840-0190-450b-8940-cafcafb5efac`이다.

**지금 검산할 수 있는 것은 실행 중인 모델이 선택한 카드와 그 결과, 저장 전후의 정책 차이다.** 첫 카드가 선택된 순간의 정규화 입력과 로그 확률, 수집 버퍼에 들어간 시각, 가중치 갱신 시각과 손실은 기존 실행 파일에 없다. 관전 화면에서 본 전투를 학습 갱신 한 번으로 세면 틀린다.

| 알고 싶은 것 | 확인한 사실 | 02에 넘길 쟁점 |
| --- | --- | --- |
| 저장한 경기를 열 수 있나? | 여정 재생기는 동작한다. 기존 프로젝트 열기는 학습 폴더를 인식하지 못한다. | 승인된 파일만 읽고 실제로 검증한 범위를 표시하는 방식 |
| 지금 보이는 A가 훈련 중인가? | 두 세션의 A가 겹치며, 세션이 0개여도 마지막 A가 남는다. | 실행·세션·세대 식별과 연결·실행·파일 상태 분리 |
| 어떤 경험으로 갱신했나? | 환경과 Python의 64행은 일치한다. 개별 행이 기록된 순간에 버퍼 반영이 끝났는지는 알 수 없다. | 훈련자의 수집·갱신 증거와 유실 처리 |
| 선택이 바뀌면 더 잘하나? | 고정 입력 64개 중 40개가 달라졌다. 점검 경기는 갱신 전후 각각 0/4승이다. | 동일 입력, 한 선택 분기, 전체 평가를 구분할 근거 |

<a id="surface"></a>

## 1. 현행 에디터로 확인한 범위 · P1, P2, P5

### 같은 화면 구조에서 실행 소유자가 달라진다

[진입점](../../../packages/editor/src/main.tsx)의 `?sample=worlds`가 [Live World](../../../packages/editor/src/live-world/index.tsx)를 지연 로드한다. [클라이언트](../../../packages/editor/src/live-world/client.ts)는 `everlight-live` 메타데이터 유무로 경로를 선택한다.

| 경로 | 소유자와 부수 효과 | 이번 검증 |
| --- | --- | --- |
| 독립 실행 | 현재 탭이 샘플 YAML로 만든 런타임을 소유한다. 브라우저 프레임에 맞춰 진행하고 탭을 닫을 때 반납한다. | Chrome에서 ‘월드 열기 → 멀티 월드’로 진입해 일시정지와 한 틱 진행, 장착 요청과 다음 틱 적용을 확인했다. |
| 연결 실행 | [게임 탭](../../../examples/multi-world-runtime/bridge.ts)이 진행하고 [브리지](../../../examples/multi-world-runtime/serve.mjs)가 에디터 WebSocket과 [CLI](../../../packages/cli/src/live-world.ts) 요청을 중계한다. 양쪽 모두 월드 명령을 보낼 수 있다. | 이번 실행에서 전투 254 → 271틱 동안 미리보기는 7.766667 → 10.833333초로 진행했다. 외부 복원 후 이전 선택의 조작은 비활성화됐고 새 주소는 `game@7`이었다. 고정 기대값은 17틱 차이와 세대 격리다. |
| 아레나 기록 | [조회 함수](../../../examples/training/viewer.mjs)는 저장된 경기·추적에서 좌석별 값을 찾는다. 첫 틱은 시작 행, 이후 구간은 끝 틱을 포함한다. | [CLI와 Chrome 시험](../../../tests/simulation/inspect.test.mjs) 4개 통과. 시드 71에서 0틱은 시작, 1~12는 결정 1, 13~24는 결정 2다. 첫 행동은 blue 1, red 0이다. 별도 워커 실행의 2틱 명중도 양쪽에서 찾았다. |

[선택 모델](../../../packages/editor/src/live-world/model.ts)의 두 화면, 현재 초점과 세대 고정, `read / subscribe / close` 구독 방식은 재사용 후보이다. [기사·장비 뷰포트](../../../packages/editor/src/live-world/Viewport.tsx), 직접 시계를 진행하는 로컬 모드와 `WorldCommand` 전송은 학습 관전자가 소유할 수 없다. 기존 아레나도 `matches / trace`와 틱을 전제하므로 학습 행은 별도로 연결해야 한다.

### 기록 폴더를 실제 로더에 넣은 결과

[경계 검산](surface.probe.mjs)은 브라우저와 같은 `File`을 Node에서 만들고, Electron의 기존 프로젝트 호스트에 03 경로를 선택 결과로 주입했다. 이 시험은 OS 파일 선택기를 자동 조작하지 않는다.

| 원본 | 브라우저의 [월드 읽기](../../../packages/editor/src/host/source.ts) | Electron의 [프로젝트 호스트](../../../desktop/project.cjs) |
| --- | --- | --- |
| `inputs.json` 1,268바이트 | JSON 해석은 성공하지만 `defineWorld`에서 `version` 규격이 다르다. | 단일 파일 읽기 성공. [프로젝트 검사](../../../packages/editor/src/model/project.ts)는 `manifest.missing`, 활성화는 `project.document`다. |
| `run/records.ndjson` 612,818바이트 | 선택기는 JSON/YAML 한 파일을 받는다. 직접 넘겨도 두 번째 줄 첫 열에서 단일 JSON 해석에 실패한다. | 읽기에서 `project.format`으로 거부한다. |

파일이 작아도 이미 실패한다. [브라우저 로더](../../../packages/editor/src/host/files.ts)의 1 MiB 한도와 [데스크톱 파일 검사](../../../desktop/project-io.cjs)의 4 MiB 한도를 늘리는 것만으로는 해결되지 않는다. 승인 루트와 경로 교체 검사는 재사용할 수 있다. 쓰는 중인 파일에서 마지막 완전한 행을 판별할 근거가 별도로 필요하다.

실제 [Electron 전환 시험](../../../packages/editor/tests/project/switch.mjs)도 수행했다. 소프트웨어 WebGL 2에서는 그래픽 장치를 얻지 못해 시작 단계에서 중단됐다. 같은 소스의 기본 설정에서는 WebGPU·Apple Metal로 실행돼 취소·누락·기존 초안 보존·전환 후 격리까지 통과했다. 학습 폴더 자체의 거부는 위 로더 시험에서 확인했다.

### 데스크톱과 배포 경계

[메인 프레임 검사](../../../desktop/entry.cjs)와 [선택기](../../../desktop/editor-window.cjs)는 창·프레임·주소와 사용자가 고른 폴더를 확인한다. [에디터 페이지](../../../packages/editor/index.html)의 연결 정책은 `'self' data: blob:`이고 [패키징 검사](../../../scripts/package.mjs)는 개발 서버의 WebSocket 주소가 들어가는 것을 막는다. 같은 출처로 제공하는 브라우저와 달리 패키징된 `file:` 창은 관리자 포트를 자동으로 신뢰하지 않는다.

[기존 배포 검사](../../../packages/editor/tests/boundary.mjs)의 그래프 조건을 사용해 실제 입력과 외부 가져오기를 대조했다. 엔진 131, 게임 94, 플레이어 381, CLI 721개 입력에서 에디터, Spellimals 학습 모듈, hosting-grpc와 `@grpc/*` 참조는 검출되지 않았다. 모듈 수는 이 판본의 관측값이다. 일반 패키지는 에디터를 포함할 수 있고 `--studio-player-only`가 이를 제외한다. 이번에는 JS 그래프와 패키징 분기를 확인했으며 실제 ASAR 제작·실행은 03·05 회귀로 남긴다.

<a id="host"></a>

## 2. 관전에서 놓치는 것 · P2, P5

[기존 관전](../../../examples/spellimals/learning/watch.ts)은 앞선 HTTP 조회가 끝난 뒤 약 100ms 후 다음 조회를 예약한다. [서버](../../../examples/spellimals/learning/server.mjs)가 반환한 슬롯별 최신 저널로 [여정](../../../examples/spellimals/journey.ts)의 무리를 복원하고 [게임 화면](../../../examples/spellimals/demo.ts)에서 전투를 다시 그린다. `resume`은 무리를 복원하고 `replay`는 지난 전투까지 대조한다. 최신 장면은 모든 결정을 누락 없이 검증한 근거로 쓸 수 없다.

- **같은 슬롯명** — 직렬 호스트에 슬롯 A인 두 세션을 열어 47341과 102로 각각 초기화했다. 토큰은 둘 다 `A / 1 / 1 / 0`이다. 확정 원본은 두 행이지만 `snapshot`의 순번 2에는 102 한 건만 있다. 둘 다 닫아도 순번과 화면은 그대로다. [호스트](../../../examples/spellimals/learning/host.ts)의 `latest`가 슬롯만 키로 쓰기 때문이다. 현재 기본 훈련은 한 세션이 네 슬롯을 점유한다. 이 사례는 세션이 여러 개일 때의 반례다.
- **느린 화면과 닫기** — [기존 브라우저 시험](../../../examples/spellimals/learning/browser.test.mjs)에서 조회를 220ms씩 지연하고 A에서 B로 옮겼다. 탭을 닫기 전후 네 전이씩 총 8건이 직렬 기준과 일치했다. 이는 관전 독립성의 소규모 확인이며 04 처리량 측정은 아니다.
- **응답 유실** — [워커 시험](../../../examples/spellimals/learning/host.test.ts)과 [실제 Python gRPC](../../../examples/spellimals/learning/python/test_wire.py)에서 요청 2의 확정 뒤 응답을 유실시켰다. 동일 요청과 결과 조회는 같은 결과를 돌려줬다. 직렬과 워커의 D·B·A·C 요청 순서에서도 준비 4행과 행동 16행이 일치했다. 내용이 다르면 `training.conflict`, 보관 이력을 벗어나면 `training.expired`였다.
- **부분 확정** — B만 새 세대로 옮긴 후 A·D의 처리 중 A 워커를 종료했다. A는 `unknown` 뒤 `training.isolated`, D는 `ready`로 1,413틱 한 번이 남았다. [Python 수신기](../../../examples/training/python/client.py)는 모든 행을 확인한 뒤에만 현재 토큰과 관측을 교체한다. 손상된 응답의 일부 행을 `unknown`으로 바꾼 시험에서도 배치 게시를 막았다. 워커 종료와 Python의 응답 변조는 개별 시험이다.
- **복구 범위** — 기존 `recover`는 같은 호스트가 반납을 확인한 최근 16개 세션에서 확정한 마지막 위치까지 새 세션으로 재생한다. 진행 중인 세션이나 누락·손상 기록은 거부한다. 원본 기록 실패 시 `training.evidence`가 발생한다. 이 절차는 Python의 수집 버퍼·최적화 상태를 복원하지 않는다.

### 화면과 전송 재현 명령

저장소 루트에서 [예제 준비](../../../examples/spellimals/learning/guide.md)를 마치고 시작한다. 브라우저·Electron 시험에는 화면과 루프백이 필요하다. 이번에는 Node 24.18.0, Chrome 159.0.8154.113을 사용했다. 샌드박스에서 루프백이 `EPERM`으로 거부된 시험은 포트 사용이 가능한 환경에서 재실행했다.

```sh
F=docs/features/reinforcement-learning-editor
L=examples/spellimals/learning
R=artifacts/spellimals-learning/03
node --import tsx "$F/surface.probe.mjs" "$R"
npm --prefix packages/editor run check
npm --prefix packages/editor run test:project
npm --prefix packages/editor run test:project-switch
npm run build:world-runtime:tools
node tests/multi-world-editor.mjs
SIMULATION_BROWSER=chrome node --import tsx --test tests/simulation/inspect.test.mjs
node --import tsx --test "$L/server.test.mjs" "$L/proxy.test.mjs"
"$L/python/.venv/bin/python" -B "$L/python/test_wire.py" --spec "$R/spec"
# 기존 빌드가 없으면 먼저 npm --prefix examples/spellimals run build
node --import tsx "$L/browser.test.mjs"
```

프로젝트 검사 66개와 HTTP 관전·추천 프록시 2개는 모두 통과했다. 프로젝트 검사는 TypeScript 매개변수 속성을 읽기 위해 `tsx`가 필요하다. `node --test`로만 실행하면 두 파일 로딩이 실패했고 공식 `test:project` 명령에서 해결됐다.
