import { device, open, checked } from './verify-device'
import type { Pose, Subject } from './verify-scene'
import { startView } from './verify-view'

let view: Awaited<ReturnType<typeof startView>>
Object.assign(globalThis, {
  openInspection: open,
  startInspection: (subject: Subject) =>
    checked(async () => {
      view = await startView(device, subject)
    }),
  drawInspection: (pose: Pose) => checked(() => view.draw(pose)),
  endInspection: () => checked(async () => view.finish()),
  closeInspection: async () => {
    await checked(() => device.idle())
    device.dispose()
  },
})
