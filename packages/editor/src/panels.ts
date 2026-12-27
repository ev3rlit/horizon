/**
 * Compose a portable UI and its editor observation plan without loading a live editor.
 * @module
 */
import { z } from 'zod'
import { attempt, type Result, type SourcePath } from 'everlight-engine/result'
import { checkBundle } from './bound-source/bundle.js'
import { checkPlan } from './bound-source/plan.js'
import { ports } from './bound-source/ports.js'
import { freeze, key, parse, portable, reject } from './bound-source/validation.js'
import type { BoundPanel, PanelPorts, Plan } from './bound-source/types.js'
export type * from './bound-source/types.js'

const source = z.strictObject({
  kind: z.literal('everlight.panel'),
  schema: z.literal(1),
  id: key,
  version: z.int().positive(),
  title: z.string().trim().min(1).max(64),
  size: z.tuple([z.number().min(160).max(4096), z.number().min(120).max(4096)]),
  plan: z.unknown(),
  bundle: z.unknown(),
})

function checked(data: unknown, at: SourcePath): BoundPanel {
  const item = parse(source, data, 'panel.schema', at)
  const plan = checkPlan(item.plan, [...at, 'plan'])
  const bundle = checkBundle(item, plan, ports(plan), [...at, 'bundle'])
  return freeze({ ...item, plan, bundle })
}

/**
 * Derive the inputs, local outputs and editor requests for a UI tool.
 * A missing or mismatched dependency returns panel.plan. No live values are read.
 * @example panelPorts({reads:{revision:{op:'document.revision'}}})
 */
export function panelPorts(plan: Plan): Result<PanelPorts> {
  return attempt(
    () => {
      portable(plan, ['plan'])
      return ports(checkPlan(plan, ['plan']))
    },
    'validation',
    'panel.plan',
  )
}

/**
 * Check one UI tool against its plan and lock. The detached result grants no permissions.
 * @example defineBoundPanel({kind:'everlight.panel',schema:1,id:'overview',version:1,title:'Overview',size:[320,200],plan,bundle})
 */
export function defineBoundPanel(source: BoundPanel): Result<BoundPanel> {
  return readBoundPanel(source)
}

/**
 * Verify a single external panel object and all its reachable UI dependencies before registration.
 * Host access and release approval are checked again at mount time.
 * @example readBoundPanel(library.boundPanels[0])
 */
export function readBoundPanel(data: unknown): Result<BoundPanel> {
  return attempt(
    () => {
      portable(data, [])
      return checked(data, [])
    },
    'validation',
    'panel.schema',
  )
}

/**
 * Validate a nonempty set of distinct panel versions and write a portable library v2 JSON file.
 * Drafts, host instances and permissions are never part of the file.
 * @example writePanelKit([overview])
 */
export function writePanelKit(panels: readonly BoundPanel[]): Result<string> {
  return attempt(
    () => {
      const library = {
        kind: 'everlight.library',
        version: 2,
        panels: [],
        canvases: [],
        requires: { panels: [], canvases: [] },
        inputs: [],
        boundPanels: panels,
      }
      portable(library, [])
      if (!Array.isArray(panels) || panels.length < 1 || panels.length > 256)
        reject('panel.schema', ['boundPanels'])
      const ids = new Set<string>()
      const boundPanels = panels.map((entry, i) => {
        const panel = checked(entry, ['boundPanels', i])
        const address = panel.id + '@' + panel.version
        if (ids.has(address)) reject('panel.schema', ['boundPanels', i, 'id'])
        ids.add(address)
        return panel
      })
      return portable({ ...library, boundPanels }, [])
    },
    'validation',
    'panel.schema',
  )
}
