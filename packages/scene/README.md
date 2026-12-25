# @everlight/scene

[장면 선언](../../docs/guides/presentation/scene.ko.md)을 WebGL로 그리는 Three.js 어댑터입니다. [여우숲 수호전](../../examples/foxglove/README.md)이 사용합니다. 저장소 안에서만 쓰는 비공개 패키지입니다.

| 파일                                   | 역할                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------- |
| [scene.ts](src/scene.ts)               | 컴파일한 장면 계획을 화면에 그리는 `webglScene`과 `mountScene`                      |
| [scene-shader.ts](src/scene-shader.ts) | 장면에 등록한 GLSL 프로그램 검사와 연결                                             |
| [modeling.ts](src/modeling.ts)         | [모델 선언](../../docs/guides/presentation/modeling.ko.md)을 Three.js 도형으로 변환 |
| [camera.ts](src/camera.ts)             | 투영 계획을 Three.js 카메라에 적용                                                  |
| [render-graph.ts](src/render-graph.ts) | 패스의 의존성과 렌더 타깃 재사용 계산                                               |

`camera.ts`와 `render-graph.ts`는 [기존 실시간 렌더러](../../src/three/renderer.ts)도 가져다 씁니다. 실제 WebGL 장치를 쓰지 않는 검사는 저장소 루트의 `tests/scene.test.ts`와 `tests/render-graph.test.ts`에 있습니다.

```sh
npm --prefix packages/scene run check
```
