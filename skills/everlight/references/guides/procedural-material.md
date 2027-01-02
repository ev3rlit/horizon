---
id: guides/procedural-material
kind: guide
parent: guides
title: 절차적 텍스처와 PBR 머티리얼 IR 작성
summary: 재질 함수를 찾고 편집 가능한 그래프를 합성해 원본 이미지 없이 다시 실행할 번들을 만든다.
keywords: [procedural material, procedural texture, material graph, texture IR, 텍스처 IR, 텍스쳐 IR, 절차적 텍스처, 머티리얼 IR, PBR, texture synthesis, texture.definitions, 텍스처 제작, 텍스쳐 만들기, 재질 생성, Megascans, Poly Haven, createMaterialGraph, packMaterialGraph]
related: [patterns/material-composition, guides/spatial-analysis, guides/composable-learning, patterns/material-gpu-compute, verification/material-reconstruction]
guideRefs: [rendering/material#graph]
tests: [tests/texture-foundation.test.mjs, tests/everlight-skill-material.test.mjs, packages/rendering/tests/material-graph.test.ts]
---

## 기준에서 생성식까지

1. 실제 면적과 해상도, 채널별 전달 함수, 법선 축과 변위 범위를 기록한다. 물리 크기를 모르면 반복 횟수와 상대 폭으로 관측하고 추정치를 구분한다. 원본 파일과 원본에서 얻은 마스크는 평가 쪽에만 둔다.
2. 큰 형태를 정한다. 반복 문양은 격자·회전·이음새, 자연물은 개체 크기·군집·빈 영역부터 본다. 한 장에 섞인 재료를 나열하고 색만으로 구분하기 어려우면 높이와 사광을 함께 본다. 원본이 없다면 꼭 지킬 형태와 허용 범위를 직접 정한다.
3. [함수 표](../patterns/material-composition.md)에서 좌표와 마스크를 먼저 골라 흑백으로 확인한다. 그 위에 국소 좌표를 따르는 결, 경계와 미세 돌출을 더한다. 한 개체의 색·높이·거칠기·가림은 같은 개체 ID와 마스크를 읽게 한다.
4. 처음 작동한 IR을 보관한다. 같은 시드·물리 영역에서 한 가설만 바꿔 [특징별 차이](spatial-analysis.md)를 본다. 작은 패치에서 놓친 긴 선이나 반복 경계는 전체 타일에서 다시 확인한다. 시각 판정이 필요하면 기본색, 사광, 2 × 2 반복을 같은 노출로 보여 준다.
5. 사용자가 살릴 부분을 지정하면 해당 생성식의 입력과 출력을 고정한다. 변경 전후를 검산한 뒤 [원본 없는 번들](../verification/material-reconstruction.md)과 함수 사용법을 남긴다. 사용자가 결과에 만족하면 추가 탐색을 끝낸다.

## 재사용할 재질의 위치

저장소에서는 [재질 라이브러리](../../../../libraries/materials/README.md)의 `@everlight/materials`에서 키를 찾고 `openCatalogEntry`로 독립적인 편집본을 연다. [목적별 팩](../../../../packs/README.md)에서 Poly Haven 재합성 6종과 Icelandic Lava Rock의 원본 없는 번들을 선택할 수 있다. [폴더 구조 규칙](../../../../rules/folder-structure/README.md)에 따라 재사용할 IR은 라이브러리에 한 번만 두고, 팩에서 참조한다. 장면별 연출은 예제에, 후보와 평가 기록은 실험 문서에 남긴다.

## 바로 실행할 합성 시편

[texture.mjs](../../scripts/texture.mjs)는 군락 마스크 안에만 직조 디테일을 넣는다. 두 표면에서 거칠기의 반응 방향만 바꾸고 같은 색과 형상을 유지한다. 시편은 공개 함수와 재합성 경로를 검산하며 특정 완성 재질을 요구하지 않는다. Node 24에서 실행한다.

```sh
node --import tsx skills/everlight/scripts/texture.mjs compare
dir=$(mktemp -d)
node --import tsx skills/everlight/scripts/texture.mjs bundle > "$dir/surface.json"
pin=$(node -p 'require(process.argv[1]).bundle.digest' "$dir/surface.json")
node --import tsx skills/everlight/scripts/texture.mjs inspect "$dir/surface.json" "$pin"
```

`sample(seed, gain)`은 파일을 읽지 않고 번들을 만든다. 비교 출력에서 `heightRoughness`의 부호가 뒤집히고 높이·휘도 세 대역의 거리가 모두 0이어야 한다. 직접 만든 두 절차적 번들은 `compare 기준파일 기준판 후보파일 후보판` 순서로 전달한다. 실제 원본 맵은 [채널을 등록](spatial-analysis.md)하고 `compare(referenceObservation, candidateObservation)`에 전달한다. 이때 색 인코딩과 기준면을 공통 규약으로 정규화한다.

## 처음 만드는 경우

저장소 루트에서 [생성과 재생 가이드](../../../../docs/guides/rendering/material.ko.md#graph)와 [작은 시편](../../scripts/material.mjs)의 `sample`을 확인한다. 시편의 단일 신호는 높이와 거칠기의 연결을 확인하는 용도다. 실물의 형상은 관측한 뒤에 결정한다.

```sh
node --import tsx packages/cli/src/main.ts describe guide 'rendering/material#graph'
node --import tsx skills/everlight/scripts/material.mjs compare
```

- 표면 하나의 수식만 확인하려면 `@everlight/rendering/material`의 `field`, `color`, `surface.of`로 만들고 `bakeMaterial(surface, { width, height, extentM })`로 표본을 얻는다. `extentM`은 타일의 실제 가로·세로 길이다. 해상도를 바꿀 때 같은 영역을 유지한다.
- 편집·저장·재합성이 필요하면 `createMaterialGraph({ functions: materialPrimitives, palette: materialPalette, finish })`에서 시작한다. `graph.catalog()`로 설치된 함수와 버전, 입력 단위, 기본값, 출력 포트를 찾는다. `graph.catalog('surface@1')`처럼 좁힐 수 있다. 함수가 보이지 않으면 호스트 등록과 버전을 확인한다.
- `graph.apply([...])`에 `add`로 호출을 넣고 `connect`로 출력을 연결한다. `output`으로 최종 표면을 고른다. `as`는 호출 이름이고 `use`는 버전이 붙은 함수 이름이다. 색은 선형 RGB, `relief`는 비율, `depthM`은 m 단위 깊이다. [함수 추출과 국소 편집](../patterns/material-composition.md)에서 공유할 부분을 고른다.
- `ok`는 명령 수락을 뜻한다. `read().valid`가 참이고 `lastGoodDigest === digest`일 때 현재 `plan.surface`를 사용한다. 실패하면 `error` 또는 `issues`를 읽는다. 마지막 정상 계획이 남아 있을 수 있다.

## 설치된 함수에서 고르기

아래는 현재 호스트가 제공하는 함수 이름과 표면 포트를 확인하는 예다. 목표 구조가 규칙적이면 간격·반복·윤곽을 표현하는 연산도 살펴본다. 불규칙한 신호 하나로 시작할 필요는 없다.

```sh
node --import tsx --input-type=module <<'JS'
import * as m from '@everlight/rendering/material'
const graph = m.createMaterialGraph({
  functions: m.materialPrimitives, palette: m.materialPalette, finish: 'probe'
})
console.log(graph.catalog().map(entry => entry.use))
const entry = graph.catalog('surface@1').find(row => row.use === 'surface@1')
console.table(entry.inputs.map(({ id, kind, unit, connectable }) => ({ id, kind, unit, connectable })))
JS
```

## 저장과 전달

`graph.save()`는 편집 파일이다. `packMaterialGraph(graph.save(), host)`는 사용한 정의와 호스트 함수의 버전을 묶는다. 기본 시편의 호스트는 `room@1`과 `finish@1`에 버전 문자열 `'1'`을 선언한다. 맞춤 함수가 있으면 수신 측에 같은 구현과 버전이 있어야 한다.

```sh
node --import tsx skills/everlight/scripts/material.mjs bundle
```

출력에서 `bundle`만 엔진의 `material.bundle`이다. 바깥의 `render`는 이 시편이 기록한 재생 조건이다. 번들 판, 격자, 샘플 수, 시드와 동적 입력을 함께 보관한다. [독립 재생](../verification/material-reconstruction.md)에서 검증한다.

기준 재질이 있으면 [Spatial Analysis](spatial-analysis.md)로 먼저 비교할 근거를 고른다. 반복 수정은 [Composable Learning](composable-learning.md), 생성 비용 문제는 [GPU Compute](../patterns/material-gpu-compute.md)로 이어 간다.
