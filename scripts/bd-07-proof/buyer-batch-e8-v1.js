'use strict';
// E8 exact-plan and response rules. No provider transport or default execution.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const F=require('./capture-frame-store-v1'), B=require('./buyer-envelope-capability-v1'), G=require('./buyer-holdout-e7-guarded-v1');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),eq=(a,b)=>F.digest(a)===F.digest(b),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code})};
const PLAN='6b6b33be70441c3b8e2616ae976bd7d0ca2df5296a3cf5042a250e736d376347',SEL='b0b661fde1004062db868ccfa3e669d42ef160d11a89bcb1d501951e219f4b9c',REQUEST_DIGEST='e8b74b758cf92577747a7c5ea77a61c225249b0d00e3955254ce0f1b356467ff';
const E7RESULT='e80308685f821cb18fbe500ea4f9ef51c4b227378b02eacbbbdf582b79c1c18b';
const E6='b7fd124871f54ab02bb8774b7e53c7bd007e257433d8123a592e6e902af4eb7c',E4='a2888f4f8ed01fcc3fe9a41024b288c0657a79ee52ad390c4ce0585f35ef7580';
const LIMIT=Object.freeze({logical:426,perProvider:213,primaryExpected:16965,alchemyExpected:4936,alchemyThroughputExpected:4941,primaryHard:17100,alchemyHard:5100,wallMs:90*60*1000,requestMs:30000,responseBytes:524288,aggregateBytes:426*524288});
const WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',DIRECT=new Set(['0x7ff36ab5','0x18cbafe5','0x38ed1739','0x8803dbee','0xfb3bdb41','0x4a25d94a','0x022c0d9f','0x3593564c']);
const hex=(v,n)=>typeof v==='string'&&v.length===2+2*n&&/^0x[0-9a-f]+$/.test(v);
const key=(method,params)=>({chainId:1,method,params});
function rowKeys(r){
 const parent={blockHash:r.parentHash,requireCanonical:true};
 return [
 ['envelope',key('eth_getTransactionByHash',[r.transactionHash])],
 ['poolState',key('eth_call',[{to:r.poolAddress,data:r.protocolVersion==='v2'?'0x0902f1ac':'0x3850c7bd'},parent])],
 ['targetDecimals',key('eth_call',[{to:r.targetContractAddress,data:'0x313ce567'},parent])],
 ['quoteDecimals',key('eth_call',[{to:r.quoteContractAddress,data:'0x313ce567'},parent])],
 ['originCode',key('eth_getCode',[r.traceRootFrom,parent])]
 ];
}
function freeze(x){if(obj(x)||Array.isArray(x)){Object.values(x).forEach(freeze);Object.freeze(x)}return x}
function validateShape(p){
 need(obj(p)&&Array.isArray(p.rows)&&p.rows.length===48&&p.logicalRequests===426&&p.providerRequestLimit===213&&p.reusedPairs===9&&p.uniqueRequiredPairsBeforeReuse===221&&p.deduplicatedPairs===19&&p.newLabels===0&&p.actualLiveCalls===0&&p.paidBudgetUsd===0&&p.noMerge===true&&p.noPopulationInference===true&&p.noPredictiveClaim===true&&p.infuraEstimatedCredits===16965&&p.alchemyEstimatedBillingCu===4936&&p.alchemyEstimatedThroughputCu===4941,'E8_PLAN_SHAPE');
 need(eq(p.eligibleCounts,{'v2-direct-root':0,'v2-other-root':1512,'v3-direct-root':45,'v3-other-root':156})&&eq(p.shortfall,{'v2-direct-root':16,'v2-other-root':0,'v3-direct-root':0,'v3-other-root':0})&&eq(p.excludedReasonCounts,{'parent-header-not-captured':107,'prior-E5i-or-E7-reviewed':10,'same-block-factory-creation':38}),'E8_STRATA');
 const expected=new Map(),txs=new Set(),strata={};
 for(const [i,r] of p.rows.entries()){
  need(r.rank===i+1&&r.classification==='UNRESOLVED'&&r.traceSingleSource===true&&hex(r.transactionHash,32)&&hex(r.blockHash,32)&&hex(r.parentHash,32)&&r.blockNumber>=20000000&&r.blockNumber<=20000999&&r.factoryCreationBlock<r.blockNumber&&int(r.transactionIndex)&&int(r.logIndex)&&r.eventId==='1:'+r.transactionHash+':'+r.logIndex&&!txs.has(r.transactionHash)&&[r.poolAddress,r.targetContractAddress,r.quoteContractAddress,r.traceRootFrom,r.traceRootTo,r.token0,r.token1].every(x=>hex(x,20))&&r.quoteContractAddress===WETH&&r.fundingSignalOnly==='reported-outer-native'&&/^[1-9][0-9]*$/.test(r.grossReportedWei)&&/^[1-9][0-9]*$/.test(r.targetAmountRaw)&&/^[1-9][0-9]*$/.test(r.poolInputAmountRaw)&&r.targetContractAddress!==WETH&&[r.token0,r.token1].includes(WETH)&&[r.token0,r.token1].includes(r.targetContractAddress)&&['v2','v3'].includes(r.protocolVersion)&&r.stratum===r.protocolVersion+(DIRECT.has(r.traceSelector)?'-direct-root':'-other-root')&&r.selectionRankSha256===sha(Buffer.from('E8-structural-v1:'+r.eventId))&&/^[0-9a-f]{64}$/.test(r.traceInputSha256),'E8_ROW_SHAPE');
  txs.add(r.transactionHash);strata[r.stratum]=(strata[r.stratum]||0)+1;
  for(const [kind,k] of rowKeys(r)){const d=F.digest(k);if(!expected.has(d))expected.set(d,[]);expected.get(d).push({rank:r.rank,kind});}
 }
 need(eq(strata,{'v2-other-root':16,'v3-direct-root':16,'v3-other-root':16})&&Array.isArray(p.requestKeys)&&p.requestKeys.length===213&&Array.isArray(p.reusedKeys)&&p.reusedKeys.length===9,'E8_KEY_COUNT');
 const boot=F.digest(key('eth_chainId',[])),seen=new Set();
 for(const [i,j] of [...p.requestKeys,...p.reusedKeys].entries()){
  need(j.keyDigest===F.digest(j.requestKey)&&!seen.has(j.keyDigest)&&(i===0?j.keyDigest===boot&&eq(j.consumers,[]):expected.has(j.keyDigest)&&eq(expected.get(j.keyDigest),j.consumers)),'E8_KEY_COVERAGE');
  seen.add(j.keyDigest);if(i<213)need(j.reuse===null,'E8_UNEXPECTED_REUSE');else need(j.reuse?.source==='E7-accepted-independent-capture'&&j.reuse.sourceArtifactSha256===E7RESULT&&['slot0','targetDecimals','wethDecimals'].includes(j.reuse.sourcePairKind),'E8_REUSE_SCOPE');
 }
 need(seen.size===222&&expected.size===221,'E8_KEY_COVERAGE');
 const n=p.requestKeys.reduce((s,j)=>{const m=j.requestKey.method;s[m]=(s[m]||0)+1;return s},{});
 need(eq(n,{eth_chainId:1,eth_getTransactionByHash:48,eth_call:116,eth_getCode:48}),'E8_METHOD_COUNT');
 return freeze(p);
}
function loadPlan(file){
 const st=fs.lstatSync(file);need(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=512*1024,'E8_PLAN_FILE');
 const b=fs.readFileSync(file,{flag:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});need(sha(b)===PLAN,'E8_PLAN_HASH');
 const p=G.strictJson(b);
 need(p.schema==='weaver-bd07-e8-structural-stratified-preregistration/v1'&&p.selectionDigest===SEL&&F.digest(p.rows)===SEL&&p.requestKeyDigest===REQUEST_DIGEST&&F.digest(p.requestKeys)===REQUEST_DIGEST&&p.sourceHashes.e4===E4&&p.sourceHashes.e6===E6&&p.sourceHashes.e7result===E7RESULT&&p.privateEvidenceOnly===true,'E8_PLAN_LINEAGE');
 return validateShape(p);
}
function requests(p){return p.requestKeys.flatMap(j=>['primary','independent'].map(role=>({j,role,request:{jsonrpc:'2.0',id:0,method:j.requestKey.method,params:j.requestKey.params}}))).map((x,i)=>({...x,request:{...x.request,id:i+1}}));}
function normalize(p,q,v){
 const j=q.j,m=j.requestKey.method;
 if(m==='eth_chainId'){need(v==='0x1','E8_CHAIN_ID');return {canonical:'0x1',safe:{chainId:1}}}
 if(m==='eth_getTransactionByHash'){
  const r=p.rows[j.consumers[0].rank-1];let n;try{n=B.normalizeResult(v,r)}catch{need(false,'E8_ENVELOPE_INVALID')};
  need(n.safe.from===r.traceRootFrom&&n.safe.to===r.traceRootTo&&n.safe.inputSha256===r.traceInputSha256&&n.safe.inputSelector===r.traceSelector&&n.safe.value===r.grossReportedWei,'E8_TRACE_ENVELOPE_MISMATCH');
  return {canonical:n.core,safe:n.safe};
 }
 need(typeof v==='string'&&v.length>=2&&v.length%2===0&&/^0x[0-9a-fA-F]*$/.test(v),'E8_STATE_HEX');
 const x=v.toLowerCase(),w=i=>BigInt('0x'+x.slice(2+i*64,66+i*64));
 if(m==='eth_getCode'){
  need((x.length-2)/2<=131072,'E8_CODE_LIMIT');const b=Buffer.from(x.slice(2),'hex');return {canonical:x,safe:{codeBytes:b.length,codeSha256:sha(b),emptyCode:b.length===0,historicalCodeOnly:true,ownershipNotProven:true}};
 }
 const sig=j.requestKey.params[0].data;
 if(sig==='0x313ce567'){need(x.length===66&&w(0)<=255n,'E8_DECIMALS_ABI');return {canonical:x,safe:{decimals:Number(w(0))}}}
 if(sig==='0x0902f1ac'){
  need(x.length===194&&w(0)>0n&&w(0)<(1n<<112n)&&w(1)>0n&&w(1)<(1n<<112n)&&w(2)<(1n<<32n),'E8_V2_RESERVE_ABI');
  return {canonical:x,safe:{reserve0:w(0).toString(),reserve1:w(1).toString(),blockTimestampLast:Number(w(2))}};
 }
 need(sig==='0x3850c7bd'&&x.length===450,'E8_V3_SLOT0_ABI');const tick=BigInt.asIntN(24,w(1));
 need(w(0)>0n&&w(0)<(1n<<160n)&&BigInt.asUintN(256,tick)===w(1)&&tick>=-887272n&&tick<=887272n&&w(2)<65536n&&w(3)>0n&&w(3)<65536n&&w(2)<w(3)&&w(4)>=w(3)&&w(4)<65536n&&w(5)<=255n&&w(6)===1n,'E8_V3_SLOT0_ABI');
 return {canonical:x,safe:{sqrtPriceX96:w(0).toString(),tick:Number(tick),observationIndex:Number(w(2)),observationCardinality:Number(w(3)),observationCardinalityNext:Number(w(4)),feeProtocol:Number(w(5)),unlocked:true}};
}
function projectReuse(p,e7){
 const result=e7;need(result.planSha256==='55abd271fe8347f3d8b0010a9546bdf604d04bd4f52f6dde157e02e468eacbf5'&&result.actualLiveCalls===100&&Array.isArray(result.pairs)&&result.pairs.length===50,'E8_E7_SOURCE');
 const D=require('./buyer-holdout-e7-v1'),out=[];
 for(const j of p.reusedKeys){
  const a=j.reuse,q=D.requests().find(x=>x.rank===a.sourceRank&&x.kind===a.sourcePairKind&&x.role==='primary'),pair=result.pairs.find(x=>x.rank===a.sourceRank&&x.kind===a.sourcePairKind);
  need(q&&eq(j.requestKey,key(q.request.method,q.request.params))&&pair?.independentlyMatching===true&&F.digest(pair.safe)===a.safePairDigest,'E8_REUSE_KEY_OR_PAIR');
  const s=pair.safe,safe=a.sourcePairKind==='slot0'?Object.fromEntries(['sqrtPriceX96','tick','observationIndex','observationCardinality','observationCardinalityNext','feeProtocol','unlocked'].map(k=>[k,s[k]])):{decimals:s.decimals};
  out.push({keyDigest:j.keyDigest,safe,source:a});
 }
 return freeze(out);
}
module.exports={PLAN,SEL,REQUEST_DIGEST,E4,E6,E7RESULT,LIMIT,sha,eq,obj,int,need,key,rowKeys,loadPlan,validateShape,requests,normalize,projectReuse};
