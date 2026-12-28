import { hierarchy, tree } from 'd3-hierarchy'
import type { Person } from '../types.ts'

export const CARD_W = 184
export const CARD_H = 66
const GAP_X = 22 // between siblings
const GAP_Y = 54 // between generations

export type Orientation = 'vertical' | 'horizontal'

export interface Placed {
  p: Person
  x: number
  y: number
}

export interface Layout {
  nodes: Placed[]
  links: { s: Placed; t: Placed }[]
  pos: Map<string, Placed>
  /** Bounds of card centres. */
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
}

/**
 * Positions every visible person (children of collapsed people are skipped).
 * `childrenOf` can narrow whose children are drawn (used by the PDF export).
 */
export function computeLayout(
  root: Person,
  collapsed: Set<string>,
  orientation: Orientation,
  childrenOf: (p: Person) => Person[] = (p) => p.children,
): Layout {
  const vertical = orientation === 'vertical'
  const h = hierarchy(root, (p) => (collapsed.has(p.id) ? null : childrenOf(p)))
  const laid = tree<Person>()
    .nodeSize(vertical ? [CARD_W + GAP_X, CARD_H + GAP_Y] : [CARD_H + GAP_X, CARD_W + GAP_Y + 30])
    .separation((a, b) => (a.parent === b.parent ? 1 : 1.18))(h)

  const nodes: Placed[] = laid.descendants().map((n) => ({ p: n.data, x: vertical ? n.x : n.y, y: vertical ? n.y : n.x }))
  const pos = new Map(nodes.map((n) => [n.p.id, n]))
  const links = laid.links().map((l) => ({ s: pos.get(l.source.data.id)!, t: pos.get(l.target.data.id)! }))
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const n of nodes) {
    minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x)
    minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y)
  }
  return { nodes, links, pos, bounds: { minX, maxX, minY, maxY } }
}

/** Size of the drawing in px, including whole cards (and the toggle pill hanging off the last row). */
export function layoutSize(l: Layout): { width: number; height: number } {
  const { minX, maxX, minY, maxY } = l.bounds
  return { width: maxX - minX + CARD_W + 20, height: maxY - minY + CARD_H + 20 }
}

export function linkPath(s: Placed, t: Placed, orientation: Orientation): string {
  if (orientation === 'vertical') {
    const y1 = s.y + CARD_H / 2
    const y2 = t.y - CARD_H / 2
    const my = y1 + (y2 - y1) / 2
    return `M${s.x},${y1}V${my}H${t.x}V${y2}`
  }
  const x1 = s.x + CARD_W / 2
  const x2 = t.x - CARD_W / 2
  const mx = x1 + (x2 - x1) / 2
  return `M${x1},${s.y}H${mx}V${t.y}H${x2}`
}
