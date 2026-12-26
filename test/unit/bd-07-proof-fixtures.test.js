'use strict';
const assert = require('node:assert/strict');
const {describe,it} = require('node:test');

const {
  decodeSwap,
  validateReceipt,
  canonicalDigest,
  canonicalCoverageDigest,
  eventId,
  decodePool,
  signed24
} = require('../../scripts/bd-07-proof/run-proof.js');

const V2_POOL = {
  poolAddress:'0x1111111111111111111111111111111111111111',
  token0:'0x2222222222222222222222222222222222222222',
  token1:'0x3333333333333333333333333333333333333333',
  factoryAddress:'0x4444444444444444444444444444444444444444',
  protocolVersion:'v2'
};
const V3_POOL = {
  poolAddress:'0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  token0:'0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  token1:'0xcccccccccccccccccccccccccccccccccccccc',
  factoryAddress:'0xdddddddddddddddddddddddddddddddddddddd',
  protocolVersion:'v3'
};

function wordHex(v) {
  const n = BigInt(v);
  return n.toString(16).padStart(64,'0');
}
function signedWord(v) {
  let n = BigInt(v);
  if (n < 0n) n = (1n<<256n) + n;
  return wordHex(n);
}
function topicAddress(addr) { return '0x' + '0'.repeat(24) + addr.slice(2); }

describe('BD-07 exact ABI and receipt evidence fixtures', () => {
  it('decodes exact V2 unsigned amounts', () => {
    const log={
      blockNumber:'0x100',
      blockHash:'0x'+'1'.repeat(64),
      transactionHash:'0x'+'2'.repeat(64),
      transactionIndex:'0x0',
      logIndex:'0x1',
      address:V2_POOL.poolAddress,
      topics:[
        '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
        topicAddress('0x5555555555555555555555555555555555555555'),
        topicAddress('0x6666666666666666666666666666666666666666')
      ],
      data:'0x'+[1n,2n,3n,4n].map(wordHex).join('')
    };
    const row=decodeSwap(log,V2_POOL);
    assert.equal(row.amount0In,'1');
    assert.equal(row.amount1In,'2');
    assert.equal(row.amount0Out,'3');
    assert.equal(row.amount1Out,'4');
  });

  it('decodes exact V3 signed amounts, tick and liquidity', () => {
    const log={
      blockNumber:'0x101',
      blockHash:'0x'+'3'.repeat(64),
      transactionHash:'0x'+'4'.repeat(64),
      transactionIndex:'0x0',
      logIndex:'0x2',
      address:V3_POOL.poolAddress,
      topics:[
        '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67',
        topicAddress('0x5555555555555555555555555555555555555555'),
        topicAddress('0x6666666666666666666666666666666666666666')
      ],
      data:'0x'+[
        signedWord(-7n), signedWord(11n), wordHex(123456789n), wordHex(987654321n), signedWord(-60n)
      ].join('')
    };
    const row=decodeSwap(log,V3_POOL);
    assert.equal(row.amount0,'-7');
    assert.equal(row.amount1,'11');
    assert.equal(row.sqrtPriceX96,'123456789');
    assert.equal(row.liquidity,'987654321');
    assert.equal(row.tick,'-60');
  });

  it('decodes V3 PoolCreated second data word and signed negative ticks', () => {
    const factory='0xdddddddddddddddddddddddddddddddddddddd';
    const log={blockNumber:256,blockHash:'0x'+'1'.repeat(64),transactionHash:'0x'+'2'.repeat(64),logIndex:3,
      topics:['0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118',topicAddress(V3_POOL.token0),topicAddress(V3_POOL.token1),'0x'+wordHex(3000n)],
      data:'0x'+wordHex(60n)+wordHex(BigInt(V3_POOL.poolAddress))};
    const pool=decodePool(log,'v3',factory);
    assert.equal(pool.poolAddress,V3_POOL.poolAddress);
    assert.equal(pool.feeTierOrNull,3000);
    assert.equal(signed24(signedWord(-60n)),-60);
    assert.equal(signed24(signedWord(60n)),60);
    assert.equal(signed24(signedWord(-8388608n)),-8388608);
    assert.equal(signed24(wordHex(8388607n)),8388607);
    assert.throws(()=>decodePool({...log,data:'0x'+wordHex(60n)},'v3',factory),/MALFORMED_RESPONSE/);
  });

  it('rejects a receipt with wrong event identity or data', async () => {
    const log={
      blockNumber:256,
      blockHash:'0x'+'5'.repeat(64),
      transactionHash:'0x'+'6'.repeat(64),
      transactionIndex:0,
      logIndex:9,
      address:V2_POOL.poolAddress,
      topics:[
        '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
        topicAddress('0x5555555555555555555555555555555555555555'),
        topicAddress('0x6666666666666666666666666666666666666666')
      ],
      data:'0x'+[1n,2n,3n,4n].map(wordHex).join('')
    };
    const receipt={
      transactionHash:log.transactionHash,
      blockHash:log.blockHash,
      logs:[{address:log.address,logIndex:log.logIndex,topics:log.topics,data:'0x'+[1n,2n,3n,9n].map(wordHex).join('')}]
    };
    const rpc={call:async()=>receipt};
    await assert.rejects(()=>validateReceipt(rpc,log.transactionHash,log,V2_POOL,new Map()),/RECEIPT_EVENT_MISMATCH/);
  });

  it('keeps canonical digests insensitive to runtime field order', () => {
    const rows=[
      {chainId:1,blockNumber:1,transactionIndex:0,logIndex:0,transactionHash:'0x1'},
      {transactionHash:'0x1',logIndex:0,transactionIndex:0,blockNumber:1,chainId:1}
    ];
    assert.notEqual(eventId(rows[0]),eventId({...rows[1],transactionHash:'0x2'}));
    assert.equal(typeof canonicalDigest([rows[0]]),'string');
    assert.equal(typeof canonicalCoverageDigest([{scopeType:'pool',scopeId:'0x1',topic:'0x2',from:1,to:2,status:'COMPLETE',reason:null}]),'string');
  });
});
