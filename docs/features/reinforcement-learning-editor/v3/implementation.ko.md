# 강화학습 모니터링과 Spellimals 예제 분리

2026-12-27 · `feat/spellimals-rl` · [학습 실행 환경 준비](../implementation.ko.md#start) · [이전 배치 검토](../v2/implementation.ko.md#roles) · [남은 검증](../progress.ko.md#resume)

## 바로 써 보기

저장소 루트에서 Node.js 24로 `npm --prefix packages/editor run dev`를 실행한다. 출력된 주소를 열고 캔버스 빈 곳을 우클릭한다. **+**는 빈 캔버스를 하나 더 만든다. 삽입할 때 URL과 활성 탭은 유지된다.

1. **레이아웃 템플릿 → 강화학습 기본 배치 → 여기에 삽입**을 선택한다. 한 도구만 필요하면 **강화학습 → 학습 모니터링**에서 고른다.
2. **학습 세션 → 기록 열기**로 [예시 기록](record/training.json)이 들어 있는 `docs/features/reinforcement-learning-editor/v3/record` 폴더를 연다. 정해진 값을 넣은 읽기 시험용 파일이다. Python이나 실행 관리자 없이 관전할 수 있다.
3. **병렬 환경**에서 `cart-2`를 선택한다. **환경 관전**의 이전 스텝으로 이동하면 첫 관측값 `tilt`가 0.0625에서 −0.125로 바뀐다. **최신 따라가기**를 누르면 원래 위치로 돌아간다. 이 조작은 다른 관전자와 학습기에 영향을 주지 않는다.
4. **보상 그래프**에는 종료한 에피소드 6개가 표시된다. 가장 최근 합계 1.25는 `cart-3`의 마지막 에피소드 값이다. 이 그래프는 세 환경 전체를 집계하므로 관전 대상을 바꿔도 유지된다.
5. 손패, 선택 분기와 정책 비교가 필요하면 **예제 → Spellimals → Spellimals 학습 분석**을 추가한다. **실행과 기록**에서 Spellimals 실행 폴더를 열거나 관리자에 연결해 같은 실행을 고른다. 각 배치에 서로 다른 실행을 지정할 수도 있다.

실제 학습을 시작하려면 [Python 준비](../implementation.ko.md#start)를 마치고 다음을 실행한다.

```sh
npm --prefix packages/editor run build
npm --prefix packages/editor run rl
```

관리자가 출력한 주소에서 기본 배치를 넣고 **학습 세션 → 관리자 연결**을 누른다. 터미널의 일회용 코드로 **소유자 연결**을 한 다음 **새 학습 시작**을 누른다. **열람**을 눌러 새 실행을 선택한다. 기존 관전 대상은 실행 시작만으로 바뀌지 않는다. 다른 프로그램이 소유한 실행을 구독할 때는 다음처럼 폴더를 지정한 뒤 **등록된 실행**에서 선택한다.

```sh
npm --prefix packages/editor run rl -- "$PWD/docs/features/reinforcement-learning-editor/v3/record"
```

<a id="watch"></a>

## 선택한 월드의 게임 화면

1. **학습 세션**에서 관리자가 시작한 Spellimals 실행을 **열람**한다. **병렬 환경**에 A~D가 보이면 첫 스텝이 확정되기 전에도 월드를 고를 수 있다.
2. **환경 관전 → 게임 화면**을 본다. **실시간** 표시가 켜지면 워커가 계산한 장면이다. 아래의 `C@1`은 C 월드의 첫 세대다. 에피소드와 라운드, 실제 전투 틱이 함께 나온다. 첫 전투는 행동을 받기 전이라 **준비 전투**로 표시한다. 병렬 환경에 적힌 보상과 스텝은 확정된 결과라서 전투보다 늦게 바뀔 수 있다.
3. 드래그로 카메라를 돌리고 휠로 확대한다. 오른쪽 위 버튼으로 카메라를 초기화한다. **관측값**으로 전환하면 선택한 환경에서 최근 확정된 행동 직전의 입력과 행동, 보상을 확인할 수 있다.
4. 전투가 빠르게 지나가면 **최근 스텝 재생**을 누른다. 이전·다음 스텝과 슬라이더로 이동하고 재생을 정지하거나 이어 볼 수 있다. **최신 따라가기**로 현재 선택한 월드에 복귀한다. 이 조작은 학습을 멈추지 않는다.

| 표시 | 화면의 출처 |
| --- | --- |
| 실시간 | [학습 워커](../../../../examples/spellimals/learning/spectator.ts)가 진행 중인 전투의 [표시용 데이터](../../../../examples/spellimals/learning/frame.ts)를 보낸다. 학습 속도에 따라 여러 틱을 건너뛸 수 있다. 학습 일시정지, 연결 끊김과 수신 지연은 따로 표시한다. |
| 기록 재생 | 학습이 끝나거나 과거 스텝을 선택하면 검증된 Spellimals 기록에서 그 전투를 다시 실행한다. 기록 폴더를 직접 열거나 외부 실행의 결과 폴더를 등록해도 이 방식을 사용한다. |
| 관측값 | `training.json`처럼 화면 정보가 없는 기록은 관측값으로 열린다. 과제 이름만으로 게임을 불러오지 않는다. |

[환경 관전](../../../../packages/editor/src/rl/workspace/Monitor.tsx)은 관리자에 등록된 화면 종류와 검증한 기록 형식에 따라 [Spellimals 관전기](../../../../packages/editor/src/rl/spellimals/World.tsx)를 필요할 때 불러온다. [3D 화면](../../../../examples/spellimals/learning/screen.ts)은 게임의 지형, 동물 모델, 자세와 전투 효과를 공유한다. 관전용으로 후처리를 끄고 그림자와 털의 해상도를 낮췄다. WebGL을 열 수 없으면 같은 프레임의 좌표로 **2D 전술 화면**을 그린다.

워커는 전투 시작과 끝, 그 사이 약 16ms 간격으로 프레임을 표본 추출한다. 호스트는 슬롯마다 최신 값만 남겨 실행별 임시 디렉터리에 교체해 쓴다. 학습기는 화면 전송이나 관전자의 응답을 기다리지 않는다. 프레임은 학습 전이와 gRPC 응답, 영구 기록에 넣지 않는다. 학습을 마치면 관리자가 임시 디렉터리를 정리한다.

브라우저와 데스크톱은 같은 관리자 권한으로 `GET /rl/v1/runs/{id}/frame?attempt=…&slot=C&after=…`을 사용한다. [관전 요청](../../../../packages/editor/src/rl/platform/worldFrames.ts)은 한 화면에 한 건씩 보내고 숨겨진 창에서는 중단한다. 실행, 시도, 슬롯이 바뀌면 이전 응답을 버린다. 순번이 증가하지 않거나 세대·에피소드·스텝이 역행해도 그리지 않는다. 다른 게임을 지원하려면 관리자의 실행 설정에 화면 종류와 슬롯을 등록하고, 해당 게임이 만드는 프레임의 검사기와 렌더러를 에디터에 연결해야 한다.

## 어떤 정보를 언제 보는가

| 사용자 작업 | 캔버스 오브젝트 | 데이터와 해석 |
| --- | --- | --- |
| 실행 확인과 제어 | 학습 세션 | 환경 스텝, 학습 버퍼 반영, 갱신은 다른 수치다. 경과 시간이 있을 때만 평균 스텝/초를 계산한다. 오류는 요약에 경고한다. |
| 환경 이상 찾기 | 병렬 환경 | 세션과 슬롯별로 최근에 확정한 스텝, 에피소드, 보상과 보고된 워커를 표시한다. |
| 선택한 월드 보기 | 환경 관전 | 지원하는 월드는 실시간 게임 화면과 기록 재생을 제공한다. 관측값을 선택하면 행동 직전 관측값을 색과 원래 숫자로 보여 준다. 선택한 행동, 당시 허용 목록, 결과 보상을 구분한다. 색의 최댓값은 현재 관측 구간의 절댓값 기준이다. |
| 학습 추이 파악 | 보상 그래프 | 기록 순서대로 종료 에피소드의 보상 합과 이동평균을 그린다. 진행 중이거나 중간 스텝이 빠진 에피소드는 제외한다. |
| 학습기 상태 확인 | 학습 지표 | 학습기가 보고한 숫자만 스텝 위치에 표시한다. 표본 하나는 수치로 보여 준다. 학습기별 지표 이름은 유지한다. |
| 남은 모델 확인 | 체크포인트 | 기록에 있는 모델 식별자와 스텝을 확인한다. 저장, 복원, 추론 기능은 제공하지 않는다. |
| 세부 조사 | 환경 디버깅 | 스텝 기록, 관측값, 행동 마스크, 에이전트별 행동, 스텝별 누적 보상을 필요한 경우 추가한다. |
| 실행 분리와 검증 | 실행 관리 | 실행과 기록, 학습 제어, 검증 내역을 개별 배치한다. 여러 실행을 나란히 보거나 경고의 원인을 확인할 때 쓴다. |
| 예제 분석 | 예제 → Spellimals | 손패와 선택, 전투 재생, 한 선택 분기, 수집과 갱신, 정책 비교, 점검 경기는 게임 규칙 또는 전용 수집 파일을 해석한다. |

기존 [Spellimals 배치](../../../../packages/editor/src/panels/spellimals.canvas.json)는 `training-review@1`의 도구 14개와 연결 15개를 유지한다. 이전 저장본과 그 배치를 참조한 선언을 그대로 연다. [새 기본 배치](../../../../packages/editor/src/panels/training.canvas.json)는 `training-monitor@1`로 도구 6개와 연결 5개를 둔다. 두 배치를 삽입한 뒤에는 [일반 연결 편집기](../../../../packages/editor/PANELS.ko.md)로 각 연결을 바꿀 수 있다.

## 기존 코드에서 분리한 경계

- [Live World 클라이언트](../../../../packages/editor/src/live-world/client.ts)는 로컬 프로젝트 또는 호스트에서 `WorldFrame`을 받고 월드 명령을 전송한다. [기존 관전 화면](../../../../packages/editor/src/live-world/Viewport.tsx)은 캐릭터, 장비와 월드 시계가 필요하다. [월드 ID와 세대 검사](../../../../packages/editor/src/live-world/observation.ts)를 공통으로 뽑고 [Live World 모델](../../../../packages/editor/src/live-world/model.ts)과 [학습 환경 선택](../../../../packages/editor/src/rl/platform/Environment.tsx)에 적용했다. 학습 기록에는 공간 프레임이 없을 수 있다. 관측 벡터로 임의의 게임 장면을 재구성하지 않는다.
- [기존 학습기 기록](../../../../packages/editor/src/rl/records/trainer.ts)은 특정 시드와 네 슬롯을 검증하고 [손패 및 전투 표시](../../../../packages/editor/src/rl/spellimals/Decisions.tsx)는 카드와 전투 판정을 해석한다. 이 가정은 예제 안에 둔다. 선택 확률이나 입력이 모델의 판단 원인을 증명하지 않으므로 기록 출처와 전이 결과로 표시한다. 전투의 기록된 승패와 재생 중인 틱을 따로 표시한다.
- [공통 데이터](../../../../packages/editor/src/rl/platform/types.ts)는 관측, 행동, 보상, 종료, 지표와 체크포인트로 구성한다. [기록 판독기](../../../../packages/editor/src/rl/records/analyze.ts)가 형식을 판별한다. 기존 기록은 명세 지문, 과제와 관측 공간, 실행 목적이 일치하는 경우 [예제 검사기](../../../../packages/editor/src/rl/records/spellimals.ts)를 불러온다. 미지원 명세는 확인한 선언만 보여 준다. [예제 변환](../../../../packages/editor/src/rl/spellimals/history.ts)은 초기화를 제외하고 실제 전이를 변환한다. 관리자로 볼 때는 선택한 스텝의 상세만 요청한다.
- [편집 세션](../../../../packages/editor/src/rl/workspace/session.ts)이 실행과 선택의 수명을 관리한다. 학습 세션은 `run`을, 병렬 환경은 선택한 스텝을 기존 `decision` 포트로 전달한다. 실행·시도·기록 판본이 달라지면 과거 선택을 해제한다. 동일 판본에서 최신 추적은 세션과 슬롯을 따라가며 고정한 스텝은 그 세대와 에피소드에 남는다. 레이아웃에는 폴더 권한, 관리자 코드, 실행 중인 프로세스나 학습 데이터가 들어가지 않는다.
- [실행 관리자](../../../../packages/editor/scripts/rl/runs.mjs)는 [로컬 등록 목록](../../../../packages/editor/scripts/rl/presets.mjs)의 ID로만 시작한다. 브라우저는 이름과 ID를 받는다. 실행 명령은 운영자가 설치한 모듈에서 준비한다. 기본 제공 설정은 [Spellimals CPU](../../../../packages/editor/scripts/rl/presets/spellimals.mjs) 하나다. `serve({ base, presets: [] })`로 관전 전용 관리자를 구성할 수 있다. 여러 설정을 등록하면 시작 전에 하나를 고른다. [다른 실행 설정 예시](../../../../packages/editor/tests/rl/presets.test.mjs)를 참고한다.

## 다른 환경의 기록 연결

[판독 규칙](../../../../packages/editor/src/rl/records/training.ts)과 [작은 예시](record/training.json)를 함께 본다. 폴더 최상단에 `training.json` 한 개를 쓴다. Spellimals의 `inputs.json` 등 다른 학습 기록과 섞지 않는다. 파일은 최대 16 MiB, 스텝은 최대 100,000개다. 등록된 형식 외의 속성, 비정상 수치, 중복 키와 허용되지 않은 행동을 거부한다.

| 필드 | 규칙 |
| --- | --- |
| `kind`, `version`, `runId`, `task` | `everlight.training`, `1`, 실행 식별자와 과제명. 관리자에서 읽을 실행 ID는 영문, 숫자, 하이픈으로 1~80자다. |
| `fields`, `steps` | 관측 필드명 목록과 시간순으로 확정된 전이 목록. 관측값을 기록하면 필드 수와 일치해야 한다. |
| 각 스텝 | `key`는 실행 안에서 고유하다. `sessionRef`, `slot`, `generation`, `episode` 조합마다 `decision`이 1부터 연속으로 증가한다. `reward`와 `terminal`을 기록하고 종료 뒤에는 같은 에피소드에 추가할 수 없다. |
| 선택 정보 | `observation`, `agents`, `worker`, `ticks`, `reason`. 에이전트별 `name`, 선택적 정수 `action`, 불리언 배열 `mask`를 지원한다. |
| 선택 집계 | `metrics`는 스텝과 숫자 맵 `values`, `checkpoints`는 스텝과 고유 `id` 및 선택적 `label`이다. `buffered`, `updates`, `elapsedMs`는 실제 집계가 있을 때 적는다. |

폴더 열기는 선택 시점의 파일을 읽는다. 계속 관전하려면 관리자가 해당 폴더를 열게 하고 외부 작성자가 완성된 JSON 파일을 교체한다. [관리자의 색인 작업](../../../../packages/editor/scripts/rl/index-worker.mjs)이 교체를 감지하면 이전 판본의 선택과 상세를 무효화한다. [클라이언트](../../../../packages/editor/src/rl/client/readers.ts)는 판본별로 나눈 응답을 조립한 뒤 표시한다. 이 형식은 관측용이다. 외부 학습을 제어하거나 모델 파일을 실행할 권한을 부여하지 않는다.

<a id="tests"></a>

## 검증과 재현

작업 트리 `feat/spellimals-rl`에서 2026-12-27에 실행했다. 아래 명령은 저장소 루트에서 시작한다. 실제 학습 시험은 앞의 Python 준비가 필요하다.

```sh
P=packages/editor
npm --prefix "$P" run check
npm --prefix "$P" run build
PRODUCTION=1 npm --prefix "$P" run test:insert
PRODUCTION=1 npm --prefix "$P" run test:rl:platform
npm --prefix "$P" run test:rl:monitor
```

마지막 명령이 출력하는 `Evidence` 경로 아래 `jobs/<실행 ID>`가 저장된 실행 폴더다. `D`에 그 폴더의 절대 경로를 지정한다. Electron 패키지는 기존 Studio 빌드가 준비된 환경에서 `node scripts/package.mjs`로 만들었다. 처음 패키지를 만들 때는 루트의 `npm run package`를 사용한다.

```sh
(cd packages/editor && node --import tsx --test --test-concurrency=4 tests/*.test.ts tests/project/personal.test.mjs)
RL_MONITORED_EXAMPLE="$D" EVERLIGHT_CONTROL_SMOKE=1 npm --prefix "$P" run test:rl
npm --prefix "$P" run test:rl:monitor -- --desktop
npm --prefix "$P" run test:rl:reopen -- "$D"
node --import tsx --test tests/docs.test.ts
```

| 확인한 경로 | 결과 |
| --- | --- |
| 타입, 편집기 빌드, ASAR 생성 | 에디터 시험 150개와 강화학습 시험 64개가 건너뜀 없이 통과했다. 빌드 시 별도로 불러오는 동물 모델 모듈이 약 2,530 kB로 크기 경고 기준(2,500 kB)을 넘었다. |
| [범용 기록](../../../../packages/editor/tests/rl/platform.mjs) | Chrome에서 3개 슬롯, 12스텝, 6개 종료, 지표와 체크포인트를 확인했다. 기본 배치에서 관리자 요청과 예제 화면 모듈 로드가 없었다. 예제 재생 도구에 같은 기록을 넣으면 지원 범위를 안내했다. |
| [실제 학습](../../../../packages/editor/tests/rl/monitor-live.mjs) | Chrome과 Electron에서 읽기 전용 기록을 선택한 뒤 소유자로 새 학습을 시작했다. 일시정지와 재개, B와 C의 실시간 3D 전투, 확정된 기록 재생과 관측값 전환, 환경 64스텝, 버퍼 64건, 종료 16회, 갱신 1회와 두 모델 ID를 확인했다. 다시 외부 기록을 선택하면 그 기록의 첫 환경을 보여 주고 학습 중단 제어를 제공하지 않았다. |
| [저장한 예제](../../../../packages/editor/tests/rl/workspace.mjs)와 [삽입](../../../../packages/editor/tests/insert.mjs) | 기존 03 기록과 학습기 기록으로 Chrome에서 전투 재생, 분기, 관측, 정책 비교, 삽입 취소와 독립 선택을 확인했다. [기존 시험 준비](../implementation.ko.md#tests)를 참고한다. |
| [Electron 재열람](../../../../packages/editor/tests/rl/reopen.mjs) | 새 ASAR에서 두 형식을 관리자로 연결하고 별도 프로필로 다시 시작해 오프라인으로 열었다. B 월드의 3D 기록을 일시정지하고 카메라를 회전·확대·초기화해 같은 틱을 유지한 뒤 이어 봤다. 오프라인에서는 WebGL 연결 끊김 이벤트를 발생시켜 2D 화면의 전투 표시와 틱 진행도 확인했다. 예제 스텝 64개와 비교 입력 64개가 일치했고 원본 파일 42개의 지문이 유지됐다. 운영체제의 폴더 선택 창은 시험 경로로 대체했다. |
| 문서 검사 | 상대 링크는 통과했다. 기존 `graphics/v2/README.md`와 `procedural-modeling/verification/v4/fit.ko.md`가 피처 색인에서 도달되지 않아 전체 3건 중 2건이 통과했다. |

이 결과는 화면과 기록의 일치, 제어와 분리 동작을 확인한다. 1회 갱신으로 정책의 성능 개선을 판정할 수 없다. 별도 사용자 대상 사용성 평가, [기존 P5-C·D](../progress.ko.md#resume)의 Python 강제 종료 시 내부 자원 계수 및 독립 코어 소비자 배포 검증, 04·05 전체 검증은 이번 범위에 포함하지 않았다.
