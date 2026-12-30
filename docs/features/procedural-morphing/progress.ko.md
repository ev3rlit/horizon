# Procedural Morphing · 03 Ultra 통합 기록

[설계](contract.ko.md) · [인수 기준](development.ko.md#acceptance) · [모드](prompt.ko.md)

[API별 예제와 복구 절차](../../guides/presentation/morphing.ko.md) · [호스 예제](../../../examples/procedural-morphing/hose.ts) · [공통 단면 식](../../../examples/procedural-morphing/span.ts) · [영상 만들기와 Live 편집](../../guides/tools/live-runtime.ko.md#morph)

**2026-12-30**　새 워크트리에서 대조군 `c666c0a1`부터 구현 `e1d5dcae`, 설치 시험 `9e236f43`까지 P0~P5를 연결했다. 아래 기록을 정리한 문서 외에 미커밋 소스 변경은 없다. PM12에서 독립 관람 반응을 확인하지 못해 전체 인수는 미완료다. 04의 성능·작성량 판정은 남아 있다.

## P0 · 변경 전 대조군

2026-12-30, 별도 워크트리, Node.js 24.18.0. 기존 작업본의 설계와 검산만 가져왔다. 아래 실행의 기준은 이 기록과 설계를 넣은 최초 커밋이다. 엔진·기린·시험 소스는 모두 `038106814c13` 그대로다. 이후 비교도 이 커밋을 별도 워크트리에 열어 수행한다.

- [기초 검산](baseline.ko.md)의 네 명령과 [01 검산](analysis.ko.md#run)의 C·S·A·G·L, T1·T2·T3(128+50+13개), [02 검산](contract.ko.md#witness)을 실행했다. 전부 통과했다. 처음에 없던 로컬 API 색인은 `npm run build:core`로 생성하고 01의 CLI 네 명령을 다시 실행했다. 기존 aggregation 색인 경고가 있다.
- 작성량은 265+130+192행, 21,475바이트다. 기린 시드 27, 목 565 mm, 76%, 418 mm, 정밀 품질과 `growthLens`를 고정한다. 5.6·11.9초, 양끝과 매 0.1초, 미리보기·정밀 경계 30개, 두 축·두 해상도 9단면 호스는 [상세 입력](development.ko.md#acceptance)을 따른다. 반전된 단면 0.4 m, 이전 폭 21.76·54.83 mm, 5.6초 한 프레임 지연 14.82 mm가 검출된다.
- 현재 반사점의 두 면과 방향 오차는 [변경 전 관측](contract.ko.md#witness)이다. 모델 편집은 메모리에서만 연결한 대조군이다. 기존 문제를 고정한 반례는 P0에서 재현하고 새 결과는 별도 시험으로 판정한다.
- 브라우저·실기·관람·비용은 이 수치 검산에 포함하지 않았다. [04 비교 조건](development.ko.md#measure)을 유지하고 04B 사용량은 0/3이다.

## P1~P5 · 무엇을 연결했나

| 단계 | 작업 단위 | 실제 소비 경로 |
| --- | --- | --- |
| P1 | `c6922451`, `0b824289` | [공개 모핑 함수](../../../packages/deformation/src/morph.ts)가 `morph.offset`을 기존 Operation 문서와 Animation Source의 `morph.offset@1` 호출로 펼친다. `morph.capture`로 호환되는 한 표본의 타깃을 얻는다. 사용자 정의 쿼리의 이름만 저장하고 다시 열 때 공급자를 연결한다. |
| P2 | `efe8099f`, `e1d5dcae` | [단면](../../../packages/deformation/src/sites.ts)에서 원본 키와 역할로 대상을 고른 뒤 마스크로 기여도를 조정한다. 한 점의 여러 역할을 허용한다. 축이 움직여도 대응은 고정한다. 단면별로 계산한 이동률과 두께 영향도를 구간 안에서 보간한다. [연결면](../../../packages/deformation/src/bridge.ts)은 양쪽 테두리를 같은 자세에서 읽는다. |
| P3 | `02cc3e4a` | [실행 계획](../../../packages/deformation/src/program.ts)은 `morph.compile`에서 한 번 연결한다. `open`으로 세션을 분리하고 표본마다 입력을 바꾼다. 잘못된 프레임은 게시하지 않고 `read`에서 직전 성공값을 유지한다. |
| P4 | `816c5cdd`, `8a8a0857` | [호스](../../../examples/procedural-morphing/hose.ts)는 [저장한 식](span.source.json)을 사용한다. [기린 성장](../../../examples/procedural-modeling/castella/growth.ts)은 같은 `section`에서 만든 수치 함수 `spanAt`을 `deform.mapVertices`에 연결하고 `deform.bindBridge`로 목과 턱을 잇는다. 표면 방향과 눈 반사점의 퇴화를 수정했다. |
| P5 | `3e96e140`, `71aff555`, `01108734`, `705e629d`, `6acd1820`, `b9802727`, `9e236f43` | [기린 원본](../../../examples/procedural-modeling/castella/design.ts)의 `presentation`에 성장 식과 연장량을, `values`에 폭을 저장한다. [표시 선언 읽기](../../../examples/procedural-modeling/castella/presentation.ts)부터 Live 편집·이력·파일 재개방·에디터의 원본 추적·CLI·설치 소비자까지 연결했다. |

호스는 입구가 고정된 상태에서 출구를 옮기고 중간만 가늘게 하거나 부풀린다. 기린은 어깨에서 머리로 갈수록 이동량을 늘리면서 목 굵기를 바꾼다. 공통 식은 `이동 벡터 × 전달률 + 중심선에서 뻗는 벡터 × 굵기 영향도 × (폭 배율 − 1)`이다. 기린의 저장 범위는 `giraffe.proportions@1`과 모델 선언이다. 보행, 얼굴 연출과 조밀한 표시 버퍼를 처리하는 CPU 함수는 여전히 작품 코드에서 실행한다.

## 검증 내역

[공개 함수 시험](../../../tests/motion-procedural.test.ts), [성장](../../../tests/progressive-castella-growth.test.ts), [목](../../../tests/progressive-castella-neck.test.ts), [부착과 방향](../../../tests/progressive-castella-throat.test.ts), [편집과 재개방](../../../tests/progressive-castella-morph.test.ts)을 기준으로 기록했다. 각 행은 아래 명령에서 확인한 범위다.

| 항목 | 결과와 판정 근거 |
| --- | --- |
| PM01 순서 | 통과. 순서를 바꾸면 X가 0.85와 0.9, 같은 입력의 변위 합과 순차 적용은 4와 6으로 갈린다. 중첩한 합성도 검사했다. |
| PM02 변위 | 통과. 마스크와 강도를 각각 절반으로 하면 옆점은 [0.9625, 1.125, 0]이다. 중간 각도와 양끝 위치 혼합의 반경 차이를 검출했다. |
| PM03 작성 | 통과. 직접 호출·파이프·부분 적용·커링을 같은 JSON과 대조했다. 순수 쿼리를 재연결하고 누락 시 거절했다. 설치본에서도 같은 시험을 실행했다. |
| PM04 대응 | 통과. 잘못된 단면, 중복 ID, 열 누락, 다른 시계, 현재 축과 원본 역할 키, 호환되지 않는 추출과 표본 혼합의 거절을 확인했다. |
| PM05 표면 | 통과. 반사에서의 감김과 접선 부호, 특이 변환 거절, 버퍼 보존을 확인했다. 기린 5.6·11.9초 두 폭에서 반사점을 포함한 최종 삼각형의 두 변 외적 길이는 10⁻¹² m² 초과, 방향 오차는 10⁻⁵ 이하였다. |
| PM06 호스 | 통과. X·Z축과 8·16분할의 9단면 총 432점을 독립식에 대조했다. 출구 +0.4 m, 중간 +0.2 m와 반경 90%에서 성분별 오차가 10⁻⁹ m 미만이었다. |
| PM07 체형 | 통과. 성장과 복귀, 폭 76·100%, 연장 418→318 mm를 대조했다. 성체에서 뿔 끝이 0.189 m 낮아지고 발굽 위치는 유지된다. |
| PM08 경계 | 통과. 목 345·565·765 mm × 두 품질 × 다섯 시각의 30조건을 검사했다. 정밀 565 mm에서 두 시각과 두 폭의 털뿌리 1,250개와 해당 표면 간격은 10⁻⁶ m 미만이었다. |
| PM09 접지 | 통과. 12초 동안 121표본과 감속·성장 경계를 검사했다. 지지 발의 오차와 침투는 10⁻⁶ m 이내이며 종료 시 네 발이 고정된다. |
| PM10 수명 | 통과. 두 세션에서 0.76→0 거절→1→0.76, 반복 평가·해제를 교차했다. 실패 시 직전 결과를 유지하고 실제 변경 알림 두 번만 받았다. |
| PM11 편집 | 통과. 5.6·11.9초의 굵기 배율 0.8773219662·0.76을 1로 바꿨다. 기존 부품 재생성은 0건이다. 취소·재적용·저장·새 실행, 구형 원본의 첫 편집 취소, 마감 미리보기 중 확정값과 초안 수정의 별도 이력을 검사했다. |
| PM12 유통·관람 | 설치·CLI·실기·에디터 추적 통과. 제작에 참여하지 않은 첫 관람자의 응답이 없어 관람 판정은 미실행이다. |

### 다시 실행하기

Node.js 24.18.0에서 워크트리 루트를 기준으로 한다. 로그는 로컬 `artifacts/procedural-morphing/`에 두었다. 시험 묶음끼리 겹치는 수는 합산하지 않는다.

- [01의 T1·T2·T3](analysis.ko.md#run)를 통합 중 다시 실행해 133·50·13개가 통과했다. 이후 초안 수정 이력 시험을 추가했다. `npm run test:motion` 2,031개, `npm run test:progressive` 111개, `npm run test:live` 56개, `npm run test:live:integration` 16개, `npm run test:progressive:integration` 4개가 통과했다. 로그는 각각 `T1final`·`T2final`·`T3final`, `motion12`·`progressRelease`·`live6`·`integrate6`·`progressTransport`의 `.log` 파일이다.
- `node --import tsx --test --test-concurrency=2 tests/model-project-*.test.ts tests/modeling-document.test.ts tests/composition-schema-set.test.ts` 67개와 `npm run test:schemas`의 105개 스키마 컴파일, 127개 승인·203개 거절이 통과했다. 빈 튜플의 잘못된 스키마 출력과 Go에서 호환되지 않는 예약어 검사를 수정했다. 기존 `replaceFunction`이 빠져 있던 변경 스키마도 동기화했다. `model5.log`, `schema12.log`에 결과가 있다.
- `node_modules/.bin/tsc -p <파일> --noEmit`으로 루트, `packages/editor`, `examples/procedural-modeling`, `examples/procedural-morphing`의 `tsconfig.json`을 각각 검사했다. 모두 통과했다.
- `npm run build:motion`과 [설치 시험](../../../scripts/motion-packages.mjs)을 실행했다. 28개 분리 설치, 공개 경로 628/628개, 소스와 설치본 각각 1,872개 사례와 36개 통합 검산이 통과했다. 설치한 모듈만으로 위 공개 함수 시험 14개를 컴파일해 실행했다. 시험 파일에 필요한 Node 타입을 설치 소비자에 명시했다. `buildFinal.log`, `installedFinal.log`에 결과가 있다.
- `npm --prefix packages/cli run build` 후 `node --import tsx packages/cli/src/main.ts`에 아래 인자를 각각 붙여 가이드·함수·예제의 응답을 확인했다. `guide-final.json`, `api-final.json`, `example-final.json` 모두 `ok=true`였다. 기존 `@everlight/compose#aggregation` 색인 누락과 tsconfig의 중복 키 경고가 남아 있다.

```sh
describe guide 'tools/live-runtime#morph' --json
describe api '@everlight/deformation#morph.offset,@everlight/deformation#morph.compile' --json
describe example modeling/morph-hose --read-only --json
```

### 두 그래픽 API와 영상

Chrome에서 Apple M1 Max의 WebGPU(Metal)와 WebGL 2(ANGLE Metal)를 각각 실행했다. 카메라·보행 회귀를 먼저 실행하고, 고정 시각과 표시 추적이 추가된 뒤 성장과 에디터 시험을 다시 실행했다. 다음 명령에서 오류가 발생하면 해당 파일에서 멈춘다.

```sh
for scene in camera motion growth editor; do
  for backend in webgpu webgl2; do
    node --import tsx "tests/live-runtime/castella-$scene.mjs" "$backend" || exit 1
  done
done
```

- `final-camera-*`, `final-motion-*`, `settled-growth-*`, `traced-editor-*` 로그와 `artifacts/giraffe-growth/live-{webgpu,webgl2}/`, `editor-{webgpu,webgl2}/`에 화면을 남겼다. 5.6초와 11.9초에 카메라를 유지하고 전신·얼굴에서 폭 변경 전·후·취소를 각각 캡처했다. 같은 시각의 선언 판과 실제 제출된 표면 좌표도 비교했다.
- 11.9초 연결면의 대조점은 폭 76%에서 (0.146775, 3.796028, −0.988653), 100%에서 (0.184048, 3.796028, −0.954913) m였다. 두 API에서 같은 값으로 바뀌고 취소하면 복귀했다. 저장 후 새 실행에서 편집한 좌표도 일치했다. 이 검사는 한 점을 직접 대조하며 화면 전체의 픽셀 일치까지 보장하지 않는다.
- [실행 안내](../../guides/tools/live-runtime.ko.md#morph)대로 Live Canvas에서는 전체 화면과 자유 카메라를 유지한다. 스페이스바로 멈춘 상태에서 외부 대화로 폭 변경을 요청할 수 있다. 에디터에서는 **목과 턱 연결면**의 삼각형 200과 코너 0을 번호로 지정했다. `corner.png`에서 `barrel_coat`·`head_honey`의 원본 점과 기여도, `castella.json`의 `presentation.program.compose[0].options.formula`와 `values.widthPct`를 확인할 수 있다.
- [보행 참고 기록](../progressive-composition/progress.ko.md#castella-walk)의 슬로모션 22~31초와 샌디에이고 동물원 새끼 기린 22~24초는 같은 쪽 뒷발과 앞발의 디딤 순서를 비교한 자료다. 성장 비율과 12초 길이는 작품 연출이다. 원본 영상이나 소리를 데모에 넣지 않았다.

```sh
node --import tsx examples/procedural-morphing/film.mjs
node --import tsx examples/procedural-modeling/castella/film.mjs
ffmpeg -v error -xerror -i artifacts/procedural-morphing/hose.mp4 -f null -
ffmpeg -v error -xerror -i artifacts/giraffe-growth/giraffe-growth.mp4 -f null -
```

두 MP4를 끝까지 디코딩했다. 호스는 모핑한 표면을 CPU로 그린 1440×900 30 fps 300프레임이며 같은 입력으로 다시 만든 파일의 해시도 일치했다. 기린은 WebGPU로 각 시각을 렌더링한 1920×1440 30 fps 360프레임이다. 영상 파일과 캡처는 로컬 산출물이다. 영상의 프레임률로 실시간 제출 비용을 판단하지 않는다.

## API 문서와 예제 연결 보강 · 2026-12-30

앞의 수치는 03 최초 통합 판의 기록이다. 이후 [함수별 가이드](../../guides/presentation/morphing.ko.md)와 공개 JSDoc을 보강했다. 호스의 단일 단계는 직접 호출로 표현해 선언을 만든 위치를 추적할 수 있게 했다. 저장한 `span.source.json`은 그대로 유지했다. 부분 적용과 파이프 합성이 같은 문서를 만드는지 기존 시험에서 계속 대조한다.

| 실행 경로 | 예제 ID | 확인할 내용 |
| --- | --- | --- |
| [호스 자세 저장](../../../examples/procedural-morphing/hose.ts) | `modeling/morph-hose` | `sites`·`offset`·`compile`·`capture`로 만든 표본을 가중치 0·0.5·1로 재생 |
| [파이프 연결부](../../../examples/procedural-morphing/sleeve.ts) | `modeling/morph-sleeve` | `bridge`·`compile`과 `bindBridge`로 만든 40개 점과 64개 삼각형 대조, `mapVertices`로 양 끝을 고정하고 중앙을 0.15 m 이동 |
| [기린 성장](../../../examples/procedural-modeling/castella/growth.ts)과 [목 연결](../../../examples/procedural-modeling/castella/throat.ts) | `modeling/giraffe-growth`·`modeling/giraffe-throat` | 자세와 부위 조건에 따라 호출되는 `deform.mapVertices`·`deform.bindBridge`의 실제 소스 경로 |

- 준비된 패키지가 없는 새 워크트리에서는 `npm --prefix packages/compose run prebuild`로 공개 엔진 의존성을 먼저 준비한다. 이전 `aggregation` 경고의 원인은 이 단계가 빠진 것이었다.
- `npm run build:motion`은 [모핑 시험](../../../tests/motion-procedural.test.ts) 16개를 소스 별칭 없이 다시 컴파일하고 실행한다. `npm run test:motion`은 2,033개가 통과했다. `node --import tsx --test tests/api-guide-morphing.test.ts`로 빠른 시작과 일곱 함수의 실패·복구 예제를 각각 새 프로세스에서 검증했다.
- `npm run test:functions`에서 [예제 호출과 가이드 참조](../../../packages/capability/tests/catalog.test.ts), [객체로 공개한 함수의 인라인 예제](../../../packages/capability/tests/extract.test.ts)를 검사한다. `describe api`의 코드와 예제 ID, `find example --api`의 호출 위치, `describe guide`의 API·예제 ID를 구분한다. 기린 내부의 조건부 호출은 정적 분석에서 `unknown`으로 표시될 수 있다. 소스·설치본 시험은 실제 실행 근거다.

최종 색인에서 함수 7개 모두 매개변수 설명(총 21개), 반환값, 호출 예시 2개씩과 관련 가이드·예제 링크를 확인했다. 각 함수를 CLI에서 역검색해 찾은 파일과 줄에 실제 호출이 있었다. `npm run test:functions` 52개와 가이드 실행 시험 8개가 통과했다. `artifacts/procedural-morphing/`의 `docCliFinal.log`, `docFunctionsFinal.log`, `docGuideFinal.log`, `docBuildFinal.log`에 결과를 남겼다.

## 다음 확인

1. PM12 첫 관람 반응은 아직 없다. 편집 방법을 설명하기 전의 12초 정속 영상을 보고 독립 관람자가 알아차린 변화와 다시 볼 순간을 그대로 기록한다. 기술 데모의 최종 관람 판정은 그때까지 보류한다.
2. [04A 비교](development.ko.md#measure)는 `c666c0a1`과 `9e236f43`을 각각 독립 작업본에서 같은 입력으로 실행한다. 두 판의 `examples/procedural-modeling/castella/film.ts`에서 `growthLens`와 0~12초의 121표본을 고정한다. CPU·RSS 5회와 백엔드별 연속 재생 3회, 누락·중복 및 작품 작성량을 함께 비교한다.
3. 단순 집계에서 `growth.ts`·`portrait.ts`·`throat.ts`는 515행 19,373바이트다. 새 `presentation.ts`까지 합하면 614행 23,264바이트로 이미 목표 440행·21,475바이트를 넘는다. `design.ts`의 변경분과 옮긴 보조 함수, 공통 코드 및 필수 데이터 경계를 포함한 정식 집계와 비용 측정은 미실행이다. 04B 시도는 0/3이며 05 독립 검증도 남았다.
