// The one corpus-failure shape every corpus surface throws (and study-server.mjs's
// sendResourceProblem maps to HTTP problems): an Error carrying a `resourceFailure`
// with a stable machine code. Shared by corpus-service.mjs and the per-corpus hooks in
// corpus-registry.mjs so a registry entry's own guards fail exactly like the service's.

/**
 * @param {'unknown-corpus'|'unknown-edition'|'unknown-address'|'not-installed'|'unparseable'} code
 * @param {string} message
 * @param {object} [details]
 */
export function corpusError(code, message, details = {}) {
  const error = new Error(message)
  error.resourceFailure = { code, message, details }
  return error
}
