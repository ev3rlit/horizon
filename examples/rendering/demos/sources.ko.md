# 실시간 데모에 사용한 외부 자료

## D22 · BASALT REACH

[섭지코지 해안 사진](https://access.visitkorea.or.kr/ms/detail.do?cotId=c2125cd6-ed53-430f-b6be-4f04a8b4a032)에서 절벽에서 떨어져 나온 바위와 끊어지는 포말을, [가을 억새 사진](https://v.daum.net/v/F4KNuE7v15?f=p)에서 역광을 받은 이삭과 그늘진 줄기의 색 차이를 관찰했다. 두 사진은 비교에만 썼다.

절벽과 돌에는 [Rock Face와 Rock Ground 02의 색상·법선 맵](sources.json)을, 초지와 잎에는 [D21에서 사용한 지표와 잎 표면](../meadow/NOTICE.txt)을 썼다. [이삭과 원경 군락](../basalt/materials.ts)은 시드로 생성한다. [미리보기](../basalt/preview.jpg)는 1번 카메라에서 렌더링한 화면이다.

## D21 · VAST WILDERNESS

[사용한 표면 사진과 출처](../meadow/NOTICE.txt)에 수피, 지표, 낙엽과 항공 시점용 원본의 주소와 해시를 기록했다. [수목의 모양과 가지 배치](../meadow/bake-woodland.mjs)는 시드로 재생성한다. 사용자가 제시한 기준 사진은 구도와 색을 대조할 때만 보았다.

## 표면과 형상

[Poly Haven 이용 조건](https://polyhaven.com/license)에 따라 CC0로 배포된 원본 자산을 워크트리에 포함했다. 플레이 중 외부 사이트에 연결하지 않는다. [파일별 배포 주소와 SHA-256](sources.json)으로 원본 버전을 확인할 수 있다. 1K는 한 변이 1,024픽셀인 소스 맵 크기다. 표시 해상도는 갤러리에서 따로 바꾼다.

| 원본 | 사용 위치 | 관찰할 부분 |
| --- | --- | --- |
| [Rock Face](https://polyhaven.com/a/rock_face) | D01 주상절리, D04 산, D05 현무암, D19·D20 암석 | 층리, 균열 방향과 수직면의 거칠기 |
| [Rock Ground 02](https://polyhaven.com/a/rock_ground_02) | D01 계단 아래, D04 풀밭, D20 배후 지면 | 잔돌과 흙의 명암 변화 |
| [Mossy Rock](https://polyhaven.com/a/mossy_rock) | D01, D05, D19·D20 | 이끼와 암석의 불균일한 색 |
| [Sand 02](https://polyhaven.com/a/sand_02) | D19 | 물가로 진입할 때 젖은 모래의 거칠기 변화 |
| [White Plaster 02](https://polyhaven.com/a/white_plaster_02) | D04~D06, D19·D20 건축 | 표면의 미세한 기복과 빛의 방향 |
| [Concrete Floor](https://polyhaven.com/a/concrete_floor) | D05 기단, D06 석재, D07 바닥 | 기단과 계단의 재질 차이 |
| [Wooden Planks](https://polyhaven.com/a/wooden_planks) | D01, D04~D06, D10, D19·D20 | 버팀목, 루버와 부두의 결 |
| [Rusty Metal](https://polyhaven.com/a/rusty_metal) | D04, D19·D20 | 지붕과 강판의 마모 |
| [Rock Face 02](https://polyhaven.com/a/rock_face_02), [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) | D01 | [엔진의 glTF 로더](../../../packages/rendering/src/scene/gltf.ts)가 읽은 바위와 암벽이다. 원본 glTF는 [페이지 빌드](outcrop/build.ts)에 사용한다. 실행 중에는 [페이지 디렉터리](outcrop/pages/manifest.json)와 필요한 메시 파일, 원본 텍스처를 읽는다. |

[재질 구성](scanned.ts)은 표면의 기준색을 유지하면서 스캔의 밝기 분산과 채도를 입힌다. 색상 맵은 sRGB로 읽고 노멀과 ARM은 선형으로 읽는다. ARM의 R과 G는 각각 가림과 거칠기에 쓰며 금속성은 장면의 재질 선언에서 가져온다. 서로 다른 크기의 암벽과 계단에 투영할 때는 미터 단위로 세 방향에서 표본을 얻고, 기하 법선의 방향에 따라 섞는다. 각 투영의 노멀 맵은 같은 접평면에 모은다. 표면 방위에 따른 물리적 반응과 거칠기는 [Filament 재질 문서](https://google.github.io/filament/main/materials.html)를 참조했다. D01의 육각 주상절리와 사람이 다닐 수 있는 동선은 [Giant’s Causeway](https://www.nationaltrust.org.uk/visit/northern-ireland/giants-causeway) 사진을 참고했다.

## 표고

[Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)의 Terrarium 12/702/1599와 12/702/1600을 썼다. [출처 지침](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)에 따른 크레딧은 3DEP data courtesy of the U.S. Geological Survey. 미국 정부의 해당 표고 데이터는 미국 내 저작권 보호 대상에서 제외된다. [입력 파일의 주소와 해시](inlet/sierra.json), [높이 변환](inlet/source.mjs), [장면용 합성과 축척](inlet/ridge.ts)을 함께 보관한다. D04, D08, D19, D20의 원경에는 표고를 재배치해 사용했다. 산과 수로, 건물, 길이 함께 있는 지형은 예제에 맞춰 구성했다. 지도나 실제 지역을 재현한 데이터로 쓸 수 없다.
