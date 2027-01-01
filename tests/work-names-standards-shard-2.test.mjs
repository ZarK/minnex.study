import test from 'node:test'

import {
  STANDARDS_SHARD_COUNT,
  verifyWorkNamesStandardsShard,
} from './helpers/work-names-standards-shard.mjs'

test('released packs (standards shard 2/4) export to valid deterministic TEI/LPF files equal to committed pins', async () => {
  await verifyWorkNamesStandardsShard(2, STANDARDS_SHARD_COUNT)
})
