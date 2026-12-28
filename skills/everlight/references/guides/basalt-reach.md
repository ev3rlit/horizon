---
id: guides/basalt-reach
kind: guide
parent: guides
title: BASALT REACH에서 패스 연결 추적하기
summary: 월드 배치부터 셰이더의 입력과 출력, 에디터에서 원복할 값까지 따라간다.
keywords: [D22, basalt reach, basalt-reach, volcanic island, silvergrass, shader pass bindings, shader inputs, render graph dependencies, texture bindings, 화산섬, 현무암, 억새, 셰이더 연결]
related: [guides/vast-wilderness, patterns/ecological-distribution, patterns/stable-instance-slots, guides/photorealistic-vegetation, guides/coast, verification/camera-path]
guideRefs: [rendering/basalt#composition, rendering/basalt#slots, rendering/basalt#coverage, rendering/basalt#shore, rendering/basalt#measurement]
exampleRefs: [basalt-reach]
tests: [examples/rendering/basalt/island.test.ts, examples/rendering/basalt/shore.test.ts, examples/rendering/basalt/residency.test.ts, examples/rendering/basalt/verify.mjs]
---

원하는 변화 하나를 고르고 저장소 루트에서 `node --import tsx packages/cli/src/main.ts find guide 'shader pass bindings' --limit 3`처럼 영어로 찾는다. [CLI 가이드](../../../../docs/guides/rendering/basalt.ko.md)의 절을 이미 알면 `describe guide 'rendering/basalt#composition' --json`으로 바로 연다.

| 관찰한 문제 | 영어 검색어 | 좁혀 볼 조건 |
| --- | --- | --- |
| 재질을 연결했는데 특정 패스에서만 보이지 않는다 | `shader pass bindings` | 아래에서 생산자부터 최종 소비자까지 추적한다. |
| 시선을 조금 돌려도 전송량이 치솟는다 | `stable instance slots` | [회전 전후 개체와 슬롯](../patterns/stable-instance-slots.md)을 비교한다. |
| 역광에서 억새 끝에 톱니가 보인다 | `plume coverage` | [이삭과 군락의 피복](photorealistic-vegetation.md)을 구분한다. |
| 해안선이 흰 띠로 보인다 | `shoreline reflection` | [암초와 수면](coast.md)이 같은 지형을 읽는지 본다. |
| 정지 화면과 주행 체감이 다르다 | `moving camera profiling` | [고정·이동 계측](../verification/camera-path.md)을 나눈다. |

### 패스를 바꿀 때 맞출 것

1. [군락 배치](../patterns/ecological-distribution.md)에서 뿌리를 정하고 [선별](../../../../examples/rendering/basalt/geometry.ts)에서 그릴 범위를 고른다. 카메라를 돌려도 뿌리는 유지한다. `cameraAt`이 전달한 `eye.w`는 시각, `look.zw`는 바람과 높이 배율이다.
2. [장면 선언](../../../../examples/rendering/basalt/scene.ts)에서 자원 이름, 형식, 수명과 갱신 시점을 맞춘다. `mapIsland`가 `silkMesh`를 쓰고 이미지가 있으면 `silkMap`의 밉도 올린다. `visibleCells`는 `silkRoots`의 변경 구간을 쓴다. `silk`는 `silkMap`을 읽고 `root`와 `variation`을 각각 `vec4f` 위치 0과 1에 받는다. `.active`와 인스턴스 수는 같은 선별 결과를 쓴다.
3. [공유 셰이더](../../../../examples/rendering/basalt/outcrop.ts)에 법선 맵을 더했다면 `basalt`를 부르는 `stones`, `slope`, `offshore` 모두의 `grainMap` 읽기를 확인한다. 같은 깊이와 색을 잇는 패스는 `stages` 순서와 `radiance`의 후속 쓰기 모드 `modify`를 대조한다. [마지막 필터](../../../../examples/rendering/basalt/light.ts)의 `develop`이 어느 채널을 읽는지도 확인한다.

`createRenderer`와 `farSpace.changedWords`는 공개 API다. `basalt`, `selection`, `shoreline`, `film`은 장면에서 정한 조합이다. 새 프로젝트에서는 `find example --api '@everlight/rendering/host#createRenderer'`로 호출 위치를 확인하고 지형, 선별 조건, 재질을 각각 교체한다. [기록 검사](../../../../examples/rendering/basalt/checks.ts)는 이미지 없이 제출한다. 밉과 픽셀, 양쪽 GPU 백엔드의 화질은 별도로 확인한다.
