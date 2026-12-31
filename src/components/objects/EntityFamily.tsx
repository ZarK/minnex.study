import { GlobeAltIcon } from '@heroicons/react/16/solid'
import { useEffect, useMemo, useState } from 'react'

import { formatHistoricalYear } from '../atlas/world/year-format'
import { isImpossibleLife, lifeText, reignText } from '../../domain/lineage-graph'
import { formatOfficeLabel, tenureYear, type BookPerson, type LineageDate, type LineagePersonRef, type PlacePoint } from '../../domain/lineage'
import { fetchKnownBookPerson } from '../../resources/lineage-api'
import type { AppRoute } from '../../screens/app-routes'
import { useShell } from '../layout/shell-context'
import { formatSiteLabel, SourcePreviewLink } from '../knowledge/SourcePreviewLink'
import { HouseMark } from '../lineage/HouseMark'
import { SexBadge } from '../lineage/SexBadge'
import { Button } from '../primitives'
import { ObjectSection } from './ObjectCard'

const LINKED_BUTTON = 'rounded-sm text-left text-style-body text-study-text underline decoration-study-ink/30 underline-offset-4 hover:decoration-study-ink/70 focus-visible:outline-2 focus-visible:outline-study-accent'
const RELATIVE_GROUP_CAP = 6

const isCoarseDate = (date: LineageDate) => (date.precision ?? 9) < 9

function capitalizeFirst(value: string): string {
  return value.length > 0 ? value[0].toLocaleUpperCase('en-US') + value.slice(1) : value
}

function normalizeNameKey(label: string): string {
  return label.trim().replace(/[’‘`]/gu, "'").toLocaleLowerCase('en-US')
}

/** Deterministic house mark index so one house keeps a consistent colour and shape on cards. */
export function houseMarkIndex(houseLabel: string): number {
  const normalized = normalizeNameKey(houseLabel)
  let hash = 0
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0
  }
  return hash % 12
}

/**
 * Clean biography life line ("806–858 CE", "Died 858 CE", "Born 849 CE") — never malformed phrases
 * like "Lived died 858 CE". Returns null when nothing is recorded or dates contradict each other.
 */
export function formatEntityLife(
  born: LineageDate | undefined,
  died: LineageDate | undefined,
  formatYear: (year: number) => string = formatHistoricalYear,
): string | null {
  if (isImpossibleLife(born, died)) return null
  if (born && died) {
    if (born.year === died.year) {
      return `${isCoarseDate(born) || isCoarseDate(died) ? 'About ' : ''}${formatYear(born.year)}`
    }
    if (died.year < born.year) {
      const text = lifeText(born, died, formatYear)
      return text ? capitalizeFirst(text) : null
    }
    if (!isCoarseDate(born) && !isCoarseDate(died)) {
      return reignText({ start: born, end: died }, formatYear)
    }
    const span = reignText({ start: born, end: died }, formatYear)
    if (isCoarseDate(born) && !isCoarseDate(died) && span) return `About ${span}`
    const left = `${isCoarseDate(born) ? 'About ' : ''}${formatYear(born.year)}`
    const right = `${isCoarseDate(died) ? 'about ' : ''}${formatYear(died.year)}`
    return `${left}–${right}`
  }
  if (born) return `Born ${isCoarseDate(born) ? 'about ' : ''}${formatYear(born.year)}`
  if (died) return `Died ${isCoarseDate(died) ? 'about ' : ''}${formatYear(died.year)}`
  return null
}

/** Quiet birthplace / deathplace summary ("Born in Aachen · Died in Kingdom of Wessex"). */
export function formatEntityPlaces(
  birthplace?: PlacePoint | null,
  deathplace?: PlacePoint | null,
): string | null {
  const bornAt = birthplace?.label?.trim()
  const diedAt = deathplace?.label?.trim()
  const parts = [
    bornAt ? `Born in ${bornAt}` : null,
    diedAt ? `Died in ${diedAt}` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

export interface MergedRelative extends LineagePersonRef {
  fromWikidata: boolean
}

export interface MergedRelativeGroup {
  key: 'parents' | 'partners' | 'children' | 'siblings'
  heading: 'Parents' | 'Partners' | 'Children' | 'Siblings'
  people: readonly MergedRelative[]
}

/**
 * Merges book-recorded and pack-recorded relatives under clean headings without "in Wikidata"
 * suffixes or duplicate names. Book-recorded entries stay first so their in-book links win.
 */
export function mergeEntityRelatives(person: BookPerson): {
  groups: readonly MergedRelativeGroup[]
  hasWikidataKin: boolean
} {
  const specs: readonly {
    key: MergedRelativeGroup['key']
    heading: MergedRelativeGroup['heading']
    book: readonly LineagePersonRef[]
    wikidata: readonly LineagePersonRef[]
  }[] = [
    { key: 'parents', heading: 'Parents', book: person.parents, wikidata: person.wikidataKin.parents },
    { key: 'partners', heading: 'Partners', book: person.partners, wikidata: person.wikidataKin.partners },
    { key: 'children', heading: 'Children', book: person.children, wikidata: person.wikidataKin.children },
    { key: 'siblings', heading: 'Siblings', book: person.siblings, wikidata: person.wikidataKin.siblings ?? [] },
  ]
  let hasWikidataKin = false
  const groups: MergedRelativeGroup[] = []
  for (const spec of specs) {
    const seenIds = new Set<string>()
    const seenNames = new Set<string>()
    const merged: MergedRelative[] = []
    const push = (relative: LineagePersonRef, fromWikidata: boolean) => {
      const entityKey = relative.bookEntityId ?? relative.id
      const nameKey = normalizeNameKey(relative.label)
      if (!nameKey || seenIds.has(relative.id) || seenIds.has(entityKey) || seenNames.has(nameKey)) return
      seenIds.add(relative.id)
      seenIds.add(entityKey)
      seenNames.add(nameKey)
      if (fromWikidata) hasWikidataKin = true
      merged.push({ ...relative, fromWikidata })
    }
    for (const relative of spec.book) push(relative, false)
    for (const relative of spec.wikidata) push(relative, true)
    if (merged.length > 0) groups.push({ key: spec.key, heading: spec.heading, people: merged })
  }
  return { groups, hasWikidataKin }
}

/**
 * Smart Study-first target for any relative link: prefer the installed book entity whenever one
 * exists (`bookEntityId` or a book-recorded relative), otherwise open them in Study Lineage.
 */
export function resolveRelativeTarget(relative: MergedRelative): { kind: 'entity'; entityId: string } | { kind: 'lineage'; personId: string } {
  if (relative.bookEntityId) return { kind: 'entity', entityId: relative.bookEntityId }
  if (!relative.fromWikidata) return { kind: 'entity', entityId: relative.id }
  return { kind: 'lineage', personId: relative.id }
}

export interface EntityLineageActions {
  effectiveOffice: { id: string; label: string; start?: LineageDate; end?: LineageDate } | null
  reignSpan: string | null
  reignRoute: AppRoute | null
  successionRoute: AppRoute | null
  descentRoute: AppRoute | null
  familyRoute: AppRoute | null
}

/** Builds Study-native Atlas Reign Mode and Lineage navigation routes for a person card. */
export function buildEntityLineageActions(
  person: BookPerson,
  treeShown: string | null = null,
  formatYear: (year: number) => string = formatHistoricalYear,
): EntityLineageActions {
  const effectiveOffice = person.primaryOffice ?? person.offices[0] ?? null
  const reignSpan = effectiveOffice ? reignText({ start: effectiveOffice.start, end: effectiveOffice.end }, formatYear) : null
  const reignStartYear = effectiveOffice?.start?.year ?? (effectiveOffice ? tenureYear(effectiveOffice) : null)
  const reignRoute: AppRoute | null = effectiveOffice && person.item
    ? {
        view: 'atlas',
        reign: person.item,
        reignOffice: effectiveOffice.id,
        ...(reignStartYear !== null ? { year: reignStartYear } : {}),
      }
    : null
  const successionRoute: AppRoute | null = effectiveOffice
    ? { view: 'lineage', lineageOffice: effectiveOffice.id, lineagePerson: person.treePerson }
    : null
  const descentRoute: AppRoute | null = effectiveOffice
    ? { view: 'lineage', lineageOffice: effectiveOffice.id, lineageView: 'descent', lineagePerson: person.treePerson }
    : null
  const familyRoute: AppRoute | null = person.hasTree && treeShown !== person.treePerson
    ? (effectiveOffice
        ? { view: 'lineage', lineageOffice: effectiveOffice.id, lineageView: 'family', lineagePerson: person.treePerson }
        : { view: 'lineage', lineagePerson: person.treePerson })
    : null
  return { effectiveOffice, reignSpan, reignRoute, successionRoute, descentRoute, familyRoute }
}

function displayOfficesOf(person: BookPerson): readonly { id: string; label: string; start?: LineageDate; end?: LineageDate }[] {
  const list: { id: string; label: string; start?: LineageDate; end?: LineageDate }[] = []
  const seen = new Set<string>()
  const add = (office: { id: string; label: string; start?: LineageDate; end?: LineageDate }) => {
    const key = `${office.id}|${office.start?.year ?? ''}|${office.end?.year ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    list.push(office)
  }
  if (person.primaryOffice) add(person.primaryOffice)
  for (const office of person.offices) {
    if (person.primaryOffice && office.id === person.primaryOffice.id) continue
    add(office)
  }
  return list.slice(0, 4)
}

// A person's place in lineage, on the card of anyone a book names: their life, places, house,
// sovereign offices, Study-first links into Atlas Reign Mode and Lineage views, and merged family
// lists that open relatives directly inside Study whenever a book names them.
export function EntityFamily({
  entityId,
  onOpenEntity,
  onOpenRelative,
  treeShown = null,
}: {
  entityId: string
  onOpenEntity?: (entityId: string) => void
  onOpenRelative?: (entityId: string) => void
  treeShown?: string | null
}) {
  const shell = useShell()
  const [person, setPerson] = useState<BookPerson | null>(null)
  const [expandedGroups, setExpandedGroups] = useState<Partial<Record<MergedRelativeGroup['key'], boolean>>>({})

  useEffect(() => {
    setPerson(null)
    setExpandedGroups({})
    const controller = new AbortController()
    fetchKnownBookPerson(entityId, controller.signal).then(setPerson).catch(() => undefined)
    return () => controller.abort()
  }, [entityId])

  const merged = useMemo(() => (person ? mergeEntityRelatives(person) : null), [person])

  if (!person || !merged) return null

  const { groups, hasWikidataKin } = merged
  const hasFamily = groups.length > 0
  const displayOffices = displayOfficesOf(person)
  const needsPack = Boolean(person.item) && !person.lineageInstalled && !person.notable
  const life = formatEntityLife(person.born, person.died, formatHistoricalYear)
  const places = formatEntityPlaces(person.birthplace, person.deathplace)
  const primaryHouse = person.primaryHouse?.trim() || person.houses?.[0]?.trim() || null
  const packLabel = person.inPack && person.packLabel && normalizeNameKey(person.packLabel) !== normalizeNameKey(person.label)
    ? person.packLabel
    : null
  const actions = buildEntityLineageActions(person, treeShown, formatHistoricalYear)

  if (!hasFamily && displayOffices.length === 0 && !needsPack && !life && !places && !primaryHouse && !person.notable && !packLabel) return null

  const openStudyEntity = onOpenEntity ?? onOpenRelative ?? ((id: string) => shell.openObject({ kind: 'entity', entityId: id }))
  const handleOpenRelative = (relative: MergedRelative) => {
    const target = resolveRelativeTarget(relative)
    if (target.kind === 'entity') openStudyEntity(target.entityId)
    else shell.openRoute({ view: 'lineage', lineagePerson: target.personId })
  }

  const isCustomWorld = Boolean(person.worldId && person.worldId !== 'earth')
  const showAttribution = (hasWikidataKin || person.inPack) && !person.notable
  const attributionLabel = isCustomWorld
    ? `Source: ${person.source ?? person.worldId}`
    : 'Source: Wikidata (CC0)'
  const hasNavRow = Boolean(actions.successionRoute || actions.descentRoute || actions.familyRoute)

  return (
    <ObjectSection heading={person.notable && !hasFamily && displayOffices.length === 0 ? 'Who they were' : 'Line & family'}>
      <div className="grid min-w-0 gap-3">
        {packLabel || person.role || life || primaryHouse || places ? (
          <div className="grid min-w-0 gap-1">
            {packLabel ? (
              <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-style-body font-medium text-study-ink">
                <button
                  type="button"
                  onClick={() => shell.openRoute(actions.successionRoute ?? { view: 'lineage', lineagePerson: person.treePerson })}
                  className={LINKED_BUTTON}
                >
                  {packLabel}
                </button>
                {person.sex ? <SexBadge sex={person.sex} className="text-style-meta" /> : null}
              </p>
            ) : null}
            {person.role ? <p className="text-style-meta text-pretty text-study-muted">{person.role}</p> : null}
            {life || primaryHouse ? (
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-style-body text-study-text">
                {life ? <span className="tabular-nums">{life}</span> : null}
                {!packLabel && person.sex ? <SexBadge sex={person.sex} className="text-style-meta" /> : null}
                {life && primaryHouse ? <span aria-hidden="true" className="text-study-muted">·</span> : null}
                {primaryHouse ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <HouseMark index={houseMarkIndex(primaryHouse)} className="size-3 shrink-0" />
                    <span className="truncate">{primaryHouse}</span>
                  </span>
                ) : null}
              </p>
            ) : null}
            {places ? <p className="text-style-meta text-pretty text-study-muted">{places}</p> : null}
          </div>
        ) : null}

        {person.notable ? (
          <div className="grid min-w-0 gap-1">
            {person.notable.description ? <p className="text-style-body text-study-text">{person.notable.description}</p> : null}
            <p className="flex flex-wrap gap-x-3 text-style-meta">
              {person.notable.wikipedia ? (
                <SourcePreviewLink
                  href={person.notable.wikipedia}
                  title={person.label}
                  description={person.notable.description || undefined}
                  className={LINKED_BUTTON}
                >
                  {formatSiteLabel(person.notable.wikipedia)}
                </SourcePreviewLink>
              ) : null}
              <SourcePreviewLink
                href={person.notable.wikidata}
                title={person.label}
                description={person.notable.description || undefined}
                className={LINKED_BUTTON}
              >
                Wikidata (CC0)
              </SourcePreviewLink>
            </p>
          </div>
        ) : person.referenceUrl ? (
          <p className="flex flex-wrap gap-x-3 text-style-meta">
            <SourcePreviewLink
              href={person.referenceUrl}
              title={person.label}
              description={person.summary || undefined}
              className={LINKED_BUTTON}
            >
              {formatSiteLabel(person.referenceUrl)}
            </SourcePreviewLink>
          </p>
        ) : null}

        {displayOffices.length > 0 ? (
          <div className="grid min-w-0 gap-1">
            <h4 className="text-style-meta font-medium text-study-muted">{displayOffices.length === 1 ? 'Office' : 'Offices'}</h4>
            <ul className="grid gap-1">
              {displayOffices.map((office, index) => {
                const span = reignText({ start: office.start, end: office.end }, formatHistoricalYear)
                return (
                  <li key={`${office.id}-${index}`}>
                    <button
                      type="button"
                      onClick={() => shell.openRoute({ view: 'lineage', lineageOffice: office.id, lineagePerson: person.treePerson })}
                      className={LINKED_BUTTON}
                    >
                      <span>{formatOfficeLabel(office.label)}</span>
                      {span ? <span className="tabular-nums text-study-muted">, {span}</span> : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}

        {actions.reignRoute || hasNavRow || needsPack ? (
          <div className="grid min-w-0 gap-2">
            {actions.reignRoute ? (() => {
              const reignRoute = actions.reignRoute
              return (
                <Button
                  tone="secondary"
                  size="compact"
                  onClick={() => shell.openRoute(reignRoute)}
                  className="justify-self-start bg-study-accent-soft text-study-accent-text inset-ring-study-accent/30 hover:bg-study-accent/15"
                >
                  <GlobeAltIcon aria-hidden="true" className="size-4 shrink-0 fill-current" />
                  {actions.reignSpan ? `Explore reign on map (${actions.reignSpan})` : 'Explore reign on map'}
                </Button>
              )
            })() : null}
            {hasNavRow ? (
              <div className="flex flex-wrap gap-1.5">
                {actions.successionRoute ? (() => {
                  const successionRoute = actions.successionRoute
                  return (
                    <Button tone="secondary" size="compact" onClick={() => shell.openRoute(successionRoute)}>
                      Succession
                    </Button>
                  )
                })() : null}
                {actions.descentRoute ? (() => {
                  const descentRoute = actions.descentRoute
                  return (
                    <Button tone="secondary" size="compact" onClick={() => shell.openRoute(descentRoute)}>
                      Descent
                    </Button>
                  )
                })() : null}
                {actions.familyRoute ? (() => {
                  const familyRoute = actions.familyRoute
                  return (
                    <Button tone="secondary" size="compact" onClick={() => shell.openRoute(familyRoute)}>
                      Family tree
                    </Button>
                  )
                })() : null}
              </div>
            ) : null}
            {needsPack ? (
              <Button tone="ghost" size="compact" className="justify-self-start" onClick={() => shell.openRoute({ view: 'library', libraryItem: 'lineage' })}>
                Add Rulers and families for offices and the wider line
              </Button>
            ) : null}
          </div>
        ) : null}

        {groups.length > 0 ? (
          <dl className="grid min-w-0 gap-2.5">
            {groups.map((group) => {
              const expanded = expandedGroups[group.key] === true
              const visible = expanded ? group.people : group.people.slice(0, RELATIVE_GROUP_CAP)
              const hiddenCount = group.people.length - visible.length
              return (
                <div key={group.key} className="grid min-w-0 gap-1">
                  <dt className="text-style-meta font-medium text-study-muted">
                    {group.heading}
                    {group.people.length > RELATIVE_GROUP_CAP ? (
                      <span className="ml-1 font-normal tabular-nums">({group.people.length})</span>
                    ) : null}
                  </dt>
                  <dd className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
                    {visible.map((relative) => (
                      <button
                        key={relative.id}
                        type="button"
                        onClick={() => handleOpenRelative(relative)}
                        className={LINKED_BUTTON}
                      >
                        {relative.label}{relative.disputed ? ' (debated)' : ''}
                      </button>
                    ))}
                    {hiddenCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setExpandedGroups((current) => ({ ...current, [group.key]: true }))}
                        className="rounded-sm text-style-meta font-medium text-study-accent-text hover:underline focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        +{hiddenCount} more
                      </button>
                    ) : expanded && group.people.length > RELATIVE_GROUP_CAP ? (
                      <button
                        type="button"
                        onClick={() => setExpandedGroups((current) => ({ ...current, [group.key]: false }))}
                        className="rounded-sm text-style-meta text-study-muted hover:text-study-text hover:underline focus-visible:outline-2 focus-visible:outline-study-accent"
                      >
                        Show fewer
                      </button>
                    ) : null}
                  </dd>
                </div>
              )
            })}
          </dl>
        ) : null}

        {showAttribution ? (
          <p className="text-style-meta text-study-muted">{attributionLabel}</p>
        ) : null}
      </div>
    </ObjectSection>
  )
}
