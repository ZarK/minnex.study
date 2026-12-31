import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import type { GraphNode, GraphScope } from '../../domain/graph'
import { edgeClassDash, hasRenderableArtwork, nodeInitials, nodeKindStyle } from '../../components/graph/relationship-style'
import { mergeClassNames } from '../../components/merge-class-names'
import {
  DIAGRAM_LIMIT,
  RING_MIN_WIDTH,
  diagramSummary,
  egoLayout,
  neighbourLinks,
  relationshipWords,
  type Connection,
  type DiagramPoint,
} from './connections-model'

export interface ConnectionsDiagramProperties {
  className?: string
  // Everyone shown, closest first; the diagram draws the first DIAGRAM_LIMIT.
  connections: readonly Connection[]
  focus: GraphNode
  focusName: string
  onSelect: (entityId: string) => void
  // The loaded connections, for the lines between two names around the centre.
  scope: Pick<GraphScope, 'nodes' | 'edges'>
  selectedId: string | null
}

const FOCUS_DISC = 64
const NAME_DISC = 48
// The dashed "mentioned together" line, the same rhythm the Key shows.
const MENTIONED_TOGETHER_DASH = edgeClassDash('reference-derivation').join(' ')

function midpoint(from: DiagramPoint, to: DiagramPoint): DiagramPoint {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
}

// One person or place at the centre and up to twelve names around it, each joined to the
// centre by one line: solid for a relationship a source states, dashed for names that are only
// mentioned together. Lines between two names around the centre appear only while one of them
// is pointed at, focused, or selected, and only for stated relationships, each with its words
// ("Mother of Isaac"). Every name is a real button with its full name under its monogram, so
// the diagram works by keyboard and screen reader; the List is its complete equivalent.
export function ConnectionsDiagram({ className, connections, focus, focusName, onSelect, scope, selectedId }: ConnectionsDiagramProperties) {
  const container = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [hoveredId, setHoveredId] = useState<string | null>(null)

  useEffect(() => {
    const element = container.current
    if (!element) return
    const measure = () => {
      const rect = element.getBoundingClientRect()
      setSize((current) => (current.width === Math.round(rect.width) && current.height === Math.round(rect.height)
        ? current
        : { width: Math.round(rect.width), height: Math.round(rect.height) }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const shown = useMemo(() => connections.slice(0, DIAGRAM_LIMIT), [connections])
  const ring = size.width >= RING_MIN_WIDTH
  const layout = useMemo(() => egoLayout(shown.length, size.width, size.height), [shown.length, size.width, size.height])
  const shownIds = useMemo(() => new Set(shown.map((connection) => connection.id)), [shown])
  const nodesById = useMemo(() => new Map(scope.nodes.map((node) => [node.id, node])), [scope.nodes])

  // The name whose links are drawn: the one pointed at or focused, else the selected one.
  const activeId = hoveredId ?? selectedId
  const links = useMemo(() => neighbourLinks(scope, shownIds, activeId, focus.id), [scope, shownIds, activeId, focus.id])
  const pointOf = (id: string): DiagramPoint | null => {
    if (id === focus.id) return layout.focus
    const index = shown.findIndex((connection) => connection.id === id)
    return index >= 0 ? layout.points[index] ?? null : null
  }

  const measured = size.width > 0
  // A ring takes the height the page gives it; rows under the centre take what they need.
  const style: CSSProperties | undefined = measured && !ring ? { height: layout.height } : undefined

  const discFor = (node: GraphNode | undefined, name: string, discSize: number) => (
    hasRenderableArtwork(node?.visualIdentity) ? (
      <img src={node?.visualIdentity?.localUri} alt="" draggable={false} className="size-full object-cover" />
    ) : (
      <span aria-hidden="true" className={discSize > NAME_DISC ? 'text-xl' : 'text-base'}>{nodeInitials(name)}</span>
    )
  )

  return (
    <div
      ref={container}
      role="group"
      aria-label={`${focusName} and the people and places around them`}
      style={style}
      className={mergeClassNames(
        'relative w-full min-w-0 overflow-hidden rounded-xl bg-study-elevated inset-ring inset-ring-study-ink/8',
        ring || !measured ? 'h-[min(38rem,max(26rem,calc(100dvh-17rem)))]' : null,
        className,
      )}
    >
      <p className="sr-only">{diagramSummary(focusName, shown)} Each name is a button; the List shows every connection as a table.</p>
      {measured ? (
        <>
          <svg aria-hidden="true" width={layout.width} height={layout.height} className="pointer-events-none absolute inset-0">
            {shown.map((connection, index) => {
              const point = layout.points[index]
              if (!point) return null
              const active = connection.id === activeId
              return (
                <g key={connection.id}>
                  {/* Colors come from the theme's custom properties, which only CSS (not SVG
                      attributes) resolves everywhere, so they go in style. */}
                  <line
                    x1={layout.focus.x}
                    y1={layout.focus.y}
                    x2={point.x}
                    y2={point.y}
                    style={{
                      stroke: active ? 'var(--study-accent)' : 'var(--study-ink)',
                      strokeOpacity: active ? 0.9 : connection.stated ? 0.42 : 0.3,
                      strokeWidth: active ? 2.25 : 1.5,
                      strokeDasharray: connection.stated ? undefined : MENTIONED_TOGETHER_DASH,
                    }}
                  />
                  {connection.debated ? (
                    <circle
                      cx={layout.focus.x + (point.x - layout.focus.x) * 0.62}
                      cy={layout.focus.y + (point.y - layout.focus.y) * 0.62}
                      r={6}
                      style={{ fill: 'var(--study-debated)' }}
                    />
                  ) : null}
                </g>
              )
            })}
            {links.map((link) => {
              const from = pointOf(link.from)
              const to = pointOf(link.to)
              if (!from || !to) return null
              return (
                <line
                  key={link.edgeId}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  style={{ stroke: 'var(--study-accent)', strokeOpacity: 0.75, strokeWidth: 1.75 }}
                />
              )
            })}
          </svg>

          {/* The words of the active lines, kept out of the way of the names. */}
          {shown.map((connection, index) => {
            const point = layout.points[index]
            if (!point || connection.id !== activeId) return null
            const at = midpoint(layout.focus, point)
            return (
              <span
                key={`words-${connection.id}`}
                aria-hidden="true"
                style={{ left: at.x, top: at.y }}
                className="pointer-events-none absolute z-10 max-w-48 -translate-1/2 rounded-md bg-study-base/90 px-1.5 py-0.5 text-center text-style-meta text-study-text inset-ring inset-ring-study-ink/10"
              >
                {relationshipWords(connection, focusName)}
              </span>
            )
          })}
          {links.map((link) => {
            const from = pointOf(link.from)
            const to = pointOf(link.to)
            if (!from || !to) return null
            const at = midpoint(from, to)
            return (
              <span
                key={`link-words-${link.edgeId}`}
                aria-hidden="true"
                style={{ left: at.x, top: at.y }}
                className="pointer-events-none absolute z-10 max-w-40 -translate-1/2 rounded-md bg-study-base/90 px-1.5 py-0.5 text-center text-style-meta text-study-accent-text inset-ring inset-ring-study-accent/20"
              >
                {link.words}{link.debated ? ' · Debated' : ''}
              </span>
            )
          })}

          <DiagramName
            disc={discFor(focus, focusName, FOCUS_DISC)}
            discSize={FOCUS_DISC}
            labelWidth={layout.labelWidth}
            label={`${focusName}, at the centre.${selectedId === focus.id ? ' Selected.' : ''}`}
            name={focusName}
            node={focus}
            onActive={setHoveredId}
            onSelect={onSelect}
            point={layout.focus}
            selected={selectedId === focus.id}
            centre
          />
          {shown.map((connection, index) => {
            const point = layout.points[index]
            if (!point) return null
            const words = relationshipWords(connection, focusName)
            return (
              <DiagramName
                key={connection.id}
                disc={discFor(nodesById.get(connection.id), connection.name, NAME_DISC)}
                discSize={NAME_DISC}
                labelWidth={layout.labelWidth}
                label={`${connection.name}. ${words}.${connection.debated ? ' Debated.' : ''}${selectedId === connection.id ? ' Selected.' : ''}`}
                name={connection.name}
                node={nodesById.get(connection.id)}
                kind={connection.kind}
                onActive={setHoveredId}
                onSelect={onSelect}
                point={point}
                selected={selectedId === connection.id}
                id={connection.id}
              />
            )
          })}
        </>
      ) : null}
    </div>
  )
}

function DiagramName({ centre = false, disc, discSize, id, kind, label, labelWidth, name, node, onActive, onSelect, point, selected }: {
  centre?: boolean
  disc: ReactNode
  discSize: number
  id?: string
  kind?: GraphNode['kind']
  label: string
  // How wide the name may run before it wraps: narrower in rows, so neighbours never overlap.
  labelWidth: number
  name: string
  node: GraphNode | undefined
  onActive: (id: string | null) => void
  onSelect: (id: string) => void
  point: DiagramPoint
  selected: boolean
}) {
  const entityId = id ?? node?.id ?? ''
  const style = nodeKindStyle(kind ?? node?.kind ?? 'person')
  const KindIcon = style.icon
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(entityId)}
      onPointerEnter={() => onActive(entityId)}
      onPointerLeave={() => onActive(null)}
      onFocus={() => onActive(entityId)}
      onBlur={() => onActive(null)}
      style={{ left: point.x, top: point.y - discSize / 2, width: labelWidth }}
      className="group absolute z-20 flex -translate-x-1/2 flex-col items-center gap-1 rounded-lg text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-study-accent"
    >
      <span
        style={{ width: discSize, height: discSize }}
        className={mergeClassNames(
          'relative flex shrink-0 items-center justify-center rounded-full border-2 bg-study-overlay font-serif text-study-ink',
          selected ? 'border-study-accent shadow-[0_0_0_6px_var(--study-accent-halo)]' : centre ? 'border-study-accent' : 'border-study-ink/25 group-hover:border-study-ink/50',
        )}
      >
        <span className="flex size-full items-center justify-center overflow-hidden rounded-full">{disc}</span>
        <span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full border border-study-ink/15 bg-study-elevated text-study-text">
          <KindIcon aria-hidden="true" className="size-3" />
        </span>
      </span>
      <span
        aria-hidden="true"
        className={mergeClassNames(
          'max-w-full rounded-md bg-study-elevated/85 px-1 text-balance break-words',
          centre ? 'font-serif text-lg text-study-ink' : 'text-style-body font-medium text-study-ink',
        )}
      >
        {name}
      </span>
    </button>
  )
}
