'use strict';
// Custom Promptfoo provider. Local checks only: no API, judge model or direct provider SDK.
const { loadLibrary } = require('../../studio/editorial/library');
const { reviewLocal } = require('../../studio/editorial/review');
module.exports = class EditorialFixtureProvider {
  id() { return 'studio-editorial-local'; }
  async callApi(prompt) {
    const library = loadLibrary();
    const reference = library.entries.find(e => e.id === String(prompt).trim());
    if (!reference?.document) return { error: 'Unknown local editorial fixture.' };
    // Keep expected labels out of the evaluated document and exclude self-comparison.
    const result = reviewLocal(reference.document, { library, blind: true, seconds: 75 });
    return { output: JSON.stringify(result), cost: 0, tokenUsage: { total: 0, prompt: 0, completion: 0 }, metadata: { referenceId: reference.id, referenceHash: reference.hash, knowledgeHash: library.version, evaluationScope: 'local-contract-and-evidence-only' } };
  }
};
