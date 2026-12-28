'use strict';

const assert = require('node:assert/strict');
const {TOPIC, word, decodeSwap, signed256, signed24} = require('./run-proof.js');

function pad32(hex) { return String(hex).replace(/^0x/,'').padStart(64,'0'); }
function hexUnsigned(n) { return BigInt(n).toString(16).padStart(64,'0'); }
function hexSigned(n) {
  const x=BigInt(n);
  const u=x<0n?(1n<<256n)+x:x;
  return u.toString(16).padStart(64,'0');
}
function log(topics,data,address='0x0000000000000000000000000000000000000001'){
  return {
    blockNumber:'0x1',blockHash:'0x'+'11'.repeat(32),transactionHash:'0x'+'22'.repeat(32),
    transactionIndex:'0x0',logIndex:'0x0',address,topics,data
  };
}

const v2Pool={poolAddress:'0x'+'33'.repeat(20),token0:'0x'+'44'.repeat(20),token1:'0x'+'55'.repeat(20),factoryAddress:'0x'+'66'.repeat(20),protocolVersion:'v2'};
const v3Pool={poolAddress:'0x'+'77'.repeat(20),token0:'0x'+'88'.repeat(20),token1:'0x'+'99'.repeat(20),factoryAddress:'0xaa'+'00'.repeat(19),protocolVersion:'v3'};

const sender='0xbb'+'00'.repeat(19);
const recipient='0xcc'+'00'.repeat(19);
const topics=[TOPIC.v2Swap,pad32(sender),pad32(recipient)];
const v2Data='0x'+hexUnsigned(12345678901234567890n)+hexUnsigned(987654321n)+hexUnsigned(123n)+hexUnsigned(456n);
const v2=decodeSwap(log(topics,v2Data),v2Pool);
assert.equal(v2.amount0In,'12345678901234567890');
assert.equal(v2.amount1In,'987654321');
assert.equal(v2.amount0Out,'123');
assert.equal(v2.amount1Out,'456');

const v3Topics=[TOPIC.v3Swap,pad32(sender),pad32(recipient)];
const v3Data='0x'+hexSigned(-1234567890123456789n)+hexSigned(987654321n)+hexUnsigned(2n**160n-1n)+hexUnsigned(123456789n)+hexSigned(-12345);
const v3=decodeSwap(log(v3Topics,v3Data),v3Pool);
assert.equal(v3.amount0,'-1234567890123456789');
assert.equal(v3.amount1,'987654321');
assert.equal(v3.sqrtPriceX96,(2n**160n-1n).toString());
assert.equal(v3.liquidity,'123456789');
assert.equal(v3.tick,'-12345');

assert.equal(signed256('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'),-1n);
assert.equal(signed24('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'),-1);

assert.throws(()=>decodeSwap(log(v2Topics,'0x'+hexUnsigned(1n)),v2Pool),/MALFORMED_RESPONSE/);
assert.throws(()=>decodeSwap(log(v3Topics,'0x'+hexSigned(-1n)),v3Pool),/MALFORMED_RESPONSE/);

console.log('BD-07 offline fixtures: PASS');
