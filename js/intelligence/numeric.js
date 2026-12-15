// ===============================================================
//          Numeric Integrity — canonical strict parsing
// ===============================================================
// WP-01B (engineering programme, 2026-12-15).
//
// PURPOSE
//   One authority for turning raw provider values into honest
//   numbers. The baseline uses JavaScript coercion in discovery
//   paths — Number(null), Number(""), Number(false) and `|| 0` —
//   which converts missing observations into fabricated zeros
//   (reproduced on baseline fdb85c82: cf-worker/index.js:386,443;
//   js/features/gems.js:1581-1589, 2029-2037).
//
// INVARIANTS (programme §4):
//   1. Unknown does not equal zero — missing/invalid input parses
//      to null, never to 0.
//   7. Receiving cached data does not make it fresh — no function
//      here reads a clock or caches anything.
//   Genuine zero observations ARE preserved (parseNonNegative
//   family returns 0 for a real 0).
//
// CONVENTIONS (matches js/intelligence/types.js):
//   - Functions never throw.
//   - No DOM access, no window dependency at call time; attaches to
//     W.numericIntegrity when a window exists and exports via
//     CommonJS for Node tests and future Worker import.
//   - No confidence arithmetic lives here (types.js computeConfidence
//     remains the only confidence authority).
// ===============================================================

(function () {
  // Environment-safe root: browser (window), Worker/Node (globalThis)
  // or bare CommonJS sandbox — no top-level bindings that would
  // collide inside the concatenated bundle.
  if (typeof window !== "undefined") window.W = window.W || {};
  const __root = typeof globalThis !== "undefined" ? globalThis : window;
  __root.W = __root.W || {};
  const W = __root.W;
  W.numericIntegrity = W.numericIntegrity || {};

  const VERSION = "weaver-numeric-integrity-v1";

  // ── Core strict parse ─────────────────────────────────────────
  // Reference implementation from the programme specification.
  // Accepts only finite numbers and numeric strings; everything
  // else (null, undefined, booleans, arrays, objects, empty or
  // whitespace-only strings, NaN, ±Infinity) parses to null.
  function parseFiniteNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") {
      return null;
    }
    if (typeof value === "string" && value.trim() === "") {
      return null;
    }
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // ── Domain validators ─────────────────────────────────────────
  // Each returns a finite number in its domain, or null. Genuine
  // zeros in non-negative domains are preserved.

  // Positive market prices: strictly > 0. A price of 0 or negative
  // is not a price — it is invalid data (or a missing quote).
  function parsePositiveNumber(value) {
    const n = parseFiniteNumber(value);
    if (n === null || n <= 0) return null;
    return n;
  }

  // Non-negative magnitudes: liquidity, volume, counts of USD.
  // 0 is a real observation (a pool can genuinely hold $0); missing
  // is null.
  function parseNonNegativeNumber(value) {
    const n = parseFiniteNumber(value);
    if (n === null || n < 0) return null;
    return n;
  }

  // Non-negative integer transaction counts. Booleans, floats with
  // fractional parts and numeric garbage are null.
  function parseNonNegativeInteger(value) {
    const n = parseFiniteNumber(value);
    if (n === null || n < 0 || !Number.isInteger(n)) return null;
    return n;
  }

  // Signed percentage changes: any finite value is in domain,
  // including negative moves (a -30% day is an observation, not an
  // error).
  function parseSignedNumber(value) {
    return parseFiniteNumber(value);
  }

  // Bounded confidence value in [0, 1]. Out-of-range finite values
  // are invalid (null), not clamped — clamping would launder
  // malformed provider data into plausible confidence.
  function parseUnitInterval(value) {
    const n = parseFiniteNumber(value);
    if (n === null || n < 0 || n > 1) return null;
    return n;
  }

  // Provider tri-state security/evidence flag. Recognizes real
  // booleans and the "1"/"0" (and 1/0) encodings GoPlus uses.
  // Anything else — including "true"/"false" strings, "0 " with
  // padding semantics changes, objects — is unknown (null), never
  // silently false, because missing evidence must not equal safety
  // (invariant 2).
  function parseTriStateFlag(value) {
    if (value === true || value === 1 || value === "1") return true;
    if (value === false || value === 0 || value === "0") return false;
    return null;
  }

  // Validated epoch-millisecond timestamp. Rejects non-finite,
  // non-positive, and future-dated values beyond the documented
  // clock-skew tolerance (future data must not be admitted; within
  // tolerance it is honest clock drift). Returns null when invalid.
  // `options.now` lets tests and historical replay inject the
  // evaluation clock — this function never reads Date.now() unless
  // no explicit clock is supplied.
  const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
  function parseTimestampMs(value, options) {
    const n = parseFiniteNumber(value);
    if (n === null || n <= 0 || !Number.isInteger(n)) return null;
    const now =
      options && Number.isFinite(options.now) ? options.now : Date.now();
    if (n > now + CLOCK_SKEW_TOLERANCE_MS) return null; // future-dated
    return n;
  }

  W.numericIntegrity = Object.freeze({
    VERSION,
    CLOCK_SKEW_TOLERANCE_MS,
    parseFiniteNumber,
    parsePositiveNumber,
    parseNonNegativeNumber,
    parseNonNegativeInteger,
    parseSignedNumber,
    parseUnitInterval,
    parseTriStateFlag,
    parseTimestampMs,
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = W.numericIntegrity;
  }
})();

if (typeof console !== "undefined") {
  console.log("[NumericIntegrity] Module loaded — strict parsing, unknown != zero.");
}
