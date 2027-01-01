---
id: guides/procedural-material
kind: guide
parent: guides
title: 절차적 텍스처와 PBR 머티리얼 IR 작성
summary: 재질 함수를 찾고 편집 가능한 그래프를 합성해 원본 이미지 없이 다시 실행할 번들을 만든다.
keywords: [procedural material, procedural texture, material graph, texture IR, 텍스처 IR, 텍스쳐 IR, 절차적 텍스처, 머티리얼 IR, PBR, 재질 생성, Megascans, Poly Haven, createMaterialGraph, packMaterialGraph]
related: [patterns/material-composition, guides/spatial-analysis, guides/composable-learning, patterns/material-gpu-compute, verification/material-reconstruction]
guideRefs: [rendering/material#graph]
tests: [tests/everlight-skill-material.test.mjs, packages/rendering/tests/material-graph.test.ts]
---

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
