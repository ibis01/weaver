'use strict';
require('./run-proof.js').amendedMain().catch(()=>{
  console.error('AMENDED_PROOF_FAILURE');
  process.exitCode=1;
});
