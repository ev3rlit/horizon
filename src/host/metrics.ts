import { debugViews } from '../three/debug-pipeline'
import type { Viewport } from './viewport'
export function metrics(s: Viewport) {
  const d = s.renderer.device,
    view = s.display
  const { debugView, debugLevel, frameGraph, targetBudget, memory } = s.renderer
  const vg = s.renderer.virtualGeometry
  const flow = s.renderer.riverFlow
  const mib = (bytes: number) => (bytes / 1048576).toFixed(1)
  return [
    d.api +
      (d.software ? ' · 소프트웨어' : d.fallback ? ' · 대체 장치' : '') +
      '   ' +
      (s.fps ? s.fps + ' FPS' : '정지'),
    '내부 ' +
      s.canvas.width +
      ' × ' +
      s.canvas.height +
      ' · MSAA ' +
      (debugView === 'color' ? d.samples || 1 : 1) +
      '×',
    '창 ' + view.width + ' × ' + view.height + ' · DPR ' + view.dpr.toFixed(2),
    'CPU 제출 ' + s.stats.submitMs.toFixed(2) + ' ms',
    (d.api === 'WebGPU' ? 'GPU 패스 구간 ' : 'GPU 프레임 ') +
      (s.gpuMs === null
        ? '미측정' + (!d.timestamp ? ' · 타이머 없음' : s.renderer.timer.invalid ? ' · 무효 표본' : '')
        : s.gpuMs.toFixed(2) + ' ms'),
    ...(debugView === 'color'
      ? []
      : [
          debugViews[debugView] +
            (debugView === 'depth' ? ' · ' + Math.min(debugLevel, s.maxDepthLevel) + '단계' : ''),
        ]),
    ...(frameGraph
      ? ['그래프 ' + frameGraph.passes.length + ' 패스 · ' + frameGraph.slots + ' 타깃']
      : []),
    ...(vg
      ? [
          '가상화 · ' +
            (debugView !== 'color' ? '진단' : vg.raster) +
            (vg.reason ? ' (' + vg.reason + ')' : '') +
            ' · 상세 바위 ' +
            vg.detailed +
            ' / ' +
            vg.rocks,
          '페이지 ' +
            vg.resident +
            ' · 대기 ' +
            vg.pending +
            ' · 오류 ' +
            vg.failed +
            (vg.raster === 'direct' ? ' · 압축 버퍼 ' : ' · 색인 ') +
            mib(vg.bytes) +
            ' MiB',
          vg.raster === 'direct'
            ? 'GPU 집계 ' + vg.drawn + ' 클러스터 · ' + vg.triangles + '면'
            : '상세 클러스터 ' +
              vg.clusters +
              ' · GPU 집계 ' +
              (debugView === 'color' && vg.raster !== 'standard' ? vg.drawn : '—'),
        ]
      : []),
    ...(vg?.scans?.length
      ? [
          '실사 스캔 ' +
            vg.scans.reduce((sum, v) => sum + v.triangles, 0).toLocaleString() +
            ' / ' +
            vg.scans.reduce((sum, v) => sum + v.faces, 0).toLocaleString() +
            '면',
          '스캔 페이지 ' +
            vg.scans.reduce((sum, v) => sum + v.resident, 0) +
            ' · 압축 버퍼 ' +
            mib(vg.scans.reduce((sum, v) => sum + v.bytes, 0)) +
            ' MiB',
        ]
      : []),
    ...(vg?.terrain
      ? [
          '산악 지형 ' +
            vg.terrain.triangles.toLocaleString() +
            ' / ' +
            vg.terrain.sourceFaces.toLocaleString() +
            '면',
          '지형 슬롯 ' +
            vg.terrain.resident +
            ' / ' +
            vg.terrain.slots +
            ' · 표시용 ' +
            mib(vg.terrain.bytes) +
            ' MiB',
        ]
      : []),
    ...(vg?.micro
      ? [
          '미세 변위 ' +
            vg.micro.rocks +
            '개 · ' +
            vg.micro.triangles.toLocaleString() +
            ' / ' +
            vg.micro.limit.toLocaleString() +
            '면',
        ]
      : []),
    ...(flow
      ? [
          '물길 ' +
            flow.cells.toLocaleString() +
            '셀 · 장애물 ' +
            (flow.rockCells + flow.scanCells).toLocaleString() +
            '셀 · 잔차 ' +
            flow.residual.toExponential(1),
        ]
      : []),
    ...s.gpuPasses
      .slice(0, 3)
      .map(
        ({ name, ms, count }) => name + (count > 1 ? ' ×' + count : '') + '   ' + ms.toFixed(2) + ' ms',
      ),
    ...(s.following
      ? ['지표 추적 ' + s.engine.manual!.clearance!.toFixed(2) + ' m · ' + s.speed + ' m/s']
      : []),
    '월드 로드 ' + s.generation.toFixed(1) + ' ms',
    s.stats.calls + ' draws · ' + s.stats.triangles.toLocaleString() + ' tris',
    s.stats.textures + ' textures · ' + s.stats.geometries + ' geometries',
    'Three 추적 ' + mib(memory.total) + ' MiB',
    '타깃 추정 ' +
      mib(targetBudget.total) +
      (targetBudget.limit === undefined ? '' : ' / ' + mib(targetBudget.limit)) +
      ' MiB',
    'WebGPU ' + d.webgpu + ' · 컴퓨트 ' + (d.compute ? '지원' : '미지원'),
    '깊이 ' + (d.reversedDepth ? 'Reversed Z' : '표준 Z'),
    '최대 텍스처 ' + d.maxTexture + ' · 색상 타깃 ' + d.maxAttachments,
    d.name,
  ]
}
