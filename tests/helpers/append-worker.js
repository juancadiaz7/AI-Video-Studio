'use strict';
// Used by the concurrency test: appends cost entries through the Supabase driver without any network.
const [dir, projectId, count, worker] = process.argv.slice(2);
if (dir) {
  const { localStore } = require('../../studio/store');
  const { replicatedStore, createClient } = require('../../studio/store/supabase');
  const store = replicatedStore({ local: localStore(dir), client: createClient({ url: 'http://127.0.0.1:9', key: 'sb_secret_unused_000000' }), executorId: `w${worker}` });
  for (let i = 0; i < Number(count); i++) store.append('costs', { projectId, step: `w${worker}-${i}`, provider: 'local', estimatedEur: 0, actualEur: 0 });
}
