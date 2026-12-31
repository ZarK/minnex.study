// A realm's lifespan on its card and in search: the years its borders are drawn, split where
// the realm is missing from more of Cliopatria's own snapshots than a brief gap, and joined
// across a rename only when one name follows the other.
//
// The rows are the installed Cliopatria rows (id, name, Wikidata id, first and last year) for
// the realms Cliopatria links to Q172579, Q148, Q203493 and Q581741, and the snapshot years
// are every year the installed source starts a border map in the eras those rows cover.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LIFESPAN_MISSED_SNAPSHOTS, contestedWikidataIds, territoryLifespanRuns } from '../server/atlas/world/world-atlas-worker.mjs'

const ROWS = [
  [12297, 'Republic of China', 'Q148', 1912, 1912], [12321, 'Republic of China', 'Q148', 1913, 1913],
  [12335, 'Republic of China', 'Q148', 1914, 1915], [12664, 'Republic of China', 'Q148', 1930, 1931],
  [12700, 'Republic of China', 'Q148', 1932, 1935], [12736, 'Republic of China', 'Q148', 1936, 1937],
  [12773, 'Republic of China', 'Q148', 1938, 1938], [12802, 'Republic of China', 'Q148', 1939, 1939],
  [12806, 'Republic of China', 'Q148', 1940, 1940], [12840, 'Republic of China', 'Q148', 1941, 1942],
  [12892, 'Republic of China', 'Q148', 1943, 1943], [12902, 'Republic of China', 'Q148', 1944, 1944],
  [12940, 'Republic of China', 'Q148', 1945, 1945], [12951, 'Republic of China', 'Q148', 1946, 1946],
  [13002, 'Republic of China', 'Q148', 1947, 1947], [13046, 'Republic of China', 'Q148', 1948, 1948],
  [13062, 'Republic of China', 'Q148', 1949, 1949], [13079, "People's Republic of China", 'Q148', 1950, 1952],
  [13083, 'Republic of China', 'Q148', 1950, 2023], [13119, "People's Republic of China", 'Q148', 1953, 1955],
  [13131, "People's Republic of China", 'Q148', 1956, 1962], [13225, "People's Republic of China", 'Q148', 1963, 1986],
  [13412, "People's Republic of China", 'Q148', 1987, 1991], [13465, "People's Republic of China", 'Q148', 1992, 1999],
  [13535, "People's Republic of China", 'Q148', 2000, 2023], [13586, "People's Republic of China", 'Q148', 2024, 2024],
  [13686, 'Republic of China', 'Q148', 2024, 2024],
  [2166, 'Kingdom of Italy', 'Q172579', 587, 601], [2221, 'Kingdom of Italy', 'Q172579', 602, 627],
  [2331, 'Kingdom of Italy', 'Q172579', 628, 632], [2358, 'Kingdom of Italy', 'Q172579', 633, 637],
  [2402, 'Kingdom of Italy', 'Q172579', 638, 640], [2444, 'Kingdom of Italy', 'Q172579', 641, 643],
  [2453, 'Kingdom of Italy', 'Q172579', 644, 660], [2533, 'Kingdom of Italy', 'Q172579', 661, 691],
  [2610, 'Kingdom of Italy', 'Q172579', 692, 704], [2637, 'Kingdom of Italy', 'Q172579', 705, 731],
  [2724, 'Kingdom of Italy', 'Q172579', 732, 740], [2738, 'Kingdom of Italy', 'Q172579', 741, 749],
  [2771, 'Kingdom of Italy', 'Q172579', 750, 750], [2803, 'Kingdom of Italy', 'Q172579', 751, 754],
  [2818, 'Kingdom of Italy', 'Q172579', 755, 756], [2843, 'Kingdom of Italy', 'Q172579', 757, 762],
  [2860, 'Kingdom of Italy', 'Q172579', 763, 774], [3446, 'Kingdom of Italy', 'Q172579', 887, 887],
  [3456, 'Kingdom of Italy', 'Q172579', 888, 891], [3480, 'Kingdom of Italy', 'Q172579', 892, 895],
  [3533, 'Kingdom of Italy', 'Q172579', 898, 898], [3563, 'Kingdom of Italy', 'Q172579', 899, 899],
  [3639, 'Kingdom of Italy', 'Q172579', 911, 921], [3768, 'Kingdom of Italy', 'Q172579', 936, 959],
  [3870, 'Kingdom of Italy', 'Q172579', 960, 969], [11696, 'Kingdom of Italy', 'Q172579', 1862, 1865],
  [11771, 'Kingdom of Italy', 'Q172579', 1866, 1867], [11828, 'Kingdom of Italy', 'Q172579', 1868, 1870],
  [11896, 'Kingdom of Italy', 'Q172579', 1871, 1884], [12003, 'Kingdom of Italy', 'Q172579', 1885, 1904],
  [12223, 'Kingdom of Italy', 'Q172579', 1905, 1911], [12294, 'Kingdom of Italy', 'Q172579', 1912, 1915],
  [12383, 'Kingdom of Italy', 'Q172579', 1916, 1916], [12408, 'Kingdom of Italy', 'Q172579', 1917, 1917],
  [12422, 'Kingdom of Italy', 'Q172579', 1918, 1918], [12462, 'Kingdom of Italy', 'Q172579', 1919, 1919],
  [12486, 'Kingdom of Italy', 'Q172579', 1920, 1921], [12541, 'Kingdom of Italy', 'Q172579', 1922, 1931],
  [12676, 'Kingdom of Italy', 'Q172579', 1932, 1935], [12738, 'Kingdom of Italy', 'Q172579', 1936, 1937],
  [12766, 'Kingdom of Italy', 'Q172579', 1938, 1938], [12781, 'Kingdom of Italy', 'Q172579', 1939, 1939],
  [12827, 'Kingdom of Italy', 'Q172579', 1940, 1940], [12843, 'Kingdom of Italy', 'Q172579', 1941, 1941],
  [12857, 'Kingdom of Italy', 'Q172579', 1942, 1942], [12874, 'Kingdom of Italy', 'Q172579', 1943, 1943],
  [12901, 'Kingdom of Italy', 'Q172579', 1944, 1944], [12924, 'Kingdom of Italy', 'Q172579', 1945, 1945],
  [12987, 'Kingdom of Italy', 'Q172579', 1946, 1946],
  [12453, 'Kingdom of Romania', 'Q203493', 1919, 1919], [12502, 'Kingdom of Romania', 'Q203493', 1920, 1935],
  [12758, 'Kingdom of Romania', 'Q203493', 1936, 1937], [12763, 'Kingdom of Romania', 'Q203493', 1938, 1938],
  [12786, 'Kingdom of Romania', 'Q203493', 1939, 1939], [12822, 'Kingdom of Romania', 'Q203493', 1940, 1940],
  [12850, 'Kingdom of Romania', 'Q203493', 1941, 1941], [12852, 'Kingdom of Romania', 'Q203493', 1942, 1943],
  [12894, 'Kingdom of Romania', 'Q203493', 1944, 1944], [13021, 'Kingdom of Romania', 'Q203493', 1947, 1947],
  [13427, 'Romania', 'Q203493', 1990, 1991], [13489, 'Romania', 'Q203493', 1992, 2023],
  [13689, 'Romania', 'Q203493', 2024, 2024],
  [3638, 'Chimor', 'Q581741', 911, 1176], [5072, 'Chimor', 'Q581741', 1177, 1187],
  [5158, 'Chimu Empire', 'Q581741', 1188, 1201], [5246, 'Chimu Empire', 'Q581741', 1202, 1343],
  [6379, 'Chimu Empire', 'Q581741', 1344, 1374], [6590, 'Chimu Empire', 'Q581741', 1375, 1474],
  [7495, 'Chimu Empire', 'Q581741', 1475, 1481],
].map(([id, name, wikidataId, from, to]) => ({ id, name, wikidata_id: wikidataId, valid_from: from, valid_to: to }))

const SNAPSHOT_YEARS = [
  587, 592, 602, 612, 617, 623, 626, 627, 628, 629, 630, 633, 634, 638, 641, 644, 647, 656, 661, 666, 674, 682, 692, 705, 710,
  718, 724, 732, 741, 750, 751, 755, 757, 763, 768, 772, 775, 778, 783, 788, 793, 800, 806, 814, 825, 830, 840, 850, 860, 866,
  870, 875, 876, 878, 880, 882, 884, 886, 887, 888, 892, 896, 898, 899, 900, 911, 922, 926, 936, 947, 960, 961, 962, 970, 980,
  990, 1000, 1003, 1010, 1015, 1018, 1028, 1034, 1040, 1046, 1056, 1066, 1072, 1085, 1094, 1099, 1111, 1126, 1139, 1147, 1152,
  1169, 1177, 1188, 1192, 1202, 1206, 1210, 1216, 1220, 1227, 1236, 1241, 1250, 1260, 1272, 1279, 1285, 1294, 1305, 1314, 1326,
  1333, 1344, 1352, 1363, 1375, 1385, 1395, 1402, 1407, 1415, 1422, 1429, 1431, 1440, 1450, 1453, 1459, 1463, 1468, 1475, 1482,
  1853, 1856, 1857, 1859, 1860, 1861, 1862, 1863, 1864, 1865, 1866, 1868, 1870, 1871, 1873, 1877, 1880, 1885, 1890, 1895, 1898,
  1900, 1905, 1908, 1911, 1912, 1913, 1914, 1915, 1916, 1917, 1918, 1919, 1920, 1922, 1924, 1926, 1927, 1928, 1929, 1930, 1932,
  1936, 1938, 1939, 1940, 1941, 1942, 1943, 1944, 1945, 1946, 1947, 1948, 1949, 1950, 1953, 1956, 1958, 1960, 1961, 1963, 1967,
  1969, 1973, 1976, 1979, 1983, 1987, 1990, 1991, 1992, 1996, 2000, 2006, 2014, 2024,
]

const lifespans = territoryLifespanRuns(ROWS, SNAPSHOT_YEARS)
const span = (id) => {
  const years = lifespans.get(id)
  return years ? [years.startYear, years.endYear] : null
}

test('every row has a lifespan, and the tolerance is a couple of the source\'s own snapshots', () => {
  assert.equal(lifespans.size, ROWS.length)
  assert.equal(LIFESPAN_MISSED_SNAPSHOTS, 2)
})

test('one name used for three realms centuries apart gives three lifespans', () => {
  // The Lombard kingdom, the medieval Kingdom of Italy, and the kingdom of 1861.
  assert.deepEqual(span(2818), [587, 774])
  assert.deepEqual(span(3768), [887, 969])
  assert.deepEqual(span(12874), [1862, 1946])
})

test('a realm left off one or two snapshots keeps one lifespan; a long absence ends it', () => {
  // The Kingdom of Romania is not drawn in the 1945 and 1946 snapshots, and is again in 1947.
  assert.deepEqual(span(12453), [1919, 1947])
  assert.deepEqual(span(13021), [1919, 1947])
  // Romania after 1989 does not continue the kingdom four decades on.
  assert.deepEqual(span(13489), [1990, 2024])
  // Inside the medieval kingdom, 896-897 and 900-910 each skip one snapshot.
  assert.deepEqual(span(3533), [887, 969])
})

test('a rename joins one lifespan; two realms drawn at the same time never do', () => {
  assert.deepEqual(span(3638), [911, 1481])
  assert.deepEqual(span(6590), [911, 1481])
  // Cliopatria links both Chinas to Q148: the People's Republic keeps its own years, and the
  // Republic of China is two realms, before and after the years it is not drawn (1916-1929).
  assert.deepEqual(span(13535), [1950, 2024])
  assert.deepEqual(span(12297), [1912, 1915])
  assert.deepEqual(span(12664), [1930, 2024])
  assert.deepEqual(span(13083), [1930, 2024])
})

test('rows without a lifespan of their own fall back to their own years on the card', () => {
  const single = territoryLifespanRuns([{ id: 1, name: 'Only', wikidata_id: null, valid_from: 10, valid_to: 20 }], [])
  assert.deepEqual(single.get(1), { startYear: 10, endYear: 20 })
  assert.equal(territoryLifespanRuns([], SNAPSHOT_YEARS).size, 0)
})

test('a Wikidata id the source attaches to different Wikipedia articles is not trusted', () => {
  const contested = contestedWikidataIds([
    { wikidata_id: 'Q202266', wikipedia_slug: 'Norway' },
    { wikidata_id: 'Q202266', wikipedia_slug: 'Margaret I of Denmark' },
    { wikidata_id: 'Q175881', wikipedia_slug: 'Roman Republic' },
    { wikidata_id: 'Q175881', wikipedia_slug: 'Roman Republic (1798-1799)' },
    { wikidata_id: 'Q34', wikipedia_slug: 'Sweden' },
    { wikidata_id: 'Q34', wikipedia_slug: 'Sweden' },
    { wikidata_id: null, wikipedia_slug: 'Nowhere' },
  ])
  assert.deepEqual([...contested].sort(), ['Q175881', 'Q202266'])
})
