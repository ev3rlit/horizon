# @everlight/game-ui

[게임 UI 선언](../../docs/guides/presentation/game-ui.ko.md)을 화면에 그리는 어댑터입니다. 저장소 안에서만 쓰는 비공개 패키지입니다.

| 파일                                   | 역할                                                   |
| -------------------------------------- | ------------------------------------------------------ |
| [react.tsx](src/react.tsx)             | JSX로 쓴 위젯을 엔진의 UI 화면에 연결하는 React 렌더러 |
| [canvas.ts](src/canvas.ts)             | UI 화면을 Canvas 2D에 그리고 입력을 전달               |
| [vfx.ts](src/vfx.ts)                   | 입자와 접촉 연출을 Canvas 2D에 재생                    |
| [presentation.ts](src/presentation.ts) | 연출 이벤트를 소리와 화면 효과로 재생                  |
| [media.ts](src/media.ts)               | 이미지, 글꼴과 소리를 불러오고 해제                    |

견본 HUD는 [`works/weather-hud.tsx`](../../works/weather-hud.tsx)와 [`works/impact-hud.tsx`](../../works/impact-hud.tsx)에 있습니다. 테스트는 루트의 `tests/ui-*.test.tsx`입니다.

```sh
npm --prefix packages/game-ui run check
npm run test:ui
```
