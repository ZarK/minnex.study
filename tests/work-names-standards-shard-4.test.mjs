import test from 'node:test'

import {
  STANDARDS_SHARD_COUNT,
  verifyWorkNamesStandardsShard,
} from './helpers/work-names-standards-shard.mjs'

test('released packs (standards shard 4/4) export to valid deterministic TEI/LPF files equal to committed pins', async () => {
  await verifyWorkNamesStandardsShard(4, STANDARDS_SHARD_COUNT)
})
