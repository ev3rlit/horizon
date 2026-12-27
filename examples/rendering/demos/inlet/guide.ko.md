# D08 · 산맥에서 물가까지

[장면](../coast.ts)은 빙하만을 내려다보는 능선에서 시작한다. **자동 이동**으로 한 번에 물가까지 가거나, **갈림 물길 → 모래톱 → 물가 걷기**로 강과 해안의 접합을 살핀다. W·S는 앞뒤, A·D는 좌우 이동이다. 드래그로 진행 방향을 바꾸고 Shift로 빠르게 걷는다. 높은 구도에서 이동 키를 누르면 지면과 평균 수면 중 더 높은 쪽의 1.67 m 위로 내려간다. **파고 변경**과 **시간대 변경**을 눌러도 지면·평균 수위·입수 횟수는 유지된다. **건조 / 초지**는 같은 좌표의 피복을 바꾼다.

갤러리 첫 화면의 [해질녘 물가](http://127.0.0.1:5198/rendering/demos/?d=08&shot=sunset)는 9번을 누른 것과 같다. 산으로 돌아가려면 1번을 누른다. 6번은 같은 시점에서 태양의 위치를 바꾼다.

## 지형과 물

[지형](./ridge.ts)은 4,096 × 3,072 m 영역을 4 m 간격으로 표본화한다. 원경 산맥은 미국 시에라네바다의 표고 자료를 돌려 배치하고 높이와 폭을 축소한 것이다. 원자료 약 31 m 간격을 장면의 8 m에 놓고 기준고도 2,390 m에 대한 차이를 0.305배로 줄인 뒤 해안 쪽으로 감쇠한다. 근경은 사행하는 두 하도와 사면, 모래톱을 별도로 생성한다. 원경과 근경을 합성한 가상의 만이다.

- 상류 수위는 바다에서 48 m 떨어진 지점부터 1 m마다 2.4 cm 높아진다. 물 표면과 보행 판정에 같은 평균 수위를 쓰고 장식 파도는 판정에서 제외한다. 지면은 렌더러와 같은 3차 보간으로 읽는다.
- 두 물길의 접선과 강둑까지의 거리로 유속을 만든다. 얕은 곳의 포말과 파도의 높이는 수심과 바람의 영향을 받는다. 이 유속장은 수량을 보존하는 유체 해석을 수행하지 않는다.
- [지표 재질](./ground.ts)은 경사·고도·수면과의 거리에 따라 기반암, 초지, 젖은 모래, 자갈, 잔설을 합성한다. [돌무더기](./talus.ts)는 시드와 지면에 고정한다. 돌에는 별도 충돌체가 없다.
- [수면 반사](./mirror.ts)는 화면의 깊이를 따라 반사 광선을 추적하고 경계에서 하늘 반사로 전환한다. 화면 밖 지형의 반사는 복원하지 않는다. 시간축 복원으로 잔물결의 깜빡임을 줄인다.

## 표고 자료와 참고 문헌

[Mapzen Terrain Tiles, AWS Open Data](https://registry.opendata.aws/terrain-tiles/)에서 2026-12-27 UTC에 Terrarium 타일 12/702/1599와 12/702/1600을 읽었다. United States 3DEP (formerly NED) and global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. [제공처와 출처 표기](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

[저장한 표본](./sierra.json)에 두 원본 URL과 SHA-256 값을 기록했다. [변환기](./source.mjs)가 RGB로 인코딩한 고도를 정수 m로 반올림해 행별 차분으로 저장한다. 데모와 테스트는 내려받은 표본을 사용한다. 원본을 다시 받을 때만 저장소 루트에서 `node examples/rendering/demos/inlet/source.mjs`를 실행한다.

빙하 유출수가 만드는 퇴적 평원의 형태는 [NASA Earth Observatory의 아이슬란드 관측](https://science.nasa.gov/earth/earth-observatory/icelands-volcanic-glacier-146116/)을 참고했다. 물길의 위치를 먼저 정하고 주변 지형을 깎아 연결하는 구성은 [Génevaux 외, Terrain Generation Using Procedural Models Based on Hydrology](https://perso.liris.cnrs.fr/eric.galin/Articles/2013-river-networks.pdf)를 참고했다.

## 검증

저장소 루트에서 두 물길의 연속성, 보행 동선과 조작에 따른 입수 횟수, 렌더링 계획 제출을 검사한다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test --test-name-pattern D08 examples/rendering/demos/gallery.test.ts examples/rendering/demos/inlet/inlet.test.ts
```

실제 화면은 `npm run demo:graphics`로 서버를 띄운 뒤 [WebGPU](http://127.0.0.1:5198/rendering/demos/?d=08&api=webgpu&h=720) 또는 [WebGL 2](http://127.0.0.1:5198/rendering/demos/?d=08&api=webgl2&h=450)에서 비교한다. 자동 이동을 시작하기 전에 **능선**에서 한 번, **물가 걷기**에서 한 번 확인하면 지면은 각각 45.10 m, −1.20 m이고 수위는 6.00 m, 0.00 m다. **파고 변경** 이후에도 입수는 1회여야 한다.
