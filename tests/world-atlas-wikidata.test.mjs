import assert from 'node:assert/strict'
import test from 'node:test'

import { parseWikidataLandmark, wikipediaUrlFromTitle } from '../server/atlas/world/wikidata.mjs'

test('parseWikidataLandmark keeps capital-of, Wikipedia, and Pleiades identifiers from the entity', () => {
  const landmark = parseWikidataLandmark({
    type: 'item',
    id: 'Q181007',
    labels: { en: { value: 'Hattusa' } },
    descriptions: { en: { value: 'capital of the Hittites' } },
    sitelinks: { enwiki: { title: 'Hattusa' } },
    claims: {
      P625: [{
        rank: 'preferred',
        mainsnak: {
          snaktype: 'value',
          datavalue: {
            type: 'globecoordinate',
            value: { latitude: 40.0197, longitude: 34.6153, precision: 0.0001, globe: 'http://www.wikidata.org/entity/Q2' },
          },
        },
      }],
      P1376: [{
        rank: 'preferred',
        mainsnak: {
          snaktype: 'value',
          datavalue: { type: 'wikibase-entityid', value: { id: 'Q2796' } },
        },
      }],
      P1584: [{
        rank: 'normal',
        mainsnak: { snaktype: 'value', datavalue: { type: 'string', value: '845836' } },
      }],
    },
  })
  assert.equal(landmark.qid, 'Q181007')
  assert.deepEqual(landmark.capitalOf, ['Q2796'])
  assert.equal(landmark.wikipediaTitle, 'Hattusa')
  assert.equal(landmark.pleiadesId, '845836')
  assert.equal(wikipediaUrlFromTitle(landmark.wikipediaTitle), 'https://en.wikipedia.org/wiki/Hattusa')
  assert.deepEqual(landmark.capitalPeriods, [{ id: 'Q2796', startYear: null, endYear: null }])
})

test('parseWikidataLandmark keeps the years each capital-of statement gives', () => {
  // Memphis (Q5715) as the pinned snapshot records it: capital of the Old Kingdom of Egypt
  // without years, and of Egypt from 2707 to 2216 BCE.
  const qualifier = (property, time) => ({
    snaktype: 'value',
    property,
    datavalue: { type: 'time', value: { time, timezone: 0, before: 0, after: 0, precision: 9, calendarmodel: 'http://www.wikidata.org/entity/Q1985786' } },
  })
  const landmark = parseWikidataLandmark({
    type: 'item',
    id: 'Q5715',
    labels: { en: { value: 'Memphis' } },
    claims: {
      P625: [{
        rank: 'normal',
        mainsnak: {
          snaktype: 'value',
          datavalue: { type: 'globecoordinate', value: { latitude: 29.844667, longitude: 31.250917, precision: 0.0001, globe: 'http://www.wikidata.org/entity/Q2' } },
        },
      }],
      P1376: [
        { rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q177819' } } } },
        {
          rank: 'normal',
          mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q79' } } },
          qualifiers: { P580: [qualifier('P580', '-2707-00-00T00:00:00Z')], P582: [qualifier('P582', '-2216-00-00T00:00:00Z')] },
        },
      ],
    },
  })
  assert.deepEqual(landmark.capitalOf, ['Q177819', 'Q79'])
  // On the internal axis (0 = 1 BCE): 2707 BCE is -2706.
  assert.deepEqual(landmark.capitalPeriods, [
    { id: 'Q177819', startYear: null, endYear: null },
    { id: 'Q79', startYear: -2706, endYear: -2215 },
  ])
})

function timeClaim(time, precision) {
  return {
    rank: 'normal',
    mainsnak: {
      snaktype: 'value',
      datavalue: {
        type: 'time',
        value: { time, precision, before: 0, after: 0, calendarmodel: 'http://www.wikidata.org/entity/Q1985786' },
      },
    },
  }
}

test('competing inception statements keep the coarsest earliest interval', () => {
  const landmark = parseWikidataLandmark({
    type: 'item',
    id: 'Q18097',
    labels: { en: { value: 'Great Zimbabwe' } },
    claims: {
      P625: [{
        rank: 'preferred',
        mainsnak: {
          snaktype: 'value',
          datavalue: {
            type: 'globecoordinate',
            value: { latitude: -20.266667, longitude: 30.933333, precision: 0.01, globe: 'http://www.wikidata.org/entity/Q2' },
          },
        },
      }],
      P571: [
        timeClaim('+1100-00-00T00:00:00Z', 7),
        timeClaim('+1050-00-00T00:00:00Z', 9),
      ],
    },
  })
  assert.equal(landmark.validFrom, 1100)
  assert.equal(landmark.validFromTemporal.precision, 'century')
  assert.equal(landmark.validFromTemporal.earliest, 1001)
  assert.equal(landmark.validFromTemporal.latest, 1100)
})
