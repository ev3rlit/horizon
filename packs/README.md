# Everlight 에셋 팩

[라이브러리](../libraries/README.md)의 선언을 선택해 용도별로 묶는다. 아래 이름은 저장소의 TypeScript 경로 매핑으로 제공한다. 패키지는 모두 비공개다.

| 진입점 | 구성 |
| --- | --- |
| [@everlight/pack-poly-haven](materials/poly-haven/index.ts) | 제작용 목록 878개와 변형 선택. 추가 광학 재질 25개는 제외한다. |
| [@everlight/pack-poly-haven/reconstructions](materials/poly-haven/reconstructions.ts) | 원본 없이 재생하는 모래·진흙·판재·벽돌·콘크리트·암석 번들. 판재는 세로선을 제거한 최종본, 벽돌은 6종 검증 당시의 선택이다. |
| [@everlight/pack-iceland-volcanic](environments/iceland-volcanic/index.ts) | Icelandic Lava Rock 최종 재질 한 종. 2 × 2 m 표면을 재생한다. |

```sh
node --import tsx --input-type=module -e "
  import * as poly from '@everlight/pack-poly-haven'
  import { planks } from '@everlight/pack-poly-haven/reconstructions'
  import { lava } from '@everlight/pack-iceland-volcanic'
  console.log(poly.entries.length, poly.open('sand_01').finish, planks.bundle.digest, lava.bundle.digest)
"
node --import tsx --test tests/material-packs.test.mjs
```

[폴더 구조와 의존 방향](../rules/folder-structure/README.md) · [재질 편집과 설치](../libraries/materials/README.md)
