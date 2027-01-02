# 절차적 재질 라이브러리

`@everlight/materials`에서 [Poly Haven 878개와 추가 재질 25개](catalog/entries.ts)를 같은 키로 검색한다. [카탈로그 데이터](catalog/data.ts)와 [무늬 합성](catalog/art.ts), [광학 시편](catalog/extra.ko.md)이 원본 이미지 없이 편집 가능한 그래프를 만든다. 카탈로그 수는 품질 평가를 통과한 수와 구분한다.

저장소 루트에서 실행한다.

```sh
node --import tsx --input-type=module -e "
  import { catalogHost, openCatalogEntry } from '@everlight/materials'
  import { packMaterialGraph } from '@everlight/rendering/material'
  const file = openCatalogEntry('rock_01')
  console.log(file.finish, packMaterialGraph(file, catalogHost).digest)
"
```

| 용도 | 위치 |
| --- | --- |
| 제작과 조회 | [키·변형 조회와 그래프 합성](catalog/index.ts), [편집용 함수](recipes.ts), [표면 예시](all.ts) |
| 설치와 재생 | [설치본 만들기](catalog/publish.mts), [선택한 파일만 읽기](catalog/installed.ts), [오프라인 검산](catalog/replay.mts) |
| Poly Haven 재합성 | [선택한 6종](reconstructions/base/), [판재 최종본과 벽돌 편집 3안](reconstructions/edits/), [측정 결과](../../docs/features/spatial-analysis/conditional.ko.md) |
| Icelandic Lava Rock | [초기 그래프](icelandic-lava/v1.graph.json), [최종 번들](icelandic-lava/material.json), [실험 기록](../../docs/features/composable-learning/texture-analysis/lava-rock/result.ko.md) |

배포 시 선택한 그래프를 `packMaterialGraph`로 묶는다. 전체 카탈로그를 설치하려면 [생성 및 검산 절차](../../docs/features/procedural-material/catalog/progress.ko.md#reproduce)를 따른다. 설치본의 독립 진입점은 `@everlight/materials/installed`다. [카탈로그 생성기](../../docs/features/procedural-material/catalog/make-catalog.mjs)가 만드는 데이터는 저장소 루트에서 다음과 같이 대조한다.

```sh
node docs/features/procedural-material/catalog/make-catalog.mjs | cmp - libraries/materials/catalog/data.ts
```
