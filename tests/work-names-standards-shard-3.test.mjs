import test from 'node:test'

import {
  STANDARDS_SHARD_COUNT,
  verifyWorkNamesStandardsShard,
} from './helpers/work-names-standards-shard.mjs'

test('released packs (standards shard 3/4) export to valid deterministic TEI/LPF files equal to committed pins', async () => {
  await verifyWorkNamesStandardsShard(3, STANDARDS_SHARD_COUNT)
})
