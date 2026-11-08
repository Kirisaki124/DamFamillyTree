import type { Layout, Orientation } from '../lib/layout.ts'
import { linkPath } from '../lib/layout.ts'
import { PersonCard } from './PersonCard.tsx'

interface Props {
  layout: Layout
  orientation: Orientation
  collapsed: Set<string>
  selectedId?: string | null
  pathIds?: Set<string>
  onSelect?: (id: string) => void
  onToggle?: (id: string) => void
}

const noop = () => {}
const EMPTY = new Set<string>()

/** Links + person cards. Shared by the on-screen view and the PDF export. */
export function TreeGraphic({ layout, orientation, collapsed, selectedId = null, pathIds = EMPTY, onSelect = noop, onToggle = noop }: Props) {
  return (
    <>
      <g className="links">
        {layout.links.map(({ s, t }) => {
          const hl = pathIds.has(s.p.id) && pathIds.has(t.p.id)
          const br = t.p.branch < 0 ? 'br-x' : `br-${t.p.branch % 8}`
          return <path key={t.p.id} className={`link ${br}${hl ? ' hl' : ''}`} d={linkPath(s, t, orientation)} />
        })}
      </g>
      <g className="nodes">
        {layout.nodes.map(({ p, x, y }) => (
          <PersonCard
            key={p.id}
            person={p}
            x={x}
            y={y}
            orientation={orientation}
            collapsed={collapsed.has(p.id)}
            selected={p.id === selectedId}
            onPath={pathIds.has(p.id)}
            onSelect={onSelect}
            onToggle={onToggle}
          />
        ))}
      </g>
    </>
  )
}
