# 물리 기반 소재 · 도장, 유리, 고무, 가죽, 금속

[Graphics v2](proposal.ko.md) · [미세 표면](micro-surface.ko.md) · [공동 촬영표](verification/rally-07.ko.md)

**각 부품이 빛에 어떻게 반응하는지 먼저 시편에서 맞춘다.** 동일한 도료를 평판·원통·차체에 배정하고 입사각과 시야각을 바꾼다. 형상의 영향을 가린 평판에서조차 하이라이트가 너무 희면 광량과 도료 응답부터 고친다.

## 소재별 실험

| 대상 | 이미 쓰는 경로 | 제안과 판정 |
| --- | --- | --- |
| 차체와 번호 | `body` 상수와 투명 코트, `doorNumber` 색 텍스처 | 고체색 도장과 금속 입자 도장을 각각 준비한다. 착색층, 입자 방향과 분포, 투명 코트의 반사 폭을 한 번에 하나씩 바꾼다. 번호가 도장인지 별도 필름인지에 따라 코트 공유 범위를 지정한다. |
| 창·등화·계기판 | `glassParameters`, `layeredGlass`. 창은 투과율 0.92와 4mm, 렌즈 계열은 0.96과 3mm를 넘긴다. | 창의 정면과 비스듬한 시선에서 실내 가독성과 반사 변화를 비교한다. 주등은 커버·성형 리브·금속 반사경·발광체를 따로 켠다. 광학 두께와 모델 단면 두께의 출처를 하나로 정한다. |
| 고무 | `rubber` 거칠기 0.76, `tread` 0.72 | 측벽, 마모된 접지면, 창틀 패킹을 같은 기재와 다른 결·마모 마스크로 구별한다. 사광의 얇은 반사와 홈의 깊이를 함께 보존한다. |
| 가죽 | `leather` 0.52, `saddle` 0.57, `thread` 0.74 | 패널별 결, 볼스터 마찰로 눌린 부분, 실의 방향을 분리한다. 솔기와 시트 사이에 생기는 실제 틈은 단면 검사로 돌린다. |
| 금속 | 크롬·강철·로터·합금의 상수, [기존 금속 예](../../../../examples/rendering/materials/metal.ts) | 도금의 선명한 환경상과 가공 금속의 방향성 반사를 비교한다. 휠이 돌면 연마 방향도 회전하고 카메라만 돌면 부품 좌표가 유지되어야 한다. |

## 도장 값이 실제로 바뀌는지 확인한다

현행 [예제](../../../../examples/procedural-modeling/rally/paint.ts)는 `finish`와 `paint.extra`에 코트 값을 넣고 [장면](../../../../examples/procedural-modeling/rally/scene.ts)은 다시 상수로 `shading.clearCoat`를 만든다. 소재 선언 하나에서 런타임 프로그램, 인스턴스 값, 저장용 변환을 파생하는 방향을 권한다. 바인딩 시험은 선언한 값과 실제 기록된 값, GLB의 값을 나란히 읽는다.

[저장 규칙](../../../../packages/rendering/src/features/material/contract.ts)은 코트 강도와 지각적 거칠기를 각 4비트로 반올림한다. 0.8과 2/15는 상위 12, 하위 2, 합쳐서 194다. 거칠기 0.12와 0.15도 같은 하위 코드 2가 된다. 수치만 조금씩 바꾼 비교는 무효가 될 수 있다. 먼저 코트를 끈 시편, 이어서 1/15·2/15·3/15를 같은 각도와 노출에서 비교한다. 같은 코드인데 다른 화면이 나오면 입력 바인딩이나 이력부터 검사한다.

[표면 연산](../../../../packages/rendering/src/features/material/surface.ts)은 색·경사·거칠기·레이어를 합성한다. [최종 재질](../../../../packages/rendering/src/features/material/shaders/matter.ts)은 한 셰이딩 모델을 고른다. 독립 코트 법선과 하부 입자의 방향성 반사를 동시에 보존하는 문제는 남는다. 첫 후보는 기존 단일 법선 경로다. 실측 각도별 반사 폭과 입자 변화가 동시에 맞지 않으면 별도 코트 법선을 지원하는 선택 경로와 추가 버퍼·대역폭 비용을 비교한다. 균일한 조명에서 층 추가 전후의 반사 에너지를 적분하고, 바탕에 전달할 빛의 감소도 검증한다.

## 유리와 배포의 한계

- `layeredGlass({ inspect: true })`로 가시 층의 주인, 같은 깊이의 경합과 다섯째 층 초과를 기록한다. 유리 한 장의 앞뒤 면과 광학 두께를 중복 계산하지 않도록 얇은 판과 닫힌 렌즈를 구분한다. 겹 수 위반을 먼저 해결하고, 그 뒤에도 배경 위치의 굴절 오차가 실사 판정을 막을 때만 추가 경로를 검토한다.
- [정적 변환](../../../../packages/rendering/src/scene/static-pbr.ts)은 허용된 프로그램만 변환한다. 현재 두께가 있으면 정면 감쇠를 색에 반영하고 손실을 보고한다. [Khronos clearcoat](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_clearcoat/README.md)의 별도 법선 표현과 [volume](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_volume/README.md)의 닫힌 체적 조건을 비교 기준으로 쓴다. 내보내기 지원 여부는 [변환 시험](../../../../packages/rendering/tests/model-glb-static.test.ts)으로 확인한다.
- [자동차 배포](../../../../examples/procedural-modeling/rally/export.ts)는 현재 텍스처가 있을 때 `pattern`을 신고한다. 절차적 결만 있는 부품도 원본 경로에서 찾아야 한다. 무손실 대응, 승인된 굽기, 부품별 명시적 손실, 변환 거부 중 하나를 남긴다. 승인되지 않은 셰이더를 기본 재질로 바꾸지 않는다.
