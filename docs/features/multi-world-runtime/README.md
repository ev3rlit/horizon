# Everlight 멀티 월드 런타임

[피처 목록](../README.md) · [공개 API](api.ko.md) · [CLI](../../../packages/cli/guides/live-world.ko.md) · [측정 결과](measurements.ko.md) · [개발 기록과 인수 결과](progress.ko.md) · [강화학습 제안서](multi-world-reinforcement-learning.md) · [시뮬레이션 P0~P5 개발 계획](simulation-development.ko.md) · [모드별 개발 프롬프트](simulation-prompt.ko.md) · [검토 재현](simulation-verification.ko.md)

[선언형 공개 API](../declaration-api/README.md)에서 월드와 씬의 정의, 인스턴스별 클록, 이벤트 연결과 스냅샷 분기 방법을 설명한다. [기존 런타임 API](api.ko.md)는 뷰·워커와 이전 호스트를 위한 호출 규약도 제공한다.

세 데모 모두 Node.js 24와 저장소 의존성이 필요하다. 처음 체크아웃했으면 루트에서 `npm ci`를 실행한다.

## 여러 CPU 코어에서 월드 실행하기

[공통 CPU 풀 사용 가이드](../../guides/architecture/multicore.ko.md)에서 월드를 워커에 유지하고 Execution과 자리를 나누는 방법을 설명한다. 실험실의 `lab.html?workers=4`는 워커 네 개에 마을을 배정한다. `lab.html`은 기존 동기 실행을 유지한다. [초기 제안](multicore-proposal.ko.md) · [예측 비교](multicore.probe.mjs) · [구현과 검증](../multicore-execution/development.ko.md#phase03)

## 멀티 월드 강화학습

[아레나 실행과 검증](simulation-03.ko.md)에서 같은 시드의 경기를 직접 실행하고 워커와 Python에서 재현할 수 있다. `npm run sample:simulation -- --out study.json`으로 규칙 변경 전후를 비교하고 [CLI와 로컬 에디터](../../../examples/training/inspect.mjs)로 첫 차이를 확인한다.

## 멀티월드 실험실 실행하기

**3D 중세 판타지 마을에서 자율적으로 일하는 주민 8명을 관찰한다.** 아래 명령을 실행한 뒤 WebGL 2 브라우저에서 터미널의 `/lab.html` 주소를 연다.

```sh
npm run demo:world-lab
```

기본 설정으로 30초가 지나면 마을이 100개로 분기한다. **01 · 02 비교**를 누른 뒤 **첫 차이**를 누르면 두 마을의 메이를 함께 추적한다. 다른 두 마을을 보려면 **전체 보기 → 두 마을 비교**를 누르고 지도를 두 개 고른다. [주민의 선택 규칙과 재현 방법](laboratory.ko.md)에서 실험 조건과 측정 범위를 확인할 수 있다.

## 두 세계의 문 실행하기

**해오름 과수원에서 별빛 석호를 들여다보고 문을 걸어서 건넌다.** WebGL 2를 지원하는 브라우저에서 터미널이 출력한 `/portals.html` 주소를 연다.

```sh
npm run demo:world-portals
```

1. 문 안에서 수정과 궤도가 움직이는 모습을 본다. `A`와 `D`로 옆걸음질하면 가까운 문기둥에 가려지는 풍경이 달라진다.
2. `R`로 문 앞에 선 뒤 `W`를 눌러 문을 통과한다. 석호 쪽으로 몇 걸음 더 걷고 `Space`로 뒤돌면 문 너머로 과수원의 풍차가 보인다. 다시 `W`로 걸어서 돌아온다.
3. 오른쪽 위 **ⓘ**를 열면 두 세계의 시각과 방문 횟수가 보인다. 처음 왕복한 뒤에는 두 세계가 각각 1회 방문으로 표시된다. `R`은 현재 세계에서 위치와 시선을 되돌리고 시계와 방문 기록은 유지한다.

`WASD`로 이동하고 `Shift`를 누른 채 달린다. 화면을 드래그해 둘러보거나 좌우 방향키로 회전한다. 터치 화면에서는 왼쪽 스틱으로 이동한다. 하단 **별빛 석호로 걷기** 또는 **해오름 과수원으로 걷기**를 누르면 문 중앙까지 걸어가 통과한다. 직접 조작하거나 `Esc`로 자동 걷기를 취소할 수 있다.

[월드 선언](../../../examples/multi-world-runtime/portals/project.yaml)에서 과수원은 60 Hz, 석호는 30 Hz에 시간 배율 0.75로 설정했다. 두 월드는 탭 안에서 함께 실행된다. [포탈 카메라](../../../examples/multi-world-runtime/portals/render.ts)와 [보행](../../../examples/multi-world-runtime/portals/travel.ts)은 같은 좌표 변환을 사용한다. 문틀 안에서 경계를 넘으면 시점이 이어지고 출발 월드가 보낸 사건을 도착 월드가 받아 방문을 기록한다. 문기둥 바깥을 돌아가면 원래 세계에 머문다. 포탈 너머는 한 단계까지 그린다.

아래 `demo:world-runtime` 명령으로 세 데모의 주소를 함께 출력할 수 있다. 여명의 성채 오른쪽 위 **문 모양 아이콘**으로 포탈을 열 수 있다. 포탈과 실험실 탭은 각자 별도의 런타임을 사용하며 에디터와 CLI는 여명의 성채 탭에 연결된다. 서버는 터미널에서 `Ctrl+C`로 닫는다.

## 여명의 성채 실행하기

**전투가 멈춘 동안 장비 창의 기사는 계속 걷는다.** 한 런타임에서 전투(`game`, 60 Hz), 장비 미리보기(`preview`, 30 Hz), 선택 UI(`ui`, 60 Hz)를 독립적으로 진행한다. 세 월드는 시드 71로 시작한다. 장비의 소유권과 착용 결과는 전투 월드가 결정한다.

다음 명령은 코어와 게임, CLI, 에디터를 빌드하고 로컬 서버를 연다.

```sh
npm run demo:world-runtime
```

1. 터미널이 출력한 **첫 번째 주소**를 연다. 게임 탭이 실행을 소유한다. **전투 정지**를 누르면 왼쪽 전투의 시각과 자세는 그대로이고 장비 창의 시간과 발걸음은 계속 바뀐다.
2. **황금 날개**를 고르고 **취소**해 원래 투구로 돌아간다. 다시 선택하고 **장착 요청**을 누른다. 정지 중인 전투에는 요청 한 건만 대기한다.
3. **전투 재개**를 누른다. 같은 단계에 들어온 판매 입력까지 처리한 뒤 게임 시간 1 ms에 소유권을 다시 확인한다. 성공하면 `equipped`가 한 번 발생하고 UI와 미리보기가 결과를 받는다. 거절을 보려면 다시 정지하고 다른 투구를 요청한 다음 **소유권 포기 → 전투 재개**를 누른다. `denied`가 한 번 발생하고 원래 장비를 유지한다.
4. **전투 정지 → 저장 → 분기 비교**로 저장한 시점의 공격과 방어를 각각 60틱 평가한다. **원본으로 돌아가기**를 누르고 전투를 진행한 뒤 **복원**하면 저장한 시각, 장비와 대기 입력으로 돌아간다. 저장 슬롯 `turn`은 이 세션에만 남는다.
5. **에디터 열기** 또는 터미널의 두 번째 주소로 같은 실행을 연다. 게임 탭은 유지한다. 마지막에는 게임에서 **종료**를 눌러 월드와 렌더링 자원을 반환하고 터미널에서 `Ctrl+C`로 서버를 닫는다.

`A`와 `D`는 공격과 방어, `Space`는 정지와 재개, `1`·`2`·`3`은 투구 선택, `Esc`는 장비 창 열기와 닫기다. **2D 전술 지도**와 **보조 시점**은 같은 전투를 다른 시점에서 본다. **실행 지표**에서 월드별 틱·대기열·메모리와 분기 결과를 확인한다. WebGL을 사용할 수 없으면 2D로 계속 동작한다.

빌드 결과를 그대로 다시 열 때는 `npm run play:world-runtime`을 쓴다. 기본 포트는 실행할 때마다 할당된다. 포트를 고정하려면 `WORLD_PORT=5745 npm run play:world-runtime`처럼 지정한다.

## 같은 실행을 에디터와 CLI에서 확인하기

에디터에 **게임 연결됨**이 표시되면 두 뷰포트에서 각각 `game`과 `preview`를 선택한다. 게임이 정지한 상태에서 전투만 17틱 진행한다. 다른 뷰포트의 미리보기 시계는 계속 흐른다. 전투의 언어는 런타임을 상속하고 미리보기는 `ja`에 고정된다. 같은 월드를 두 번 선택해 카메라만 바꿀 수도 있다. 별도 에디터 서버의 `?sample=worlds`는 독립된 실행을 만든다. [에디터 조작 방법](../../../packages/editor/README.md)도 참고한다.

터미널에 출력된 `list live-worlds` 명령을 다른 터미널에서 실행한다. 아래 `LIVE`는 명령의 `--live` 뒤에 인쇄된 프로젝트 상대 경로로 바꾸고, `game@1`은 목록에서 확인한 주소로 바꾼다. 게임이 실행 중인 상태부터 순서대로 따라 한다.

```sh
LIVE=artifacts/multi-world-runtime/live-발급번호/session.json
CLI=artifacts/cli/dist/everlight.mjs
node "$CLI" list live-worlds --live "$LIVE" --json
node "$CLI" pause live-world game@1 --live "$LIVE" --json
node "$CLI" step live-world game@1 --ticks 17 --live "$LIVE" --json
node "$CLI" profile live-world game@1 --live "$LIVE" --json
node "$CLI" resume live-world game@1 --live "$LIVE" --json
```

복원과 재설정은 세대를 바꾸므로 새 응답의 주소를 쓴다. 세션 파일을 가진 사용자는 게임을 제어할 수 있다. 이 파일은 공유하거나 저장소에 넣지 않는다. [CLI 가이드](../../../packages/cli/guides/live-world.ko.md)에서 생성·연결·저장·분기·비교·재생·해제와 표준 입력 형식을 확인할 수 있다.

에디터의 **연결** 탭에서 장비 경로를 끊으면 게임과 에디터의 장비 조작이 함께 비활성화된다. 장착 판정이 끝난 뒤 누락된 응답 경로를 다시 연결하면 예제 호스트가 전투의 현재 투구를 해당 수신자에게 동기화한다. 전투에서 판정을 기다리는 동안에는 기존 요청을 유지한다. [예제의 연결 처리](../../../examples/multi-world-runtime/cast.ts)는 이 과정에서 장착 명령을 다시 전송하지 않는다.

## 창 없이 실행하기

```sh
npm run sample:world-runtime
```

[헤드리스 예제](../../../examples/multi-world-runtime/headless.mjs)는 브라우저와 같은 [프로젝트 선언](../../../examples/multi-world-runtime/project.yaml)을 읽는다. 가상 시간에서 전투 2초, 미리보기 3초를 대조하고, 대기 중인 장착 요청을 새 런타임에 복원한다. 정해진 입력으로 1초 뒤의 내 체력과 상대 체력을 비교하면 공격은 88과 74, 방어는 100과 92다. 직렬 결과와 두 Node 작업자의 결과가 다르거나 해제 후 참조가 남으면 실패한다. 브라우저에서는 저장 시각과 직접 입력한 행동에 따라 수치가 달라진다.

## 언제 월드를 나누는가

| 만들려는 기능 | 선택할 구성 | 공유 범위 |
| --- | --- | --- |
| 전투 화면과 미니맵 | 한 월드에 카메라와 뷰 두 개 | 같은 시점의 같은 적을 서로 다른 위치에서 본다. |
| 한국어와 일본어 인벤토리 | 한 월드에 [컨텍스트 범위](../reactive-context/README.md) 두 개 | 수량을 공유하고 번역과 글자 크기만 바꾼다. |
| 도시에서 지하 구역을 교체 | 한 월드에 씬 추가 | 도시의 시간을 유지하면서 구역의 엔티티와 예약만 교체한다. |
| 전투 정지 중 움직이는 장비 미리보기 | 전투와 미리보기 월드 각각 하나 | 메시 원본을 공유하고 애니메이션 시간과 임시 장비를 분리한다. |
| 공격과 방어의 결과를 비교 | 한 스냅샷에서 화면 없는 월드 두 개로 분기 | 같은 시작 상태에서 외부 출력을 요청 기록으로 남긴다. |

## 재현 명령

[실행 비용과 자원 수명](measurements.ko.md)에서 1·4·16개 월드의 틱 시간, 에셋과 힙 사용량, 작업자 첫 실행과 재사용 비용, 브라우저의 뷰별 그리기 횟수를 확인할 수 있다.

`npm run test:world-runtime:all`은 16개 절차를 차례로 실행한다. `artifacts/multi-world-runtime/acceptance-*/acceptance.json`에 환경과 단계별 명령·종료 코드·경과 시간을 기록한다. 같은 디렉터리에서 시드와 입력, 사건 기록, 스크린샷과 측정 원본을 찾을 수 있다. `WORLD_EVIDENCE`로 새 출력 경로를 지정할 수 있다.

| 명령 | 검사 범위 |
| --- | --- |
| `npm run test:world-runtime` | 코어, 스키마, 선언형 예제와 실제 Node 작업자. 루트 `npm test`에도 포함한다. |
| `npm run test:world-runtime:live` | 로컬 호스트, 컴파일한 CLI, 연결 종료와 대기 명령 처리 |
| `npm run test:world-runtime:browser` | 게임 화면 조작과 헤드리스 대조. `WORLD_GRAPHICS=swiftshader` 또는 `WORLD_GRAPHICS=canvas`로 재실행할 수 있다. |
| `npm run test:world-runtime:editor` | 실제 게임·에디터·CLI가 같은 세대와 명령 결과를 보는지 검사 |
| `npm run test:world-portals` | [문 너머의 움직임과 시차, 키보드 왕복, 방문 기록과 터치 이동](../../../tests/multi-world-portals.mjs) |
| `npm run test:world-lab` | [자원 보존·100개 복원·동일 조건 대조·처리 비용](../../../tests/multi-world-lab.mts)과 [전체 보기·두 마을 비교·주민 추적](../../../tests/multi-world-lab.mjs) |
| `npm run test:world-runtime:render` | 뷰 구성별 반복 측정, WebGL 문맥 손실과 복구 |
| `npm run test:world-runtime:consumer` | 별도 임시 프로젝트에 코어·CLI 압축 파일을 설치하고 공개 타입·게임·브라우저 검사 |
| `npm run bench:world-runtime` | 월드 수, 에셋 공유, 해제 전후 메모리, 직렬·작업자 분기 평가 |
| `npm run test:schemas` | 배포 JSON Schema를 별도의 Go 검증기로 검사 |

화면 시험은 로컬 포트와 Chromium이 필요하다. `CHROMIUM_PATH`로 실행 파일을 지정할 수 있다. 기본 실행에 사용된 렌더러는 `environment.json`과 `result.json`에서 확인한다. 설치 시험은 npm 캐시에 없는 의존성을 내려받을 수 있다. 일반 조작은 UI와 CLI를 사용하며 문맥 손실만 WebGL 확장으로 유발한다.

[공개 API와 지원 범위](api.ko.md) · [개발 명세와 기존 격리 예제](development.ko.md) · [아키텍처 제안서](proposal.ko.md) · [Persistent 개발 프롬프트](prompt.ko.md) · [설계 헌법](../../../rules/constitution/README.md)
