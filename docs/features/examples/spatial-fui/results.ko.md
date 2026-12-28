# Spatial FUI 렌더 결과

사용자가 제공한 정지 화면 1~3과 같은 해상도로 캡처했다. 원본은 구도와 재질 비교에만 사용했다. 실행 중에는 [메시와 카메라](../../../../examples/rendering/spatial-fui/scene.ts), [인쇄용 텍스처](../../../../examples/rendering/spatial-fui/print.ts), [Everlight 렌더 선언](../../../../examples/rendering/spatial-fui/render.ts)으로 화면을 만든다.

| 시점 | 원본 | WebGPU 캡처 | 대조 결과 |
| --- | --- | --- | --- |
| 1 | [805×981](references/01-strands.png) | [표면 신호선](renders/webgpu-1.png) | 파우치 표면을 따라 흰 선이 휘고 파이프 뒤로 가려진다. 기포가 원본보다 불규칙하고 신호선 오른쪽의 굴곡이 크다. |
| 2 | [817×1044](references/02-rack.png) | [배열](renders/webgpu-2.png) | 같은 파우치가 여러 단에 반복된다. 중앙 은박의 비중이 크고 배관의 간격과 각도가 다르다. |
| 3 | [816×1172](references/03-foil.png) | [은박 등고선](renders/webgpu-3.png) | 흰 등고선과 무지갯빛 반사가 겹친다. 주름과 선 모양은 절차적으로 계산하며 실제 필름의 다층 굴절은 근사했다. |

## 실행

저장소 루트에서 다음 명령으로 [독립 실행본](http://127.0.0.1:5187/)을 연다. 에디터의 **월드 열기 → Spatial FUI**에서도 [같은 화면](../../../../examples/rendering/spatial-fui/project.tsx)을 사용한다.

```sh
node_modules/.bin/vite --config examples/rendering/spatial-fui/vite.config.ts
```

숫자 1~3으로 시점을 고르고 드래그로 회전하거나 휠로 확대한다. Space로 정지하고 화면을 더블클릭하거나 E를 누르면 `film.skin`의 입력을 바꿀 수 있다. R로 시점과 입력값을 복원한다. 2번은 신호선을 숨기므로 법선 강도만 조절한다. 정지 이미지에서 알 수 없는 선의 이동과 밝기 변화는 예제에서 설정한 동작이다.

## 검증 기록

- **통과** — 메시, 카메라, 두 셰이더 언어의 렌더 명령 검사 4건. 예제와 에디터 타입 검사, 예제 빌드.
- **통과** — Chrome 159.0.8154.113의 SwiftShader에서 독립 실행본은 WebGPU, 에디터는 WebGL 2로 캡처했다. 시점 전환, 회전·확대 입력, 재생, 정지 상태에서 3번의 `signal.density`를 10에서 11로 바꾼 뒤 원복을 확인했다. 중앙 323×452 영역이 변경 후 달라지고 원복 후 일치했다.
- **두 출력 비교** — 정지한 첫 프레임에서 전체 RGB 채널의 평균 절대 차이는 255점 척도로 각각 0.053, 0.077, 0.085였다. 이 수치는 두 실행 경로 간 차이만 측정한다.
- **미실행** — 하드웨어 GPU 실기와 프레임 성능 측정, 외부 관찰자 평가. 원본의 재질과 구도를 완전히 일치시키는 수준에는 미달한다.

서버 실행 중 다음 명령으로 같은 입력을 재현한다. 에디터를 다른 포트로 실행했다면 마지막 URL을 바꾼다.

```sh
node --import tsx --test examples/rendering/spatial-fui/scene.test.ts
FUI_SOFTWARE=1 node --import tsx examples/rendering/spatial-fui/capture.mjs webgpu
FUI_SOFTWARE=1 node --import tsx examples/rendering/spatial-fui/capture.mjs webgl2 artifacts/spatial-fui-check 'http://127.0.0.1:5188/?sample=spatial-fui'
```
