# D06 · 채광창과 붉은 벽

[전시실 열기](http://127.0.0.1:5198/rendering/demos/?api=webgpu&d=D06&h=1080) · [경로 추적 수치와 한계](report.ko.md)

| 이전 전시실 | 새 전시실 |
| --- | --- |
| ![이전 WebGPU 전시실](before.jpg) | ![새 WebGPU 전시실](after.jpg) |

두 이미지 모두 Chrome WebGPU에서 960×540으로 렌더한 시작 화면이다. 같은 화면 영역을 캡처했으며 카메라와 구도도 함께 바뀌었다.

## 전시실 둘러보기

- **WASD**로 전시실을 걷고 드래그나 방향키로 시선을 돌린다. 벽과 주요 전시물 주변의 충돌 범위는 근사값이다. **8**을 누를 때마다 전경, 도자기 구, 금속 표면, 정물 순서로 이동한다.
- 도자기 구 시점에서 **2**로 가벽을 이동하고 **9**로 벽 색만 교체한다. **3**을 눌러 직접광만 남긴 뒤 다시 눌러 간접광을 복원한다.
- 거울 구 가까이에서 **1**로 천창을 닫는다. 격자 그림자가 사라지고 전시 조명이 남는다. 구에서 반대편 출입문과 빛이 들어오는 천창을 함께 확인한다.
- **4**는 프로브 반사 횟수, **5**는 화면 공간 및 바닥 접촉음영, **6**은 체적광, **7**은 프로브 확산광을 바꾼다. **7**로 확산광을 끄면 하늘 조명이 대체한다.

## 제작과 확인

세 아치는 같은 곡선 단면을 압출하고 가장자리를 깎아 깊이와 그림자가 생기게 만들었다. 금속 띠의 굵기와 비틀림은 매개변수 곡면으로 정의했다. 화병과 받침대는 회전 단면, 가지는 관 메시, 잎은 두께가 있는 곡면이다. 카메라의 뒤쪽 출입문도 실제 메시다. 거울 구 위에서 프로브를 캡처하자 반사면 아래가 자신의 상으로 가려졌다. 프로브를 구 중심으로 옮겨 뒷면 제거로 이 중복을 피했다.

바닥과 계단의 윗면은 고정 전시물과 가까울수록 촘촘하게 나눴다. 정점별로 위쪽 반구에서 구체가 가리는 투영 면적을 구해 스캔 재질의 가림 값에 곱한다. 기단과 화병은 구체로 근사하고 벽 근처는 거리에 따라 감쇠한다. 이 정적 마스크는 가벽을 추적하지 않는다. AO를 끄면 같은 크기의 평면 타일로 돌아간다. 실시간 반사에는 공간별 세부 오차가 남고, 국소 조명에 의한 모든 접촉 그림자를 재현하지는 않는다.

검증에는 [공통 WebGPU 검사](../verify.mjs)에서 채광창 열기·닫기, 가벽 이동, 시점 전환과 직접광 모드를 사용했다. 1080p에서도 네 시점과 이동, 좌우 회전, AO 전환을 별도로 확인했다. 저장소 루트에서 예제 서버를 실행한 상태로 아래 두 명령을 쓸 수 있다.

```sh
node examples/rendering/demos/verify.mjs webgpu 6 540
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test --test-name-pattern=D06 examples/rendering/demos/gallery.test.ts examples/rendering/demos/reference/room.test.ts
```

## 출처

- [킴벨 미술관의 루이스 칸 건물](https://kimbellart.org/art-architecture/architecture/kahn-building)은 천창과 둥근 천장이 빛을 나누는 방식, 트래버틴과 참나무의 대비를 살필 때 참고했다. D06에는 직사광이 움직이는 평천장과 세 개의 벽감을 설계했다.
- [메트로폴리탄 미술관의 Single Form 해설](https://www.metmuseum.org/art/collection/search/777685)은 청동 표면과 수직 조각의 비례를 검토할 때 참고했다. 전시실과 조각 메시를 코드로 직접 만들었으며 미술관의 사진이나 작품 모델은 포함하지 않았다.
- 스캔 재질은 Poly Haven의 [White Plaster 02](https://polyhaven.com/a/white_plaster_02), [Concrete Floor](https://polyhaven.com/a/concrete_floor), [Wooden Planks](https://polyhaven.com/a/wooden_planks)를 [공통 재질 모듈](../scanned.ts)에서 적용한다. 벽감과 바닥은 콘크리트 스캔에 따뜻한 바탕색을 입혀 석회암의 색조를 냈다.
