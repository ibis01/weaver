'use strict';
require('./run-proof.js').stagedMain().catch(()=>{
  console.error('STAGE_PROOF_FAILURE');
  process.exitCode=1;
});
