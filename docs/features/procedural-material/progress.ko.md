# 선언형 절차적 머티리얼 · 03 Ultra 구현과 검증

**카탈로그 확장** · [903개 구현과 구체 미리보기](catalog/progress.ko.md) · [04B 마감과 후속 작업](catalog/microstructure.ko.md) · [02 Max 통합 설계](catalog/contract.ko.md) · [원본별 배정](catalog/targets-878.tsv) · [추가 여섯 군](catalog/optics.ko.md) · [01 Ultra 분석](catalog/analysis.ko.md)

**[비의 공방에서 직접 걸어 보기](courtyard.ko.md)** · 에디터 예제에서 **비의 공방 · 재질 산책**을 연다. `R`로 비를 내리고, `L`로 저녁을 켜고, `Q`를 눌러 마른 모습을 비교한다. `2`에서 `E`를 누르면 벽돌 폭을 조절하는 원본으로 이어진다.

[캔버스에서 재질 만들기와 전체 TODO](authoring-todo.ko.md) · [브라우저에서 만든 그래프](verification/04-authored.material.json) · [건물 할당 결과](verification/04-facade.json)

**현재 편집기는 [공간 캔버스에 함수와 연결선을 직접 배치한다](authoring-todo.ko.md#canvas).** `?sample=materials`는 월드 옆에 **표면 합성** 탭을 여는 바로가기다. 빈 선언에서 시작할 때는 **함수 라이브러리 → 새로 만들기 · 예제 → 빈 머티리얼**을 고른다. [제작 절차와 최신 검증](authoring-todo.ko.md)에서 함수 연결, 건물 적용, 사용자 함수 재사용과 겨울 변경안 검토를 따라 할 수 있다. 아래 03 수치는 제작 도구를 확장하기 전의 기록이다.

2026-12-27 · 기준 `a8c5c8fb` · 분리 워크트리 `.worktrees/procedural-material-03` · [02 Max 설계](contract.ko.md) · [인수 기준 T01~T17](development.ko.md#checks) · [측정과 개선의 범위](development.ko.md#measure)

**표면 함수를 한 번 조립하면 같은 선언을 편집기, CLI, CPU 표본, GPU 패스에서 사용할 수 있다.** 먼저 [벽 원본 W](verification/wall.source.json)의 `paint.gain`을 바꾸어 본다. [예제 프로젝트](../../../examples/rendering/materials/tool.ts)는 원본이 참조할 수 있는 함수와 버전을 정한다. 스캔은 비교 단계에서만 읽는다. 아래 시험표는 제품에서 확인한 범위와 02의 더 넓은 인수 조건을 구분한다.

## 시작하기

저장소 루트에서 실행한다. 소스와 동일한 API 색인이 필요하면 먼저 `npm run build`를 실행한다.

```sh
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/material#bakeMaterial' --read-only --json
node --import tsx examples/rendering/materials/cli.ts get material --json
W=docs/features/procedural-material/verification/wall.source.json
node --import tsx examples/rendering/materials/cli.ts inspect material -f "$W" --finish concrete --call paint --json
node --import tsx examples/rendering/materials/cli.ts edit material -f "$W" --finish concrete --call paint --field gain --value 0.7 --dry-run --json
node --import tsx examples/rendering/materials/cli.ts run material -f "$W" --finish concrete --call paint --resolution 64 --action bake --json
npm --prefix packages/editor run dev
```

[편집기에서 열기](http://127.0.0.1:5743/?sample=materials) → `paint` 선택 → `gain`을 0.9에서 0.32로 변경 → 이전 판과 비교 → 사본 저장. 1.2를 입력하면 오류가 나고 게시된 화면은 유지된다. 위 CLI의 `--dry-run`은 파일을 갱신하지 않으므로 그 다음 굽기는 원본 기준이다. 일반 CLI는 API와 예제를 검색하고, 프로젝트 CLI는 [`materialResource`](../../../packages/cli/src/material.ts)에 허용한 제작 함수를 연결한다.

[벽과 강판 원본](../../../examples/rendering/materials/peeling.source.json)은 같은 `spall@1`의 비율 출력을 콘크리트의 `expose@1`과 도장 강판의 `coat@1`에 각각 연결한다. 예제에서 **박리 · 강철과 콘크리트**을 선택한다. `concrete`의 `damage.amount`를 0으로 바꾸고 마감 목록에서 `steel`을 선택하면 강판의 값은 1이다. 각 호출 이름은 자신이 속한 마감 안에서만 유효하다.

## P0~P4 구현 위치

| 범위 | 공개 경로와 재사용한 계약 | 구현 범위 |
| --- | --- | --- |
| P0 원본 | [`materialSource`](../../../packages/rendering/src/features/material/source.ts) → `composition.library`와 `defineFeature` → `compileSource` → `defineMaterial` | `finish@1`의 이름과 포트, 단위, 순서, 재귀와 출력 루트를 검증한다. 중첩 호출의 출처와 계산 단계를 분리한다. [함수 추출과 인라인](../../../packages/rendering/src/features/material/variants.ts) 후에도 각 호출과 이전 판을 찾을 수 있다. |
| P0 표면 | [기본 함수](../../../packages/rendering/src/features/material/primitives.ts)와 기존 `Point`·`Field`·`Surface` → [표본](../../../packages/rendering/src/features/material/sample.ts)·[타일](../../../packages/rendering/src/features/material/bake.ts)·[장치 패스](../../../packages/rendering/src/features/material/device-bake.ts) | 같은 표현식에서 높이와 기울기, 잃은 기울기 분산, 색과 반사 채널을 얻는다. CPU는 수직 XY 시편에 4개 RGBA32F 평면을 쓰고 GPU는 RGBA16F로 저장한다. 예산을 검사한 뒤 기존 이미지 패스에서 출력 한도에 맞춰 나눈다. |
| P1 제작 | [공용 도구](../../../examples/rendering/materials/tool.ts) · [편집기](../../../packages/editor/src/material.tsx) · [배치와 정적 출력](../../../packages/rendering/src/features/material/exchange-static.ts) | 코드와 호출 선택, 인수 검사, JSON·YAML, 채널과 조명, 이전 판 복원, 모델의 배치별 마감과 재선택을 연결했다. [Graphics v2와 Modeling v4의 연결표](../graphics/v2/contract.ko.md)를 바탕으로 원본·선택·표시 판을 확인한다. PNG·EXR·KTX2, GLB의 명시적인 손실 승인, 제한된 MaterialX, WGSL·GLSL 출력을 제공한다. |
| P2 구조와 평가 | [거리와 패턴](../../../packages/rendering/src/features/material/patterns.ts) · [격자 처리](../../../packages/rendering/src/features/material/runtime-raster.ts) · [비교와 탐색](../../../packages/rendering/src/features/material/research.ts) | 변환과 부호 거리, 이웃 폭과 반복 경계, 연결 성분, 최근접과 퇴적 순서를 다룬다. 구조 우선과 수치 우선에 같은 예산을 적용하고 누락된 측정은 승자로 선정하지 않는다. |
| P3 실행 | [`planMaterial`](../../../packages/rendering/src/features/material/planning.ts) · [격자 계보](../../../packages/rendering/src/features/field/raster.ts) · [페이지 호스트](../../../packages/rendering/src/features/material/runtime-host.ts) | 직접·굽기·혼합 비용과 실측값을 구분한다. 혼합은 가장 바깥 `wet`의 건조한 밑면을 굽는다. CPU에서 만든 가상 페이지를 GPU 아틀라스에 올린 뒤 페이지 표를 게시한다. 전송 계보, 틱, 취소, 장치 세대와 예산을 검사한다. |
| P4 상태와 광학 | [표면 상태](../../../packages/rendering/src/features/material/runtime-state.ts) · [광학](../../../packages/rendering/src/features/material/runtime-optics.ts) · [10개 재질군](../../../examples/rendering/materials/recipes.ts) | 침식·확산·유출입을 저장하고 복원한다. `opticalSurface`는 기존 표면에 연결한다. 다층 `materialOpticalPass`는 입사각·파장·바탕 반사율을 받는 독립 이미지 패스다. 콘크리트·벽돌·대리석·모래·연마 금속·녹·직물·나무·암석·숲 바닥은 수정 가능한 시작 예제다. |

## 콘크리트 실험

[참조 목록과 입력 검증](../../../examples/rendering/materials/reference.ts) · [고정 해시](verification/inputs.sha256) · [실측 24행](verification/03-comparison.json) · [MapSynth 대조](mapsynth.ko.md)

Poly Haven의 [Concrete Wall 005](https://polyhaven.com/a/concrete_wall_005) 개발용 1K JPEG 세 장을 해시 확인 후 FFmpeg로 해독했다. 제작 입력은 시드와 함수 인수다. 1.15 m를 256×256으로 맞추고 시드 7에서 보정을 고정했다. 아래는 시드 8~12의 평균이며 모든 열에서 작을수록 차이가 작다. 마지막 열은 GGX 표본의 오차다.

| 후보 | 색 분위수 오차 | 법선 각도 분위수 오차(rad) | 거칠기 분위수 오차 | 색 분포 TV | 반사 표본 MAE |
| --- | ---: | ---: | ---: | ---: | ---: |
| A 기존 콘크리트 | 0.164051 | 0.086556 | 0.028208 | 0.992081 | 0.006718 |
| B 색과 거칠기 보정 | 0.003146 | 0.086556 | 0.000795 | 0.094998 | 0.001336 |
| C₀ 박리 추가, B의 보정 유지 | 0.003050 | 0.063395 | 0.004830 | 0.096909 | 0.000592 |
| C₁ 박리 후 다시 보정 | 0.002821 | 0.063395 | 0.000385 | 0.100479 | 0.000217 |

B는 법선을 유지한다. C₀에서 법선과 반사 표본은 개선됐고 거칠기 오차는 커졌다. C₁에서 거칠기는 회복됐지만 색 분포 TV는 B보다 높았다. 참조의 실측 변위와 금속성 자료, 정해진 모든 조명의 관측이 없어 **EMSS는 `null`**이다. 화면 비교와 CPU 표본 보고서를 따로 보관한다.

```sh
export TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json
node --import tsx examples/rendering/materials/compare.ts "$WALL_JPEG_DIR" 256
D=$(node --import tsx examples/rendering/materials/study.ts "$WALL_JPEG_DIR" 256 7)
node --import tsx packages/rendering/tools/render.ts capture frame --scene "$D/C0.scene.mts" --backend webgpu --frames 2 --out "$D/C0.png"
```

`WALL_JPEG_DIR`에는 참조 목록에 있는 세 파일을 둔다. [장면 생성기](../../../examples/rendering/materials/study.ts)는 `reference`·`A`·`B`·`C0`·`C1`을 같은 크기와 카메라로 만든다. 참조에 없는 AO를 모두 끄고 OpenGL 법선의 녹색 채널 방향을 통일한다. 스캔과 생성한 임시 지도는 제품에 포함하지 않는다.


### 같은 조명 아래의 시편

| 참조 | A | B | C₀ | C₁ |
| --- | --- | --- | --- | --- |
| ![참조](verification/webgpu-reference.png) | ![기존 콘크리트](verification/webgpu-A.png) | ![보정](verification/webgpu-B.png) | ![박리](verification/webgpu-C0.png) | ![재보정](verification/webgpu-C1.png) |

WebGPU, 정면 시점, 같은 방향광, 시드 7, 2프레임 후 `display.color`, 1024×1024. 256×256 지도를 확대해 표시했다. 지도의 원래 해상도와 화면 해상도를 구분한다. 참조 사진은 Dimitrios Savva와 Dario Barresi가 제작한 Poly Haven CC0 자료다.

[두 API의 화면 대조](verification/03-frames.json)에는 10개 파일의 해시와 화면 평균, 픽셀별 차이가 있다. 같은 시편끼리 비교하면 A는 일치했고 다른 네 장은 RGB8의 한 단계 이내였다. 정규화한 절대 오차의 평균은 최대 3.74×10⁻⁹였다. 이 차이는 그래픽 API 사이의 재현성만 나타낸다. `03-comparison.json`은 CPU 비교 전용이므로 이 화면을 점수에 포함하지 않았다.

```sh
node examples/rendering/materials/study-report.mjs docs/features/procedural-material/verification
```

새 촬영은 위에서 만든 `D`에서 이어서 실행한다.

```sh
for api in webgpu webgl2; do
  for variant in reference A B C0 C1; do
    node --import tsx packages/rendering/tools/render.ts capture frame \
      --scene "$D/$variant.scene.mts" --backend "$api" --frames 2 --out "$D/$api-$variant.png"
  done
done
node examples/rendering/materials/study-report.mjs "$D"
```

### 실제 장치의 수치 대조

[벽 굽기](../../../packages/rendering/tests/gpu/procedural-material.test.ts)와 [가상 페이지·분기·광학](../../../packages/rendering/tests/gpu/procedural-runtime.test.ts)은 WebGPU와 WebGL 2에서 **4개 통과**했다. [API별 원시값](verification/03-gpu.json)은 이 두 경로에서 같았다. 색과 거칠기는 CPU 표본과의 절대 오차 평균이다.

| 64×64 박리 벽 | 색 | 거칠기 | 높이 최대(mm) | 법선 각도 p95 |
| --- | ---: | ---: | ---: | ---: |
| 중앙 1점, 한 패스 | 0.00010823 | 0.00007003 | 0.0038133 | 0.002762° |
| 2×2 층화, 패스당 평면 2개 | 0.00010832 | 0.00006925 | 0.0038124 | 0.002769° |

중앙 1점은 복원 셰이더의 표시 색과 장치 평면에서 읽어 복원한 색의 차이도 0이었다. 2×2는 평면만 대조했다. 16×16 가상 페이지의 채널 최대 오차는 0.000489 미만, 반전 기저를 포함한 법선 성분은 0.000370 미만, 높이는 0 m, 광학 에너지 비율은 0.000487 미만이었다.

[03 당시의 법선과 조명 비교 화면](verification/03-editor.png) · [현재 함수 그래프](verification/canvas-authoring.png) · [현재 건물 파트 할당](verification/04-facade.png)

## 인수 시험에서 확인한 범위

[시험 원문](development.ko.md#checks)의 한 행에 여러 의무가 있다. 표의 ‘부분’은 오른쪽의 증거까지만 확인했다는 뜻이다. CPU, 기록 장치, 브라우저의 결과를 합쳐 한 장치에서 수행했다고 해석하지 않는다.

| 항목 | 결과와 근거 |
| --- | --- |
| T01·T02 | [원본 시험](../../../packages/rendering/tests/procedural-source.test.ts) 통과. W의 직접 조립과 호출 순서, 공유 출처, 버전·범위·단위·참조·순환 오류 경로를 확인했다. JSON·YAML과 타입이 있는 원본을 왕복하며 사용자가 쓴 임의 코드를 실행하지 않는다. |
| T03 | [변형 시험](../../../packages/rendering/tests/procedural-variants.test.ts)과 보정 캐시 시험 통과. 추출·펼치기 뒤 같은 계산 단계, 독립 호출과 거절된 일괄 편집을 검사했다. `peelWall(base, seed, 0)`은 같은 표면을 돌려준다. 벽의 마스크를 끈 결과의 네 평면은 기본 콘크리트와 바이트 단위로 일치했고 같은 마스크 함수를 쓰는 도장 강판의 네 평면은 유지됐다. |
| T04 | [513열 경사](../../../packages/rendering/tests/procedural-runtime-fields.test.ts)와 밉 시험 통과. 접합부 기울기 1, 이웃을 자른 대조군 0.5, 반전 기저와 `x−x`의 잔여 분산, 밉의 `lost=0.078125`를 확인했다. 원거리 이동 영상은 별도 측정 대상이다. |
| T05 | 부분. [크기별 시험](../../../packages/rendering/tests/procedural-scale.test.ts)은 512·1024·2048·4096·8192의 중앙·모서리·타일 경계 48점과 강우 3단계에서 경로당 720개 CPU 표본을 대조했다. 혼합 경로의 텍스처 읽기를 반정밀도 왕복값으로 치환했다. 채널 MAE 최악 0.00005474, 높이 최대 0.001901 mm, 법선 각도 p95 최악 0.01012°다. 실제 GPU 검증은 아래 작은 시편 범위다. |
| T06 | 부분. 위 5개 시편과 개발용 시드 7~12에서 색·형상·반사 변화를 분리했다. 같은 시드 재실행이 일치했고 최종 코드에서 24행과 보정값을 모두 재생해 같은 결과를 얻었다. 전체 촬영표와 결측 참조는 남아 있다. |
| T07 | 부분. [연결표](../../../packages/rendering/tests/procedural-exchange.test.ts)에서 공유 메시의 한 배치만 교체하고 기하 전송 0 B와 낡은 선택 거절을 확인했다. [편집 세션](../../../packages/editor/tests/material.test.ts)은 호출 선택과 포커스 변경 시 추가 도구 요청 0건, 두 마감 사이의 판 보존을 검사했다. [브라우저 시험](../../../packages/editor/tests/material.mjs)은 편집과 이전 판, JSON 저장, 너비 390 px를 검사했다. 최종 2D 빌드에서 벽 → 강판 → 벽으로 전환한 값은 0 → 1 → 0이었다. 3D 조명 전환·복원은 마감 선택 메뉴 추가 전 빌드에서 통과했다. 다른 장시간 촬영으로 GPU가 사용 중이어서 메뉴 추가 후의 3D 재실행은 생략했다. 이후 [제작 도구 확장 시험](authoring-todo.ko.md#verification)에서 건물 파트 선택부터 할당과 파일 저장까지 확인했다. |
| T08 | [교환 시험](../../../packages/rendering/tests/procedural-exchange.test.ts) 통과. PNG·EXR·KTX2를 독립 판독하고 GLB의 공유 ORM·별도 높이·손실 승인을 검사했다. MaterialX 지원은 명시한 타입과 연산에 한정한다. |
| T09 | [비교기 시험](../../../packages/rendering/tests/procedural-research-quality.test.ts)과 [분할·투표](../../../packages/rendering/tests/procedural-research-benchmark.test.ts) 통과. 자기 비교, 항목 하한, 결측·방향·축·참조 혼입·중복의 거절을 검사했다. 합성 대조군 점수는 작품 점수가 아니다. |
| T10·T11 | [이웃과 전역 처리](../../../packages/rendering/tests/procedural-runtime-fields.test.ts) 및 [탐색 순서](../../../packages/rendering/tests/procedural-research-search.test.ts) 통과. 여유 폭 5, 성분 분리, 동률과 퇴적 순서, 승인한 외부 연산의 재생을 확인했다. 모래의 자동·수동 후보를 저장한다. 03에서 각 순서 6회씩 검사한 합성 시험은 결측 후보를 승격하지 않는다. |
| T12 | [격자 시험](../../../packages/rendering/tests/procedural-runtime-fields.test.ts)과 [장치 판독](../../../packages/rendering/tests/gpu/procedural-runtime.test.ts) 통과. 계보별 전송 면적 263169·1·263169·0·1, 만료 시 전체 전송, 형제 편집 뒤 GPU의 잔여 픽셀을 확인했다. |
| T13·T14 | [공유 호스트](../../../packages/rendering/tests/procedural-runtime-host.test.ts)와 [페이지](../../../packages/rendering/tests/procedural-runtime-pages.test.ts) 통과. 두 뷰의 같은 틱과 강우 0·0.5·1에서 추가 파이프라인 0개는 기록 장치 수치다. 페이지 교체와 게시 순서, 예산·중단·장치 교체, 해제 도중 예외와 재진입도 시험했다. |
| T15·T16 | [상태와 광학](../../../packages/rendering/tests/procedural-runtime-state.test.ts) 통과. 반복 행의 확산, 128회 수지와 재개, 이종 면적·반응·파손, 코트·박막·직물·흡수와 에너지 한도를 검사했다. 복합 광학의 GPU 판독은 독립 패스 기준이다. 기존 지연 조명의 모든 재질에 자동 적용하지 않는다. |
| T17 | [10개 계열](../../../examples/rendering/materials/tool.test.ts) 통과. 16×16에서 공통 색 함수 편집, 낡은 판의 거절, 색 외 채널 보존, 표시와 굽기, 비교, JSON 재실행, CPU 비용을 확인했다. 미측정 GPU 시간과 EMSS는 `null`로 유지한다. |


## 재현과 회귀

macOS arm64, Node 22.16.0에서 실행했다. 편집기 패키지가 명시한 Node 24 이상과 차이가 있다. 브라우저 편집 시험은 프로덕션 번들과 Chromium 159.0.8154.113에서 소프트웨어 렌더링을 요청했다. 렌더링 패키지의 GPU 시험은 별도 Chrome 기본 장치에서 실행한다. 캡처와 GPU 시험은 한 번에 하나씩만 연다.

```sh
npm run build
npm --prefix packages/rendering run check
npm --prefix packages/editor run check
npm --prefix packages/cli run check
node_modules/.bin/tsc --noEmit -p examples/rendering
npm --prefix packages/editor run build
npm --prefix packages/cli run build
node --import tsx --test --test-concurrency=2 packages/rendering/tests/procedural-*.test.ts packages/cli/tests/material.test.ts packages/editor/tests/material.test.ts examples/rendering/materials/{study,tool}.test.ts
EVERLIGHT_TEST_INDEX="$PWD/dist/core/api.json" node --import tsx --test --test-concurrency=1 packages/capability/tests/catalog.test.ts packages/cli/tests/example.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/procedural-material.test.ts packages/rendering/tests/gpu/procedural-runtime.test.ts
PRODUCTION=1 SOFTWARE_GPU=1 node --import tsx packages/editor/tests/material.mjs
PRODUCTION=1 MATERIAL_GL=1 SOFTWARE_GPU=1 node --import tsx packages/editor/tests/material.mjs
(cd packages/editor && node --import tsx --test --test-concurrency=2 tests/*.test.ts)
EVERLIGHT_TEST_INDEX="$PWD/dist/core/api.json" node --import tsx --test --test-concurrency=2 packages/cli/tests/{argument-alternatives,argument-choices,binary-files,command-data,command-schema,composition-permissions,declarations,example-loader,material,registry-batch,registry,service,writer}.test.ts
npm --prefix packages/rendering test
node --import tsx scripts/check-public-api.mjs
```

- **제품 시험**에서 위 집중 시험 94개와 예제 색인·검색 시험 9개가 통과했다. `find example`로 `bakeMaterial`을 찾으면 `rendering/materials/finish`에 연결된다. 각 시험 묶음이 일부 중복되므로 합산하지 않는다.
- **편집기 전체 단위 시험** 137개가 통과했다. CLI에서 파일·권한·명령·등록부·편집·선언·색인 판독 관련 시험 48개 중 47개가 통과했다. 이전 형식의 CLI가 필요한 호환성 시험 1개는 건너뛰었다.
- **빌드**는 루트와 CLI·편집기, **타입 검사**는 렌더링·CLI·편집기·렌더링 예제에서 통과했다. API 색인은 모듈 123개와 함수 2,810개다. `@everlight/compose#aggregation`은 내보내기를 찾지 못했다는 기존 경고가 남았다.
- **렌더링 전체**는 688개 중 687개가 통과했다. [기존 애니메이션 GLB 검사](../../../packages/rendering/tests/animated-gltf.test.ts)에서 정적 판독 결과의 세 번째 값이 기대 3, 실제 5다. 분리한 `a8c5c8fb`에서도 같은 실패를 재현했다. 공개 API 분류 검사도 87건을 보고했다. 새 공개 심벌을 분류한 뒤 기준 판과 결과 87줄이 같았다. 두 검사는 전체 통과로 세지 않는다.
- **설계 검산**은 [01의 기존 회귀와 분석](analysis.ko.md#checks) 270개, [02 계약](development.ko.md#evidence) 9개다. [02 검산](verification/contract.test.mts)에서 읽는 MapSynth CSV는 이전에 고정한 값이다. 이번 제품 실행은 Rust를 호출하지 않는다.

## 남은 확인과 재개 지점

03 통합본의 코드, [설계 입력 W](verification/wall.source.json), [콘크리트 계수·측정](verification/03-comparison.json)과 [원본 해시](verification/inputs.sha256)를 출발점으로 삼는다. GPU를 단독으로 쓸 수 있을 때 최종 메뉴를 포함한 3D 시험을 한 번 더 실행한다. 전체 크기별 GPU 직접·굽기·혼합 대조는 별도로 확인한다. 8K 저장 공간은 전량을 할당하기 전에 장치 형식과 예산을 확인한다. 가상 페이지와 CPU 표본을 전체 상주 GPU 결과로 치환하지 않는다.

`materialConditions`가 구성하는 대표 1,800행과 전수 21,600행은 촬영 계획이다. 미사용 분할의 시드 목록만 시험했고 미사용 스캔·사람 평가는 수행하지 않았다. 04의 성능 기준, 품질선과 편집 지연은 아직 측정하지 않았다. **04 변경안 0/3, 자동 후보 0/240**이다. 실패한 시도까지 합산하는 [04 중단 기준](development.ko.md#measure)과 [05 독립 평가](prompt.ko.md)를 그대로 적용한다.
