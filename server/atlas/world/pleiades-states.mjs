import { readTarGzipEntries } from '../../archive.mjs'
import { parseCsvRecords } from '../pleiades.mjs'

// The kingdoms and empires the Pleiades gazetteer records as places of the type "state", with
// every name it gives each: its "Achaemenid empire" is also the "Persian Empire". A state
// Pleiades names as Cliopatria names one of its realms is that realm, and its other names are
// the realm's other names: the names a reader can find the realm by on the world map. Read
// from the gazetteer's relational export (data/gis), which lists every place's types and names.

const PLEIADES_ROOT = 'isawnyu-pleiades.datasets-b6a6790'
const GIS_DIRECTORY = `${PLEIADES_ROOT}/data/gis`
const STATE_PLACE_TYPE = 'state'
// The names a place goes by; an "ethnic" name names its people ("Muskāja"), not the state.
const PLACE_NAME_TYPES = new Set(['geographic', 'associated_modern'])

// The states of the pinned Pleiades 4.1 export: a different count means the export is not the
// one these names were read from.
export const EXPECTED_PLEIADES_STATES = 17

export const PLEIADES_STATE_MEMBERS = Object.freeze({
  places: `${GIS_DIRECTORY}/places.csv`,
  placeTypes: `${GIS_DIRECTORY}/places_place_types.csv`,
  names: `${GIS_DIRECTORY}/names.csv`,
})

/**
 * The states of an installed Pleiades archive, each with its title and names.
 *
 * @param {string} archivePath the verified pleiades-v4.1.tar.gz
 */
export async function loadPleiadesStates(archivePath) {
  const members = await readTarGzipEntries(archivePath, new Set(Object.values(PLEIADES_STATE_MEMBERS)))
  const text = (path) => {
    const bytes = members.get(path)
    if (!bytes) throw new Error(`PLEIADES_STATE_MEMBER_MISSING:${path.split('/').pop()}`)
    return bytes.toString('utf8')
  }
  return parsePleiadesStates({
    places: text(PLEIADES_STATE_MEMBERS.places),
    placeTypes: text(PLEIADES_STATE_MEMBERS.placeTypes),
    names: text(PLEIADES_STATE_MEMBERS.names),
  })
}

/**
 * The states among the gazetteer's places, each with its id, page, title and the names it
 * goes by (romanized, as the gazetteer writes them in Latin letters).
 *
 * @param {{ places: string, placeTypes: string, names: string }} csv the three CSV texts
 * @returns {{ id: string, uri: string, title: string, names: { name: string, nameType: string }[] }[]}
 */
export function parsePleiadesStates({ places, placeTypes, names }) {
  const stateIds = new Set(parseCsvRecords(placeTypes).records
    .filter((record) => record.place_type === STATE_PLACE_TYPE)
    .map((record) => String(record.place_id).trim()))
  const states = new Map()
  for (const record of parseCsvRecords(places).records) {
    const id = String(record.id ?? '').trim()
    if (!stateIds.has(id)) continue
    states.set(id, { id, uri: String(record.uri ?? '').trim(), title: cleanName(record.title), names: [] })
  }
  for (const record of parseCsvRecords(names).records) {
    const state = states.get(String(record.place_id ?? '').trim())
    if (!state || !PLACE_NAME_TYPES.has(record.name_type)) continue
    for (const field of ['romanized_form_1', 'romanized_form_2', 'romanized_form_3']) {
      // A romanized form can list several spellings apart with commas.
      for (const value of String(record[field] ?? '').split(',')) {
        const name = cleanName(value)
        if (name) state.names.push({ name, nameType: record.name_type })
      }
    }
  }
  return [...states.values()].sort((left, right) => left.id.localeCompare(right.id))
}

/**
 * The other names of the realms a state is: every name of a state (its title without the
 * gazetteer's qualifier, "Phrygia (kingdom)" → "Phrygia", and the names it goes by) once,
 * for the realm whose name one of them is, leaving out that realm's own name.
 *
 * @param {ReturnType<typeof parsePleiadesStates>} states
 * @param {Iterable<string>} realmNames the realm names of the map, as the map shows them
 * @returns {{ realmName: string, name: string, sourceRecord: string, sourceUrl: string, nameType: string }[]}
 */
export function realmOtherNames(states, realmNames) {
  const realmsByKey = new Map()
  for (const realmName of realmNames) {
    const key = nameKey(realmName)
    if (key && !realmsByKey.has(key)) realmsByKey.set(key, realmName)
  }
  const rows = []
  for (const state of states) {
    const forms = [
      { name: withoutQualifier(state.title), nameType: 'title' },
      ...state.names,
    ].filter((form) => nameKey(form.name))
    const realms = [...new Set(forms.map((form) => realmsByKey.get(nameKey(form.name))).filter(Boolean))]
    for (const realmName of realms) {
      const seen = new Set([nameKey(realmName)])
      for (const form of forms) {
        const key = nameKey(form.name)
        if (seen.has(key)) continue
        seen.add(key)
        rows.push({ realmName, name: form.name, sourceRecord: state.id, sourceUrl: state.uri, nameType: form.nameType })
      }
    }
  }
  return rows
}

function cleanName(value) {
  return String(value ?? '').replace(/\p{Cf}+/gu, '').replace(/\s+/gu, ' ').trim()
}

// "Phrygia (kingdom)" → "Phrygia": the gazetteer's word for what kind of place a title names.
function withoutQualifier(title) {
  return cleanName(String(title ?? '').replace(/\s*\([^)]*\)\s*$/u, ''))
}

// A name's letters alone: "Achaemenid empire" and "Achaemenid Empire" are one name.
function nameKey(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu, '')
}
