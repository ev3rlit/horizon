# 실행 중인 게임과 열린 문서를 편집하기

Everlight Live Runtime은 한 번 연 세션에 여러 도구가 연결되어 같은 게임과 문서를 읽고 변경하게 한다. Live Canvas에서는 사용자가 기린이나 모터사이클의 조립 과정을 전체 화면으로 지켜본다. 의견은 진행 중인 Codex 대화에서 받는다. 작업마다 조립·수정 명령 하나를 보낸다. 제어판, 채팅, 확인 버튼은 관람 화면에 없다.

<a id="giraffe"></a>
## 기린 만들기
<!-- everlight {"key":"giraffe","keywords":["giraffe","기린","Live Canvas","organic modeling","progressive composition","continuous skin","growth animation","피부 연결","성장 애니메이션","잔털","보행"],"apiRefs":["everlight-engine/modeling#sweep","everlight-engine/modeling#ellipsoid","everlight-engine/modeling#group","everlight-engine/modeling#modelAssemblySource","everlight-engine/progressive#assembly","everlight-engine/modeling#bridgeLoops","everlight-engine/modeling#surfaceSampler"],"exampleRefs":["modeling/giraffe"]} -->

저장소 루트에서 `npm run live:giraffe`를 실행한다. 출력된 주소를 전체 화면으로 열고, 별도 터미널에서 실행기가 출력한 `SESSION=...`을 설정한다. 접속 파일과 값은 외부로 보내지 않는다. 드래그로 시점을 바꾸고 휠로 확대한다. 더블클릭하면 처음 구도로 돌아간다.

아래 명령을 한 줄씩 실행한다. 머리까지 보일 때 귀를 넓히고 나머지를 조립한다. `undo`로 마지막 조립을 취소하면 귀 너비는 166 mm로 남는다.

```sh
giraffe() { node --import tsx examples/procedural-modeling/castella/author.mts "$SESSION" "$@"; }
giraffe body
giraffe legs
giraffe neck
giraffe head
giraffe earSpan 166
giraffe face
giraffe finish
giraffe undo
giraffe status
```

[기린 모델 선언](../../../examples/procedural-modeling/castella/design.ts) 한 파일에 몸통부터 꼬리까지 들어 있다. [단면과 곡면](../presentation/modeling.ko.md#parts)을 바꾼 뒤 `giraffe refresh`로 현재까지 보이는 부분과 입력값을 유지해 갱신한다. [걸음과 잔털](../../features/progressive-composition/usage.ko.md#giraffe)은 관람 창이 재생한다. 원본을 내보내면 조립한 부품과 치수가 남는다.

기린이 걸으며 자라는 모습을 보려면 `npm run live:giraffe -- --assembled`를 실행하고 출력 주소 끝에 `&motion=grow`를 붙인다. 12초 뒤 기린은 네 발을 디디고 관객을 바라본다. 새로고침하면 처음부터 재생한다. [성장 함수](../../../examples/procedural-modeling/castella/growth.ts)의 `adult.neckExtension`을 줄이면 다리 길이를 유지하면서 다 자란 목만 짧아진다. 성장과 보행은 표시 단계에서 합성하므로 원본 치수와 편집 이력은 유지된다.

성장에 따라 [눈매, 볼, 주둥이와 뿔](../../../examples/procedural-modeling/castella/portrait.ts)도 달라진다. 같은 체형에서 얼굴 변화를 비교하려면 `growth(1, { ...adult, facialMaturity: 0.5 })`처럼 얼굴의 성숙도를 0에서 1 사이로 조절한다. 0은 아기 때의 이목구비를 유지하고 1은 변화를 모두 적용한다.

목 길이를 그대로 두고 굵기만 바꾸려면 `adult.neckWidth`를 조절한다. 기본값 0.76은 몸통과 같은 비율로 키웠을 때보다 다 자란 윗목의 가로와 앞뒤 두께를 24% 줄인다. 1로 바꾸면 원래 두께를 비교할 수 있다. 갈기와 잔털도 목을 따라 움직인다. [귀 밑동](../../../examples/procedural-modeling/castella/temples.ts)은 머리 표면에 `modeling.bridgeLoops`로 연결한다. `earSpan`을 바꿔도 귀가 움직일 때 머리와 맞닿는 경계는 고정된다.

[피부를 연결하는 함수](../../../examples/procedural-modeling/castella/groom.ts)는 걷기 전에 몸통과 다리, 꼬리 밑동, 귀와 뿔, 주둥이의 경계를 맞춘다. [턱 아래와 뒷목](../../../examples/procedural-modeling/castella/throat.ts)은 고개가 돌아간 뒤 목과 머리 양쪽의 위치와 표면 방향을 따라 휘어진다. 얼룩과 잔털은 처음 피부에 붙인 자리를 따라간다. 연결을 확인할 때는 옆모습과 고개를 돌리는 마지막 2초를 비교한다.

같은 장면을 MP4로 저장하려면 Chrome과 FFmpeg가 있는 환경에서 `node --import tsx examples/procedural-modeling/castella/film.mjs`를 실행한다. WebGPU로 촬영한 결과는 `artifacts/giraffe-growth/giraffe-growth.mp4`에 남는다. `--portrait`를 붙이면 얼굴을 따라가는 영상을 `artifacts/giraffe-portrait/giraffe-portrait.mp4`에 저장한다. 두 구도 모두 `--proof`를 붙이면 다섯 시점만 렌더링한다.

<a id="morph"></a>
## 호스와 기린에 같은 모핑 연산 쓰기
<!-- everlight {"key":"morph","keywords":["procedural morphing","프로시저럴 모핑","모핑","span","hose","호스","widthPct","성체 목 굵기"],"apiRefs":["@everlight/deformation#morph.offset","@everlight/deformation#morph.sites","@everlight/deformation#morph.bridge","@everlight/deformation#morph.capture","@everlight/deformation#morph.compile","@everlight/deformation#deform.mapVertices","@everlight/deformation#deform.bindBridge"],"exampleRefs":["modeling/morph-hose","modeling/morph-sleeve","modeling/giraffe","modeling/giraffe-growth","modeling/giraffe-throat"]} -->

[모핑 API 가이드](../presentation/morphing.ko.md)에는 일곱 함수의 실행 예제와 입력 제약, 잘못된 입력을 고쳐 다시 실행하는 절차가 있다. [파이프 연결부](../presentation/morphing.ko.md#bridge)에서는 선언으로 조립한 표면과 정점 버퍼로 만든 표면을 비교한다.

[호스 예제](../../../examples/procedural-morphing/hose.ts)에서 입구를 고정하고 출구를 0.4 m 움직인다. 중앙 반지름은 원래의 90%다. 양쪽 금속 이음쇠는 단면이 유지된다. [단면 식](../../../examples/procedural-morphing/span.ts)은 이동 벡터에 전달률을 곱하고, 반경 벡터에 굵기 변화량과 영향도를 곱해 두 변위를 더한다. 굵기와 이동량을 독립적으로 바꿀 수 있다.

```ts
import { hose } from './examples/procedural-morphing/hose.ts'

const model = hose()
try {
  const extended = model.frame(0.4, 0.9)
  const compressed = model.frame(-0.2, 1.35)
  console.log(extended.bounds, compressed.bounds)
} finally {
  model.session.dispose()
}
```

호스는 `morph.sites`로 원본 점을 단면에 연결한다. `morph.offset(hoseSection, span, { input: 'surface' })`로 변위를 선언하고 `animation.animationRecipe`로 묶는다. 다른 변형을 이어 붙이려면 [부분 적용과 파이프 합성](../presentation/morphing.ko.md#offset)을 사용한다. [저장된 JSON](../../features/procedural-morphing/span.source.json)을 `morph.compile`로 한 번 연결한다. `open`으로 연 실행마다 기준 표면과 단면을 묶고 프레임마다 `travel`과 `width`만 갱신한다. 한 점의 변위 둘을 더한 결과와 변형을 순서대로 적용한 결과는 다를 수 있다.

단면별 `fields`에 값 목록 또는 `carry`와 `wall`의 Operation 문서를 준다. 식은 준비할 때 단면 번호 `k`와 0~1 사이의 단면 위치 `t`를 받는다. `axis`는 양 끝 값을 계산하고 그 사이를 보간한다. 움직이는 기준은 `{ ...sites, current: centers }`로 넘긴다. 선택할 때는 점 키 목록 또는 `{surface, groups}`의 `part`·`role`·`site` 조건과 점별 `mask`를 쓴다. 여러 역할에 속하는 한 점에도 변위를 한 번만 적용한다.

- Node.js 24에서 `node --import tsx examples/procedural-morphing/film.mjs --proof`로 세 시점의 PNG를 만든다. FFmpeg에 libx264가 있으면 `--proof`를 빼고 실행해 `artifacts/procedural-morphing/hose.mp4`에 10초 반복 영상을 저장한다. CPU로 모핑 표면의 주름과 금속을 그린다.
- `npm run live:giraffe -- --assembled`를 실행하고 출력 주소에 `&motion=grow&time=5.6`을 붙여 같은 순간을 비교한다. `&shot=face`는 얼굴을 따라간다. 스페이스바로 성장 재생을 멈추거나 이어 간다. 시점과 재생 상태는 그 창에만 적용된다.
- 위의 `giraffe` 명령으로 `giraffe widthPct 100`, `giraffe undo`, `giraffe redo`를 실행한다. `widthPct`는 성체 때의 굵기 백분율로 1~150의 정수이며 기본값은 76이다. 기준 목 길이는 `neckLength`로 mm 단위로 설정한다. [기린 원본](../../../examples/procedural-modeling/castella/design.ts)의 `extensionMetres`는 성장으로 더해지는 길이다.
- `npm run live:editor -- --model castella`의 주소에 `&motion=grow&time=11.9`를 붙인다. 모델 구성에서 **목과 턱 연결면**을 선택하면 두 부모 메시, 표시 식과 `values.widthPct`를 확인할 수 있다. 삼각형 번호 200, 코너 번호 0을 입력하고 **원본 점 확인**을 누르면 표시된 표면에서 각 점의 위치 기여도와 접선 계수를 추적한다. 코너 번호는 0부터 2까지다.
- [연산 검증](../../../tests/motion-procedural.test.ts)과 [저장·복원 검증](../../../tests/progressive-castella-morph.test.ts)은 `node --import tsx --test tests/motion-procedural.test.ts tests/progressive-castella-morph.test.ts`로 실행한다.

<a id="ember"></a>
<a id="motorcycle"></a>
## 모터사이클 조립하기
<!-- everlight {"key":"motorcycle","keywords":["motorcycle","모터사이클","오토바이","Live Canvas","mechanical modeling","progressive assembly","시트"],"apiRefs":["everlight-engine/modeling#ring","everlight-engine/modeling#repeatRadial","everlight-engine/modeling#tube","everlight-engine/modeling#modelAssemblySource","everlight-engine/progressive#assembly"],"exampleRefs":["modeling/motorcycle"]} -->

[전체 조립 영상 · 62초](../../features/live-authoring/ember/assembly.mp4)에서 왼쪽 명령과 오른쪽 모델 변화를 함께 볼 수 있다. 영상처럼 부품을 한 그룹씩 추가하려면 [촬영용 명령 23개](../../features/live-authoring/ember/commands.ko.md)를 쓴다. 아래 기본 예제는 여러 그룹을 다섯 단계로 조립한다.

Node.js 24와 저장소 의존성이 있는 루트에서 `npm run live:moto`를 실행한다. 출력된 로컬 주소를 Chrome에서 열고 브라우저를 전체 화면으로 전환한다. 빈 스튜디오가 준비된다. WebGL 2로 보려면 `npm run live:moto -- --api webgl2`를 쓴다. 앞이나 뒤에서 보려면 주소 끝에 `&shot=front` 또는 `&shot=box`를 붙인다.

제작자는 실행기가 출력한 `SESSION=...` 한 줄을 같은 작업 폴더의 별도 터미널에 입력한다. 접속 파일과 그 내용은 공유하지 않는다. 아래 함수는 한 번에 하나의 편집을 요청한다. 예를 들어 차체를 만든 다음 시트를 바꾸고 마감을 추가해 앞서 바꾼 시트가 유지되는지 본다. 작업을 멈출 때는 명령을 보내지 않는다. 이어 갈 때는 `ember status`로 현재 판을 읽는다.

```sh
ember() { node --import tsx examples/procedural-modeling/motorcycle/author.mts "$SESSION" "$@"; }
ember wheels
ember frame
ember engine
ember body
ember saddle 815 --transport ws
ember finish
ember lamp 880
ember undo
ember redo
ember status
ember export
```

시트는 760~850 mm, 전조등은 750~890 mm에서 5 mm씩 조정한다. 조립은 5 → 8 → 12 → 15 → 18그룹으로 진행된다. 마감 후 배치는 112개다. 한 단계를 건너뛰어도 현재 원본에 없는 그룹만 더한다. `export`는 마지막 원본과 모듈을 `.everlight-exports/ember.model.package`로 내보낸다. 같은 파일이 있으면 덮어쓰기를 거절한다.

호스트를 종료한 뒤 `npm run live:editor -- --open .everlight-exports/ember.model.package`로 저장한 결과를 연다. 별도 세션의 새 이력이 시작된다. `npm run live:moto -- --open .everlight-exports/ember.model.package`는 관람 화면을 연다. 기본 완성본으로 편집기를 열려면 `npm run live:editor -- --model ember`를 쓴다.

[바퀴 선언](../../../examples/procedural-modeling/motorcycle/wheels.ts)은 엔진의 회전·반복·관·배치 연산을 합성한다. [조립 함수](../../../examples/procedural-modeling/motorcycle/design.ts)는 기존 모듈과 루트 선언의 위치를 찾아 추가 부분과 잠금표를 한 번에 갱신한다. 출력은 엔진이 다시 읽는 선언이다. [재편집 시험](../../../tests/live-runtime/motorcycle.test.ts)은 전조등을 바꿀 때 탱크와 시트를 보존하는지 확인한다.

## TALUS 기준 예제 열기

Node.js 24와 저장소 의존성이 있는 루트에서 실행한다. 아래 두 실행 방법은 각각 별도의 세션이다. 먼저 하나만 실행한다.

```sh
npm run live:canvas
# WebGL 2를 쓰려면 아래처럼 시작한다.
npm run live:canvas -- --api webgl2 --port 5744
```

기본값은 WebGPU와 5743번 포트다. 출력된 로컬 주소를 브라우저에서 열면 빈 스튜디오가 나온다. 관람자는 이 창만 본다. 제작자는 같은 작업 폴더의 다른 터미널에서 실행기가 출력한 `SESSION=...` 한 줄을 복사해 넣는다. 파일 안의 토큰은 공유하지 않는다.

아래에서 한 줄이 한 번의 제작 지시다. 일괄 실행하면 중간 결과를 건너뛸 수 있다. 피드백을 받을 때는 다음 호출을 멈춘다. 다시 작업할 때 `status`로 현재 길이와 판을 읽는다.

```sh
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" chassis
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" cab --transport ws
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" body
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" finish
```

“뒤를 30cm 줄이고 가로대를 추가해 주세요”라는 의견이 오면 다음 두 명령을 차례로 보낸다. 단위는 mm다. 앞선 마감의 표시가 늦어도 현재 문서에서 길이를 읽는다. 2,080에서 1,780으로 줄인 경우 뒤 차축은 1,950, 뒤 가로대는 2,580이 된다.

```sh
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" shorten 300
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" bars --transport unix
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" status
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" undo
node --import tsx examples/procedural-modeling/pickup/author.mts "$SESSION" redo
```

가로대는 원형 하나와 배치 둘이다. 취소하면 26그룹, 재적용하면 27그룹이다. 길이 1,780은 유지된다. 원본과 가로대 모듈은 [제작 함수](../../../examples/procedural-modeling/pickup/authoring.ts)에서 확인한다. 특정 길이로 재편집하려면 `length 1580`을 쓴다. Unix Socket을 사용할 수 없는 환경에서는 `--transport http`를 고른다.

## 일반 에디터와 게임 열기

`npm run live:editor`는 TALUS 필드, 비교 위젯, 게임 및 월드 상태를 함께 보인다. `live:canvas`와 동시에 열려면 다른 포트를 지정한다. 각 실행기가 독립된 세션을 만든다. 창을 닫아도 호스트는 계속 동작한다. 호스트를 Ctrl+C로 닫기 전에 필요한 작업본을 내보낸다.

화면이 필요 없는 경우에는 호스트만 실행한다. `--profile headless`는 월드와 두 게임을 등록한다. `--listen`에 적은 경로만 열린다. 부팅 시 인쇄한 프로젝트 상대 경로를 `SESSION`으로 지정한다. `--legacy`를 추가하면 같은 월드에 [기존 명령](../../../packages/cli/guides/live-world.ko.md)으로 연결하는 독립 접속권을 발급한다.

```sh
node --import tsx scripts/live-host.mjs --profile headless --listen http,ws,unix
```

## CLI로 게임 규칙 바꾸기

별도 터미널에서 실행한다. 설치한 CLI가 있으면 `node --import tsx packages/cli/src/main.ts` 자리에 `everlight`를 쓴다. 배포용 CLI는 `npm run build:core`와 `npm --prefix packages/cli run build` 뒤 `node artifacts/cli/dist/everlight.mjs`로도 실행할 수 있다.

```sh
node --import tsx packages/cli/src/main.ts list live --live "$SESSION" --read-only --json
node --import tsx packages/cli/src/main.ts observe live --live "$SESSION" --file - --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1}}
JSON
```

새 세션에서 `arena`의 세대가 1이고 `writer`가 rule, `nextSequence`가 1, `revision`이 0일 때 다음 명령을 쓸 수 있다. 기존 세션에서는 관측한 값을 쓴다. `test`와 `replace`는 한 편집이다. 기존 부분 적용 인수 하나를 바꾸면 피격과 파생값 계산 두 곳에 적용된다.

```sh
node --import tsx packages/cli/src/main.ts apply live --live "$SESSION" --file - --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1},"changeId":{"writer":"rule","sequence":1},"baseRevision":0,"patch":[{"op":"test","path":"/functions/critical/bound/rate","value":2},{"op":"replace","path":"/functions/critical/bound/rate","value":3}]}
JSON
node --import tsx packages/cli/src/main.ts execute live --live "$SESSION" --transport ws --file - --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1},"changeId":{"writer":"rule","sequence":2},"operation":{"kind":"event","id":"hit","value":10}}
JSON
```

결과는 체력 70과 파생값 210이다. 응답을 잃었을 때는 원래 변경 번호로 영수증부터 조회한다.

```sh
node --import tsx packages/cli/src/main.ts query live --live "$SESSION" --file - --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1},"receipt":{"writer":"rule","sequence":2}}
JSON
```

`accepted`는 대기 상태다. `applied`와 `rejected`는 확정 결과다. `notAccepted`이면 같은 번호와 본문으로 다시 보낼 수 있다. `unknown`이나 `expired`이면 상태를 대조한다. `shorten`이나 피해를 새 번호로 반복하면 두 번 적용될 수 있다. 오래된 판으로 거절된 편집은 현행 원본을 읽고 새 번호로 제안한다.

## 전송과 배치

| 선택 | 메시지와 구독 |
| --- | --- |
| `http` | 기본 단발 호출은 루프백 POST다. 구독만 별도 SSE 응답으로 연다. |
| `ws` | 에디터와 도구가 같은 WebSocket에 요청과 알림을 주고받는다. 브라우저는 일회 등록권을 쓴다. |
| `unix` | 발급된 전용 디렉터리의 로컬 소켓에 UTF-8 JSON 한 줄을 보낸다. |
| `stdio` | 부모가 연 자식 호스트와 파이프로 연결한다. stdout은 RPC 전용이다. 독립 CLI에는 부모가 fd 3과 4를 전달해야 한다. [실제 연결 예제](../../../tests/live-runtime/stdio-cli.mjs)를 참고한다. |

`--transport`를 생략하면 접속 파일의 기본값을 따른다. 접속 실패 시 다른 경로로 자동 재전송하지 않는다. [공통 클라이언트](../../../scripts/live/client.mjs)의 `connectLive`, `call`, `batch`, `subscribe`, `close`를 이용하면 연결을 유지할 수 있다. 구독을 바꿀 때 새 경로에 마지막 커서를 보내고 최초 요약을 받은 뒤 이전 구독을 닫는다.

```sh
node --import tsx packages/cli/src/main.ts batch live --live "$SESSION" --file - --read-only --json <<'JSON'
[{"jsonrpc":"2.0","id":"a","method":"live.observe","params":{"target":{"kind":"game","id":"arena","generation":1}}},{"jsonrpc":"2.0","id":"b","method":"live.observe","params":{"target":{"kind":"game","id":"training","generation":1}}}]
JSON
```

각 호출은 독립적이며 응답은 `id`로 찾는다. 하나의 편집에 속하는 조건과 교체는 `live.apply`의 `patch`로 묶는다. 쓰기에는 RPC `id`와 별도로 재시도에 쓰는 `changeId`가 필요하다. 기존 MCP 연결과 Live stdio는 서로 다른 명령을 사용한다.

## 저장과 재개

앞선 게임 예제에서 1판까지 편집한 경우 다음 명령으로 TypeScript를 내보낸다. 새 출력은 전용 디렉터리 `.everlight-exports/`에 생긴다. 기본 호스트에서는 기존 파일의 원자적 조건부 덮어쓰기를 보장할 수 없어 거절한다. 다른 슬롯을 선택하거나 [호스트](../../../scripts/live-host.mjs)를 구성할 때 별도의 저장 함수를 전달한다.

```sh
node --import tsx packages/cli/src/main.ts export live --live "$SESSION" --file - --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1},"changeId":{"writer":"rule","sequence":3},"baseRevision":1,"roots":["Hero"],"format":"game.ts","slot":"training-rule","expected":null}
JSON
```

원본은 `game.json`, `game.yaml`, `game.ts` 중 하나로 내보낸다. 생성한 모듈의 `plan()`은 다시 편집할 선언을, `create()`는 초기 상태의 새 실행을 준다. 현재 체력까지 이어 갈 때는 같은 계획의 `checkpoint`를 별도로 저장한다. 모델과 UI는 각각 `model.package`, `ui.package`를 쓴다. [설치한 엔진으로 재개방하는 예](../../../tests/live-runtime/installed.mjs)에서 재편집과 잠금 검사를 확인할 수 있다.
