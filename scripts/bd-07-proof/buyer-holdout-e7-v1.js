'use strict';
// E7 source review: fixture-only, no network, credentials, workflow, or live acceptance.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const B=require('./buyer-envelope-capability-v1'),F=require('./capture-frame-store-v1');
const ROOT=path.resolve(__dirname,'../../docs/bd-07-proof');
const PLAN_SHA='55abd271fe8347f3d8b0010a9546bdf604d04bd4f52f6dde157e02e468eacbf5';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const eq=(x,y)=>F.digest(x)===F.digest(y),obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x),uint=x=>Number.isSafeInteger(x)&&x>=0;
const need=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code})};
function freeze(x){if(obj(x)||Array.isArray(x)){Object.values(x).forEach(freeze);Object.freeze(x)}return x}
const bytes=fs.readFileSync(path.join(ROOT,'e7-holdout-driver-review/preregistration-v1.json'));need(sha(bytes)===PLAN_SHA,'E7_PLAN_HASH');
const P=freeze(JSON.parse(bytes)),C=P.recommended100RequestBudget;
const ownerBytes=fs.readFileSync(path.join(ROOT,'e5i-exploratory-trace/owner-accepted-receipt.json'));
need(sha(ownerBytes)==='9412dbef93b3de226be27605a3fbeecb8ba4731d6cd62acd23658d6a4f699412','E7_ACCEPTED_LINEAGE');
const OWNER=JSON.parse(ownerBytes);
need(OWNER.scopedSingleExploratoryTracedRecipientAccepted===true&&OWNER.allOtherSwapsRemainUnresolved===7635&&!OWNER.predictiveValidationAccepted&&!OWNER.economicBuyerPopulationAccepted,'E7_ACCEPTED_LINEAGE');
const WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const hex=(v,n)=>typeof v==='string'&&v.length===2+n*2&&/^0x[0-9a-f]+$/.test(v);
need(P.originalDraftSha256==='beddda760cefd7e6a81b3f61860a7d791cfc1c4657f71e50cf329e21e23deb8d'&&P.chainId===1&&P.selectionUnchanged&&P.noReplacement&&P.noRetriesOrFallback&&P.noLiveRequests&&P.noQueryExecuted&&P.noMerge&&P.noPopulationAcceptance&&P.noTrainingOrPredictiveClaims&&P.rows.length===10&&new Set(P.rows.map(r=>r.transactionHash)).size===10&&P.rows.every((r,i)=>r.rank===i+1&&hex(r.transactionHash,32)&&hex(r.blockHash,32)&&hex(r.parentHash,32)&&hex(r.poolAddress,20)&&hex(r.targetContractAddress,20)&&r.quoteContractAddress===WETH&&hex(r.traceRootFrom,20)&&hex(r.traceRootTo,20)&&r.blockNumber>=20000000&&r.blockNumber<=20000999)&&!P.rows.some(r=>r.transactionHash===OWNER.transactionHash)&&C.logicalRequests===100&&C.httpEnvelopes===100&&C.maxPerProvider===50&&C.infuraCredits===4000&&C.alchemyBillingCu===1180&&C.alchemyThroughputCu===1180&&C.paidBudgetUsd===0&&C.responseBytesPerRequest===524288&&C.aggregateResponseBytes===52428800&&C.wallMs===3300000&&C.perRequestMs===30000&&C.primaryMinAfterResponseMs===1500&&C.independentMinAfterResponseMs===2000,'E7_PLAN_LINEAGE');
const METHODS=Object.freeze(['envelope','slot0','targetDecimals','wethDecimals','originCode']);
const TYPES=Object.freeze({envelope:'eth_getTransactionByHash',slot0:'eth_call',targetDecimals:'eth_call',wethDecimals:'eth_call',originCode:'eth_getCode'});
function requests(rows=P.rows){
 return rows.flatMap(a=>METHODS.flatMap(kind=>['primary','independent'].map(role=>{
  const parent={blockHash:a.parentHash,requireCanonical:true};
  const params=kind==='envelope'?[a.transactionHash]:kind==='originCode'?[a.traceRootFrom,parent]:[{to:kind==='slot0'?a.poolAddress:kind==='targetDecimals'?a.targetContractAddress:a.quoteContractAddress,data:kind==='slot0'?'0x3850c7bd':'0x313ce567'},parent];
  return {rank:a.rank,kind,role,request:{jsonrpc:'2.0',id:0,method:TYPES[kind],params}};
 }))).map((x,i)=>({...x,request:{...x.request,id:i+1}}));
}
const zero=()=>({logicalRequests:0,httpEnvelopes:0,primaryCalls:0,independentCalls:0,estimatedInfuraCredits:0,estimatedAlchemyBillingCu:0,estimatedAlchemyThroughputCu:0,responseBytes:0});
function cost(q){return q.role==='primary'?80:['slot0','targetDecimals','wethDecimals'].includes(q.kind)?26:20}
function normalize(q,result,a){
 if(q.kind==='envelope'){
  let n;try{n=B.normalizeResult(result,a)}catch(e){need(false,typeof e?.code==='string'?e.code.replace(/^E5B_/,'E7_'):'E7_ENVELOPE_INVALID')}
  need(n.safe.from===a.traceRootFrom&&n.safe.to===a.traceRootTo&&n.safe.inputSha256===a.traceInputSha256&&n.safe.inputSelector===a.traceSelector&&n.safe.value===a.grossReportedWei,'E7_TRACE_ENVELOPE_MISMATCH');
  return {canonical:n.core,safe:n.safe};
 }
 need(typeof result==='string'&&result.length>=2&&result.length%2===0&&/^0x[0-9a-fA-F]*$/.test(result),'E7_STATE_HEX_INVALID');
 const x=result.toLowerCase(),word=i=>BigInt('0x'+x.slice(2+i*64,66+i*64));
 if(q.kind==='slot0'){
  need(x.length===450,'E7_SLOT0_ABI_LENGTH');
  const sqrt=word(0),tick=BigInt.asIntN(24,word(1)),idx=word(2),card=word(3),next=word(4),fee=word(5),unlocked=word(6);
  need(sqrt>0n&&sqrt<(1n<<160n)&&BigInt.asUintN(256,tick)===word(1)&&tick>=-887272n&&tick<=887272n&&idx<=65535n&&card>0n&&card<=65535n&&idx<card&&next>=card&&next<=65535n&&fee<=255n&&unlocked===1n,'E7_SLOT0_ABI_INVALID');
  // Prior observed Swap is diagnostic only. A differing state pair must be
  // reviewed, not fabricated, dropped, or converted to a negative label.
  return {canonical:x,safe:{sqrtPriceX96:sqrt.toString(),tick:Number(tick),observationIndex:Number(idx),observationCardinality:Number(card),observationCardinalityNext:Number(next),feeProtocol:Number(fee),unlocked:true,archivedPriorSwapPriceMatches:sqrt.toString()===a.priorSwapDiagnostic.sqrtPriceX96}};
 }
 if(q.kind==='targetDecimals'||q.kind==='wethDecimals'){
  need(x.length===66&&word(0)<=255n,'E7_DECIMALS_ABI_INVALID');
  return {canonical:x,safe:{decimals:Number(word(0)),canonicalWeth18:q.kind==='wethDecimals'?word(0)===18n:null}};
 }
 need(q.kind==='originCode'&&(x.length-2)/2<=131072,'E7_CODE_LIMIT');
 const b=Buffer.from(x.slice(2),'hex');return {canonical:x,safe:{codeBytes:b.length,codeSha256:sha(b),emptyCode:b.length===0,historicalCodeOnly:true,ownershipNotProven:true}};
}
function diagnostic(a,pairs){
 const slot=pairs.find(x=>x.kind==='slot0').safe,target=pairs.find(x=>x.kind==='targetDecimals').safe,weth=pairs.find(x=>x.kind==='wethDecimals').safe,code=pairs.find(x=>x.kind==='originCode').safe;
 const num=BigInt(a.targetAmountRaw)*BigInt(slot.sqrtPriceX96)**2n,den=1n<<192n,delta=BigInt(a.grossReportedWei)*den-num,abs=delta<0n?-delta:delta;
 return {rank:a.rank,expectedQuoteRaw:{numerator:num.toString(),denominator:den.toString()},grossNativeDeviation:{numerator:abs.toString(),denominator:num.toString(),withinFrozenTenPercent:abs*10n<=num},targetDecimals:target.decimals,wethDecimals:weth.decimals,unknownIfWethDecimalsNot18:weth.decimals!==18,emptyCodeAtParent:code.emptyCode,priorSwapMatches:slot.archivedPriorSwapPriceMatches,notEconomicNetOutflow:true,notGateAcceptance:true,economicBuyerClass:'UNRESOLVED',economicBuyerAddress:null};
}
// Offline source gate: rederive all ten identities from accepted E4 and
// compare the exact user-delivered E6 source bytes/roots. Neither extraction
// nor this gate is permitted to access a network.
async function verifyPrerequisites(root,traceFile){
 const E=require('./capture-replay-v1'),R=require('./capture-framed-live-v1'),G=require('./buyer-envelope-e5g-v1'),readline=require('node:readline');
 const g=await G.verifyArchiveAnchors(root);need(g.allImmutableFramesVerified===1756&&g.eligibleEvents===259&&g.eligibleTransactions===259,'E7_E4_UNIVERSE');
 const {reader}=R.openCapture(root),pools=new Map(),eligible=[],headers=new Map(),verified=new Set(),wanted=new Map(P.rows.map(a=>[a.transactionHash,a])),aRoot=new Map();
 for await(const r of reader.frames()){
  if(r.method==='eth_getLogs'){
   const t=r.params[0].topics[0],v=[E.TOPIC.v2Created,E.TOPIC.v2Swap].includes(t)?'v2':'v3';
   for(const raw of r.result){const l=E.normalizedLog(raw);
    if([E.TOPIC.v2Created,E.TOPIC.v3Created].includes(t)){const p=E.poolFrom(l,v);need(!pools.has(p.poolAddress),'E7_DUPLICATE_POOL');pools.set(p.poolAddress,p);}
    else{const p=pools.get(l.address);need(p,'E7_UNKNOWN_POOL');const row=E.swapFrom(l,p),i=G.eligibleIdentity(row,p);if(i)eligible.push(i);const a=wanted.get(row.transactionHash);if(a&&a.logIndex===row.logIndex){need(row.poolAddress===a.poolAddress&&row.blockHash===a.blockHash&&row.blockNumber===a.blockNumber&&row.transactionIndex===a.transactionIndex&&p.creationBlock<row.blockNumber&&row.token0===a.targetContractAddress&&row.token1===a.quoteContractAddress&&BigInt(row.amount0)===-BigInt(a.targetAmountRaw),'E7_SWAP_ANCHOR');aRoot.set(a.transactionHash,l);}}
   }
  }else if(r.method==='eth_getBlockByNumber'&&r.role==='primary'&&r.params[0]!=='finalized'){
   const n=Number(BigInt(r.params[0]));if(P.rows.some(a=>a.blockNumber===n)){const h=E.header(r.result,n),a=P.rows.find(a=>a.blockNumber===n);need(h.hash===a.blockHash&&r.result.parentHash===a.parentHash&&h.transactions[a.transactionIndex]===a.transactionHash,'E7_HEADER_ANCHOR');headers.set(n,h);}
  }else if(r.method==='eth_getBlockReceipts'){
   const n=Number(BigInt(r.params[0])),a=P.rows.find(a=>a.blockNumber===n);if(!a)continue;need(r.role==='independent'&&headers.has(n)&&aRoot.has(a.transactionHash),'E7_RECEIPT_ANCHOR');
   const rs=E.blockReceipts(r.result,headers.get(n)),rec=rs[a.transactionIndex];need(rec&&rec.status==='0x1'&&rec.transactionHash===a.transactionHash&&rec.logs.some(l=>eq(l,aRoot.get(a.transactionHash))),'E7_RECEIPT_ANCHOR');verified.add(a.transactionHash);
  }
 }
 const ranked=eligible.filter(x=>x.transactionHash!==OWNER.transactionHash).map(x=>({...x,rank:sha(Buffer.from('E6-structural-dryrun-v1:'+x.transactionHash))})).sort((a,b)=>a.rank.localeCompare(b.rank));
 need(ranked.length===258&&new Set(ranked.map(x=>x.transactionHash)).size===258&&eq(ranked.slice(0,10).map(x=>x.transactionHash),P.rows.map(x=>x.transactionHash))&&verified.size===10&&headers.size===10,'E7_HOLDOUT_REDERIVATION');
 const stat=fs.lstatSync(traceFile);need(stat.isFile()&&!stat.isSymbolicLink()&&stat.size===83945632,'E7_TRACE_SOURCE_SIZE');
 const hash=crypto.createHash('sha256');let sourceBytes=0;
 let total=0;const roots=new Set(),input=fs.createReadStream(traceFile,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});
 input.on('data',chunk=>{hash.update(chunk);sourceBytes+=chunk.length;});
 const rl=readline.createInterface({input,crlfDelay:Infinity});
 for await(const line of rl){if(!line)continue;need(Buffer.byteLength(line)<=32*1024*1024,'E7_TRACE_ROW_LIMIT');total++;need(total<=104533,'E7_TRACE_ROW_COUNT');const r=JSON.parse(line),a=wanted.get(r.transaction_hash);if(!a||!Array.isArray(r.trace_address)||r.trace_address.length)continue;
  need(!roots.has(a.transactionHash)&&Number(r.block_number)===a.blockNumber&&r.block_hash===a.blockHash&&Number(r.transaction_index)===a.transactionIndex&&r.from_address===a.traceRootFrom&&r.to_address===a.traceRootTo&&String(r.value_wei)===a.grossReportedWei&&typeof r.input==='string'&&/^0x(?:[0-9a-f]{2})*$/.test(r.input)&&sha(Buffer.from(r.input.slice(2),'hex'))===a.traceInputSha256&&r.input.slice(0,10)===a.traceSelector,'E7_TRACE_ROOT_ANCHOR');roots.add(a.transactionHash);
 }
 need(sourceBytes===83945632&&hash.digest('hex')===P.sourceBulkTraceSha256,'E7_TRACE_SOURCE_HASH');
 need(total===104533&&roots.size===10,'E7_TRACE_SOURCE_COVERAGE');
 return {schema:'weaver-bd07-e7-offline-prerequisites/v1',planSha256:PLAN_SHA,archivedFramesVerified:1756,eligibleUniverse:259,holdoutRows:10,rootReceiptAnchorsVerified:verified.size,traceRows:total,traceRootsVerified:roots.size,traceSourceSha256:P.sourceBulkTraceSha256,actualLiveCalls:0,liveEvidenceAccepted:false,economicBuyerAccepted:false,populationAcceptance:false};
}
// Exact fixture body bytes must be canonical JSON text. This excludes duplicate
// keys; future provider transport must separately validate arbitrary raw JSON
// and preserve real bytes. This review never invokes fetch or reads secrets.
function evaluateCore(rows,pack){
 const expected=requests(rows),ledger=zero(),attempts=[],pairs=[],diagnostics=[],frames=[];
 let failure=null,last=null,prior=null,chain='0'.repeat(64);
 try{
  need(obj(pack)&&pack.fixtureOnly===true&&Array.isArray(pack.records),'E7_FIXTURE_REQUIRED');
  need(pack.records.length<=expected.length&&expected.length===100,'E7_REQUEST_COUNT_LIMIT');
  for(const [i,q] of expected.entries()){
   const r=pack.records[i];need(r,'E7_INCOMPLETE_TRANSCRIPT');
   need(obj(r)&&eq(r.request,q.request)&&r.role===q.role&&r.rank===q.rank&&r.kind===q.kind,'E7_REQUEST_NOT_ALLOWED');
   need(uint(r.issuedAtMs)&&r.issuedAtMs<=C.wallMs&&(last===null||r.issuedAtMs-last>=(q.role==='primary'?C.primaryMinAfterResponseMs:C.independentMinAfterResponseMs)),'E7_PACING_OR_WALL');
   ledger.logicalRequests++;ledger.httpEnvelopes++;
   if(q.role==='primary'){ledger.primaryCalls++;ledger.estimatedInfuraCredits+=cost(q)}else{ledger.independentCalls++;ledger.estimatedAlchemyBillingCu+=cost(q);ledger.estimatedAlchemyThroughputCu+=cost(q)}
   need(ledger.logicalRequests<=C.logicalRequests&&ledger.httpEnvelopes<=C.httpEnvelopes&&ledger.primaryCalls<=C.maxPerProvider&&ledger.independentCalls<=C.maxPerProvider&&ledger.estimatedInfuraCredits<=C.infuraCredits&&ledger.estimatedAlchemyBillingCu<=C.alchemyBillingCu&&ledger.estimatedAlchemyThroughputCu<=C.alchemyThroughputCu,'E7_BUDGET_EXHAUSTED');
   const a={id:i+1,rank:q.rank,kind:q.kind,role:q.role,issuedAtMs:r.issuedAtMs,outcome:'blocked'};attempts.push(a);
   need(uint(r.completedAtMs)&&r.completedAtMs>=r.issuedAtMs&&r.completedAtMs-r.issuedAtMs<=C.perRequestMs&&r.completedAtMs<=C.wallMs,'E7_TIMEOUT_OR_WALL');last=r.completedAtMs;
   need(Number.isInteger(r.httpStatus)&&r.httpStatus>=100&&r.httpStatus<=599,'E7_HTTP_STATUS');
   a.completedAtMs=last;a.httpStatus=r.httpStatus;
   need(typeof r.bodyUtf8==='string','E7_BODY_TEXT_REQUIRED');
   const bodyBytes=Buffer.from(r.bodyUtf8,'utf8');ledger.responseBytes+=bodyBytes.length;
   // Seal every attempted response as a byte fingerprint, including refusal.
   const f={id:i+1,rank:q.rank,kind:q.kind,role:q.role,requestSha256:sha(Buffer.from(F.canonical(q.request))),bodySha256:sha(bodyBytes),bodyBytes:bodyBytes.length,httpStatus:r.httpStatus,previousDigest:chain};chain=F.digest(f);frames.push({...f,frameDigest:chain});
   need(bodyBytes.length<=C.responseBytesPerRequest&&ledger.responseBytes<=C.aggregateResponseBytes,'E7_RESPONSE_BUDGET');
   if(r.httpStatus!==200)need(false,r.httpStatus===429?'E7_RATE_LIMITED':r.httpStatus===402?'E7_PAYMENT_REQUIRED':[401,403].includes(r.httpStatus)?'E7_AUTH_REFUSED':'E7_HTTP_FAILURE');
   let body;try{body=JSON.parse(r.bodyUtf8)}catch{need(false,'E7_NON_JSON_RESPONSE')}
   need(F.canonical(body)===r.bodyUtf8,'E7_FIXTURE_BODY_NOT_CANONICAL');
   need(obj(body)&&body.jsonrpc==='2.0'&&body.id===q.request.id&&Object.hasOwn(body,'result')!==Object.hasOwn(body,'error'),'E7_RPC_ENVELOPE');
   if(Object.hasOwn(body,'error'))need(false,'E7_RPC_REFUSAL');
   const n=normalize(q,body.result,rows[q.rank-1]);a.outcome='shape-verified';
   if(q.role==='primary'){need(prior===null,'E7_PAIR_ORDER');prior=n}
   else{need(prior&&eq(prior.canonical,n.canonical),'E7_INDEPENDENT_MISMATCH');pairs.push({rank:q.rank,kind:q.kind,safe:n.safe,matchingFixturePair:true});prior=null;
    if(q.kind==='originCode')diagnostics.push(diagnostic(rows[q.rank-1],pairs.filter(x=>x.rank===q.rank)));
   }
  }
  need(ledger.logicalRequests===100&&ledger.primaryCalls===50&&ledger.independentCalls===50&&ledger.estimatedInfuraCredits===4000&&ledger.estimatedAlchemyBillingCu===1180&&pairs.length===50&&diagnostics.length===10&&prior===null,'E7_INCOMPLETE_TRANSCRIPT');
 }catch(e){failure=typeof e?.code==='string'&&/^E7_[A-Z0-9_]+$/.test(e.code)?e.code:'E7_FIXTURE_FAILURE'}
 return {schema:'weaver-bd07-e7-fixture-driver-result/v1',fixtureOnly:true,actualLiveCalls:0,liveEvidenceAccepted:false,planSha256:PLAN_SHA,status:failure?'mock-blocked':'mock-complete',failure,ledger,attempts,pairs,diagnostics,frames,frameChainDigest:chain,economicBuyerAccepted:false,acceptedNewBuyerCount:0,originalFullProofAccepted:false,originalStageAccepted:false,populationAcceptance:false,outcomeResolved:false,predictiveValidationAccepted:false};
}
function evaluateMockTranscript(pack){return evaluateCore(P.rows,pack)}
// This synthetic helper is used only by fixture tests: it cannot change the
// immutable plan, driver entrypoint, or any evidence receipt.
function evaluateSyntheticFixture(rows,pack){need(pack?.syntheticFixture===true&&Array.isArray(rows)&&rows.length===10&&rows.every((r,i)=>r.rank===i+1)&&eq(rows.map(r=>r.transactionHash),P.rows.map(r=>r.transactionHash)),'E7_SYNTHETIC_FIXTURE_REQUIRED');return {...evaluateCore(rows,pack),syntheticFixture:true,immutablePlanFixtureAccepted:false}}
if(require.main===module){
 const [mode,file,source]=process.argv.slice(2);
 if(mode==='verify-prerequisites'&&file&&source&&process.argv.length===5){verifyPrerequisites(file,source).then(r=>console.log(F.canonical(r))).catch(e=>{console.error(e.code||'E7_PREREQUISITE_REFUSED');process.exitCode=1})}
 else if(mode!=='verify-fixture'||!file||process.argv.length!==4){console.error('Offline usage: verify-fixture <mock JSON> | verify-prerequisites <E4 extracted archive> <E6 original JSONL>');process.exitCode=1}
 else{try{const stat=fs.statSync(file);need(stat.isFile()&&stat.size<=2*C.aggregateResponseBytes+1048576,'E7_FIXTURE_FILE_LIMIT');const b=fs.readFileSync(file),pack=JSON.parse(b);const out={...evaluateMockTranscript(pack),fixtureFileSha256:sha(b)};console.log(F.canonical(out));if(out.status!=='mock-complete')process.exitCode=1}catch{console.error('E7_FIXTURE_REFUSED');process.exitCode=1}}
}
module.exports={P,PLAN_SHA,requests,normalize,diagnostic,evaluateMockTranscript,evaluateSyntheticFixture,verifyPrerequisites};
