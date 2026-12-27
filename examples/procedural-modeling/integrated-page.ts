import { checked, device } from './verify-device'
import { probe } from './p2-page'
import { openInspection, type Subject, type Route } from './integrated-scene'
let view: Awaited<ReturnType<typeof openInspection>>
let observation: unknown
Object.assign(globalThis, {
  startDevice: probe,
  setup: ([subject, route]: [Subject, Route]) =>
    checked(async () => {
      view = await openInspection(device, subject, route)
    }),
  advance: (tick: number) =>
    checked(async () => {
      const { observation: report, ...frame } = await view.draw(tick)
      observation = report
      return frame
    }),
  observation: () => JSON.stringify(observation),
  release: () => checked(async () => view.finish()),
  finishDevice: async () => {
    await checked(() => device.idle())
    device.dispose()
  },
})
