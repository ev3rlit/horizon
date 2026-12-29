# 비의 공방에서 재질을 직접 살펴보기

2026-12-27 · [구현 기록](progress.ko.md) · [머티리얼 제작 도구](authoring-todo.ko.md) · [실제 표면 선언](../../../examples/rendering/materials/courtyard/surfaces.ts)

햇빛이 든 안뜰에서 청록색 철문 쪽으로 걸어간다. 비를 내리면 판석에 화분과 문이 비치기 시작한다. 저녁으로 바꾸고 나무 상자 옆으로 비켜서면 빗방울에 흔들리는 벽등의 반사가 발밑으로 이동한다. 벽 가까이에서는 줄눈에 낀 이끼와 깨진 모서리를 살필 수 있다.

## 시작하기

워크트리 루트에서 `npm --prefix packages/editor run dev`를 실행한다. [에디터에서 월드 열기](http://127.0.0.1:5743/?project=open)의 예제 목록에서 **비의 공방 · 재질 산책**을 선택하거나 [같은 레벨을 바로 연다](http://127.0.0.1:5743/?sample=material-walk). WebGL 2를 사용할 수 있는 브라우저가 필요하다. 레벨은 에디터의 **비의 공방** 탭으로 열린다.

![귤나무와 토분, 판재와 젖은 판석을 함께 보는 흔적 합성 전 9번 시점의 CPU 렌더](verification/courtyard-citrus.png)

**9번 시점에서 시작**하려면 [귤나무 앞](http://127.0.0.1:5743/?sample=material-walk&stop=9)을 연다. `stop`에는 아래의 숫자 키를 그대로 쓸 수 있다. 위 사진처럼 비에 젖은 판석을 보려면 R을 누른다. 새 소품이 있는 사진은 장면의 형상과 셰이더를 SwiftShader로 계산한 화면이다. [이전 8종 빌드의 조작 안내 화면](verification/courtyard-controls.png)도 참고할 수 있다.

| 해 볼 일 | 조작 |
| --- | --- |
| 안뜰을 걷고 주위를 둘러본다 | WASD로 이동하고 Shift로 빠르게 걷는다. 마우스를 드래그하거나 방향키로 둘러본다. |
| 같은 자리에서 젖은 표면을 비교한다 | R로 비를 켜고 끈다. Q를 누르는 동안만 원래 마른 장면을 본다. L로 낮과 저녁을 전환한다. |
| 빛과 재질을 나눠 본다 | C를 누를 때마다 조명, 바탕색, 법선, 거칠기 순으로 바뀐다. H로 조작 표시를 숨기고 다시 켠다. |
| 가까이 간다 | 왼쪽 위 위치 메뉴를 연다. 1~6은 안뜰, 벽돌, 나무 상자, 철문, 석재, 천막이다. 7~9와 0은 화단 흙, 토분, 귤나무, 잎과 열매다. T는 안뜰로 돌아간다. |
| 마모와 녹을 비교한다 | 위치 메뉴에서 문고리나 랜턴을 고른다. V로 모든 부품의 흔적만 켜고 끈다. 날씨와 시점은 유지된다. |
| 한 부품을 조절한다 | 조준하고 B를 누르거나 아래쪽 부품 이름을 클릭한다. 흔적의 재질, 위치와 강도를 바꾸고 추가하거나 지울 수 있다. |
| 선언을 고친다 | 가운데 원 안에 표면을 놓고 E를 누른다. 화면 속 표면을 직접 더블클릭해도 된다. |
| 에디터의 다른 탭을 본다 | Esc로 에디터를 표시한다. F로 레벨을 다시 크게 본다. |

## 부품별 흔적 합성

1. [문고리 앞](http://127.0.0.1:5743/?sample=material-walk&stop=handle)에서 **B**를 누른다. 오른쪽 고리가 선택된다. **손때로 닳은 황동**을 98%에서 0%로 내린다. [오른쪽만 달라진 화면](verification/courtyard-handle-single.png)처럼 손이 닿는 아래쪽의 광택이 줄어든다. 위쪽의 녹청과 왼쪽 고리는 그대로다. **이 부품 원복**으로 되돌린다.
2. [랜턴 앞](http://127.0.0.1:5743/?sample=material-walk&stop=lantern)에서 **B**를 누르면 받침의 그을음과 붉은 녹이 보인다. **흔적 추가**를 눌러 재질과 위치를 고른다. 부품 고유의 위치 외에 전체, 가장자리, 위쪽, 아래쪽, 가운데, 물줄기, 반점을 쓸 수 있다. 아래에 추가한 재질이 앞선 재질 위에 덮인다. 휴지통으로 한 겹만 지운다.
3. **함수**를 누르면 해당 흔적의 원본이 에디터 캔버스에 열린다. 문고리의 **손때로 닳은 황동**에서 `pigment`의 `dark`를 바꾸면 이 함수를 공유하는 양쪽 고리와 받침 등이 함께 갱신된다. **E**나 더블클릭은 바탕 재질을 연다. **원복**은 모든 부품 조절과 원본 수정을 함께 되돌린다. 레벨의 편집값은 탭을 오가는 동안 유지되며 새로고침하면 초기화된다.

[문고리를 조절하는 화면](verification/courtyard-wear-controls.png) · [전체 부품별 재질과 수량](verification/courtyard-wear.json) · [흔적의 위치와 강도 선언](../../../examples/rendering/materials/courtyard/wear.ts)

| 기존 재질만 표시 | 부품별 흔적 합성 |
| --- | --- |
| ![황동 원본과 철문](verification/courtyard-handle-before.png) | ![고리 아래쪽의 마모와 위쪽의 녹청](verification/courtyard-handle.png) |
| ![철과 등갓 원본](verification/courtyard-lantern-before.png) | ![랜턴 살대 양끝과 받침의 녹, 등갓 위의 그을음](verification/courtyard-lantern.png) |

두 쌍 모두 같은 카메라와 마른 낮의 조명에서 V만 바꾼 WebGL 2 화면이다. 바탕에 있던 철문의 도장 벗겨짐과 벽돌 줄눈의 이끼는 두 화면에 모두 남는다.

| 대상 | 흔적을 배치한 곳 |
| --- | --- |
| 철문과 랜턴, 전등 줄 | 고리 아래쪽과 리벳 중앙의 마모, 붙박이 금구 둘레의 녹청, 철제 지지봉과 살대 양끝의 녹, 등갓과 전구 위의 그을음 |
| 외벽, 아치, 창, 차양 | 기단의 흙 튐과 이끼, 처마와 창유리의 물자국, 창살 이음부의 녹, 햇빛을 받은 원단의 탈색 |
| 상자와 벤치 | 판재 모서리의 일어난 섬유, 못 둘레의 녹, 좌판과 뚜껑에 손이 닿아 매끈해진 부분 |
| 판석, 화단과 토분 | 통행이 잦은 길의 마모, 경계의 이끼와 흙, 토분 위쪽의 석회 자국과 아래쪽의 흙 튐 |
| 귤나무, 담쟁이와 화초 | 밑동의 이끼, 잎 끝의 변색, 귤껍질의 익은 색과 꼭지 주변의 녹색 |

같은 바탕 16종에 흔적 16종을 합성한다. [엔진의 `compileMaterialCoats`](../../../packages/rendering/src/features/material/coatings.ts)는 칠하기와 필터 함수를 합성하고 같은 마스크를 공유한다. [레벨](../../../examples/rendering/materials/courtyard/yard.ts)은 바탕의 반복 좌표와 별도로 부품 내부의 위치를 기록한다. [부품별 목록](../../../examples/rendering/materials/courtyard/coat-atlas.ts)은 각 부품이 쓸 마스크와 재질, 강도, 바탕 요철을 따르는 정도를 보관한다. [셰이더](../../../examples/rendering/materials/courtyard/light.ts)는 차례대로 색, 확산광과 반사광, 거칠기와 법선을 합성한다. 강도와 위치는 다시 굽지 않고 갱신한다. 공통 함수를 고치면 해당 흔적의 건조·강우·물성 맵만 다시 계산한다.

처음에는 기존 48장과 흔적 16종의 128² 맵 48장을 묶은 `maps/coats.rgba.gz`를 읽는다. 루트에서 `node --import tsx examples/rendering/materials/courtyard/bake.mts coats`로 흔적만 다시 만들 수 있다. 기본 배치를 바꾸려면 `wear.ts`의 해당 부품 선언을 바꾼다. 하늘, 구름, 안개, 빗줄기와 전구 후광은 조명·날씨 효과로 유지했다.

## 소품의 원본 편집하기

**7 → E**를 누르면 화단의 황토와 잔돌을 만든 그래프가 열린다. `pigment`의 어두운 색을 고친 뒤 플레이 탭으로 돌아온다. 화단과 토분 안의 흙이 함께 달라진다. **8 → E**에서는 토분 자체의 색을 바꿀 수 있다. **9 → E**는 나무껍질, **0 → E**는 잎만 고른다. 열매를 직접 더블클릭하면 귤껍질이 열린다. 같은 재질을 공유하는 물체는 한꺼번에 갱신된다.

| 7 · 화단의 황토와 잔돌 | 8 · 물레 자국이 남은 토분 |
| --- | --- |
| ![화단 흙과 판석](verification/courtyard-soil.png) | ![젖은 바닥의 토분](verification/courtyard-pot.png) |
| **3 · 판재와 빗장, 철제 못** | **0 · 잎맥과 귤껍질** |
| ![나뭇결이 각 판재를 따르는 나무 상자](verification/courtyard-crate.png) | ![귤나무의 가지와 잎과 열매](verification/courtyard-leaf.png) |

[낮의 안뜰](verification/courtyard-yard.png) · [수피와 화분 근접](verification/courtyard-bark.png) · [저녁의 같은 귤나무](verification/courtyard-citrus-night.png)

[소품의 표면 좌표](../../../examples/rendering/materials/courtyard/prop-geometry.ts)는 화분 둘레와 판재 길이에 맞춘다. [식물](../../../examples/rendering/materials/courtyard/plants.ts)은 줄기와 잎, 열매를 따로 그린다. 잎마다 한 장의 잎맥 마스크를 맞추고, 수피는 가지의 길이 방향으로 이어진다. [표면 연결](../../../examples/rendering/materials/courtyard/finishes.ts)은 화면에 그리는 재질과 조준해서 여는 원본이 같도록 한다. 창과 조명도 색과 거칠기는 선언에서 읽고, 투과광과 발광 효과는 셰이더에서 더한다.

## 벽돌 한 장의 폭을 바꿔 보기

1. 마른 낮에 **2**를 눌러 벽돌 앞으로 간다. 아래에 **적벽돌과 이끼**가 보일 때 **E**를 누른다.
2. **표면 합성** 캔버스에서 `blocks`가 선택된다. 오른쪽 **함수 속성** 안에서 아래로 스크롤해 `widthM`을 `0.27`에서 `0.405`로 바꾸고 Enter를 누른다. 두 값 모두 1.62 m 한 타일에 정수 개의 벽돌이 들어간다.
3. 위쪽의 **비의 공방** 탭으로 돌아온다. 같은 벽과 같은 등 아래에서 가로로 여섯 장이었던 배열이 네 장으로 바뀐다. 초기 미리보기가 나온 다음 고해상도 결과가 도착한다. 계산 중에도 돌아다닐 수 있다.
4. **원복**은 이 레벨에서 수정한 모든 표면을 초기 상태로 돌린다. 변경한 선언을 보관하려면 먼저 표면 합성의 **머티리얼 선언**에서 그래프 사본을 저장한다. 레벨의 변경 사항은 현재 편집 세션에만 남으며 예제 소스를 디스크에 덮어쓰지 않는다.

아래 두 이미지는 소품 확장 전 브라우저에서 같은 카메라로 촬영했다.

| 27 cm | 40.5 cm |
| --- | --- |
| ![좁은 벽돌과 철문](verification/courtyard-brick.png) | ![같은 위치에서 폭만 바꿔 구운 벽돌과 철문](verification/courtyard-wide.png) |

## 무엇을 계산하는가

- [표면 선언](../../../examples/rendering/materials/courtyard/surfaces.ts)에서 적벽돌과 이끼, 청회색 판석, 목재, 녹슨 도장 강판, 대리석, 황동, 회반죽, 아마포에 황토와 잔돌, 테라코타, 수피, 잎, 귤껍질, 철, 창유리, 등갓을 더해 총 16종을 조립했다. `brickPattern`의 줄눈과 균열을 이끼의 마스크로 합친다. 판석과 회반죽은 같은 광물 합성을 다른 시드와 색으로 사용한다. 모든 표면은 같은 `wet@1`에 `weather.rain`을 전달하며 흡수율이 다르다.
- [초기 굽기](../../../examples/rendering/materials/courtyard/bake.mts)와 [편집 후 작업자](../../../packages/editor/src/walk/bake.worker.ts)는 Everlight의 `createMaterialGraph`, `inspect`, `restoreMaterial`과 경계 처리를 공유한다. 수정한 바탕은 128²로 먼저 계산하고 192²~768² 원래 해상도로 다시 계산한다. 흔적은 128²에서 한 번만 계산한다. 전체 원본 맵은 루트에서 `node --import tsx examples/rendering/materials/courtyard/bake.mts`로 다시 만든다.
- [공간과 물체](../../../examples/rendering/materials/courtyard/yard.ts)는 예제에서 조립했다. [이동과 충돌](../../../examples/rendering/materials/courtyard/level.ts), [조작과 편집 연결](../../../packages/editor/src/walk/Walk.tsx), [Three.js WebGL 2 렌더링](../../../examples/rendering/materials/courtyard/render.ts), [조명과 반사](../../../examples/rendering/materials/courtyard/light.ts)는 이 레벨에서 처리한다. 판석 반사, 빗줄기, 파문, 그림자, 창과 벽등은 예제 연출이다. 바탕색에는 차폐와 물체의 색조가 포함된다. 젖음은 두 상태의 색과 거칠기를 보간하고 법선과 금속성은 건조 맵을 공유한다. 높이로 실제 메시를 변형하지 않는다.
- R과 Q는 조명과 반사를 포함한 날씨 전체를 바꾼다. 재질 선언 하나의 영향은 위의 벽돌 폭 시험으로 분리한다. [원자료](verification/raw.jpg) 왼쪽의 Poly Haven Concrete Wall 005에서 얼룩과 요철의 크기 차이를 관찰했다. [출처와 CC0 조건](mapsynth.ko.md)을 함께 기록했다. 스캔을 레벨에 붙이지 않았다. 이 자료는 미장면 관찰용이며 이 안뜰의 건축이나 빗물 반사가 실물과 일치한다는 근거가 되지 않는다.

## 재현과 검증

워크트리 루트에서 실행한다. 장치 시험은 순서대로 한 번에 하나만 실행한다.

```sh
npm --prefix packages/rendering run check
npm --prefix packages/editor run check
npm --prefix packages/editor run build
node --import tsx --test --test-concurrency=3 examples/rendering/materials/courtyard/*.test.ts examples/rendering/materials/*.test.ts packages/rendering/tests/material*.test.ts packages/rendering/tests/procedural*.test.ts packages/cli/tests/material*.test.ts packages/editor/tests/material*.test.ts packages/editor/tests/procedural-domain-model.test.ts
PRODUCTION=1 node --import tsx packages/editor/tests/material-walk.mjs
PRODUCTION=1 node --import tsx packages/editor/tests/material-walk-coats.mjs
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/procedural-material.test.ts packages/rendering/tests/gpu/procedural-runtime.test.ts
```

### 부품별 흔적 합성 빌드

[측정값과 부품별 목록](verification/courtyard-wear.json)의 `byPart`에는 바탕, 수량과 합성 순서가 들어 있다. 잎 한 장과 열매 한 알도 각각 센다. 같은 나무의 가지와 줄기처럼 함께 조절하는 형상은 한 단위로 센다.

- **엔진 기여와 재사용 통과.** [합성 시험](../../../packages/rendering/tests/material-coatings.test.ts)과 [레벨 검사](../../../examples/rendering/materials/courtyard/wear.test.ts)에서 79종 7,643개 부품에 8,961겹이 연결됐다. 17개 그리기 묶음의 삼각형 347,026개가 각각 한 부품에 속하며 모든 흔적이 실제 표면에 닿는지 검사했다. 위치 마스크는 범용 7종을 포함해 75장을 공유한다. 마스크가 형상 위에 놓여도 가려진 면은 화면에서 보이지 않을 수 있다.
- **동작 통과.** 렌더링과 에디터 타입 검사, 굽기 코드 타입 검사, 프로덕션 빌드와 관련 시험 211개를 통과했다. [에디터에서 레벨 열기](../../../packages/editor/tests/material-walk.mjs)와 [개별 조절 및 공통 함수 편집](../../../packages/editor/tests/material-walk-coats.mjs)을 Apple M1 Max, Chromium 159, ANGLE Metal WebGL 2, 1360×820에서 실행했다. 두 시험 모두 브라우저 오류가 없었다. 문고리와 랜턴 받침 각각에 녹을 추가하고 위치와 강도를 바꿨다. 조절 전과 원복 후 PNG가 각각 일치했다.
- **한 부품과 공통 원본 구분 통과.** 오른쪽 문고리의 마모 강도만 98%에서 0%로 내리자 오른쪽 영역의 11,430픽셀만 바뀌었다. 왼쪽과 나머지 영역은 0픽셀이다. 마모의 공통 함수에서 `pigment.dark`를 `#81432b`로 바꾸자 왼쪽과 오른쪽 고리 주변이 각각 11,689픽셀, 14,775픽셀 바뀌었다. 두 실험 모두 원복한 PNG가 초기 파일과 바이트 단위로 일치했다.
- **표현 품질 검토 통과.** 손이 닿는 고리 아래쪽과 물이 고이는 랜턴 받침에 서로 다른 광택이 보이는지 WebGL 2에서 살폈다. 문짝을 가로지르던 하단 몰딩과 문고리 받침의 틈을 바로잡았다. 별도로 SwiftShader에서 시각을 2.2초로 고정하고 근접, 원경, 비, 저녁과 문에 접근하는 연속 위치를 포함한 19쌍을 비교했다. 에디터 표시와 빗줄기, 전구 후광은 생략했다. 안뜰 전경의 8비트 평균 RGB 변화는 각각 +1.54, −0.24, −1.37이었다. 장면 전체의 색 이동을 확인하는 참고값이며 실제 금속의 부식 속도나 관객의 인상을 측정한 값은 아니다.
- **성능과 관객 검증 일부 미실행.** 이번 WebGL 2 시험 한 번에서 벽돌 폭 변경 후 첫 128² 결과까지 1.292초, 768² 교체까지 51.120초가 걸렸다. 부품별 강도 변경에는 이 굽기를 거치지 않는다. 지속 프레임 성능, 모바일 기기와 독립 관객 반응은 측정하지 않았다. 레벨 전체의 WebGPU 실행 경로는 없다.

### 부품별 합성 도입 전의 검증 기록

- **단위 시험 통과.** [레벨 10개](../../../examples/rendering/materials/courtyard/level.test.ts), [식물 4개](../../../examples/rendering/materials/courtyard/plants.test.ts), [표면 20개](../../../examples/rendering/materials/courtyard/surfaces.test.ts), [편집기 연동](../../../packages/editor/tests/material-canvas.test.ts)을 포함한 관련 시험 330개를 실행했다. 이동과 충돌, 시점별 선택, 건조와 강우, 맵 가장자리와 원본 그래프의 내부 표본을 확인했다.
- **16종 화면 검토 통과.** 최종 장면의 17개 그리기 묶음과 48개 재질 맵, 카메라, 조명과 GLSL을 1080×652 SwiftShader 소프트웨어 렌더링으로 확인했다. 별도 검사용 실행기에서 그림자와 평면 반사를 계산했다. 브라우저 UI, 빗줄기와 전구 후광은 생략했다. 첫 검토에서 토분과 열매의 반점과 창 무늬가 강해 색 범위를 좁히고 화분의 물레 결, 판재의 방향과 접촉부 음영을 조절했다.
- **16종 빌드의 브라우저 재검증 미실행.** 에디터 타입 검사와 프로덕션 빌드 후 로컬 링크와 재질 리소스를 확인했다. 다른 벤치마크가 공용 GPU를 사용하고 있어 잠금 검사에서 중단했다. 아래 브라우저 측정은 기존 8종 빌드의 기록이다.
- **8종 빌드의 실제 플레이와 편집 왕복 통과.** [프로덕션 환경](verification/courtyard-environment.json)은 Apple M1 Max, Chromium 159, ANGLE Metal WebGL 2, 1360×820이다. [브라우저 시험](../../../packages/editor/tests/material-walk.mjs)에서 예제 목록으로 진입해 전진과 시점 회전, 낮과 저녁, 강우, Q 비교, 채널 전환, Esc와 F, 원본 함수 열기, 편집, 레벨 복원을 확인했다. 브라우저 오류는 0건이다.
- **[측정값](verification/courtyard-checks.json).** 같은 화면 전체에서 8비트 RGB의 채널당 평균 절대 차이는 강우 전후 20.14, 벽돌 폭 변경 전후 2.80이다. Q로 마른 상태를 비교한 화면, 비를 끄고 완전히 마른 화면, 벽돌 폭을 원복한 화면은 각각 대응하는 초기 PNG와 바이트까지 일치했다. 이 숫자는 변화와 복원을 확인하는 값이다. 한 번의 실행에서 벽돌 편집 후 비의 공방 탭으로 돌아온 시점부터 128² 미리보기까지 0.882초, 768² 표면 교체까지 55.469초가 걸렸다. 초기 진입은 저장해 둔 맵을 읽으므로 이 계산을 기다리지 않는다.
- **엔진 장치 시험 통과.** [별도 시편 네 건](verification/courtyard-device.tap)에서 CPU와 WebGPU 및 WebGL 2의 64² 벽 굽기·복원, 16² 가상 페이지와 광학 연산을 대조했다. 레벨 전체를 WebGPU로 재생하는 경로는 제공하지 않는다.
- **화면 검토.** 첫 촬영에서 벽등이 벽돌 결을 가리고 조준점이 작았다. 벽등 광량과 도장 박리량을 낮추고 조준점을 원으로 바꿨다. 판석과 벽을 가까이에서 보면 같은 타일의 반복을 구별할 수 있다. 예제는 무음이다.
- **관객 검증 미실행.** 독립적인 AI 화면 검토에서는 젖은 바닥의 반사 변화와 근접 재질이 구분됐다. 제작에 참여하지 않은 사람의 첫인상과 재조작 피드백은 확보하지 못했다. 장시간 프레임 안정성과 휴대기기 실기 측정도 남아 있다.
