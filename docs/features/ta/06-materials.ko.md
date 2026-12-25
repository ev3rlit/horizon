# TA-06 · 물리 기반 재질

[피처 목록](README.md) / Physically Based Materials

같은 암석도 마른 노출면, 젖은 바닥과 이끼가 덮인 면에서 빛에 다르게 반응해야 한다.

## 현재 구현과 경계

[툰드라 셰이더](../../../src/three/tundra.ts)는 표면 기울기, 상대 휘도, 젖음과 근사 광택을 합성한다. [사막 셰이더](../../../src/three/desert.ts)는 입자의 반짝임과 사광에서 밝아지는 모래, 갈라진 점토를 구별한다. [색상 편집](../../guides/world/pigments.ko.md)은 sRGB 값을 저장한다. 아래에 나열한 반사 모델 전체를 구현한 상태는 아니다.

## 입력과 출력

반사색과 선형 데이터 맵을 구분한다. 광원과 관찰 방향, 표면 법선, 수분과 피복률에서 확산·정반사 항을 구한다. 하나의 재질 세트 안에서 건조·습윤 상태를 연속적으로 전환한다.

## 기술 키워드

### 광학 모델

유전체를 기준으로 정면 반사율과 비스듬한 입사에서의 반사를 비교한다. 거칠기가 바뀔 때 에너지 손실과 과증폭을 점검한다.

`Physically Based Rendering (PBR)` · `Physically Based Shading (PBS)` · `BSDF` · `BRDF` · `BTDF` · `Cook–Torrance` · `GGX / Trowbridge–Reitz` · `Smith Masking-Shadowing` · `Fresnel–Schlick` · `Disney Diffuse` · `Oren–Nayar Diffuse` · `Multiple Scattering Compensation` · `Energy Conservation` · `Index of Refraction (IOR)` · `Dielectric F0`

### 표면 채널

실제 변위와 빛에만 영향을 주는 채널을 분리한다. 노멀의 축 방향과 높이의 단위를 기록한다.

`Base Color / Albedo` · `Roughness` · `Normal` · `Height` · `Displacement` · `Ambient Occlusion` · `Cavity` · `Bent Normal` · `Thickness` · `Porosity` · `Translucency` · `Specular Occlusion` · `Microsurface Detail`

### 복합 재질

수막과 공극, 먼지, 이끼, 눈의 피복 순서를 명시한다. 광물색은 조명을 바꾸어도 지표에 고정한다.

`Layered Material` · `Material Function` · `Material Attribute Blending` · `Wet Surface Shading` · `Water Film` · `Porous Material Shading` · `Dust Accumulation` · `Moss Coverage` · `Snow Coverage` · `Weathering` · `Surface Aging` · `Mineral Variation`

## 수용 기준

1. 백색 균일광에서 거칠기와 시야각을 바꿔 비정상적인 에너지 증가, 음수와 비유한 값을 검사한다.
2. `npm --prefix examples/studio run test:pigments`에서 색상 변경이 지형과 인스턴스를 재생성하지 않는지 확인한다. 물가의 밝기와 하이라이트 폭을 별도로 비교한다.

관련 피처 · [TA-05 실사 데이터 획득](05-acquisition.ko.md) · [TA-07 지형 재질 혼합](07-blending.ko.md) · [TA-14 자연광과 간접광](14-lighting.ko.md) · [TA-23 시네마틱 카메라와 색채](23-camera.ko.md)
