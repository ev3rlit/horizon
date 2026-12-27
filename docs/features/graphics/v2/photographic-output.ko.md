# 사진적 출력 · 밝기, 색과 윤곽을 따로 판정한다

[Graphics v2](proposal.ko.md) · [현행 분석](analysis.ko.md) · [공동 촬영표](verification/rally-07.ko.md)

**밝은 보닛에서 사라진 색이 어느 단계에서 사라졌는지 찾는다.** 같은 장면의 선형 HDR, 노출 적용 후, 톤 곡선 후, 표시 출력을 짝지어 보존한다. 진단용 읽기와 저장 비용은 품질 시험에서 측정하고 성능 실행에서는 끈다.

## 순서와 대조군

| 실험 | 고정할 것 | 바꿀 것과 판정 |
| --- | --- | --- |
| 노출과 색 | [촬영값](../../../../examples/procedural-modeling/rally/camera.ts), 렌즈 위치, 중성 카드와 계조표 | 회색 카드 기준으로 광량을 맞춘 뒤 [whiteBalance·colorGrading](../../../../packages/rendering/src/features/post/grade.ts)에서 색온도와 틴트만 교정한다. 밝기 단계가 순서대로 오르고 중성색이 유지되는지 본다. |
| 톤 곡선 | 동일한 HDR과 수동 노출, 동일한 공간 복원 | [현재 곡선](../../../../packages/rendering/src/features/tonemap.ts)과 [toneMapping의 기본 AgX](../../../../packages/rendering/src/features/post/tone.ts)를 비교한다. 차체·크롬·램프를 나눠 상한 도달 비율, 경계 폭, 색 변화와 암부 분리를 본다. |
| 안티앨리어싱 | 동일 곡선, 화면 원본 크기, 동일 시점 | 공간 보간과 [temporalResolve](../../../../packages/rendering/src/features/temporal/resolve.ts)를 비교한다. C의 촘촘한 띠와 문 가장자리, 휠 스포크, 가죽 실의 정지 계단·이동 점멸·잔상을 따로 표시한다. |
| 적응과 축소 | 위 세 실험의 채택 조건 | 실내외 전환에 [autoExposure](../../../../packages/rendering/src/features/post/exposure.ts)를 추가한다. 내부 해상도 축소는 별도 실험에서만 켠다. 노출의 튐과 복원 손실을 구별한다. |

입력 색 텍스처와 수치 텍스처의 해석, 광량 단위, 표시 색공간과 변환 횟수를 기록한다. sRGB 인코딩은 한 번만 한다. `colorLut` 사용 시 호스트·표 용도와 입력 공간을 명시한다. 광량이 틀린 채 LUT로 맞춘 결과는 보정으로 인정하지 않는다. 블룸·그레인·렌즈 효과·피사계 심도는 진단 중 끈다.

## 실제 문서를 바꾸는 지점

[현재 장면](../../../../examples/procedural-modeling/rally/scene.ts)을 확장할 때 `render.remove('resolve.bilinear', 'feature')` 후 `temporalResolve()`를 넣는다. 톤 변환은 `render.remove('toneMapping.simple', 'feature')` 후 `colorGrading()`과 `toneMapping()`을 넣는다. [실행 예](verification/composition.probe.mts)에서는 두 교체를 합성했다. 화질 판정에서는 한 번에 하나씩 바꾼다.

- [현재 페이지](../../../../examples/procedural-modeling/rally/page.ts)는 지터를 끈다. 정지 단일 프레임과 시간축 누적 촬영을 분리하고 지터 순서, 첫 프레임, 예열 후와 직전 프레임의 움직임 정보를 보존한다. 정지 누적본으로 주행 화질을 대체하지 않는다.
- [이력 정책](../../../../packages/rendering/src/features/temporal/policy.ts)의 연속·컷·탐색·월드 교체·배율 변화를 재사용한다. 장면 전환 시 이전 차체 윤곽이 남지 않아야 한다. 문이 열려 새로 보이는 실내와 유리 너머의 배경은 전경 속도만으로 정답을 알 수 없으므로 별도 영역으로 검사한다.
- 원래 순서의 F 프레임과 같은 시점에 바로 이동한 프레임을 비교한다. 카메라·물체 움직임으로 대응점을 옮긴 뒤 가려짐을 분리한다. 움직이지 않는 광택, 움직이는 하이라이트, 드러난 배경의 오차를 따로 보고한다. 기준은 높은 해상도에서 같은 시각을 여러 번 표본화한 선형 평균과 실제 사진의 경계 폭이다.

두 API에서 출력 누락·이중 인코딩·잘못된 이력 사용이 없어야 한다. 촬영 조건별 실제 채택한 복원 방식과 지연, 상주량, 최초·안정 프레임을 함께 남긴다. 비용에 맞춰 낮춘 품질은 별도 결과로 표시한다.
