import assert from 'node:assert/strict'
import { projectMarkers } from 'everlight-engine/interface'

// One independent input. Only the values change. Depth visibility and clip coordinates are fixed.
export function markerSample({ beforeUpdate, afterFrame } = {}) {
  const box = { left: 0, top: 0, width: 1200, height: 800 }
  const markers = Array.from({ length: 1000 }, (_, index) => ({
    id: String(index),
    target: 'Scout',
    basis: 'v0',
    ratio: 0,
    clip: [((index % 10) - 4.5) / 5, ((Math.floor(index / 10) % 10) - 4.5) / 5, 0, 1],
    occluded: index >= 100,
  }))
  const frames = []
  beforeUpdate?.()
  for (let i = 1; i <= 8; i++) {
    const calls = new Uint16Array(markers.length)
    for (const [index, marker] of markers.entries()) {
      marker.ratio = ((index + i) % 100) / 100
      marker.basis = 'v' + i
    }
    const frame = projectMarkers(markers, box, 0.2, (command) => calls[Number(command.id)]++)
    if (i === 8) afterFrame?.()
    assert.equal(frame.total, 1000)
    assert.equal(frame.below, 200)
    assert.equal(frame.commands.length, 100)
    for (const count of calls.slice(0, 100)) assert.equal(count, 1)
    for (const [index, command] of frame.commands.entries()) {
      assert.equal(command.id, String(index))
      assert.equal(command.basis, markers[index].basis)
      assert.equal(command.ratio, markers[index].ratio)
    }
    frames.push({
      frame: i,
      observations: frame.total,
      below: frame.below,
      visibleCommands: calls.slice(0, 100).reduce((n, x) => n + x, 0),
      occludedCommands: calls.slice(100).reduce((n, x) => n + x, 0),
    })
  }
  return {
    frames,
    visibleCommands: frames.reduce((n, x) => n + x.visibleCommands, 0),
    occludedCommands: frames.reduce((n, x) => n + x.occludedCommands, 0),
  }
}
if (import.meta.main) console.log(JSON.stringify(markerSample(), null, 2))
