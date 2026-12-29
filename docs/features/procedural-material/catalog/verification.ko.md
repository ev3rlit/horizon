# 01 검산 기록과 재현 방법

[전체 분석](analysis.ko.md) · [원본 자료의 의미](reference.ko.md) · [실행 결과](results.json) · [실험 코드](probe.mjs)

**이번에 실행한 범위는 목록 검산, 공개 API를 통한 CPU 시험, 해당 영역의 기존 테스트다.** 878개의 실제 절차적 재질을 만들거나 원본 이미지와 비교하지 않았다. WebGPU·WebGL 2 실제 렌더링, 브라우저 조작, 프레임 시간, 미사용 자료 평가와 사람의 외관 판정은 이번 분석에서 실행하지 않았다.

작업 기준은 `.worktrees/procedural-material-03`의 `a8c5c8fb`와 그 위에 있던 미커밋 구현이다. 이 커밋 하나만 체크아웃하면 재현되지 않는다. 원본 목록은 2026-12-27 기준이며 검산은 한국 시간 27~28일에 수행했다. Node.js `v24.18.0`과 워크트리의 설치된 의존성을 사용한다. 저장한 JSON에는 Node 버전도 포함된다.

## 1. 오프라인 재현

워크트리 루트에서 실행한다. [목록 검사](audit.mjs)는 ID 878개, ID 집합과 표 전체의 SHA-256, 분류·건수·세부 관찰점의 대응을 검증한다. [채널 검사](channels.mjs)는 전체 구성표의 SHA-256과 ID 대응을 확인한다. 두 표 모두 헤더를 포함해 879줄이다. 아래 `cmp`는 같은 환경에서 다시 만든 결과를 바이트 단위로 대조한다.

```sh
set -eu
p=docs/features/procedural-material/catalog
tmp=$(mktemp -d)
node "$p/audit.mjs"
node "$p/channels.mjs"
node --import tsx "$p/probe.mjs" > "$tmp/results.json"
cmp "$p/results.json" "$tmp/results.json"
node "$p/channels.mjs" --review > "$tmp/review-878.tsv"
cmp "$p/review-878.tsv" "$tmp/review-878.tsv"
node_modules/.bin/prettier --check "$p"/*.mjs
```

재실행 결과가 저장된 [JSON](results.json)과 [878개 검토표](review-878.tsv)에 각각 일치했다. 검산에서 기대하는 거절도 결과에 남아 있으므로 명령 성공을 자료 878개가 모두 유효하다는 표시로 쓰지 않는다.

### 공식 자료와 다시 비교할 때만

[Poly Haven API](https://polyhaven.com/our-api)를 이용하는 별도 조사다. 다음 명령은 기존 증거를 덮어쓰지 않는다. 목록에 추가·삭제·변경이 있으면 먼저 그 차이를 확인한다. 원래 범위 보존과 새 판을 반영하는 결정은 구분한다.

```sh
set -eu
p=docs/features/procedural-material/catalog
tmp=$(mktemp -d)
curl -fsS --max-time 45 -A 'Everlight/1.0 (material catalog coverage audit)' \
  'https://api.polyhaven.com/assets?type=textures' > "$tmp/assets.json"
node "$p/audit.mjs" "$tmp/assets.json"
node "$p/read-files.mjs" --online > "$tmp/files.jsonl"
node "$p/channels.mjs" "$tmp/files.jsonl" > "$tmp/channels.json"
cmp "$p/channels.json" "$tmp/channels.json"
```

[파일 목록 조회기](read-files.mjs)는 먼저 판을 확인한다. 파일 목록 878건을 한 번에 하나씩, 각 신규 조회 전 220 ms 간격을 두고 읽는다. 중단 시 `--online` 뒤에 기존 JSONL 경로를 추가하고 출력은 새 파일에 쓴다. 판이 같은 수집 행을 재사용한다. 이 분석에서 받은 878행으로 [채널표](channels.json)를 재구성하여 일치를 확인했다. 원본 이미지·모델 URL에 대한 요청은 하지 않는다.

## 2. 실행 경로와 실제 관찰

먼저 공식 CLI에서 가이드·공개 함수·예제 순으로 찾았다. `머티리얼` 가이드 결과는 0개였다. 공개 API에서 `createMaterialGraph`, `compileMaterialCoats`, `bakeMaterial`을 확인했고 `bakeMaterial`에서 `rendering/materials/finish` 예제로 이어졌다. 예제의 함수 목록과 실제 선언은 [예제 등록부](../../../../examples/rendering/materials/recipes.ts), [도구](../../../../examples/rendering/materials/tool.ts)와 대조했다.

```sh
node --import tsx packages/cli/src/main.ts find guide '머티리얼' --limit 3
node --import tsx packages/cli/src/main.ts describe api \
  '@everlight/rendering/material#createMaterialGraph,@everlight/rendering/material#compileMaterialCoats,@everlight/rendering/material#bakeMaterial'
node --import tsx packages/cli/src/main.ts find example --api '@everlight/rendering/material#bakeMaterial' --read-only
node --import tsx packages/cli/src/main.ts describe example rendering/materials/finish@default --json --read-only
node --import tsx examples/rendering/materials/cli.ts get material --json
```

| 시험 | 관측 | 해석할 수 있는 범위 |
| --- | --- | --- |
| 등록부와 본문 | 엔진 등록 93개, 예제 포함 110개 중 `definition` 1개가 `rust@1` | 등록 수와 사용자가 펼칠 수 있는 정의 수는 다르다. |
| [47개 중분류](families.ko.md) | 시작 함수 12개, 출력 선택 21가지, 후속 효과 34개, 공통 호출 4개로 공개 함수 50개가 사용됐다. 계획의 서로 다른 `op`는 45개다. | 47개 합성의 실험 수치다. 50개가 최소라는 하한이나 최종 878개에 충분하다는 증명은 없다. |
| 재편집과 되돌리기 | 47가지 직렬화가 서로 달랐다. 저장 후 다시 열면 표본 전체가 같고 `gain` 0.9→0.4에서 바뀌며 취소하면 선언 지문과 표본이 복원된다. | 각 합성의 마지막 색 조절 인자 하나를 편집했다. 실제 마감의 외관은 별도 평가 대상이다. |
| 실물 크기별 표본 | 878회 중 877회에서 4개 평면의 각 48개 수치가 유한했고 첫 표본에서 높이를 복원했다. `byzantine_stone_wall`은 `render.parameter`로 거절됐다. | 같은 중분류의 그래프에 ID별 실물 폭·높이만 바꿨다. 원본별로 맞춘 그래프나 ID별 랜덤 시드는 쓰지 않았다. |
| 좁은 영역의 함정 | 47개 중 42개에서 작은 영역의 빨강 성분이 달랐다. 나머지 F04·07·08·22·29를 전체 32² 격자로 바꾸면 각각 69·4·4·528·31개 값이 나왔다. | 작은 영역의 상수 출력만으로 무늬가 없다고 할 수 없다. 다른 그래프의 같은 통계도 같은 외형을 보장하지 않는다. |
| 타입과 포트 | 길이인 `tilePattern.edge`를 비율인 `pigment.mask`로 쓰면 `render.material.port`다. 8개 효과에서 최종 출력을 생략하면 실패하고 `value` 지정 시 계산됐다. | `mask`와 `value`가 함께 있는 호출, 길이 변환에 대한 검사다. `clean`은 효과 없이 대조한다. |
| 추출·교체·펼치기 | `cells.random → remap`을 `coverageTest@1`로 추출한 뒤 다른 기재로 교체했다. 피복과 높이·기울기 평면이 같고 첫 표본의 금속도는 달라졌다. 원본 보존과 펼친 후 일치를 확인했다. | 기재와 피복의 독립적인 재사용을 보였다. |
| 동적 입력 | `rust@1 → wet@1`에서 강우량 0과 1은 다른 결과였다. 인라인한 14개 호출은 원래 건조·우천 표본에 각각 일치했다. | 동적 입력을 고정하지 않고 외부 합성에서 다시 쓸 수 있다. |
| 연구용 참조 | 목록 판 지문을 파일의 SHA-256으로 쓰거나 동일한 원본을 다른 이름으로 미사용 그룹에 다시 넣으면 거절됐다. 7개 점수 중 1개가 없으면 `incomplete`였다. | 참조와 근거 누락을 최종 판정에 유지한다. |

공통 시험은 필드의 지정 포트를 `remap`으로 [0.05, 0.95]에 매핑하고 안료와 요철에 함께 넣는다. `surface`의 깊이는 0.002 m, 거칠기는 0.62다. 이어서 각 행의 효과 한두 개와 `tint`를 적용한다. 기본 대조는 0.32 m 정사각형의 128² 가상 격자에서 (42, 53)부터 4×3칸이다. 이 고정값과 시작 필드는 실험 도구에만 있다. 실제 제작에서는 독립적인 안료와 기복이 필요한 물질도 있다.

<a id="library"></a>
### 전체 검색과 편집 파일

[그래프 저장](../../../../packages/rendering/src/features/material/graph.ts)과 [사용자 정의 스키마](../../../../packages/rendering/src/features/material/graph-catalog.ts)를 같은 입력에서 대조했다. 이름은 원본 ID 앞에 `study.`를 붙이고 내용은 동일한 `surface@1` 한 번으로 통제했다. 마지막 정의 하나만 호출하는 그래프에서 저장, 다시 열기, 8² 표본 일치를 확인했다. 입출력 차이만 보기 위한 실험이다.

| 입력 | 결과 |
| --- | --- |
| 선택한 정의만 유지 | UTF-8 JSON 665바이트 |
| 같은 선택에 전체 878개 정의 동봉 | 236,479바이트, 표본 동일 |
| 정의 수 1,025개 | `too_big`으로 거절, 배열 한도 1,024개 |
| 출력 경로에 15개 사용자 정의를 연쇄한 뒤 `surface@1` 호출 | 저장, 재개, 동일 표본 확인 |
| 출력 경로에 16개 사용자 정의를 연쇄한 뒤 같은 호출 | [서명 탐색](../../../../packages/rendering/src/features/material/variants.ts) 중 `render.material.variant` |
| 사용자 본문의 `surface@1`에서 `as`만 지정 | `schema.invalid` 발생. 캔버스에서 기본으로 채우는 값을 본문에도 명시하면 통과 |

이 측정은 단순한 본문에 대한 저장 크기다. 실제 재질당 바이트 수, 에디터 시작 지연, 사용자 정의 총량의 목표를 추산하지 않았다. 사용자 정의의 개수, 한 본문의 호출 수, 출력 의존성 깊이는 서로 다른 제한이다.

## 3. 광학과 장치 한계

[광학 계산](../../../../packages/rendering/src/features/material/runtime-optics.ts)의 단일 입력에서 입사 코사인 0.6, 방위 0.4, 파장 550 nm, 바탕 반사율 0.4를 썼다. 아래 값은 진단용 계산이며 [추가 6개 재료군](extensions.ko.md)의 실측 물성값과 완성 화면에 대해서는 별도 근거가 필요하다.

- `thin`의 굴절률을 1.5, 흡수계수를 40/m로 두었다. 두께 3 mm에서 투과율 0.777933, 10 mm에서 0.487833이었다. 3 mm에서 430 nm로만 바꾸면 같은 값이었다. 굴절률을 1.333, 1.5, 2.4로 바꾸면 반사량은 각각 0.030405, 0.049830, 0.178054였다.
- 같은 입력에서 코트→산란과 산란→코트의 반사량은 0.090426, 0.057250이었다. 이방성은 방위 0.4와 1.7에서 결과가 달랐다. `scatteringWeights`는 주어진 세 거리의 가중합이 1이 되도록 정규화했다.
- `opticalSurface`의 빈 목록은 원래 표면을 돌려줬다. 단독 코트와 단독 산란은 통과했고, 시험한 흡수성 얇은 층, 코트와 산란의 조합, 방향 [1,1]의 이방성은 각각 `render.material.unsupported`였다. `glassParameters`는 별도로 같은 두께와 굴절률, 세 채널 흡수계수를 받았다.

**에셋 전부를 최대 크기로 올리지 않는다.** [CPU 굽기](../../../../packages/rendering/src/features/material/bake.ts)는 가로 16,384인 작은 부분 요청도 `render.parameter`로 거절했다. 4,096² 전체를 256 MiB 예산으로 요청하면 `render.material.budget`이었다. [페이지 배치](../../../../packages/rendering/src/features/material/runtime-pages.ts)에서 `coarsest=6`은 8,192 폭과 내부 128·테두리 4, 페이지 1,183,744바이트, 작업 공간 1,310,720바이트였다. 7은 거절됐다.

| 표현 | 픽셀당 | 4,096² | 8,192² | 가정상 8,192² × 878 |
| --- | ---: | ---: | ---: | ---: |
| CPU 평면 4개, 각각 RGBA32F | 64 B | 1 GiB | 4 GiB | 약 3.43 TiB |
| [장치 계획의 굽기 추산](../../../../packages/rendering/src/features/material/planning.ts), RGBA16F 4개 | 32 B | 512 MiB | 2 GiB | 약 1.71 TiB |

곱셈으로 계산한 하한 예시다. 밉·임시 버퍼·정렬·전송을 제외했고 실제로 그만큼 할당하지 않았다. 시야와 실물 표본 폭에 맞춰 영역을 고르고, 정적인 원본과 움직이는 상태를 구분해야 한다. 이웃이 필요한 연산은 페이지 경계와 전체 결과의 일치부터 검사한다.

## 4. 향후 품질 시험의 규모

[기존 품질 문서](../quality.ko.md)의 전 조합 10,800개는 재질·후보·API **하나당**이다. [실제 조건 열거기](../../../../packages/rendering/src/features/material/research-benchmark.ts)의 미사용 자료 목록을 실행해 중복이 없음을 확인했다. 두 API 포함 시 5해상도 × 3조명 × 4형상 × 4거리 × 3각도 × 5시드 × 3경로 × 2 API로 **후보 하나당 21,600개**다. 대표표는 거리와 각도를 나머지 축에서 선택해 1,800개다.

한 판에 후보 하나씩 878개라면 대표 1,580,400칸, 전체 18,964,800칸이다. 추가군·참조·반복·대조군·후보 탐색은 별도다. 이 수는 조건의 수다. 이번에 실행한 렌더 횟수는 0이다. 조건 ID에는 원본과 후보 판이 없으므로 `gradeMaterialMatrix`에 모든 ID를 평탄하게 넣으면 충돌한다. 원본·후보·판별로 먼저 나눈 다음 같은 조건표로 평가한다.

## 5. 기존 회귀 시험

아래 범위에서 **211개 통과, 실패·취소·건너뜀 각 0개**를 확인했다. 기존 재질과 제작 도구 동작에 대한 범위다. 이 시험 수와 이번 분석의 47개 그룹 및 878개 원본 수를 합산하지 않는다.

```sh
node --import tsx --test --test-concurrency=3 \
  packages/rendering/tests/material*.test.ts \
  packages/rendering/tests/procedural*.test.ts \
  packages/editor/tests/material*.test.ts \
  packages/cli/tests/material*.test.ts \
  examples/rendering/materials/*.test.ts \
  examples/rendering/materials/courtyard/*.test.ts \
  packages/editor/tests/procedural-domain-model.test.ts
```
