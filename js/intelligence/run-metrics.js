// ===============================================================
//        Run Metrics — measured values vs unknown values
// ===============================================================
// WP-02 Phase D (discovery reliability programme, 2026-12-18).
//
// PURPOSE
//   One bookkeeping contract for run-level observability across the
//   discovery pipeline (provider fetches, ingestion, scan runs).
//   A metric that was MEASURED is recorded as a number; a metric that
//   could NOT be measured is reported as UNKNOWN — never substituted
//   with zero, never fabricated (WEAVER_CONSTITUTION §2.7/§2.9: no
//   fabricated confidence, no zero-fill for absent facts).
//
// CONTRACT
//   - counters are integers mutated by count(key, delta);
//   - gauges are finite numbers set by gauge(key, value); a non-finite
//     gauge value marks the key UNKNOWN instead of storing anything;
//   - markUnknown(key) records "this was probed and could not be
//     measured";
//   - snapshot() freezes the run: the returned object is frozen, and
//     every later mutation attempt throws (a run cannot keep
//     accumulating after its receipt was taken — that would make the
//     receipt lie);
//   - snapshot().unknown lists every probed-but-unmeasured key, each
//     also absent from measured; consumers must render/report it as
//     "unknown", not as 0;
//   - no confidence arithmetic and no scoring logic lives here
//     (types.js computeConfidence remains the single confidence
//     authority; decision-engine.js remains the scoring authority).
//
// NON-GOALS
//   - No persistence, no network, no clock reads beyond a single
//     startedAt read at creation and endedAt at the first snapshot.
// ===============================================================

(function () {
  // Environment-safe root: browser bundle and Node/jsdom test sandboxes
  // attach to the same globalThis.W namespace without collisions.
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.runMetrics = W.runMetrics || {};

  const VERSION = "weaver-run-metrics-v1";

  function createRun(name) {
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("runMetrics: run name must be a non-empty string");
    }
    const counters = new Map(); // key -> integer
    const gauges = new Map(); // key -> finite number
    const unknown = new Set(); // probed but not measurable keys
    const startedAt = Date.now();
    let endedAt = null;

    function _assertOpen(op) {
      if (endedAt !== null) {
        throw new Error(
          "runMetrics: run '" +
            name +
            "' is closed (snapshotted at " +
            new Date(endedAt).toISOString() +
            "); " +
            op +
            " rejected — the taken receipt must not change",
        );
      }
    }

    function count(key, delta) {
      _assertOpen("count('" + key + "')");
      if (typeof key !== "string" || !key) {
        throw new TypeError("runMetrics: metric key must be a non-empty string");
      }
      const d = delta === undefined ? 1 : delta;
      if (!Number.isInteger(d)) {
        throw new TypeError(
          "runMetrics: counter delta for '" + key + "' must be an integer",
        );
      }
      counters.set(key, (counters.get(key) || 0) + d);
      // A measured counter supersedes a prior unknown probe of the same key.
      unknown.delete(key);
      return counters.get(key);
    }

    function gauge(key, value) {
      _assertOpen("gauge('" + key + "')");
      if (typeof key !== "string" || !key) {
        throw new TypeError("runMetrics: metric key must be a non-empty string");
      }
      const n = Number(value);
      if (!Number.isFinite(n)) {
        // An unmeasurable value is UNKNOWN — never stored as 0.
        unknown.add(key);
        gauges.delete(key);
        return null;
      }
      gauges.set(key, n);
      unknown.delete(key);
      return n;
    }

    function markUnknown(key) {
      _assertOpen("markUnknown('" + key + "')");
      if (typeof key !== "string" || !key) {
        throw new TypeError("runMetrics: metric key must be a non-empty string");
      }
      unknown.add(key);
      gauges.delete(key);
      counters.delete(key);
      return null;
    }

    function snapshot() {
      if (endedAt === null) endedAt = Date.now();
      const measuredCounters = {};
      // Deterministic key order: insertion order of measurement, not
      // hash order — two identical runs produce identical receipts.
      for (const k of counters.keys()) measuredCounters[k] = counters.get(k);
      const measuredGauges = {};
      for (const k of gauges.keys()) measuredGauges[k] = gauges.get(k);
      const unknownKeys = Array.from(unknown).sort();
      return Object.freeze({
        contract: VERSION,
        name,
        startedAt,
        endedAt,
        durationMs: endedAt - startedAt,
        measured: Object.freeze({
          counters: Object.freeze(measuredCounters),
          gauges: Object.freeze(measuredGauges),
        }),
        unknown: Object.freeze(unknownKeys),
      });
    }

    return Object.freeze({
      contract: VERSION,
      name,
      count,
      gauge,
      markUnknown,
      snapshot,
    });
  }

  W.runMetrics = Object.freeze({ VERSION, createRun });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.runMetrics;
  }
})();

if (typeof console !== "undefined") {
  console.log("[RunMetrics] Run observability loaded — measured vs unknown, receipts frozen, no zero-fill.");
}
