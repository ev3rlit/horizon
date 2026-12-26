# DESK WAR 엔진 조사 기록

2026-12-25 작업 트리 기준입니다. 시작 당시 CLI와 코어에 진행 중이던 변경은 그대로 사용했습니다. 코어 함수나 공개 진입점은 추가하지 않았습니다.

## 공식 CLI에서 확인한 내용

저장소 루트에서 실행했습니다. 아래 함수는 실제 명령의 공통 접두사를 줄여 쓴 것입니다. 긴 출력은 목록과 서명, 호출 예를 추려 읽었습니다.

```sh
everlight_query() { node --import tsx packages/cli/src/main.ts "$@"; }
everlight_query --help
everlight_query help get function
everlight_query help describe function
everlight_query help find function
everlight_query get function
everlight_query get function --module composition
everlight_query get function --module gameplay
everlight_query get function --module modeling
everlight_query get function --module everlight-engine/scene
everlight_query get function --module @everlight/scene
everlight_query get function --module ai
everlight_query find function "grant" --module gameplay
everlight_query find function "perspective" --module core
everlight_query describe function AbilityRuntime.create,attributeSet,abilitySet,gameplay,cast,spells.install --json
everlight_query describe function cast,everlight-engine/gameplay#effect,contribution,AbilityRuntime.processor,tag,gameplayPorts,spells.install,spells.onEvent,spells.cooldown,spells.commit,spells.transaction --json
everlight_query describe function mountScene,webglScene,scene,compileScene,place,pbr,mesh,geometry,material,instances,group,drive,directional,hemisphere,camera,post,texture,createSceneState --json
everlight_query describe function model,box,cylinder,cone,sphere,disc,everlight-engine/modeling#between,rotate,translate,scale,transform,bakeModel,compileGame --json
everlight_query describe function perspective,navigation,compileNavigation,navigate,passage,everlight-engine/gameplay#query,scalar --json
```

| 조회 | 확인한 결과와 적용 |
| --- | --- |
| help, get | get은 반환 타입별 목록, describe는 쉼표로 여러 서명과 호출 예 조회, find는 영어 단어와 모듈 필터를 지원합니다. |
| composition 277개, gameplay 129개 | 게임 규칙의 컴파일 진입점과 GAS 경계를 결정했습니다. `gameplay(data: GameplayContent): Game`, `AbilityRuntime.processor(...): Processor<AbilityRuntime>`, `cast(id, spec, ...steps)`, `contribution(id, attribute, amount, spec)`와 실제 호출 예를 확인했습니다. |
| grant 검색 4건 | spells.grantTag, gameplayPorts, confirmTarget, spells.whileCasting이 나왔습니다. 인스턴스의 동적 능력 부여 호출은 이 결과에 없었습니다. |
| modeling 22개, scene 선언 31개 | box, cylinder, cone, between, rotate, translate, scale과 geometry, mesh, instances, pbr, texture, camera, directional을 조합할 수 있었습니다. perspective 검색은 2건이며 `perspective(fov: number)`를 선택했습니다. |
| @everlight/scene 3개 | mountScene, mountSceneResult, webglScene. `webglScene(canvas, plan, cameraId, assets?)`가 공식 화면 진입점입니다. 어댑터 내부 Three.js 사용은 허용된 범위입니다. |
| ai 12개 | `compileNavigation(source, domain, entity)`는 정수 노드와 command, DomainPlan을 사용합니다. 이 샘플은 임의의 바닥 좌표와 이동 표적 사이의 다음 가시 꼭짓점을 구하므로 평면 이동 계산만 호스트에 두었습니다. |

## CLI 이후에 확인한 자료

- [공식 GAS 가이드](../../docs/guides/gameplay/gameplay.ko.md), [program.test.ts](../../tests/gameplay/program.test.ts), [abilities.test.ts](../../tests/gameplay/abilities.test.ts)에서 명령 결과와 거부 처리, 대상 지정, 동적 grant 사용례를 대조했습니다. [runtime.ts](../../packages/engine/src/gameplay/abilities/runtime.ts)에서 createSystem, grant, apply를, [authoring.ts](../../packages/engine/src/gameplay/abilities/authoring.ts), [definitions.ts](../../packages/engine/src/gameplay/abilities/definitions.ts), [tags.ts](../../packages/engine/src/gameplay/abilities/tags.ts)에서 CastSpec, Attribute magnitude, 태그 질의와 이벤트 트리거 필드를 확인했습니다. 반환 타입이 생략된 CLI 결과만으로는 이 조합을 확정하기 어려웠습니다.
- [모델 가이드](../../docs/guides/presentation/modeling.ko.md), [장면 가이드](../../docs/guides/presentation/scene.ko.md)와 [공식 어댑터](../../packages/scene/src/scene.ts), [modeling.ts](../../packages/scene/src/modeling.ts), [camera.ts](../../packages/scene/src/camera.ts)에서 축, 회전 순서, 텍스처 픽셀 형태, 그림자 필터, resize와 screen의 좌표계를 확인했습니다. 첫 동기화에서 `scene.colors`가 발생해 [state.ts](../../packages/engine/src/scene/state.ts)의 push 제약을 확인한 뒤 색상 버퍼를 선언한 부품에만 색을 전달했습니다.
- 기존 작품에서는 [작품 목록](../README.md), Foxglove와 Spellimals의 package.json, Spellimals의 tsconfig.json만 실행 관례 확인에 사용했습니다. 공용 [web-game.mjs](../../scripts/web-game.mjs), [prepare-engine.mjs](../../scripts/prepare-engine.mjs), [standalone-game.mjs](../../scripts/standalone-game.mjs)에서 독립 빌드와 제목 규칙을 확인했습니다.

## 승인 전 제안

1. CLI의 describe에 인스턴스 메서드와 중첩 옵션을 펼치는 조회를 추가하면 좋습니다. 예를 들어 grant에서 반환하는 핸들과 revoke의 인자, batch.push의 colors 제약을 한 명령으로 확인할 수 있는지 검사합니다. 동일 이름이 여럿인 경우 지금도 `모듈#이름`으로 구분할 수 있습니다.
2. 공식 어댑터의 screen은 월드에서 화면으로만 투영합니다. 현재 샘플은 원근 렌즈와 회전 규칙을 사용해 바닥 좌표를 역산하고 화면 반경으로 선택합니다. 같은 투영 계획에서 화면 광선과 평면 교차점을 제공하면 편집기와 RTS가 공통으로 사용할 수 있습니다. 회전·줌·화면 비율별 왕복 오차로 검증할 수 있습니다.
3. 공식 장면 목록과 webglScene의 그리기 경로에서 깊이 기반 피사계 심도 설정을 확인하지 못했습니다. 근접 모드는 카메라 높이와 거리, 각도만 바꿉니다. 초점 거리와 조리개, 깊이 입력을 명시하는 선택적 후처리 패스가 있으면 근접에서만 적용하고 전략 시점과 HUD 선명도를 별도로 검사할 수 있습니다.

모두 제안이며 엔진 수정은 하지 않았습니다.

## 실행 기록

Node.js 22.16.0에서 시스템 OpenSSL 설정 접근과 npm 실행이 제한돼 셸에서 `OPENSSL_CONF=/dev/null`, `TSX_DISABLE_CACHE=1`을 지정하고 아래처럼 Node로 저장소 실행 파일을 호출했습니다. 브라우저 임시 폴더는 프로젝트의 `artifacts/deskwar/tmp`를 사용했습니다.

```sh
cd examples/deskwar
node ../../scripts/web-game.mjs
node ../../node_modules/typescript/bin/tsc --noEmit
node --import tsx --test *.test.ts
node --import tsx --test ../../tests/gameplay/program.test.ts ../../tests/scene.test.ts ../../tests/modeling.test.ts
node ../../scripts/web-game.mjs build
node ../../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5192 --strictPort
node smoke.mjs
```

- 타입 검사와 단일 HTML 빌드 통과. Vite가 단일 JS 청크 1,200 kB 초과를 경고했습니다. 초기 모델 배열 타입과 미사용 import 오류는 수정하고 재검사했습니다.
- 샘플 15개, 기존 관련 테스트 29개 통과. 입력 후 대전에서 승패, GAS 지급과 거부, 112개 시작점과 목적지의 모든 순서쌍에 대한 경로, 공식 mountScene 생성과 sync를 확인했습니다.
- 개발 서버는 listen EPERM으로 실패했습니다. Playwright 기본 Chromium이 없었고 Chrome은 페이지 진입 전에 SIGABRT로 종료됐습니다. 실제 GPU 그리기, 화면 품질, 입력 흐름, 스크린샷은 검증하지 못했습니다.
