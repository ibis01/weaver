'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

describe('BD-07 bounded proof contract', () => {
  it('uses the committed fixed proof configuration', () => {
    const c = JSON.parse(fs.readFileSync('docs/bd-07-proof/proof-config.json', 'utf8'));
    assert.equal(c.chainId, 1);
    assert.equal(c.fromBlock, 20000000);
    assert.equal(c.toBlock, 20009999);
    assert.equal(c.requestBudget, 2000);
    assert.equal(c.coverageScope, 'newly-discovered-pools-only');
    assert.equal(c.canonicalDigest.algorithm, 'sha256');
    assert.deepEqual(c.canonicalDigest.eventKey, ['chainId','transactionHash','logIndex']);
  });
});
