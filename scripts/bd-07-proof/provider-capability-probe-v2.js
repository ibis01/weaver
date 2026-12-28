'use strict';
// This entrypoint is exclusively for the separately registered v2 workflow.
require('./provider-capability-probe.js').mainV2().catch(()=>{
  console.error('LOCAL_PROBE_ARTIFACT_FAILURE');
  process.exitCode=1;
});
