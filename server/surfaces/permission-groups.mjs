// Photos-style permission groups for Minnex Study surfaces (MCP, CLI, and HTTP /api/v1).
// Every capability belongs to exactly one of the four groups so readers can grant or revoke
// agent access with calm, plain-language switches in Settings > Agent and MCP access or
// override a single CLI/MCP invocation with --allow <groups>.

import { SurfaceError } from '@tjalve/minnex-surfaces'

export const STUDY_PERMISSION_GROUPS = Object.freeze(['read', 'organize', 'library', 'author'])
export const DEFAULT_MCP_PERMISSIONS = Object.freeze(['read'])
export const DEFAULT_API_PERMISSIONS = Object.freeze(['read', 'organize', 'library', 'author'])

export const SURFACES_MCP_PREF_KEY = 'surfaces.mcpPermissions'
export const SURFACES_API_PREF_KEY = 'surfaces.apiPermissions'
export const ALLOW_HEADER = 'x-minnex-allow'

const GROUP_SET = new Set(STUDY_PERMISSION_GROUPS)

export const PERMISSION_GROUP_DETAILS = Object.freeze({
  read: Object.freeze({
    id: 'read',
    label: 'Read library and maps',
    description: 'Read books, search passages, explore people, lineages, historical maps, notes, catalogs, and Study data contracts.',
  }),
  organize: Object.freeze({
    id: 'organize',
    label: 'Organize notes and views',
    description: 'Create, edit, and archive notes, study lists, and Map Studio layer presets.',
  }),
  library: Object.freeze({
    id: 'library',
    label: 'Manage library and feeds',
    description: 'Install, remove, and switch resource tiers, subscribe to publisher catalogs, and import local books.',
  }),
  author: Object.freeze({
    id: 'author',
    label: 'Author packs and extract names',
    description: 'Scaffold new pack or world templates and run local name extraction on imported books.',
  }),
})

export const CAPABILITY_PERMISSION_GROUPS = Object.freeze({
  // read
  'study.corpora.list': 'read',
  'study.resources.get': 'read',
  'study.notes.list': 'read',
  'study.notes.get': 'read',
  'study.lists.list': 'read',
  'study.lists.get': 'read',
  'study.contents.get': 'read',
  'study.passages.get': 'read',
  'study.passages.search': 'read',
  'study.people.find': 'read',
  'study.lineage.rulers': 'read',
  'study.lineage.person': 'read',
  'study.lineage.graph': 'read',
  'study.connections.list': 'read',
  'study.mentions.list': 'read',
  'study.worlds.list': 'read',
  'study.surfaces.list': 'read',
  'study.atlas.features': 'read',
  'study.atlas.reign': 'read',
  'study.journeys.trace': 'read',
  'study.catalogs.list': 'read',
  'study.contracts.list': 'read',
  'study.contracts.get': 'read',
  'study.packs.validate': 'read',
  'study.layers.list': 'read',

  // organize
  'study.notes.create': 'organize',
  'study.notes.update': 'organize',
  'study.notes.archive': 'organize',
  'study.lists.save': 'organize',
  'study.lists.update': 'organize',
  'study.lists.archive': 'organize',
  'study.layers.save': 'organize',

  // library
  'study.resources.install': 'library',
  'study.resources.remove': 'library',
  'study.resources.tier': 'library',
  'study.catalogs.add': 'library',
  'study.catalogs.remove': 'library',
  'study.packs.import': 'library',

  // author
  'study.packs.scaffold': 'author',
  'study.packs.extract': 'author',
})

function canonicalOrder(selected) {
  return STUDY_PERMISSION_GROUPS.filter((group) => selected.has(group))
}

/**
 * Strictly parses a comma-separated string or array of permission groups (supporting "all"
 * and "none"). Throws SurfaceError('invalid_input') for unknown group names.
 */
export function parsePermissionGroups(raw, { field = 'allow' } = {}) {
  const tokens = Array.isArray(raw)
    ? raw.map((item) => String(item ?? '').trim().toLowerCase()).filter(Boolean)
    : typeof raw === 'string'
      ? raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
      : null

  if (tokens === null) {
    throw new SurfaceError('invalid_input', `${field}: Expected a comma-separated list or array of permission groups (${STUDY_PERMISSION_GROUPS.join(', ')}, or all).`, { field })
  }

  const selected = new Set()
  for (const token of tokens) {
    if (token === 'all' || token === '*') {
      for (const group of STUDY_PERMISSION_GROUPS) selected.add(group)
      continue
    }
    if (token === 'none') continue
    if (!GROUP_SET.has(token)) {
      throw new SurfaceError(
        'invalid_input',
        `${field}: Unknown permission group "${token}". Allowed groups are ${STUDY_PERMISSION_GROUPS.join(', ')}, all, or none.`,
        { field, hint: `Use a comma-separated subset of ${STUDY_PERMISSION_GROUPS.join(', ')}, or "all".` },
      )
    }
    selected.add(token)
  }
  return canonicalOrder(selected)
}

/**
 * Tolerantly normalizes stored permission preferences, falling back to defaults when unset.
 */
export function normalizePermissionGroups(raw, fallback = DEFAULT_MCP_PERMISSIONS) {
  if (raw === undefined || raw === null) return [...fallback]
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase()
    if (trimmed === '' || trimmed === 'none') return []
    const tokens = trimmed.split(',').map((item) => item.trim()).filter(Boolean)
    const selected = new Set()
    for (const token of tokens) {
      if (token === 'all' || token === '*') {
        for (const group of STUDY_PERMISSION_GROUPS) selected.add(group)
      } else if (GROUP_SET.has(token)) {
        selected.add(token)
      }
    }
    return canonicalOrder(selected)
  }
  if (Array.isArray(raw)) {
    const selected = new Set()
    for (const item of raw) {
      const token = String(item ?? '').trim().toLowerCase()
      if (token === 'all' || token === '*') {
        for (const group of STUDY_PERMISSION_GROUPS) selected.add(group)
      } else if (GROUP_SET.has(token)) {
        selected.add(token)
      }
    }
    return canonicalOrder(selected)
  }
  return [...fallback]
}

/** Serializes a permission group list for flat PreferencesStore persistence. */
export function serializePermissionGroups(groups) {
  const normalized = parsePermissionGroups(groups, { field: 'permissions' })
  return normalized.length > 0 ? normalized.join(',') : 'none'
}

/** Reads structured surfaces permissions from a PreferencesStore values object. */
export function readSurfacesPermissionsFromValues(values) {
  const source = values && typeof values === 'object' ? values : {}
  const nested = source.surfaces && typeof source.surfaces === 'object' ? source.surfaces : null
  const mcpRaw = SURFACES_MCP_PREF_KEY in source ? source[SURFACES_MCP_PREF_KEY] : nested?.mcpPermissions
  const apiRaw = SURFACES_API_PREF_KEY in source ? source[SURFACES_API_PREF_KEY] : nested?.apiPermissions
  return {
    mcpPermissions: normalizePermissionGroups(mcpRaw, DEFAULT_MCP_PERMISSIONS),
    apiPermissions: normalizePermissionGroups(apiRaw, DEFAULT_API_PERMISSIONS),
  }
}

export function permissionGroupForCapability(id) {
  return CAPABILITY_PERMISSION_GROUPS[id] ?? null
}

export function isCapabilityAllowed(id, allowedGroups) {
  const group = permissionGroupForCapability(id)
  if (!group) return false
  const allowed = allowedGroups instanceof Set ? allowedGroups : new Set(allowedGroups ?? [])
  return allowed.has(group)
}

export function assertCapabilityAllowed(id, allowedGroups, { surface = 'mcp' } = {}) {
  const group = permissionGroupForCapability(id)
  if (!group) {
    throw new SurfaceError('forbidden', `Capability ${id} has no assigned permission group.`, {
      hint: 'Check study.contracts.list or contact Minnex Study maintainers.',
    })
  }
  if (isCapabilityAllowed(id, allowedGroups)) return group
  const detail = PERMISSION_GROUP_DETAILS[group]
  const surfaceLabel = surface === 'mcp' ? 'MCP' : 'API'
  throw new SurfaceError(
    'forbidden',
    `${id} requires the "${group}" permission group (${detail.label}), which is currently off for ${surfaceLabel}.`,
    {
      hint: `Enable "${group}" in Settings > Agent and MCP access (under Online & privacy), or pass --allow ${group} (or --allow all).`,
    },
  )
}
