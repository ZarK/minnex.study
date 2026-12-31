import { parsePleiadesPlaceUrl, PleiadesPreviewService } from './pleiades-preview-service.mjs'
import { parseSeshatPolityUrl, SeshatPreviewService } from './seshat-preview-service.mjs'
import { parseWikidataItemUrl, previewError, WikidataPreviewService } from './wikidata-preview-service.mjs'
import { parseWikipediaArticleUrl, WikipediaPreviewService } from './wikipedia-preview-service.mjs'

export class KnowledgePreviewService {
  #pleiades
  #seshat
  #wikidata
  #wikipedia

  constructor({ atlasService = null, fetchImpl = globalThis.fetch } = {}) {
    this.#wikipedia = new WikipediaPreviewService({ fetchImpl })
    this.#wikidata = new WikidataPreviewService({ fetchImpl })
    this.#pleiades = new PleiadesPreviewService({ atlasService, fetchImpl })
    this.#seshat = new SeshatPreviewService({ fetchImpl })
  }

  async preview(sourceUrl) {
    const kind = classifyKnowledgeUrl(sourceUrl)
    if (kind === 'wikipedia') {
      return { provider: 'wikipedia', providerLabel: 'Wikipedia', ...await this.#wikipedia.preview(sourceUrl) }
    }
    if (kind === 'wikidata') {
      return { provider: 'wikidata', providerLabel: 'Wikidata', ...await this.#wikidata.preview(sourceUrl) }
    }
    if (kind === 'pleiades') {
      return { provider: 'pleiades', providerLabel: 'Pleiades', ...await this.#pleiades.preview(sourceUrl) }
    }
    if (kind === 'seshat') {
      return { provider: 'seshat', providerLabel: 'Seshat', ...await this.#seshat.preview(sourceUrl) }
    }
    throw previewError(400, 'unsupported-preview-url', 'This link does not have a short preview.')
  }
}

export function classifyKnowledgeUrl(value) {
  try {
    parseWikipediaArticleUrl(value)
    return 'wikipedia'
  } catch {
    // Try the next known preview host.
  }
  try {
    parseWikidataItemUrl(value)
    return 'wikidata'
  } catch {
    // Try the next known preview host.
  }
  try {
    parsePleiadesPlaceUrl(value)
    return 'pleiades'
  } catch {
    // Try the next known preview host.
  }
  try {
    parseSeshatPolityUrl(value)
    return 'seshat'
  } catch {
    return null
  }
}
