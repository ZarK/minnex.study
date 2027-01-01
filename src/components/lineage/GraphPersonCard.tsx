import { ArrowTopRightOnSquareIcon, BookOpenIcon, GlobeAltIcon, MapPinIcon, XMarkIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useState } from 'react'

import {
  formatOfficeLabel,
  isLineagePackPerson,
  isWikidataItem,
  tenureLabel,
  tenureYear,
  type BookPerson,
  type BookPersonRef,
  type LineageDate,
  type LineagePerson,
  type LineagePersonRef,
  type LineageSex,
  type LineageTitleSpan,
  type PlacePoint,
} from '../../domain/lineage'
import { isImpossibleLife, lifeText, reignText, type Relation, type TreeRecord } from '../../domain/lineage-graph'
import { listCorpora } from '../../resources/corpus-api'
import { fetchBookPerson, fetchLineagePerson, fetchPersonOnMap, type PersonOnMap } from '../../resources/lineage-api'
import type { AppRoute } from '../../screens/app-routes'
import { formatHistoricalYear } from '../atlas/world/year-format'
import { formatSiteLabel, SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { useShell } from '../layout/shell-context'
import { useEntityObject } from '../objects/use-entity-object'
import { Button } from '../primitives'
import { useLineageWorld } from './calendar-context'
import { recordLife } from './record-life'
import { SexBadge } from './SexBadge'

const LINK = 'rounded-sm text-left underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent'

export const CARD_RELATIVES_LIMIT = 6

let cachedWorkTitlesPromise: Promise<ReadonlyMap<string, string>> | null = null
function loadWorkTitles(): Promise<ReadonlyMap<string, string>> {
  cachedWorkTitlesPromise ??= listCorpora()
    .then(({ corpora }) => new Map(corpora.flatMap((corpus) => corpus.works.map((work) => [work.id, work.title] as const))))
    .catch(() => new Map<string, string>())
  return cachedWorkTitlesPromise
}

function useWorkTitles(): ReadonlyMap<string, string> {
  const [titles, setTitles] = useState<ReadonlyMap<string, string>>(() => new Map())
  useEffect(() => {
    let active = true
    void loadWorkTitles().then((map) => { if (active) setTitles(map) })
    return () => { active = false }
  }, [])
  return titles
}

interface OfficeFact {
  id: string
  label: string
  start?: LineageDate
  end?: LineageDate
}

export interface CardFamilyFacts {
  parents: readonly LineagePersonRef[]
  partners: readonly LineagePersonRef[]
  children: readonly LineagePersonRef[]
  siblings: readonly LineagePersonRef[]
}

interface Facts extends CardFamilyFacts {
  sex?: LineageSex
  offices: readonly OfficeFact[]
  summary?: string
  referenceUrl?: string
  enwiki?: string
  birthplace?: PlacePoint | null
  deathplace?: PlacePoint | null
  // All book entities linked to this person (for pack items) or the book person itself.
  books: readonly BookPersonRef[]
  bookOnlyEntityId: string | null
}

function useFacts(personId: string, worldId: string): Facts | 'failed' | null {
  const [facts, setFacts] = useState<Facts | 'failed' | null>(null)
  useEffect(() => {
    setFacts(null)
    const controller = new AbortController()
    const done = (next: Facts) => { if (!controller.signal.aborted) setFacts(next) }
    if (isLineagePackPerson(personId) || worldId !== 'earth') {
      fetchLineagePerson(personId, controller.signal, worldId)
        .then((person: LineagePerson) => done({
          sex: person.sex,
          offices: person.offices,
          summary: person.summary,
          referenceUrl: person.referenceUrl,
          enwiki: person.enwiki,
          birthplace: person.birthplace ?? null,
          deathplace: person.deathplace ?? null,
          books: person.books ?? [],
          bookOnlyEntityId: null,
          parents: person.parents ?? [],
          partners: person.partners ?? [],
          children: person.children ?? [],
          siblings: person.siblings ?? [],
        }))
        .catch(() => { if (!controller.signal.aborted) setFacts('failed') })
    } else {
      fetchBookPerson(personId, controller.signal, worldId)
        .then((person: BookPerson) => done({
          sex: person.sex,
          offices: person.offices,
          summary: person.summary,
          referenceUrl: person.referenceUrl,
          birthplace: person.birthplace ?? null,
          deathplace: person.deathplace ?? null,
          books: [],
          bookOnlyEntityId: person.id,
          parents: person.parents ?? [],
          partners: person.partners ?? [],
          children: person.children ?? [],
          siblings: person.siblings ?? [],
        }))
        .catch(() => { if (!controller.signal.aborted) setFacts('failed') })
    }
    return () => controller.abort()
  }, [personId, worldId])
  return facts
}

export interface CardRelativeItem {
  id: string
  label: string
  years: string | null
  loaded: boolean
  debated: boolean
  adopted: boolean
  viaParentId?: string
}

export interface CardFamilyGroup {
  relation: Relation
  heading: 'Parents' | 'Partners' | 'Children' | 'Siblings'
  items: readonly CardRelativeItem[]
}

/** Concise life span shown subtly beside a relative's name when they are already loaded in `records`. */
export function compactRecordYears(
  record: Pick<TreeRecord, 'born' | 'died' | 'dateIssue'>,
  formatYear: (year: number) => string = formatHistoricalYear,
): string | null {
  if (record.dateIssue || isImpossibleLife(record.born, record.died)) return null
  if (record.born && record.died) {
    if (record.died.year >= record.born.year && (record.born.precision ?? 9) >= 9 && (record.died.precision ?? 9) >= 9) {
      return reignText({ start: record.born, end: record.died }, formatYear)
    }
    return lifeText(record.born, record.died, formatYear)
  }
  if (record.born) return `b. ${formatYear(record.born.year)}`
  if (record.died) return `d. ${formatYear(record.died.year)}`
  return null
}

/**
 * Builds browseable Geni-style Parents, Partners, Children, and Siblings groups from the loaded
 * graph `records` and fetched `LineagePerson` / `BookPerson` facts, deriving siblings from shared
 * parents' children when available.
 */
export function buildCardFamilyGroups(
  record: TreeRecord,
  records?: ReadonlyMap<string, TreeRecord>,
  facts?: Partial<CardFamilyFacts> | null,
  formatYear: (year: number) => string = formatHistoricalYear,
): readonly CardFamilyGroup[] {
  const factRefs = new Map<string, LineagePersonRef>()
  for (const list of [facts?.parents, facts?.partners, facts?.children, facts?.siblings]) {
    for (const ref of list ?? []) {
      if (!factRefs.has(ref.id)) factRefs.set(ref.id, ref)
    }
  }

  const factRefsByRelation: Record<Relation, Map<string, LineagePersonRef>> = {
    parents: new Map((facts?.parents ?? []).map((ref) => [ref.id, ref])),
    partners: new Map((facts?.partners ?? []).map((ref) => [ref.id, ref])),
    children: new Map((facts?.children ?? []).map((ref) => [ref.id, ref])),
    siblings: new Map((facts?.siblings ?? []).map((ref) => [ref.id, ref])),
  }

  const buildItems = (
    relation: Relation,
    ids: readonly string[],
    viaParentById?: ReadonlyMap<string, string>,
  ): CardRelativeItem[] => {
    const seen = new Set<string>([record.id])
    const items: CardRelativeItem[] = []
    for (const id of ids) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      const loadedRecord = records?.get(id)
      const factRef = factRefsByRelation[relation].get(id) ?? factRefs.get(id)
      const label = loadedRecord?.label ?? factRef?.label
      if (!label) continue
      const viaParentId = viaParentById?.get(id)
      const adopted = relation === 'parents'
        ? Boolean(factRef?.adopted || record.adoptedParents?.includes(id))
        : relation === 'children'
          ? Boolean(factRef?.adopted || loadedRecord?.adoptedParents?.includes(record.id))
          : false
      items.push({
        id,
        label,
        years: loadedRecord ? compactRecordYears(loadedRecord, formatYear) : null,
        loaded: Boolean(loadedRecord),
        debated: Boolean(factRef?.disputed || record.disputed?.includes(id) || loadedRecord?.disputed?.includes(record.id)),
        adopted,
        ...(viaParentId ? { viaParentId } : {}),
      })
    }
    return items
  }

  const siblingViaParent = new Map<string, string>()
  const derivedSiblingIds: string[] = []
  if (records) {
    const parentSet = new Set(record.parents)
    for (const parentId of record.parents) {
      const parentRecord = records.get(parentId)
      if (!parentRecord) continue
      for (const childId of parentRecord.children) {
        if (childId === record.id) continue
        if (!siblingViaParent.has(childId)) siblingViaParent.set(childId, parentId)
        derivedSiblingIds.push(childId)
      }
    }
    if (parentSet.size > 0) {
      for (const candidate of records.values()) {
        if (candidate.id === record.id) continue
        const sharedParent = candidate.parents.find((parentId) => parentSet.has(parentId))
        if (!sharedParent) continue
        if (!siblingViaParent.has(candidate.id)) siblingViaParent.set(candidate.id, sharedParent)
        derivedSiblingIds.push(candidate.id)
      }
    }
  }

  const rawGroups: readonly {
    relation: Relation
    heading: CardFamilyGroup['heading']
    ids: readonly string[]
    viaParentById?: ReadonlyMap<string, string>
  }[] = [
    {
      relation: 'parents',
      heading: 'Parents',
      ids: [...record.parents, ...(facts?.parents?.map((ref) => ref.id) ?? [])],
    },
    {
      relation: 'partners',
      heading: 'Partners',
      ids: [...record.partners, ...(facts?.partners?.map((ref) => ref.id) ?? [])],
    },
    {
      relation: 'children',
      heading: 'Children',
      ids: [...record.children, ...(facts?.children?.map((ref) => ref.id) ?? [])],
    },
    {
      relation: 'siblings',
      heading: 'Siblings',
      ids: [...(record.siblings ?? []), ...derivedSiblingIds, ...(facts?.siblings?.map((ref) => ref.id) ?? [])],
      viaParentById: siblingViaParent,
    },
  ]

  return rawGroups
    .map((group) => ({
      relation: group.relation,
      heading: group.heading,
      items: buildItems(group.relation, group.ids, group.viaParentById),
    }))
    .filter((group) => group.items.length > 0)
}

// Actions for a person who exists only in an installed book (not a mapped Wikidata ruler).
function BookOnlyActions({ entityId }: { entityId: string }) {
  const shell = useShell()
  const entity = useEntityObject(entityId)
  if (entity.status !== 'ready') return null
  const passages = entity.data.node.corpusRefs.length
  const connections = entity.data.scope.edges.some((edge) => edge.from === entityId || edge.to === entityId)
  return (
    <>
      {passages > 0 ? (
        <Button tone="primary" size="compact" onClick={() => shell.readSource({ kind: 'entity', entityId })}>
          <BookOpenIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Read passages
        </Button>
      ) : null}
      {passages > 0 ? (
        <Button tone="secondary" size="compact" onClick={() => shell.showOnMap({ kind: 'entity', entityId })}>
          <MapPinIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
          Show book mentions on map
        </Button>
      ) : null}
      {connections ? <Button tone="secondary" size="compact" onClick={() => shell.openRoute({ view: 'people', entityId, peopleView: 'connections' })}>Connections</Button> : null}
    </>
  )
}

function LinkedBookEntry({ book, personLabel, workTitle, hasRealmMap }: {
  book: BookPersonRef
  personLabel: string
  workTitle: string
  hasRealmMap: boolean
}) {
  const shell = useShell()
  const passageText = typeof book.passages === 'number' && book.passages > 0
    ? `${book.passages.toLocaleString('en-US')} ${book.passages === 1 ? 'passage' : 'passages'}`
    : null
  const showCharacter = book.label.trim().toLocaleLowerCase('en-US') !== personLabel.trim().toLocaleLowerCase('en-US')
  return (
    <li className="grid gap-1.5 rounded-lg bg-study-surface/70 p-2 inset-ring inset-ring-study-ink/8">
      <div className="min-w-0">
        <p className="truncate text-style-body font-medium text-study-ink">{workTitle}</p>
        <p className="text-style-meta text-study-muted">
          {[showCharacter ? `as ${book.label}` : null, book.role ?? null, passageText].filter(Boolean).join(' · ') || book.label}
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button tone={hasRealmMap ? 'secondary' : 'primary'} size="compact" onClick={() => shell.readSource({ kind: 'entity', entityId: book.id })}>
          <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          Read passages
        </Button>
        <Button tone="ghost" size="compact" onClick={() => shell.showOnMap({ kind: 'entity', entityId: book.id })}>
          <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0 fill-current" />
          Show book mentions on map
        </Button>
        <Button tone="ghost" size="compact" onClick={() => shell.openObject({ kind: 'entity', entityId: book.id })}>
          Open page
        </Button>
      </div>
    </li>
  )
}

function unionSpans(
  spans: readonly { start?: LineageDate; end?: LineageDate }[],
): { start?: LineageDate; end?: LineageDate } | undefined {
  const starts = spans.map((item) => item.start).filter((date): date is LineageDate => Boolean(date))
  const ends = spans.map((item) => item.end).filter((date): date is LineageDate => Boolean(date))
  if (starts.length === 0 && ends.length === 0) return undefined
  const start = starts.length > 0 ? starts.reduce((best, date) => (date.year < best.year ? date : best)) : undefined
  const end = ends.length > 0 ? ends.reduce((best, date) => (date.year > best.year ? date : best)) : undefined
  return { ...(start ? { start } : {}), ...(end ? { end } : {}) }
}

function resolveActiveTitles(
  offices: readonly OfficeFact[] | undefined,
  officeId: string | undefined,
  stitchedOfficeIds: readonly string[] | undefined,
  holderTitles: readonly LineageTitleSpan[] | undefined,
): readonly LineageTitleSpan[] {
  if (holderTitles && holderTitles.length > 0) return holderTitles
  if (!offices || offices.length === 0) return []
  const allowed = new Set<string>(stitchedOfficeIds ?? [])
  if (officeId) allowed.add(officeId)
  if (allowed.size === 0) return []
  return offices
    .filter((office) => allowed.has(office.id))
    .map((office) => ({
      officeId: office.id,
      label: office.label,
      ...(office.start ? { start: office.start } : {}),
      ...(office.end ? { end: office.end } : {}),
    }))
}

function resolveActiveReign(
  record: TreeRecord,
  offices: readonly OfficeFact[] | undefined,
  officeId: string | undefined,
  stitchedOfficeIds: readonly string[] | undefined,
  holderTitles: readonly LineageTitleSpan[] | undefined,
): { start?: LineageDate; end?: LineageDate } | undefined {
  // Stitched succession titles carry the full continuous reign span (e.g. Louis XIII 1610–1643).
  if (holderTitles && holderTitles.length > 0) {
    const unified = unionSpans(holderTitles)
    if (unified) return unified
  }
  // When in an office graph, record.reign already carries the server's stitched reign span.
  if (officeId && (record.reign?.start || record.reign?.end)) return record.reign
  if ((officeId || (stitchedOfficeIds && stitchedOfficeIds.length > 0)) && offices) {
    const allowed = new Set<string>(stitchedOfficeIds ?? [])
    if (officeId) allowed.add(officeId)
    const matching = offices.filter((office) => allowed.has(office.id) && (office.start || office.end))
    if (matching.length > 0) return unionSpans(matching)
  }
  if (record.reign?.start || record.reign?.end) return record.reign
  const firstDated = offices?.find((office) => office.start || office.end)
  return firstDated ? { start: firstDated.start, end: firstDated.end } : undefined
}

function formatBioPlaces(birthplace?: PlacePoint | null, deathplace?: PlacePoint | null): string | null {
  const bornAt = birthplace?.label?.trim()
  const diedAt = deathplace?.label?.trim()
  const parts = [
    bornAt ? `Born in ${bornAt}` : null,
    diedAt ? `Died in ${diedAt}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

function formatTitleList(
  titles: readonly LineageTitleSpan[],
  formatYear: (year: number) => string = formatHistoricalYear,
): string {
  return titles.map((title) => {
    const span = reignText({ start: title.start, end: title.end }, formatYear)
    const label = formatOfficeLabel(title.label)
    return span ? `${label} (${span})` : label
  }).join(' · ')
}

/**
 * The card for a person chosen in the graph: their life, places, houses and offices, unified
 * reign-on-map navigation, Geni-style clickable relatives (Parents, Partners, Children, Siblings),
 * and linked books.
 */
export function GraphPersonCard({
  record,
  records,
  root,
  officeId,
  stitchedOfficeIds,
  holderTitles,
  loadingRelativeId = null,
  relativeProblem = null,
  onClose,
  onSelectPerson,
  onOpenTree,
  onOpenHouse,
  onOpenSuccession,
}: {
  record: TreeRecord
  records?: ReadonlyMap<string, TreeRecord>
  root: string | undefined
  officeId?: string
  stitchedOfficeIds?: readonly string[]
  holderTitles?: readonly LineageTitleSpan[]
  loadingRelativeId?: string | null
  relativeProblem?: string | null
  onClose: () => void
  onSelectPerson?: (id: string, options?: { viaParentId?: string }) => void
  onOpenTree: (id: string) => void
  onOpenHouse: (houseId: string) => void
  onOpenSuccession?: (officeId: string, personId: string) => void
}) {
  const shell = useShell()
  const { worldId, formatYear } = useLineageWorld()
  const facts = useFacts(record.id, worldId)
  const workTitles = useWorkTitles()
  const [onMap, setOnMap] = useState<PersonOnMap | null>(null)
  const [expandedGroups, setExpandedGroups] = useState<Partial<Record<Relation, boolean>>>({})
  const loaded = facts !== null && facts !== 'failed' ? facts : null
  const activeOfficeId = officeId ?? loaded?.offices.find((office) => office.start || office.end)?.id ?? loaded?.offices[0]?.id

  useEffect(() => {
    setExpandedGroups({})
  }, [record.id])

  useEffect(() => {
    setOnMap(null)
    if (!isWikidataItem(record.id) || worldId !== 'earth' || !record.ruled) return
    const controller = new AbortController()
    fetchPersonOnMap(record.id, activeOfficeId, controller.signal, worldId).then(setOnMap).catch(() => undefined)
    return () => controller.abort()
  }, [record.id, record.ruled, activeOfficeId, worldId])

  const familyGroups = useMemo(
    () => buildCardFamilyGroups(record, records, loaded, formatYear),
    [record, records, loaded, formatYear],
  )

  const life = recordLife(record, formatYear)
  const bioPlaces = formatBioPlaces(loaded?.birthplace, loaded?.deathplace)
  const activeTitles = resolveActiveTitles(loaded?.offices, officeId, stitchedOfficeIds, holderTitles)
  const activeReign = resolveActiveReign(record, loaded?.offices, officeId, stitchedOfficeIds, holderTitles)
  const reignSpan = reignText(activeReign, formatYear)
  const reignStart = activeReign?.start?.year ?? null
  const reignMidpoint = activeReign ? tenureYear(activeReign) : null
  const books = loaded?.books ?? []
  const hasRealmMap = Boolean(onMap?.target)
  const title = `${record.label}`
  const mapJumpYear = reignStart ?? onMap?.target?.year ?? reignMidpoint
  const canExploreReign = isWikidataItem(record.id) && worldId === 'earth' && (
    Boolean(onMap?.target)
    || (Boolean(onMap?.mapReady) && reignMidpoint !== null && Boolean(activeOfficeId) && record.ruled)
  )
  const useTargetSelection = Boolean(onMap?.target && (reignStart === null || onMap.target.year === reignStart))
  const reignRoute: AppRoute | null = canExploreReign && mapJumpYear !== null
    ? {
        view: 'atlas',
        reign: record.id,
        ...(activeOfficeId ? { reignOffice: activeOfficeId } : {}),
        year: mapJumpYear,
        ...(useTargetSelection && onMap?.target ? { selection: `realm:${onMap.target.id}` } : {}),
      }
    : null

  const handleSelectRelative = (item: CardRelativeItem) => {
    if (onSelectPerson) {
      onSelectPerson(item.id, item.viaParentId ? { viaParentId: item.viaParentId } : undefined)
    } else {
      onOpenTree(item.id)
    }
  }

  const sex = record.sex ?? loaded?.sex
  return (
    <div role="region" aria-label={title} className="grid gap-3 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-balance text-style-section text-study-ink">
            {title}
            {sex ? <SexBadge sex={sex} className="ml-1.5 text-sm" /> : null}
          </h2>
          {record.bridging ? <p className="text-style-meta text-study-muted">Connecting relative</p> : null}
        </div>
        <Button tone="ghost" size="compact" aria-label="Close the card" onClick={onClose}>
          <XMarkIcon aria-hidden="true" className="size-4 fill-current" />
        </Button>
      </div>
      {life ? <p className="text-style-body text-study-muted">{life}</p> : null}
      {bioPlaces ? <p className="text-style-meta text-pretty text-study-muted">{bioPlaces}</p> : null}
      {loaded?.summary ? <p className="text-style-body text-pretty text-study-text">{loaded.summary}</p> : null}
      {record.dateIssue ? <p className="text-style-body text-pretty text-study-muted">The source gives dates that disagree, so none are shown.</p> : null}
      {!life && !record.dateIssue ? <p className="text-style-body text-study-muted">Dates not recorded.</p> : null}
      {activeTitles.length > 1 && reignSpan ? (
        <div className="grid gap-0.5 rounded-lg bg-study-surface/70 px-2.5 py-2 inset-ring inset-ring-study-ink/8">
          <p className="text-style-body font-medium tabular-nums text-study-ink">Reigned {reignSpan}</p>
          <p className="text-style-meta text-pretty text-study-muted">{formatTitleList(activeTitles, formatYear)}</p>
        </div>
      ) : null}
      {record.houses.length > 0 ? (
        <ul role="list" aria-label="Houses" className="flex flex-wrap gap-x-3 gap-y-0.5 text-style-body">
          {record.houses.map((house) => (
            <li key={house.id}><button type="button" onClick={() => onOpenHouse(house.id)} className={LINK}>{house.label}</button></li>
          ))}
        </ul>
      ) : null}
      {facts === null ? <p role="status" className="text-style-meta text-study-muted">Looking for more about them…</p> : null}
      {facts === 'failed' ? <p className="text-style-meta text-study-muted">More about them could not be read just now.</p> : null}
      {loaded && loaded.offices.length > 0 ? (
        <ul role="list" aria-label="Offices held" className="grid gap-0.5 text-style-body">
          {loaded.offices.slice(0, 4).map((office, index) => {
            const span = tenureLabel(office.start, office.end, formatYear)
            return (
              <li key={`${office.id}-${index}`}>
                <button type="button" onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: office.id, lineagePerson: record.id })} className={LINK}>
                  {formatOfficeLabel(office.label)}{span ? `, ${span}` : ''}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {reignRoute && mapJumpYear !== null ? (
          <Button tone="primary" size="compact" onClick={() => shell.openRoute(reignRoute)}>
            <GlobeAltIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
            Explore reign on map ({reignSpan ?? formatYear(mapJumpYear)})
          </Button>
        ) : null}
        {record.id !== root ? <Button tone="secondary" size="compact" onClick={() => onOpenTree(record.id)}>Open family tree</Button> : null}
        {loaded && loaded.offices.length > 0 ? (
          <Button
            tone="secondary"
            size="compact"
            onClick={() => {
              const targetOffice = activeOfficeId ?? loaded.offices[0].id
              if (onOpenSuccession) onOpenSuccession(targetOffice, record.id)
              else shell.openRoute({ view: 'lineage', lineageOffice: targetOffice, lineagePerson: record.id })
            }}
          >
            Open line of succession
          </Button>
        ) : null}
        {loaded?.bookOnlyEntityId ? <Button tone="secondary" size="compact" onClick={() => shell.openObject({ kind: 'entity', entityId: loaded.bookOnlyEntityId! })}>Open person page</Button> : null}
        {loaded?.bookOnlyEntityId ? <BookOnlyActions entityId={loaded.bookOnlyEntityId} /> : null}
      </div>
      {familyGroups.length > 0 ? (
        <div className="grid gap-2.5 border-t panel-divider pt-2.5">
          {relativeProblem ? <p role="alert" className="text-style-meta text-study-danger-text">{relativeProblem}</p> : null}
          <dl className="grid gap-2.5">
            {familyGroups.map((group) => {
              const expanded = expandedGroups[group.relation] === true
              const visible = expanded ? group.items : group.items.slice(0, CARD_RELATIVES_LIMIT)
              const hiddenCount = group.items.length - visible.length
              return (
                <div key={group.relation} className="grid gap-1">
                  <dt className="text-style-meta font-medium text-study-muted">
                    {group.heading}
                    {group.items.length > 1 ? (
                      <span className="ml-1 font-normal tabular-nums">({group.items.length})</span>
                    ) : null}
                  </dt>
                  <dd className="grid gap-0.5">
                    {visible.map((item) => {
                      const loadingThis = loadingRelativeId === item.id
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={loadingRelativeId !== null}
                          onClick={() => handleSelectRelative(item)}
                          className="flex min-h-7 w-full min-w-0 items-baseline justify-between gap-2 rounded-md px-1.5 py-0.5 text-left text-style-body text-study-text transition-colors hover:bg-study-ink/6 hover:text-study-ink focus-visible:outline-2 focus-visible:outline-study-accent disabled:opacity-60"
                        >
                          <span className="min-w-0 truncate">
                            {item.label}
                            {item.adopted ? (
                              <span className="ml-1.5 inline-flex items-center rounded-full border border-study-ink/14 bg-study-surface/80 px-1.5 py-0 align-baseline text-[10px] font-medium leading-4 text-study-muted">
                                adopted
                              </span>
                            ) : null}
                            {item.debated ? <span className="ml-1 text-style-meta text-study-muted">(debated)</span> : null}
                          </span>
                          <span className="shrink-0 text-style-meta tabular-nums text-study-muted">
                            {loadingThis ? 'Loading…' : item.years ?? (!item.loaded ? '+' : '')}
                          </span>
                        </button>
                      )
                    })}
                    {hiddenCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setExpandedGroups((current) => ({ ...current, [group.relation]: true }))}
                        className="justify-self-start rounded-sm px-1.5 py-0.5 text-style-meta font-medium text-study-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        +{hiddenCount} more
                      </button>
                    ) : expanded && group.items.length > CARD_RELATIVES_LIMIT ? (
                      <button
                        type="button"
                        onClick={() => setExpandedGroups((current) => ({ ...current, [group.relation]: false }))}
                        className="justify-self-start rounded-sm px-1.5 py-0.5 text-style-meta text-study-muted hover:text-study-text hover:underline focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        Show fewer
                      </button>
                    ) : null}
                  </dd>
                </div>
              )
            })}
          </dl>
        </div>
      ) : null}
      {books.length > 0 ? (
        <div className="grid gap-2 border-t panel-divider pt-2.5">
          <h3 className="text-style-label">In your books</h3>
          <ul role="list" className="grid gap-2">
            {books.map((book) => (
              <LinkedBookEntry
                key={book.id}
                book={book}
                personLabel={record.label}
                workTitle={workTitles.get(book.workId) ?? book.workId}
                hasRealmMap={hasRealmMap}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {loaded?.referenceUrl ? (
        <SourcePreviewLink
          href={loaded.referenceUrl}
          title={record.label}
          description={loaded.summary}
          className="inline-flex items-center gap-1.5 rounded-sm text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          {formatSiteLabel(loaded.referenceUrl)}
          <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3.5 fill-current" />
        </SourcePreviewLink>
      ) : loaded?.enwiki ? (
        <SourcePreviewLink
          href={`https://en.wikipedia.org/wiki/${encodeURIComponent(loaded.enwiki.replaceAll(' ', '_'))}`}
          title={record.label}
          className="inline-flex items-center gap-1.5 rounded-sm text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent"
        >
          Wikipedia
          <ArrowTopRightOnSquareIcon aria-hidden="true" className="size-3.5 fill-current" />
        </SourcePreviewLink>
      ) : null}
    </div>
  )
}
