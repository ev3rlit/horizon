/** Only a resource-pressure probe may record this exact warning as an observed
 * failure. All other warning types continue to fail the shared GPU guard. */
import type { Page } from '../gpu-page'
export const pressure = /^WARNING: Too many active WebGL contexts\. Oldest context will be lost\.$/
export function observePressure(page: Page) {
  const warnings: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'warning' && pressure.test(message.text())) warnings.push(message.text())
  })
  return warnings
}
