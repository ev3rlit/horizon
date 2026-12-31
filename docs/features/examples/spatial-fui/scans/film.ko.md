# 공간 스캔 고화질 정지 렌더

| 같은 근접 카메라에서 본 기존 모델 | 외장판과 사광을 적용한 모델 | 햇빛 방향만 반대로 바꾼 모델 |
| --- | --- | --- |
| ![기존 형상](renders/film/02-detail-live.png) | ![오른쪽에서 오는 햇빛](renders/film/02-detail.png) | ![왼쪽에서 오는 햇빛](renders/film/02-detail-sun.png) |

왼쪽과 가운데는 형상, 재질, 조명, 후처리가 함께 달라진다. 조명만 비교하려면 가운데와 오른쪽에서 어깨 위의 빗면과 판 아래의 그림자를 본다. 두 사진의 스캔 진행률은 64%로 같다. [시안](plan.ko.md)은 구도를 대조할 때만 보았다. 캡처에는 시안의 픽셀이나 외부 텍스처가 들어가지 않는다.

| 전경 | 기존 모드 | 고화질 정지 화면 |
| --- | --- | --- |
| 거대 구조물 | [실시간](renders/01-structure.png) | [1024×1536](renders/film/01-structure.png) |
| 검은 사막 | [실시간](renders/02-desert.png) | [1939×811](renders/film/02-desert.png) |

## 직접 비교하기

[독립 실행 방법](results.ko.md#자유-시점과-신호-편집)에 따라 서버를 켜고 [부유체 근접](http://127.0.0.1:5191/?view=2&detail=1&quality=film&samples=12), [사막 전경](http://127.0.0.1:5191/?view=2&quality=film&samples=12), [구조물](http://127.0.0.1:5191/?view=1&quality=film&samples=12)을 연다. 에디터에서는 두 공간 스캔 예제 중 하나를 고른 뒤 **실시간 화면**을 누른다.

- **F**로 시각과 시점을 유지한 채 실시간 모드와 고화질 모드를 전환한다. **E**로 편집 패널을 열면 누적 횟수가 보인다. 시작 URL의 `samples`는 1~128, 기본값은 32다.
- **L**로 햇빛의 좌우 방향만 뒤집고 한 번 더 눌러 되돌린다. **G**는 스캔 신호를 켜거나 끈다. **R**은 카메라와 신호, 광원 방향을 초기화한다.
- **Space**로 재생할 때는 매 프레임 1회 계산한다. 정지하면 카메라와 시각을 고정하고 누적한다. 시점, 크기, 진행률, 조명, 신호 강도나 선 밀도를 바꾸면 이전 표본을 버린다.

## 무엇이 바뀌었나

- [부유체 외장](../../../../../examples/rendering/spatial-scan/emitter.ts)은 Everlight의 `extrudeMesh`와 `mergeMeshes`를 쓴다. 양쪽 날개를 합쳐 삼각형 144개에서 1,328개로 늘었다. 판의 앞면과 모따기, 안쪽 면 경계에서 정점을 분리하고, 판을 기울인 뒤 삼각형 면적으로 가중한 법선을 다시 구한다. 광원 틈과 바깥 판의 단차가 실제 모델에 있다.
- [표면 셰이더](../../../../../examples/rendering/spatial-scan/filmSurfaces.ts)는 마모, 침식, 미세한 홈에 따라 바탕색, 거칠기, 금속성, 법선을 바꾼다. 넓은 면은 거칠게, 노출된 가장자리는 조금 더 밝게 설정했다. 사막의 모래 먼지와 수직 통로의 빛줄기는 관찰 방향을 따라 밀도를 여러 번 계산한다.
- [두 장면의 렌더 선언](../../../../../examples/rendering/spatial-scan/film.ts)은 엔진의 표면 반사 함수(GGX, Smith, Schlick, Burley), 블룸, 렌즈 효과와 AgX를 합성한다. 예제는 광원 방향을 바꿔 가며 2048² 깊이 지도를 만들고, 표면 및 매질의 가시성, 화면 깊이에 따른 접촉부 음영과 서브픽셀 표본의 선형 평균을 계산한다. 후처리는 누적 버퍼 밖에서 수행한다.
- 구조물은 안쪽 벽과 배관, 교량 부재를 추가했다. 사막은 824×692로 분할한 모래 표면과 자갈 1,400개를 더했다. 바위와 눈금은 지형과 같은 높이 함수를 따른다. 기존 [스캔 진행 규칙](../../../../../examples/rendering/spatial-scan/render.ts)은 유지했다.

## 고정 입력 검사

**03 구현과 04 화면 비교**에서 부유체의 넓은 판에 임의의 삼각형 경계가 보이지 않고, 측면과 모서리에서 재질 차이를 읽을 수 있는지 확인했다. 근접 시점에서 벌어진 외장판 끝과 발광부의 네모난 단면을 수정했다. 같은 구도에서 양쪽 외장판의 명암이 햇빛에 반응하고 입력 원복 후 차이 기준을 넘는 픽셀이 없으면 비교를 마친다.

**05 교차 검증**

- **표현 품질과 재사용 통과 범위**는 두 정지 구도 및 근접 조명 비교다. Chrome 159.0.8154.113의 SwiftShader WebGPU에서 고화질 PNG는 픽셀당 12회 누적했다. 근접 비교는 950×1330이다. 햇빛만 반전하자 왼쪽 어깨의 표시 밝기는 86.19에서 194.37로, 오른쪽은 128.47에서 82.56으로 변했다. 왼쪽 (320,637), 오른쪽 (596,622)에서 가로 17, 세로 33픽셀씩 8비트 sRGB에 0.2126 R + 0.7152 G + 0.0722 B를 적용한 평균이다. 광원 원복 후 RGB 절대 차이 합이 12를 넘는 픽셀은 0개였다.
- **동작 검사**에서 공간 스캔과 은박 예제의 테스트 15건, 예제 및 에디터 타입 검사와 프로덕션 빌드가 통과했다. 두 빌드에 큰 번들 경고가 있었다. 독립 실행본의 SwiftShader WebGPU와 에디터의 SwiftShader WebGL 2에서 두 장면의 진행률과 신호 강도 변경, 원복, 카메라 조작과 전환을 확인했다. WebGPU에서 F로 실시간 모드를 거쳐 고화질로 돌아온 경우에도 RGB 절대 차이 합이 12를 넘는 픽셀은 0개였다.
- **미실행** 항목은 이번 모드의 하드웨어 성능 측정과 독립 관찰자 평가다. 다른 작업이 GPU를 사용해 소프트웨어 경로로 검증했다. 이번 결과는 정지 화면 비교이며 [이전 영상](results.ko.md)은 실시간 모드로 촬영했다. Blender Cycles나 다중 반사 경로 추적은 사용하지 않았다. 하늘과 모래의 반사광, 중앙 발광부가 주변에 주는 빛은 근사했다.

### 재현 명령

저장소 루트에서 예제 서버를 켜고 실행한다. 컴퓨터의 하드웨어 GPU를 쓰려면 장치가 비어 있을 때 `FUI_SOFTWARE=1`을 생략한다.

```sh
node --import tsx --test examples/rendering/spatial-scan/*.test.ts examples/rendering/spatial-fui/scene.test.ts
FUI_SOFTWARE=1 node --import tsx examples/rendering/spatial-scan/capture.mjs webgpu artifacts/scan-film/final 'http://127.0.0.1:5191/?quality=film&samples=12' quick
FUI_SOFTWARE=1 node --import tsx examples/rendering/spatial-scan/capture.mjs webgpu artifacts/scan-film/old 'http://127.0.0.1:5191/?detail=1' quick 2
FUI_SOFTWARE=1 FUI_RESTORE=1 node --import tsx examples/rendering/spatial-scan/capture.mjs webgpu artifacts/scan-film/headFinal 'http://127.0.0.1:5191/?quality=film&detail=1&samples=12' quick 2
FUI_SOFTWARE=1 FUI_SCALE=0.5 node --import tsx examples/rendering/spatial-scan/capture.mjs webgpu artifacts/scan-film/webgpuCheck 'http://127.0.0.1:5191/?quality=film&samples=2' full
```
