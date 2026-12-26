# 자동차를 근접 촬영하면 무엇이 부족한가

[모델링 시스템 v3 기술 제안](proposal-v3.ko.md) · [이전 실험](gallery-02.ko.md) · [검사 코드](verification/v3/audit.mts) · [측정 원본](verification/v3/baseline.json)

**01 Ultra · 2026-12-27 · 분석 기준 `feat/modeling-03`의 `5754c234`.** 현재 자동차는 조향과 형상 공유를 설명하는 예제로 쓸 수 있다. 가까이서 움직이는 반사를 볼 수 있는 차량으로 쓰기에는 차체 곡면, 부품 접합부, 창 안쪽 구조와 소재 표현이 부족하다. 이 결과만으로 Everlight의 렌더링 상한을 판단할 수도 없다. 기존 화면은 엔진의 실시간 재질을 사용하지 않는다.

![갤러리 02에서 사용한 기존 랠리 자동차의 CPU 기준 화면](verification/v3/car.png)

*갤러리 02 원본의 640 × 640 CPU 미리보기. 그릴 위 보닛 폭을 따라 얇은 평면 띠가 있고, 펜더는 차체 옆에 얹은 원호 모양이며, 창 전체가 한 색으로 막혀 있다. 이번 분석에서 새로 제작한 차량은 없다.*

## 구분해야 할 세 가지 원인

| 화면에서 보이는 문제 | 실제 제작 경로 | 무엇을 먼저 바꿀 수 있는가 |
| --- | --- | --- |
| 차체 모서리와 옆면이 큰 평면으로 나뉜다 | [보닛·지붕·캐빈](../../../examples/procedural-modeling/gallery/car.ts#L129)은 상자와 모따기다. [펜더](../../../examples/procedural-modeling/gallery/car.ts#L198)는 휠 아치를 따라 놓은 관이다. | 차량의 주요 단면과 바퀴 주변의 면 흐름을 다시 그린다. 현재 도구로 치수와 위치를 먼저 고정할 수 있다. |
| 앞유리 안쪽으로 시트나 대시보드가 보이지 않는다 | [`cabin`과 `windscreen`](../../../examples/procedural-modeling/gallery/car.ts#L165)이 각각 유리색 입체다. [램프](../../../examples/procedural-modeling/gallery/car.ts#L224)도 색상을 준 회전체다. | 캐빈 내부를 비우고 필러·유리·고무 몰딩·실내를 분리한다. 렌즈 뒤에는 광원과 반사경을 둔다. 투과 경로는 별도로 시험한다. |
| 고무, 도장, 금속의 반사가 구별되지 않는다 | [기준 화면](../../../examples/procedural-modeling/gallery/studio.ts#L9)은 위치·삼각형·색을 모아 CPU에서 면 법선으로 조명한다. [정적 배포 예제](../../../examples/procedural-modeling/gallery/export.ts#L8)도 모든 부품에 같은 금속도·거칠기를 준다. | 기존 실시간 재질과 반사 환경으로 먼저 비교한다. CPU 기준 화면과 배포 파일을 실시간 렌더링의 증거로 쓰지 않는다. |

같은 차를 **무광 단색 → 반사 줄무늬 → 실제 소재 → 유리와 실내** 순서로 관찰하면 실루엣, 곡면 연결, 재질, 투과 문제를 분리할 수 있다. 한 장의 보정된 정지 화면은 조향 중 간섭이나 움직이는 하이라이트를 판정할 수 없다.

## 현행 원본에서 직접 센 값

기본형을 JSON으로 저장했다가 다시 열었다. [생성기](../../../examples/procedural-modeling/gallery/kit.ts)에서 상자 47개, 회전체 78개, 관 8개를 만들고 [프로젝트 구성기](../../../examples/procedural-modeling/gallery/project.ts#L19)에서 형상과 색이 같은 원형을 공유한다. 아래 정점 수는 표시 버퍼의 항목 수다. 조립 후 같은 좌표를 갖는 점도 중복을 제거하지 않았다.

| 집계 단위 | 메시 또는 배치 | 표시 정점 | 삼각형 | 세 코너 법선이 동일한 삼각형 | UV 면적이 0인 삼각형 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 고유 메시별 한 번 | 49 | 15,288 | 5,432 | 5,432 | 80 |
| 화면에 놓인 횟수 포함 | 133 | 40,368 | 14,020 | 14,020 | 160 |

- **법선.** [회전·관 연결부](../../../examples/procedural-modeling/engine-shapes.ts#L6)는 렌더링 메시에서 단면과 각도별 키를 만들어 [`ringSolid`](../../../packages/engine/src/modeling/assembly-rings.ts#L7)에 넘긴다. [`SolidFace`](../../../packages/engine/src/modeling/solid.ts#L8)는 UV와 역할, 부모를 갖지만 코너별 음영 법선을 저장하지 않는다. [표시 전개](../../../packages/engine/src/modeling/artifact.ts#L64)가 한 면의 기하 법선을 모든 코너에 복사한다. 평면에는 적절하다. 타이어 옆면처럼 둥글어야 할 곳에서도 원래의 보간 법선을 전달할 수 없는 것이 문제다. 삼각형 수를 늘려도 이 동작은 같다.
- **UV.** 160개는 앞뒤·좌우의 `Arch`와 `Lip` 여덟 배치에서 각 20개씩 나왔다. [`tubeMesh`](../../../packages/rendering/src/scene/shapes.ts#L275)는 끝 뚜껑에도 같은 경로 거리 `way`를 쓴다. 한 뚜껑의 모든 V가 같아 UV 삼각형이 선이 된다. [접선 계산](../../../packages/rendering/src/scene/meshes.ts#L16)이 유한한 대체값을 돌려줘도 이 좌표로는 면 전체를 펼칠 수 없다. 끝면만 평면 투영하는 작은 회귀 사례를 먼저 만들 수 있다. 이 측정은 정확히 면적이 0인 경우만 세며 뒤집힘·늘어짐·겹침은 미측정이다.
- **배포.** 기본형 GLB는 862,964바이트다. 재질 10개가 모두 `metallic=0.12`, `roughness=0.48`, `OPAQUE`이며 텍스처와 애니메이션은 없다. [재수입 대조](../../../examples/procedural-modeling/p3-glb.ts)에서 최대 성분 차이는 약 6.11 × 10⁻¹⁶이었다. 위치·법선·접선·UV 등 서로 단위가 다른 성분을 대조한 값이다. 원본에서 잃은 음영 정보는 이 비교에서 검출되지 않는다. 호출·이력·선택·다각형·코너의 손실 5건도 [기존 내보내기 계약](../../../packages/rendering/src/scene/glb.ts#L181)대로 기록됐다.

## 작은 반례로 분리한 엔진의 경계

### 1. 위치가 일치해도 하이라이트가 끊길 수 있다

[평면성 검사](../../../packages/engine/src/modeling/geometry-contact.ts#L15)에서 한 꼭짓점을 0.1 m 올린 단위 사각형은 `usage='surface'`에서도 `model.nonPlanarFace`로 거절됐다. 열려 있는 시트를 허용하는 설정은 한 면 안의 비평면성을 허용하지 않는다. 기존 검사를 약화시키면 면 선택·면적·삼각분할의 전제가 흔들린다.

[`sheetMesh`](../../../packages/rendering/src/scene/shapes.ts#L308)의 위치 함수는 영역 밖 한 칸까지 평가된다. `z=x²/2`를 `x=0` 양쪽에서 각각 8칸으로 샘플링했다. 같은 경계점 한 곳에서 다음 결과가 나왔다.

| 경계 처리 | 두 위치의 거리 | 두 표시 법선의 각도 |
| --- | ---: | ---: |
| 양쪽 모두 원래 다항식을 바깥 한 칸까지 연장 | 0 m | 0° |
| 각 패치가 자기 구간 끝으로 독립 제한 | 0 m | 7.152669° |

같은 함수의 바깥 평가를 호출자가 다르게 정의한 결과다. 또 다른 시험에서 `z=0.05v²`인 **같은 경계 곡선**을 4칸과 8칸으로 나눴다. `v=1/8`에서 굵은 쪽 현의 중점과 가는 쪽 표본의 높이는 약 **0.78125 mm** 달랐다. 두 숫자 모두 합성 입력에서 관찰했으며 기존 차량에 그 크기의 틈이 있다는 뜻은 아니다.

따라서 면을 생성할 때 공유할 것은 **경계 위치, 분할 순서, 미분 방향** 세 가지다. [지형 메시](../../../packages/engine/src/adaptive.ts#L24)에도 공유 변의 분할 결정을 맞추는 선례가 있다. 이 구현은 높이 격자와 지형별 밀도에 묶여 있어 임의의 3차원 패널에 그대로 적용할 수 없다. 자동차에는 역방향 경계, 일부 구간만 공유하는 경우, 의도한 이음새의 구별이 더 필요하다.

### 2. 배치만 바뀌어도 평가 비용이 남는다

[조향 시험](../../../examples/procedural-modeling/gallery/car.test.ts#L17)의 네 각도 중 0 → 0.48 rad를 골랐다. 두 프로젝트의 자산 데이터는 같고 133개 중 앞바퀴와 장식 26개 행렬만 달라졌다.

| 경로 | 관찰값 | 해석 |
| --- | --- | --- |
| 원본 두 개를 개별 JSON으로 읽고 `evaluateModelCandidate().next`와 연속 `openModelMaterializer` 사용 | 호출 182개 중 182개 재평가, 고유 메시 49개 다시 생성 | [비교용 평가기](../../../packages/engine/src/modeling/evaluate.ts#L160)가 `part.asset@1` 재사용을 제외하고 의존 호출도 다시 평가한다. [메시 재사용](../../../packages/engine/src/modeling/artifact.ts#L115)은 원형 객체와 출력 순서에 의존한다. |
| 동일한 자산·부품임을 먼저 확인한 뒤 기존 원형 참조를 유지하고 새 행렬만 적용 | 새 메시 0개, 전체 재계산한 표시 결과와 깊은 비교 일치 | 조향 입력과 형상 입력을 분리할 실익이 있다. 변경된 자산이나 재개방한 문서 사이의 무조건적인 공유 근거는 없다. |

이 값은 CPU에서 생성한 메시 수다. 배포된 편집기가 항상 이 호출 경로를 사용한다거나, GPU 전송량·프레임 시간이 같은 비율로 줄어든다는 의미는 없다.

별도 대조군에서 기존 [강체 관절](../../../packages/engine/src/animation/joint.ts)과 [스켈레톤 컴파일러](../../../packages/engine/src/animation/skeleton.ts)로 바퀴 한 개를 구성했다. 상하 이동 0.02 m와 조향 0.55 rad를 유지하며 구름 각도만 0 → π/2로 바꾸면 허브 중심과 캘리퍼 자세가 같고 반지름 0.326 m의 표식은 직선으로 약 0.461034 m 이동했다. JSON 왕복 후에도 성립했다. 이 시험은 갤러리 차량에 리그를 연결하거나 주행 물리를 검증한 결과와 구분한다.

### 3. 재질을 정의하고 화면과 파일까지 전달하는 과정은 서로 다르다

[`modelWorld`](../../../packages/rendering/src/scene/model.ts#L17)에 보닛의 노멀 맵 이름을 바로 넘겼다. 이 함수는 빈 텍스처 목록과 함께 즉시 검증하므로 `render.unknownTexture`가 발생했다. 먼저 일반 재질로 월드를 만든 다음 [기존 예제](../../../examples/procedural-modeling/verify-scene.ts#L73)처럼 새 판에 표면과 1×1 데이터 텍스처를 함께 넣으면 `validateWorldResult`가 통과했다. 이는 참조의 정합성을 확인한 것이며 실제 법선 방향이나 밉맵을 검사한 결과는 아니다.

| 확인한 경로 | 이미 있는 것 | 별도로 필요한 증거 |
| --- | --- | --- |
| [표면 DSL](../../../packages/rendering/src/features/material/surface.ts#L208) · [재질 인코딩](../../../packages/rendering/src/features/material/contract.ts#L98) | 클리어코트, 이방성, 얇은 표면 등을 고를 수 있다. 코트 강도와 거칠기는 각각 4비트로 저장한다. | [한 픽셀의 음영 모델](../../../packages/rendering/src/features/material/shaders/matter.ts#L135)은 하나다. 코트와 이방성을 동시에 저장하거나 상·하층 법선을 독립 전달한다고 가정할 수 없다. 밴딩은 카메라를 움직여 확인해야 한다. |
| [기본 그리기](../../../packages/rendering/src/features/geometry/draw.ts#L174) · [기존 GPU 시험 정의](../../../packages/rendering/tests/gpu/material-surfaces.test.ts#L170) | 불투명 면과 잘라내기, 발광 등을 처리한다. 시험 장면은 투명 분류의 픽셀이 그려지지 않는 것을 기대한다. | 기본 경로에서 투명 표시만으로는 실내가 보이는 앞유리를 얻을 수 없다. 별도 합성의 깊이·순서·반사와 양쪽 API 지원을 확인해야 한다. 기존 시험은 이번에 실행하지 않았다. |
| [P2 표면](../../../examples/procedural-modeling/p2-style.ts#L24) · [조명 연결](../../../examples/procedural-modeling/p2-scene.ts#L82) · [스튜디오](../../../examples/rendering/materials/studio.ts#L21) | UV에 고정한 흠집, 물체별 필드, 램프 발광과 실제 광원, 길게 비치는 반사판을 조합할 수 있다. | [기존 도료](../../../examples/rendering/materials/paint.ts#L12)는 벗겨진 도장용이다. 자동차용 조색·입자·광택은 새로 저작해야 한다. [공유 난수 설정](../../../packages/rendering/src/features/material/point.ts#L8)만으로 부품별 좌표가 이어지지 않는다. |
| [장면 레이아웃](../../../packages/rendering/src/scene/layout.ts#L417) · [텍스처 배열](../../../packages/rendering/src/scene/pack.ts#L675) | 색과 선형 데이터가 분리된다. 기본 최대 변은 2,048이며 설정에 따라 축소한다. 층 수 초과는 실패한다. | 4K 파일을 넣어도 실제 표본 해상도는 다를 수 있다. 실기에서 배열의 가로·세로·층·밉별 사용량과 재조정을 확인해야 한다. |
| [GLB 쓰기](../../../packages/rendering/src/scene/glb.ts#L251) · [glTF 읽기](../../../packages/rendering/src/scene/gltf.ts#L318) | 배치 경로와 인덱스, 불투명 PBR 계수 및 손실 기록을 보낸다. [다시 읽을 때](../../../packages/rendering/src/scene/model.ts#L73) 월드와 형상 스냅샷이 구별된다. | 현행 왕복으로 편집 이력, 레이어 재질, 투과, 리그가 복원되지 않는다. 다른 뷰어에서의 결과도 별도 확인이 필요하다. |

**내보내기 반례.** 다섯 가지 기본 손실을 허용한 상태에서 앞유리 알파를 0.2로 두면 `program` 손실까지 허용해도 `render.glbMaterial`이다. 두 전조등에만 발광을 넣으면 기본 정책은 `render.glbRequired`로 거절한다. `program` 대체를 허용하면 두 램프의 손실 경로가 각각 남고 PBR 계수로 대체된다. 유리와 조명의 미지원 양상이 서로 다르다. 파일 생성 성공 여부 하나로 배포 품질을 판정할 수 없다.

## 기존 엔진을 어디까지 쓸 것인가

| 제작 단계 | 우선 재사용할 경로 | 차량에 남은 일 |
| --- | --- | --- |
| 원본과 편집 | [`modeling.source`와 정의 연결](../../../packages/engine/src/modeling/source.ts), [자산 스냅샷](../../../packages/engine/src/modeling/deform-types.ts#L11), [요청](../../../packages/engine/src/modeling/request.ts#L123) | 예제의 상위 레시피는 저장한 호출과 별개다. 현재는 재생성해도 개별 편집이 자동으로 합쳐지지 않는다. 단면·이음새·재질 덮어쓰기의 실제 소유자를 정해야 한다. |
| 형상 생성 | [상자 모따기](../../../packages/engine/src/modeling/edits.ts#L80), [회전·관·시트](../../../packages/rendering/src/scene/shapes.ts), [상자 불리언](../../../packages/engine/src/modeling/boolean.ts#L23), [P4 부피](p4-volume.ko.md) | 회전 대칭 부품과 호스부터 재사용한다. 상자 차집합을 임의 곡면 트림으로 확장 해석할 수 없다. 부피·조각은 폼이나 안감 후보이며 광택 외판의 경계 미분을 보장하지 않는다. |
| 조립과 반복 | [`combineAssembly`와 `radialSites`](../../../packages/engine/src/modeling/assembly.ts#L126), [이름 있는 반복 배치](../../../packages/engine/src/modeling/instance-set.ts#L42) | 닫힌 부품의 앵커·축과 평행 원통 간격부터 확인한다. 열린 패널과 임의 곡면 사이의 단차, 조향 도중 간섭은 별도 검사다. |
| 규칙과 실행 | [Operation·Collection](../../../packages/engine/src/operation/collection.ts#L25), [기존 구역 선택 사례](p2-design.ko.md), [문서 게시](../../../packages/engine/src/modeling/publication.ts#L123) | 치수식, 좌우 비교, 간격 위반 집계를 데이터로 표현한다. 발행할 때 같은 시점의 입력과 최신 티켓을 확인한다. 수치 커널의 모든 정점을 행 객체로 바꿀 이유는 없다. |
| 선택과 갱신 | [원본 선택](../../../packages/engine/src/modeling/selection.ts#L48), [정밀 재선택](../../../packages/engine/src/modeling/repick.ts#L50), [비교](p3-comparison.ko.md), [화면 게시](p3-publication.ko.md) | 분할 개수가 달라질 때 삼각형 번호가 바뀐다. 패치·경계의 매개좌표와 원본 호출까지 역추적해야 한다. 모호한 경우 사용자에게 후보를 보여 준다. |
| 상세도와 표면 전달 | [`projectModelSurface`](../../../packages/engine/src/modeling/transfer.ts#L131), [단순화](../../../packages/rendering/src/features/geometry/simplify.ts#L19), [표시 단계 선택](../../../examples/procedural-modeling/p3-lod.ts#L49) | 투영은 같은 로컬 공간과 재질에서 지명한 면의 UV 표본을 처리한다. 자동 UV 전개나 전체 텍스처 굽기는 별도다. [64 → 26 삼각형 반례](../../../tests/modeling-p2-preservation.test.ts#L9)에서 구멍이 닫히면 상세본을 유지했다. 차량에도 개구부 보호가 필요하다. |
| 자세와 표시 | [스켈레톤](../../../packages/engine/src/animation/skeleton.ts#L83), [P4 변형](p4-deform.ko.md), [업로드](../../../packages/rendering/src/host/uploads.ts#L70) | 강체는 관절과 배치를 연결한다. 변형이 필요한 부품만 스킨을 검토한다. 일부 전송 기능의 존재와 조향 시 실제 전송량을 구분한다. |

## 재현과 검증 범위

저장소 루트에서 Node.js 24.18.0으로 실행했다. API의 위치는 공식 CLI 안내와 목록에서 찾고, 구체적인 실패 조건은 위에 연결한 구현 및 실험으로 확인했다.

```sh
node --import tsx packages/cli/src/main.ts find guide 모델링
node --import tsx packages/cli/src/main.ts get api --module modeling
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/host
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/material
V=docs/features/procedural-modeling/verification/v3
out=$(mktemp)
node --import tsx "$V/audit.mts" > "$out" && diff -u "$V/baseline.json" "$out"
E=examples/procedural-modeling
node --import tsx --test --test-concurrency=2 tests/modeling*.test.ts "$E"/gallery/*.test.ts "$E/p3-glb.test.ts"
```

동일 환경에서 기준 JSON과 재실행 결과가 바이트 단위로 일치했다. 다른 실행 환경에서는 부동소수점 마지막 자릿수 차이를 검사 코드의 허용오차와 함께 판독한다. 기존 회귀 검사는 **183건 통과, 실패·건너뜀 0건**이다. 기준 PNG는 [기존 갤러리 생성 절차](gallery-02.ko.md#편집과-재현)의 산출물이다. 검사 스크립트는 메모리에서 별도로 원본과 GLB를 만든다.

이 분석에는 신규 차량 설계도, 실차 치수 대조, WebGL 2·WebGPU 화면, 전송량·프레임 측정, 외부 뷰어 검수 결과가 없다. [v3 기술 제안](proposal-v3.ko.md)은 이 미검증 항목을 완료 판정에 포함한다.
