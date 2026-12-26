'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {describe,it} = require('node:test');

describe('BD-07 proof contract', () => {
  it('preserves the committed fixed configuration', () => {
    const c=JSON.parse(fs.readFileSync('docs/bd-07-proof/proof-config.json','utf8'));
    assert.equal(c.chainId,1);
    assert.equal(c.fromBlock,20000000);
    assert.equal(c.toBlock,20009999);
    assert.equal(c.requestBudget,2000);
    assert.equal(c.coverageScope,'newly-discovered-pools-only');
    assert.equal(c.crossCheckRpcUrl,'https://ethereum.publicnode.com');
  });
});
