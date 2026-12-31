import { BookOpenIcon, ChevronLeftIcon, ChevronRightIcon, GlobeAltIcon } from '@heroicons/react/16/solid'
import { createContext, useContext, useEffect, useState } from 'react'

import { formatOfficeLabel, tenureLabel } from '../../../domain/lineage'
import type { LineageHolder, LineagePersonRef, RealmRulers } from '../../../domain/lineage'
import { SexBadge } from '../../lineage/SexBadge'
import { listCorpora } from '../../../resources/corpus-api'
import { fetchRealmRulers } from '../../../resources/lineage-api'
import type { AppRoute } from '../../../screens/app-routes'
import { useShell } from '../../layout/shell-context'
import { ObjectSection } from '../../objects/ObjectCard'
import { Button, Medallion } from '../../primitives'
import { formatHistoricalYear } from './year-format'

const WIKIDATA_ID = /\/(Q\d+)$/u

// Optional Atlas context so RecordedRulers inside WorldFeatureInspector can enter Reign Mode
// directly in-place on the Atlas without leaving the map or needing prop drilling through
// WorldFeatureInspector.
export const ReignLaunchContext = createContext<((personId: string, officeId: string) => void) | null>(null)

let cachedWorkTitles: Promise<ReadonlyMap<string, string>> | null = null
function loadWorkTitles(): Promise<ReadonlyMap<string, string>> {
  cachedWorkTitles ??= listCorpora()
    .then(({ corpora }) => new Map(corpora.flatMap((corpus) => corpus.works.map((work) => [work.id, work.title] as const))))
    .catch(() => new Map<string, string>())
  return cachedWorkTitles
}

export interface RecordedRulerActionTargets {
  activeRulerId: string | undefined
  rows: readonly {
    rulerId: string
    reignTarget: { personId: string; officeId: string }
    lineageRoute: AppRoute
    descentRoute: AppRoute
  }[]
  beforeTarget: { personId: string; officeId: string; label: string } | null
  afterTarget: { personId: string; officeId: string; label: string } | null
  footerLineageRoute: AppRoute
  footerDescentRoute: AppRoute
}

// Pure action-target builder for RecordedRulers: ensures every ruler row offers inline Reign Mode
// alongside focused Lineage/Descent links, Before/After launch Reign Mode, and footer Lineage /
// Descent buttons always focus the active ruler (rulers[0].id) rather than holder #1.
export function buildRecordedRulerActionTargets(
  officeId: string,
  rulers: readonly Pick<LineageHolder, 'id'>[],
  before: LineagePersonRef | null,
  after: LineagePersonRef | null,
): RecordedRulerActionTargets {
  const activeRulerId = rulers[0]?.id ?? before?.id ?? after?.id
  return {
    activeRulerId,
    rows: rulers.map((ruler) => ({
      rulerId: ruler.id,
      reignTarget: { personId: ruler.id, officeId },
      lineageRoute: { view: 'lineage', lineageOffice: officeId, lineagePerson: ruler.id },
      descentRoute: { view: 'lineage', lineageOffice: officeId, lineageView: 'descent', lineagePerson: ruler.id },
    })),
    beforeTarget: before ? { personId: before.id, officeId, label: before.label } : null,
    afterTarget: after ? { personId: after.id, officeId, label: after.label } : null,
    footerLineageRoute: { view: 'lineage', lineageOffice: officeId, lineagePerson: activeRulerId },
    footerDescentRoute: { view: 'lineage', lineageOffice: officeId, lineageView: 'descent', lineagePerson: activeRulerId },
  }
}

const COMPOSITE_NON_MONARCHICAL_REALM_RE = /^(?:\(|.*?\b(?:city-states|states|colonies|tribes|dark ages|archaeological culture)\b)/iu

// Who held a realm's highest office in the year on the map, from the installed lineage, known
// by the realm's Wikidata item and by its name, together with any installed books mentioning them.
export function RecordedRulers({ name, otherNames = [], links, year, onExploreReign }: {
  name: string
  otherNames?: readonly string[]
  links: Record<string, string | null> | undefined
  year: number | null | undefined
  onExploreReign?: (personId: string, officeId: string) => void
}) {
  const shell = useShell()
  const atlasExploreReign = useContext(ReignLaunchContext)
  const realmId = links?.wikidata?.match(WIKIDATA_ID)?.[1] ?? null
  const [rulers, setRulers] = useState<RealmRulers | null>(null)
  const [workTitles, setWorkTitles] = useState<ReadonlyMap<string, string>>(() => new Map())
  const namesKey = [name, ...otherNames].join('\u0000')

  useEffect(() => {
    setRulers(null)
    if (typeof year !== 'number') return
    const controller = new AbortController()
    const names = namesKey.split('\u0000').filter(Boolean)
    fetchRealmRulers({ id: realmId, names }, year, controller.signal).then(setRulers).catch(() => undefined)
    return () => controller.abort()
  }, [realmId, namesKey, year])

  const hasBooks = Boolean(rulers?.rulers.some((ruler) => (ruler.books?.length ?? 0) > 0))
  useEffect(() => {
    if (!hasBooks) return
    let active = true
    void loadWorkTitles().then((titles) => { if (active) setWorkTitles(titles) })
    return () => { active = false }
  }, [hasBooks])

  if (typeof year !== 'number' || !rulers) return null
  const heading = `Recorded rulers in ${formatHistoricalYear(year)}`
  if (!rulers.installed) {
    return (
      <ObjectSection heading={heading}>
        <Button tone="ghost" size="compact" onClick={() => shell.openRoute({ view: 'library', libraryItem: 'lineage' })}>Add Rulers and families</Button>
      </ObjectSection>
    )
  }
  if (!rulers.office) {
    const composite = COMPOSITE_NON_MONARCHICAL_REALM_RE.test(name.trim())
    return (
      <ObjectSection heading={heading}>
        <p className="text-style-body text-study-muted">
          {composite
            ? 'Multiple independent polities or decentralized period — no single sovereign office.'
            : 'No dated ruler in the installed sources.'}
        </p>
      </ObjectSection>
    )
  }
  const { office } = rulers
  const targets = buildRecordedRulerActionTargets(office.id, rulers.rulers, rulers.before, rulers.after)
  const exploreReign = (personId: string, officeId: string, startYear?: number) => {
    const launch = onExploreReign ?? atlasExploreReign
    if (launch) {
      launch(personId, officeId)
      return
    }
    shell.openRoute({
      view: 'atlas',
      reign: personId,
      reignOffice: officeId,
      ...(typeof startYear === 'number' ? { year: startYear } : {}),
    })
  }
  const bookHits = rulers.rulers.flatMap((ruler) => (ruler.books ?? []).map((book) => ({ ruler, book })))

  return (
    <ObjectSection heading={heading} count={rulers.rulers.length > 0 ? rulers.rulers.length : undefined}>
      {rulers.rulers.length > 0 ? (
      <ul role="list" className="grid gap-1.5">
        {rulers.rulers.map((ruler, index) => {
          const rowTarget = targets.rows[index]
          return (
            <li
              key={ruler.id}
              data-recorded-ruler-row={ruler.id}
              className="grid gap-1.5 rounded-lg bg-study-surface/65 p-2 inset-ring inset-ring-study-ink/8"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Medallion size="small">{ruler.label.trim()[0]?.toLocaleUpperCase('en-US') ?? '?'}</Medallion>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-style-body leading-snug font-medium text-study-text">
                    {ruler.label}
                    {ruler.sex ? <SexBadge sex={ruler.sex} className="ml-1 text-style-meta" /> : null}
                  </span>
                  <span className="truncate text-style-meta leading-tight text-study-muted">
                    {[formatOfficeLabel(ruler.heldAs ?? office.label), tenureLabel(ruler.start, ruler.end, formatHistoricalYear)].filter(Boolean).join(', ')}
                  </span>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  tone="primary"
                  size="tight"
                  data-recorded-ruler-explore-reign={ruler.id}
                  onClick={() => exploreReign(rowTarget.reignTarget.personId, rowTarget.reignTarget.officeId, ruler.start?.year)}
                  className="whitespace-nowrap"
                >
                  <GlobeAltIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                  Explore reign
                </Button>
                <Button
                  tone="secondary"
                  size="tight"
                  data-recorded-ruler-lineage={ruler.id}
                  onClick={() => shell.openRoute(rowTarget.lineageRoute)}
                  className="whitespace-nowrap"
                >
                  Lineage
                </Button>
                <Button
                  tone="ghost"
                  size="tight"
                  data-recorded-ruler-descent={ruler.id}
                  onClick={() => shell.openRoute(rowTarget.descentRoute)}
                  className="whitespace-nowrap"
                >
                  Descent
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      ) : (
        <p className="text-style-body text-study-muted">
          {targets.beforeTarget || targets.afterTarget
            ? `No dated ${office.label.toLowerCase()} recorded for ${formatHistoricalYear(year)}.`
            : 'No dated ruler in the installed sources.'}
        </p>
      )}
      {bookHits.length > 0 ? (
        <div className="grid gap-1.5 rounded-lg bg-study-surface/70 p-2 inset-ring inset-ring-study-ink/10">
          <p className="text-style-meta font-medium text-study-ink">In your books</p>
          <ul role="list" className="grid gap-1.5">
            {bookHits.map(({ ruler, book }) => {
              const title = workTitles.get(book.workId) ?? book.workId
              const passages = typeof book.passages === 'number' && book.passages > 0
                ? `${book.passages.toLocaleString('en-US')} ${book.passages === 1 ? 'passage' : 'passages'}`
                : null
              return (
                <li key={book.id} className="grid gap-1">
                  <p className="text-style-body text-pretty text-study-text">
                    <span className="font-medium">{book.label}</span>
                    {passages ? ` (${passages})` : ''}
                    <span className="text-study-muted"> · {title}</span>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button tone="primary" size="compact" onClick={() => shell.readSource({ kind: 'entity', entityId: book.id })}>
                      <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
                      Read passages
                    </Button>
                    {rulers.rulers.length > 1 ? (
                      <Button
                        tone="secondary"
                        size="compact"
                        onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: office.id, lineageView: 'descent', lineagePerson: ruler.id })}
                      >
                        Open in Descent
                      </Button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
      {targets.beforeTarget || targets.afterTarget ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {targets.beforeTarget ? (
            <button
              type="button"
              data-recorded-ruler-before={targets.beforeTarget.personId}
              onClick={() => exploreReign(targets.beforeTarget!.personId, targets.beforeTarget!.officeId)}
              title={`Explore reign of ${targets.beforeTarget.label}`}
              className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-full bg-study-surface px-2 py-0.5 text-style-meta text-study-text inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <ChevronLeftIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
              <span className="text-study-muted">Before:</span>
              <span className="truncate font-medium text-study-ink">{targets.beforeTarget.label}</span>
            </button>
          ) : null}
          {targets.afterTarget ? (
            <button
              type="button"
              data-recorded-ruler-after={targets.afterTarget.personId}
              onClick={() => exploreReign(targets.afterTarget!.personId, targets.afterTarget!.officeId)}
              title={`Explore reign of ${targets.afterTarget.label}`}
              className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-full bg-study-surface px-2 py-0.5 text-style-meta text-study-text inset-ring inset-ring-study-ink/12 transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent"
            >
              <span className="text-study-muted">After:</span>
              <span className="truncate font-medium text-study-ink">{targets.afterTarget.label}</span>
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 fill-study-muted" />
            </button>
          ) : null}
        </div>
      ) : null}
      {rulers.rulers.length === 0 ? (
        <div className="flex flex-wrap gap-1.5">
          <Button size="compact" onClick={() => shell.openRoute(targets.footerLineageRoute)}>Open lineage</Button>
          <Button tone="secondary" size="compact" onClick={() => shell.openRoute(targets.footerDescentRoute)}>Open in Descent</Button>
        </div>
      ) : null}
    </ObjectSection>
  )
}
