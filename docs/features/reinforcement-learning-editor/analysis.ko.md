# Reinforcement Learning Editor · 01 Ultra 전체 시스템 분석

[진행 기록](progress.ko.md) · [제안서](proposal.ko.md) · [인수 시험 24개](development.ko.md#phases) · [02 Max 통합 설계](contract.ko.md) · [03 Ultra 통합 구현](prompt.ko.md#implementation)

2026-12-27 · `feat/spellimals-rl` · 제품 소스 `a431c35e` · 분석 기준 문서 `b0a05736`. 이 문서의 P 번호는 **에디터**의 [개발 계획](development.ko.md)을 가리킨다. ‘03 원본’은 [기존 Spellimals 실행](../reinforcement-learning-example/implementation.ko.md) `065e4840-0190-450b-8940-cafcafb5efac`이다.

**기존 기록으로 모델이 선택한 카드와 그 결과, 학습 전후의 정책 차이를 검산할 수 있다.** 첫 카드가 선택된 순간의 정규화 입력과 로그 확률, 수집 버퍼에 들어간 시각, 가중치 갱신 시각과 손실은 기존 실행 파일에 없다. 관전 화면에서 본 전투를 학습 갱신 한 번으로 세면 틀린다.

| 알고 싶은 것 | 확인한 사실 | 02에 넘길 쟁점 |
| --- | --- | --- |
| 저장한 경기를 열 수 있나? | 여정 재생기는 동작한다. 기존 프로젝트 열기는 학습 폴더를 인식하지 못한다. | 승인된 파일만 읽고 실제로 검증한 범위를 표시하는 방식 |
| 지금 보이는 A가 훈련 중인가? | 두 세션의 A가 겹치며, 세션이 0개여도 마지막 A가 남는다. | 실행·세션·세대 식별과 연결·실행·파일 상태 분리 |
| 어떤 경험으로 갱신했나? | 환경과 Python의 64행은 일치한다. 개별 행이 기록된 순간에 버퍼 반영이 끝났는지는 알 수 없다. | 훈련자의 수집·갱신 증거와 유실 처리 |
| 선택이 바뀌면 더 잘하나? | 고정 입력 64개 중 40개가 달라졌다. 점검 경기는 갱신 전후 각각 0/4승이다. | 동일 입력, 한 선택 분기, 전체 평가를 구분할 근거 |

공개 기능은 프로젝트 색인 `dist/core/api.json` 형식 3에서 조회했다. `find guide 강화학습`과 `find example --api 'everlight-engine/hosting#trainingSessions'`는 각각 0건이었다. `describe api trainingSessions --module hosting`에는 세션 단위의 학습 공간과 좌석 순서로 이어 붙이는 마스크가 명시되어 있다. [공개 내보내기](../../../packages/engine/src/hosting/index.ts), [실제 구현](../../../packages/engine/src/hosting/training.ts), [예제의 호출](../../../examples/spellimals/learning/host.ts)을 대조했다.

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

<a id="records"></a>

## 3. 한 선택을 어디까지 재구성할 수 있나 · P0, P1, P3

[개발 계획의 두 명령 묶음](development.ko.md#evidence)을 그대로 실행했다. 기존 회귀는 35/35 통과했고, [원본 재생 검사](../../../examples/spellimals/learning/record.ts)는 훈련 64전이·마지막 자동 초기화 4회·완료 16여정, 점검 전후 각각 16전이·자동 초기화 0회·완료 4여정을 반환했다. 아레나 브라우저 시험 중 앞의 두 개는 이 35개와 겹친다.

```sh
R=artifacts/spellimals-learning/03
node --import tsx docs/features/reinforcement-learning-editor/records.probe.mjs "$R"
```

[기록 검산](records.probe.mjs)은 기존 파일만 읽는다. `inputs.id`, `completed.id`, `report`와 `run/train.json`, 완료 목록의 12개 파일과 명세 지문, 각 정책의 `bundle.id → hashes.json → 6개 파일`이 일치했다. 두 평가의 원본 행동·보상·최종 판정도 점검표와 맞았다. 해시를 확인한 범위와 원본을 재생한 범위는 다르다. 원본 파일은 [준비 절차](../../../examples/spellimals/learning/guide.md)를 거쳐 생성되는 로컬 자료다. 다른 실행에서는 그 실행의 ID와 독립 검산값을 사용한다.

### 시드 101000, 슬롯 A, 1세대, 에피소드 1

| 원본 위치 | 관찰한 값 | 사용할 때의 한계 |
| --- | --- | --- |
| 요청 1, 결정 0 | 준비 전투 972프레임, 관측 1,694개, 허용 행동 `0,8,9,10,15,16,17`. `point.ticks / atUs / reward`는 모두 0 | 준비 전투는 학습 전이가 아니다. 관측은 [게임에서 만든 값](../../../examples/spellimals/learning/task.ts)이다. |
| 요청 2, `previous.decision=0` | 직전 허용 행동 중 0 ‘새 친구’를 선택했다. `hand`는 `recruit, pact-compress, echo`다. | 현재 행의 `action / choice / hand / reasons`는 직전 선택에 속한다. [선택 규칙](../../../examples/spellimals/learning/draft.ts)이 자동 보충까지 결정한다. |
| 요청 2, 결정 1 | 2라운드 승리, 830틱, 13,833,333µs, +0.1. 다음 마스크의 가능 행동은 12개로 바뀌고 0은 빠졌다. | **첫 전이부터** 결과 마스크를 적용하면 합법적인 0을 금지로 오판한다. |
| `run/transitions.json`의 같은 요청과 토큰 | 시드·틱·누적 시각·사유·보상이 일치한다. 동일 방식으로 64/64행이 맞았다. | 이 파일에는 행동·손패·마스크가 없다. 어느 행동을 골랐는지는 호스트 기록으로 확인해야 한다. |
| 요청 3~5 | 행동 17 → 2 → 11, 전투 1,207 → 1,216 → 1,984틱. 보상 +0.1 → +0.1 → +1.0, 여정 합계 +1.3 | 결정 4는 종료다. 다음 마스크가 전부 거짓이어도 직전 선택은 유효하다. |
| 요청 21 | 모든 슬롯이 5세대 결정 0으로 다시 나타난다. A의 시드가 101000으로 돌아온다. | `tailReset`이 참이다. 다섯 번째 여정이나 새 경험으로 세면 안 된다. |

동일 세션에서 `slot, generation, episode, decision` 전체로 `previous`를 찾았다. 직전 마스크를 쓰면 금지 행동은 0/64, 결과 행의 마스크로 바꾸면 35/64였다. 후자에는 종료 16건이 포함된다. 원본의 한 행은 한 슬롯을 뜻하며 요청 번호 하나에 여러 슬롯이 있다. 파일에서 바로 앞줄을 택하거나 요청 번호만으로 합치면 다른 슬롯이 섞인다.

### 원본 일부를 메모리에서 제거한 반례

| 제거한 부분 | 기존 `verifyRows` 결과 | 추가로 대조할 증거 |
| --- | --- | --- |
| A의 결정 1 한 건 | 요청 3의 `/A previous`에서 실패. 앞서 검증한 결정은 0인데 다음 행이 결정 1을 요구한다. | 오류 지점과 실제로 빠진 지점을 구분한다. |
| A 전체 21행 | **통과**. 남은 63행은 행동 48, 마지막 초기화 3, 완료 12다. | 원래 예약 슬롯과 시드 일정, Python의 64전이에 대조하면 A가 빠진 사실이 드러난다. |
| 끝의 자동 초기화 네 행 | **통과**. 남은 80행은 행동 64, 마지막 초기화 0, 완료 16이다. | Python 행동 수만으로는 발견되지 않는다. 종료 방식과 마지막 초기화 기대값, 완료 목록을 대조해야 한다. |

검사기는 제공된 각 체인의 마지막이 5라운드이거나 마지막 자동 초기화이면 허용한다. 실제로 점검 실행은 자동 초기화 없이 끝난다. [훈련 실행기](../../../examples/spellimals/learning/run.mjs)는 그 위에서 별도로 시드·워커·행 수와 전이 대응을 확인한다. **경기 재생 일치와 실행 전체의 완전성은 따로 판정해야 한다.** 이 반례는 기존 실행기의 전체 완료 검사를 우회했다는 뜻이 아니다.

<a id="comparison"></a>

## 4. 정책 비교의 첫 불일치 · P4

[고정 입력 생성기](../../../examples/spellimals/learning/probes.ts)는 자동 선택으로 진행한 각 여정에서 네 손패를 저장한다. [정책 저장](../../../examples/spellimals/learning/python/bundle.py)에서는 각 판본의 정규화 통계로 처리한 뒤 단건·배치의 결정적 답을 대조한다. [평가](../../../examples/spellimals/learning/python/evaluate.py)는 각 모델이 고른 카드로 다음 전투를 진행한다.

**시드와 차례가 같아도 입력은 다를 수 있다.** 시드 110001의 세 번째 선택을 직접 대조했다.

| 자료 | 앞선 실제 선택 | 세 번째 행동 | 고정 입력 6번과의 차이 |
| --- | --- | --- | --- |
| `probes.json`의 0부터 센 6번 | 자동 17 → 2 | 전 15 ‘예비 보호막 · 수수’, 후 16 ‘예비 보호막 · 누룽지’ | 전후에 사용한 원본 관측과 마스크가 같다. |
| `check-before`의 경기 | 16 → 14 | 15 | 관측 19개, 마스크 1칸 |
| `check-after`의 경기 | 16 → 14 | 16 | 관측 19개, 마스크 1칸 |

두 점검 경기의 세 번째 입력은 서로 같았고, 고정 입력과는 달랐다. 행동 번호가 똑같이 15 → 16으로 보여도 서로 다른 손패의 근거를 교환할 수 없다. 고정 입력 전후에는 40/64건의 선택 변화가 있었고 별도 네 경기의 우두머리전 승수는 자동 1, 전 0, 후 0이었다. 모델과 정규화 통계가 모두 바뀌었다. 이 결과로 실력 향상이나 가중치만의 효과를 판정할 수 없다.

[한 선택 분기](../../../examples/spellimals/learning/compare.ts)는 처음 달라진 지점 뒤 양쪽을 각각 자동 선택으로 진행한다. [추천 클라이언트](../../../examples/spellimals/learning/browser.ts)는 요청·명세·정책·마스크를 확인한다. [플레이 화면](../../../examples/spellimals/learning/play.ts)은 편집 시 이전 요청을 취소하고 `submit`에서만 현재 메뉴를 재검사해 여정을 교체한다. 이번 Chrome 시험은 정책 서버 없이 지연·취소·무효 응답과 수동 적용 네 번을 확인했다. 기존 03의 `evidence/after-ui.log`는 같은 `after` 묶음에서 시드 47341의 추천 15를 16으로 바꿔 적용했다. 이번 분석에서 모델 추론을 새로 실행하지 않았다.

<a id="collector"></a>

## 5. 환경 확정과 정책 갱신 사이 · P3

[수집기 검산](collector.probe.py)은 실제 03의 21개 요청을 읽어 게임 통신을 메모리 사본으로 대체한다. [DraftVec](../../../examples/spellimals/learning/python/vec.py), `VecNormalize`, 설치된 `MaskablePPO.learn / collect_rollouts`와 `MaskableRolloutBuffer`의 실제 코드를 사용했다. 정책은 기록된 행동을 돌려주고 `train`은 호출·반환 순서만 표시하는 대역이다. 합성한 가치와 로그 확률은 검산에 사용하지 않는다. 새 게임 요청·모델 로딩·추론·최적화는 없다.

```sh
R=artifacts/spellimals-learning/03
F=docs/features/reinforcement-learning-editor
examples/spellimals/learning/python/.venv/bin/python -B "$F/collector.probe.py" "$R"
```

Python 3.13.7과 [고정 의존성](../../../examples/training/python/requirements.txt)의 `sb3-contrib / stable-baselines3 2.9.2`를 사용했다. ARM64 샌드박스에서 Torch 초기화 중 Xbyak 오류가 발생했다. 같은 가상환경을 사용해 샌드박스 밖에서 재실행했다.

| 메모리 사본에서 만든 상황 | `DraftVec.records` | `num_timesteps` | 실제 버퍼 전이 | 확인한 마지막 지점 |
| --- | ---: | ---: | ---: | --- |
| 첫 `on_step`이 거짓 반환 | 4 | 4 | **0** | 환경은 반환됐지만 버퍼 추가 전 수집 중단 |
| 첫 4개 여정 종료 직후 다음 초기화 실패 | 16 | 12 | **12** | 벡터 환경에 종료 기록은 남았지만 `env.step`이 반환되지 않음 |
| 갱신 대역 진입 시 예외 | 64 | 64 | 64 | `on_rollout_end`와 `train` 진입까지, 성공 반환 없음 |
| 정상 순서로 끝낸 대조 | 64 | 64 | 64 | 수집 완료 → 갱신 대역 진입 → 반환. 실제 갱신 성능은 측정하지 않음 |

정상 대조에서 재생한 전이 목록이 `run/transitions.json`과 일치했다. 최종 정규화 평균과 분산은 저장값과 절대 오차 `10⁻¹²` 이내였고 통계의 개수는 초기값을 포함해 `68.0001`이었다. **첫 A의 원본 관측에 이 최종 통계를 소급 적용하면 순서대로 재생한 버퍼의 값과 1,694개 중 409개가 달랐다**(절대 차이 `10⁻⁶` 초과). 재생으로 계산한 입력과 그때 직접 저장한 입력을 같은 증거로 표시할 수 없다.

### 어느 시점에 무엇을 기록할 수 있나

설치본 `sb3_contrib/ppo_mask/ppo_mask.py`와 [훈련 코드](../../../examples/spellimals/learning/python/train.py)를 대조했다. 다음은 구현 시 구분할 관찰 지점이다.

1. **선택** — `collect_rollouts`는 직전 정규화 관측과 현재 마스크를 정책에 넘겨 행동·가치·로그 확률을 받는다. 그 뒤 `env.step`을 호출한다. 결과 행만으로 행동 확률이나 선호 이유를 복원할 수 없다.
2. **환경과 버퍼** — 호스트는 슬롯별 결과를 확정한다. `DraftVec.step_wait`는 완료된 배치를 기록하고 종료 시 `terminal_observation`을 보존한 뒤 재설정한다. `num_timesteps`와 `on_step`은 `rollout_buffer.add`보다 앞선다. 수집 건수에는 추가가 성공한 행만 쓸 수 있다. 다음 행동 전 안전하게 멈추려면 다음 입력과 종료 플래그의 교체까지 대조해야 한다.
3. **갱신** — 반환값과 이점 계산 뒤 `on_rollout_end`가 호출되고 `learn`이 그 뒤 `train()`을 호출한다. `_n_updates`는 에포크마다 증가한다. 이번 설정에서 16단계 × 네 슬롯은 수집 한 묶음이며 2에포크가 별도 정책 두 개를 의미하지 않는다. 마지막 미니배치의 `train/loss`와 평균으로 기록한 정책·가치 손실, `entropy_loss`를 구분한다. 최적화 중 예외가 나면 일부 가중치가 바뀌었을 수 있으므로 성공 판정만 취소해도 원래 상태가 보장되지는 않는다. 이는 소스상 가능성이며 실제 최적화 실패를 주입하지 않았다.
4. **완료 증거** — 03은 저장 전후 행동 출력층 가중치의 최대 절대 변화 약 0.002306과 재로딩 결과를 남겼다. 개별 전이의 버퍼 추가 사건, 학습 도중의 판본·로그 확률·손실·갱신 시각은 저장하지 않았다. 과거 실행에는 위 대조의 합성값이나 현재 시각을 채워 넣지 않는다.

<a id="lifetime"></a>

## 6. 실행기를 어디에 연결할 수 있나 · P2, P5

| 시점 | 현행 호출과 소유권 | 첫 제약 |
| --- | --- | --- |
| 실행 생성 | [실행기](../../../examples/spellimals/learning/run.mjs) `learn`이 새 경로와 `inputs.json`을 만들고 동기 하위 명령으로 학습·검산·평가를 진행한다. | `execFileSync`를 기다리는 같은 이벤트 루프에서 실시간 조회까지 처리할 수 없다. 이미 있는 경로도 거부한다. |
| 훈련 호스트 열기 | Python의 [host](../../../examples/spellimals/learning/python/transport.py)가 [server.mjs](../../../examples/spellimals/learning/server.mjs)의 첫 줄에서 `address / spectator / specSha256`을 읽고 지문을 확인한 뒤 `address`만 전달한다. | 상위 실행기에는 관전 주소가 전달되지 않는다. 별도 실행한 서버에서는 [관전 프록시](../../../examples/spellimals/learning/proxy.mjs)에 명시적으로 연결할 수 있다. `--endpoint`는 자체 호스트의 지문 확인과 종료 검사를 거치지 않는다. |
| 진행과 종료 | [환경 gRPC](../../../packages/hosting-grpc/training.proto)는 세션 열기, 초기화, 행동, 결과 조회, 닫기만 제공한다. Python이 학습과 전이 저장 뒤 호스트를 종료하고 회수 수치를 확인한다. | 화면 재생 정지와 학습 일시정지의 효과가 다르다. 현재 RPC에는 PPO를 멈추거나 계속하는 기능이 없다. |
| 재검증과 평가 | 새 Python 프로세스에서 두 정책을 다시 읽은 뒤 `train.json`을 쓴다. 이후 실행기가 게임 재생과 전이 비교, 별도 점검을 끝내야 `completed.json`을 쓴다. 예외 경로는 `failed.json`을 쓴다. | 훈련 호스트가 사라져도 실험이 진행 중일 수 있다. 판정 파일이 없으면 작성 중과 강제 중단을 파일만 보고 구분할 수 없다. |
| 직접 플레이 | `play`는 완료 보고서와 묶음 ID를 확인하고 별도 [고정 정책 서비스](../../../examples/spellimals/learning/python/policy.proto)를 연다. | `learning:play`는 훈련 관전 URL을 연결하지 않는다. 추천 서비스에는 환경 상태를 바꿀 권한이 없다. |

첫 줄의 프로세스 준비 정보와 실제 환경 요청을 구별한다. [기존 gRPC 결정](../../records/history.ko.md#멀티-월드-시뮬레이션과-강화학습)은 유지한다. 추가 학습기 관측과 제어는 별도 gRPC 계약이 필요하다.

<a id="design"></a>

## 7. 02 Max에서 함께 결정할 질문

| 범위 | 재사용할 구현 | 새로 결정할 질문과 최소 반례 |
| --- | --- | --- |
| P0-A~D | 실행기 파일·명세 검사, `verifyRows` | 보관된 원본에 시도·호스트 ID가 없을 때 어떤 범위까지 연결할까? 슬롯 통째 누락과 정상적인 평가 종료를 어떤 계획·지문으로 구분할까? |
| P1-A~D | Live World의 선택, 승인된 경로 검사, 아레나의 구간 조회, 게임 사본 | 프로젝트를 교체하지 않고 큰 기록을 어떻게 열고 해제할까? 전용 모듈 부재·렌더 실패·이전 세대의 늦은 응답에 어떤 내용을 유지할까? |
| P2-A~D | 확정 행, 시도 원본, 같은 출처의 브리지 | 관리자와 기존 실행기의 수명 및 주소를 어떻게 연결할까? 두 세션의 A와 새 호스트의 같은 순번을 구분할 키, 요약·상세 바이트 상한, 재연결 위치와 패키징된 Electron의 신뢰 경계는 어디인가? |
| P3-A~D | `DraftVec`, 기존 버퍼와 훈련자 호출 순서 | 확정·버퍼 추가·갱신 성공을 어느 지점에서 어떤 순번과 판본으로 보낼까? 정규화 표본과 지표의 보관량, 갱신 중 실패한 상태의 격리, 누락을 드러낼 기준은 무엇인가? |
| P4-A~D | 저장된 입력과 답, 첫 분기, 정책·평가 검사 | 지문과 원본 입력, 마스크, 대상 무리와 선택 이력을 어디까지 맞춰야 비교를 허용할까? 같은 행동 번호지만 입력이 다른 110001을 어떻게 설명할까? |
| P5-A~D | 새 경로 생성, 세션 회수, 요청·상태 대조 | 조회와 제어 권한을 누가 부여하고 회수할까? 접수 후 응답 유실, 자동 초기화·갱신 도중 정지, 마지막 갱신 뒤 만료를 어떻게 판정할까? |

이 질문에 대한 [02의 결정](contract.ko.md)과 [24개 인수 시험](contract.ko.md#acceptance)을 확인한다. 처리량, 상세 표시 지연과 개선 효과는 04에서 측정한다.
