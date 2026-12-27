// UX-03 acceptance source — watchlist presentation remains evidence-first.
// ================================================================
//     Weaver Watchlist (EriTrace UX-03)
// ================================================================
// Evidence-first monitor surface. Presentation only:
//  - storage semantics, vault routing and identity sidecar unchanged;
//  - one semantic table that reflows into cards at narrow widths;
//  - fresh/stale/unknown/unavailable states come from the existing
//    per-resource health record (W.dataHealth) and W.api.source;
//  - missing values are shown as unknown ("—"), never as zero;
//  - watched assets the market source cannot describe stay visible
//    with an explicit "no market record" state;
//  - no new endpoints, no scoring, no fabricated numbers.

window.W = window.W || {};

W.watchlist = (() => {
  const KEY = "watchlist";
  const IDENTITY_KEY = "watchlist.identity.v1";
  const MARKET_RESOURCE = "markets";

  // ── Internal state ─────────────────────────────────
  function getList() {
    return W.store.get(KEY, ["bitcoin", "ethereum", "solana"]);
  }

  function saveList(list) {
    W.store.set(KEY, list);
  }

  // ── Public API (unchanged semantics) ───────────────
  function list() {
    return getList();
  }

  function has(id) {
    return list().includes(id);
  }

  function toggle(id) {
    const l = getList();
    if (l.includes(id)) {
      saveList(l.filter((x) => x !== id));
      clearIdentity(id);
      return false;
    }
    saveList([...l, id]);
    return true;
  }

  function add(id) {
    const l = getList();
    if (!l.includes(id)) {
      saveList([...l, id]);
      return true;
    }
    return false;
  }

  function clearIdentity(id) {
    try {
      const map = W.store.get(IDENTITY_KEY, {}) || {};
      delete map[id];
      W.store.set(IDENTITY_KEY, map);
    } catch (_) {}
  }

  function remove(id) {
    saveList(getList().filter((x) => x !== id));
    clearIdentity(id);
  }

  // Optional canonical identity metadata for research continuity. The
  // existing watchlist id remains the persistence key; this sidecar never
  // changes list semantics and is only populated with an already-verified
  // identity supplied by EriTrace.
  function setIdentity(id, identity) {
    if (!id || !identity || typeof identity !== "object") return false;
    try {
      const canonical = W.assetIdentity?.parseAssetIdentity?.(String(identity.assetId));
      if (!canonical || canonical.assetId !== identity.assetId) return false;
      const map = W.store.get(IDENTITY_KEY, {}) || {};
      map[id] = {
        assetId: canonical.assetId,
        chainId: canonical.chainId,
        assetNamespace: canonical.assetNamespace,
        assetReference: canonical.assetReference,
        kind: canonical.kind,
      };
      W.store.set(IDENTITY_KEY, map);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getIdentity(id) {
    try {
      const map = W.store.get(IDENTITY_KEY, {}) || {};
      return map[id] || null;
    } catch (_) {
      return null;
    }
  }

  // ── Presentation helpers ───────────────────────────
  const esc = (v) =>
    W.fmt && typeof W.fmt.escapeHTML === "function"
      ? W.fmt.escapeHTML(String(v == null ? "" : v))
      : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));

  function finite(v) {
    return typeof v === "number" && Number.isFinite(v);
  }

  function money(v) {
    return finite(v) ? W.fmt.money(v, { compact: true }) : "—";
  }

  function price(v) {
    return finite(v) ? W.fmt.price(v) : "—";
  }

  function pct(v) {
    // Unknown stays unknown: a missing change value is never 0.00%.
    return finite(v) ? W.fmt.pct(v) : "—";
  }

  function pctClass(v) {
    if (!finite(v) || v === 0) return "muted";
    return v > 0 ? "up" : "down";
  }

  function rankText(v) {
    return finite(v) && v > 0 ? String(v) : "—";
  }

  // Canonical identity line from the sidecar only. A bare ticker never
  // implies a chain, so rows without a verified sidecar show no chain.
  function identityLine(identity) {
    if (!identity || !identity.chainId) return "";
    const chain = identity.chainId === "eip155:1" ? "Ethereum" : identity.chainId;
    const ns = identity.assetNamespace
      ? ` · ${String(identity.assetNamespace).toUpperCase()}`
      : "";
    const assetId = identity.assetId || "";
    return `<span class="watch-identity" title="${esc(assetId)}">${esc(chain)}${esc(ns)}</span>`;
  }

  // Provider freshness for the market resource. This is the only real
  // observation timestamp available here; retrieval time is never
  // substituted for it (WP-01C rule, same as the research surfaces).
  function healthState() {
    const source = String(W.api?.source || "").toLowerCase();
    if (source.includes("unavailable") || source.includes("provider failure")) {
      return { key: "unknown", label: "Unavailable", detail: "The market source did not respond." };
    }
    const h = W.dataHealth?.get?.(MARKET_RESOURCE);
    if (!h || h.state === "unknown" || !h.observedAtKnown) {
      return { key: "unknown", label: "Unknown", detail: "No provider observation timestamp is available." };
    }
    const age = W.ui?.formatDataAge
      ? W.ui.formatDataAge(h.ageMs)
      : `${Math.round((h.ageMs || 0) / 60000)}m old`;
    return h.state === "stale"
      ? { key: "stale", label: "Stale", detail: `Market data ${age} · via ${W.api?.source || "unknown"}` }
      : { key: "fresh", label: "Fresh", detail: `Market data ${age} · via ${W.api?.source || "unknown"}` };
  }

  function badge(state) {
    return `<span class="eritrace-status status-${esc(state.key)}">${esc(state.label)}</span>`;
  }

  // Neutral identity avatar. Real logos render when the provider
  // supplies one; failures and missing logos fall back to a neutral
  // letter avatar (no broken-image glyphs).
  function avatarHTML(coin) {
    const symbol = String(coin?.symbol || coin?.id || "?");
    const letters = esc((symbol.replace(/[^a-z0-9]/gi, "") || "?").slice(0, 2).toUpperCase());
    const src = coin && typeof coin.image === "string" ? coin.image.trim() : "";
    if (src) {
      return `<span class="watch-avatar-slot" aria-hidden="true">` +
        `<img class="token-avatar-img" src="${esc(src)}" alt="" loading="lazy">` +
        `<span class="token-avatar watch-avatar-fallback">${letters}</span></span>`;
    }
    return `<span class="token-avatar watch-avatar" aria-hidden="true">${letters}</span>`;
  }

  // ── Sort state (presentation memory only; no storage keys) ──
  const SORT_KEYS = ["rank", "name", "price", "chg24", "chg7d", "mcap", "vol"];
  const SORT_LABELS = {
    rank: "market-cap rank",
    name: "name",
    price: "price",
    chg24: "24h change",
    chg7d: "7d change",
    mcap: "market cap",
    vol: "24h volume",
  };
  let sortState = { key: "rank", dir: "asc" };

  function sortValue(row, key) {
    const c = row.coin;
    if (!c) return null;
    switch (key) {
      case "rank": return finite(c.market_cap_rank) && c.market_cap_rank > 0 ? c.market_cap_rank : null;
      case "name": return typeof c.name === "string" && c.name ? c.name.toLowerCase() : null;
      case "price": return finite(c.current_price) ? c.current_price : null;
      case "chg24": return finite(c.price_change_percentage_24h_in_currency) ? c.price_change_percentage_24h_in_currency : null;
      case "chg7d": return finite(c.price_change_percentage_7d_in_currency) ? c.price_change_percentage_7d_in_currency : null;
      case "mcap": return finite(c.market_cap) ? c.market_cap : null;
      case "vol": return finite(c.total_volume) ? c.total_volume : null;
      default: return null;
    }
  }

  function compareRows(a, b, key, dir) {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    const ua = va === null || va === undefined;
    const ub = vb === null || vb === undefined;
    // Unknown values sort last regardless of direction.
    if (ua && ub) return 0;
    if (ua) return 1;
    if (ub) return -1;
    if (key === "name") {
      const cmp = String(va).localeCompare(String(vb));
      return dir === "desc" ? -cmp : cmp;
    }
    return dir === "desc" ? vb - va : va - vb;
  }

  function sortRows(rows) {
    const { key, dir } = sortState;
    const withData = rows.filter((r) => r.coin);
    const noRecord = rows.filter((r) => !r.coin);
    withData.sort((a, b) => compareRows(a, b, key, dir));
    // No-record rows keep the underlying watchlist order at the end.
    return [...withData, ...noRecord];
  }

  // ── Render ─────────────────────────────────────────
  async function render(view) {
    view.innerHTML = `
      <section class="eritrace-watchlist" aria-labelledby="eritrace-watchlist-title">
        <header class="eritrace-page-head">
          <div class="eritrace-page-head-copy">
            <div class="eritrace-kicker">EriTrace monitor <span class="eritrace-beta">Research Beta</span></div>
            <h2 id="eritrace-watchlist-title">Watchlist</h2>
            <p class="muted small">Assets you are monitoring. Freshness describes the market provider, not any single asset.</p>
          </div>
          <div class="eritrace-watch-status" id="w-status" aria-live="polite">
            <span class="eritrace-status status-unknown">Checking…</span>
          </div>
        </header>
        <div class="eritrace-watch-toolbar">
          <div class="watch-filter-wrap">
            <label class="sr-only" for="w-filter">Filter watched assets</label>
            <input type="search" id="w-filter" class="watch-filter" placeholder="Filter watched assets…" autocomplete="off" spellcheck="false">
          </div>
          <div id="w-picker" class="watch-picker"></div>
        </div>
        <div id="w-body">${W.ui.spinner()}</div>
      </section>
    `;

    // ── Coin picker (existing control, unchanged call shape) ──
    if (W.ui.coinPicker) {
      W.ui.coinPicker(view.querySelector("#w-picker"), (p) => {
        if (p) {
          add(p.id);
          W.ui.toast(`${p.name} added to watchlist ⭐`, "ok");
          renderTable(view);
        }
      });
    } else {
      console.warn("[Watchlist] coinPicker not available");
    }

    // ── Filter (client-side over the watched list) ──────
    const filter = view.querySelector("#w-filter");
    if (filter) {
      filter.addEventListener("input", () => {
        renderTable(view);
      });
    }

    await renderTable(view);
  }

  function updateStatus(view, state, extra) {
    const strip = view.querySelector("#w-status");
    if (!strip) return;
    const counts = extra ? `<span class="muted small watch-status-counts">${esc(extra)}</span>` : "";
    strip.innerHTML = `${badge(state)}${state.detail ? `<span class="muted small watch-status-detail">${esc(state.detail)}</span>` : ""}${counts}`;
  }

  function filteredRows(view, rows) {
    const input = view.querySelector("#w-filter");
    const q = String(input?.value || "").trim().toLowerCase();
    if (!q) return { rows, query: "" };
    const match = (row) =>
      String(row.id || "").toLowerCase().includes(q) ||
      String(row.coin?.name || "").toLowerCase().includes(q) ||
      String(row.coin?.symbol || "").toLowerCase().includes(q);
    return { rows: rows.filter(match), query: q };
  }

  async function renderTable(view) {
    const body = view.querySelector("#w-body");
    if (!body) return;

    // Navigation race guard: a later navigation must never be
    // overwritten by this render's async continuation.
    const generation =
      (Number(view.dataset.watchlistGeneration || 0) || 0) + 1;
    view.dataset.watchlistGeneration = String(generation);
    const isCurrent = () =>
      view.isConnected &&
      view.dataset.watchlistGeneration === String(generation) &&
      (location.hash.slice(2).split("/")[0] || "dashboard") === "watchlist";

    const ids = getList();
    if (!ids.length) {
      updateStatus(view, { key: "unknown", label: "No records", detail: "Nothing is being monitored yet." });
      body.innerHTML = W.ui.empty(
        "⭐",
        "Watchlist is empty",
        "Search above to add coins",
      );
      return;
    }

    updateStatus(view, { key: "unknown", label: "Loading", detail: "Fetching market records…" });

    let coins = [];
    try {
      // Fetch market data for all watchlist coins.
      const data = await W.api.markets(ids.join(","));
      coins = data || [];
    } catch (e) {
      console.warn("[Watchlist] Market fetch error:", e);
      if (!isCurrent()) return;
      updateStatus(view, { key: "unknown", label: "Unavailable", detail: "The market source did not respond." });
      body.innerHTML = `
        <div class="eritrace-panel eritrace-panel-muted watch-unavailable">
          <div class="eritrace-panel-head"><span>Market data</span><span class="eritrace-status status-unknown">Unavailable</span></div>
          <p class="muted small">The market provider could not be reached, so watched assets cannot be described right now. ${esc(String(e?.message || "").slice(0, 160))}</p>
          <p class="muted small">This is an availability failure, not an empty watchlist. Your saved assets are unchanged.</p>
          <button type="button" class="btn ghost" id="w-retry">Retry</button>
        </div>
      `;
      body.querySelector("#w-retry")?.addEventListener("click", () => {
        renderTable(view);
      });
      return;
    }

    if (!isCurrent()) return;

    if (!coins.length) {
      updateStatus(view, { key: "unknown", label: "No records", detail: "The market source returned no records for the watched assets." });
      body.innerHTML = W.ui.empty(
        "📭",
        "No data available",
        "Try refreshing or check your connection",
      );
      return;
    }

    const byId = new Map(coins.map((c) => [c && c.id, c]));
    const rows = ids.map((id) => ({ id, coin: byId.get(id) || null, identity: getIdentity(id) }));

    const { rows: filtered, query } = filteredRows(view, rows);
    if (!filtered.length) {
      updateStatus(view, healthState(), `${rows.length} watched · 0 shown`);
      body.innerHTML = `
        <div class="eritrace-panel eritrace-panel-muted watch-nomatch">
          <div class="eritrace-panel-head"><span>Filter</span><span class="eritrace-status status-unknown">No match</span></div>
          <p class="muted small">No watched asset matches “${esc(query)}”. Nothing was removed; clear the filter to see the full list.</p>
          <button type="button" class="btn ghost" id="w-clear-filter">Clear filter</button>
        </div>
      `;
      body.querySelector("#w-clear-filter")?.addEventListener("click", () => {
        const input = view.querySelector("#w-filter");
        if (input) input.value = "";
        renderTable(view);
      });
      return;
    }

    const ordered = sortRows(filtered);
    const withRecords = ordered.filter((r) => r.coin).length;
    updateStatus(view, healthState(), `${ids.length} watched · ${withRecords} with market records`);

    const head = SORT_KEYS.map((key) => {
      const active = sortState.key === key;
      const dir = active ? sortState.dir : "none";
      const ariaSort = dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none";
      const label = key === "rank" ? "#" : key === "chg24" ? "24h" : key === "chg7d" ? "7d" : key === "mcap" ? "Market Cap" : key === "vol" ? "Volume (24h)" : key === "price" ? "Price" : "Coin";
      return `<th class="${key === "name" || key === "rank" ? "" : "num"}" data-sort-key="${key}" aria-sort="${ariaSort}">` +
        `<button type="button" class="th-sort${active ? " th-sort-active" : ""}" data-sort="${key}" aria-label="Sort by ${SORT_LABELS[key]}" title="Sort by ${SORT_LABELS[key]}">${esc(label)}</button></th>`;
    }).join("");

    body.innerHTML = `
      <div class="table-wrap watch-table-wrap">
        <table class="watch-table">
          <thead>
            <tr>
              ${head}
              <th class="watch-actions-col"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            ${ordered
              .map((row) => rowHTML(row))
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    // ── Neutral image fallback (CSP-safe: no inline handlers) ──
    body.querySelectorAll(".watch-avatar-slot img").forEach((img) => {
      img.addEventListener("error", () => {
        img.style.display = "none";
        const fb = img.parentElement?.querySelector(".watch-avatar-fallback");
        if (fb) fb.classList.add("watch-avatar-visible");
      });
    });

    // ── Sorting (re-renders from the fetched rows; no refetch) ──
    body.querySelectorAll("button[data-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sort;
        if (!SORT_KEYS.includes(key)) return;
        if (sortState.key === key) {
          sortState = { key, dir: sortState.dir === "asc" ? "desc" : "asc" };
        } else {
          sortState = { key, dir: key === "name" ? "asc" : "desc" };
        }
        renderTable(view);
      });
    });

    // ── Click on row → go to coin page ──────────────
    body.querySelectorAll("tr[data-coin]").forEach((tr) => {
      tr.addEventListener("click", (e) => {
        // Ignore clicks on the explicit actions.
        if (e.target.closest("[data-unwatch]") || e.target.closest("[data-open]")) return;
        const id = tr.dataset.coin;
        if (id) location.hash = "#/coin/" + id;
      });
    });

    // ── Remove button (existing control) ────────────
    body.querySelectorAll("[data-unwatch]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = btn.dataset.unwatch;
        remove(id);
        W.ui.toast("Removed from watchlist", "info");
        renderTable(view);
      });
    });
  }

  function rowHTML(row) {
    const id = row.id;
    const c = row.coin;

    if (!c) {
      // Watched but the current market source returned no record for it.
      // It stays visible and explicitly unknown; it is never dropped.
      const name = esc(id);
      return `
        <tr class="watch-row watch-row-norecord" data-coin="${esc(id)}">
          <td class="cell-rank muted">—</td>
          <td class="coin-cell">
            ${avatarHTML({ id, symbol: id })}
            <div class="coin-copy">
              <b><a class="link" data-open href="#/coin/${esc(id)}">${name}</a></b>
              <span class="watch-unknown-line">No market record from the current source · unknown</span>
              ${identityLine(row.identity)}
            </div>
          </td>
          <td class="num" data-label="Price"><span class="muted">—</span></td>
          <td class="num" data-label="24h"><span class="muted">—</span></td>
          <td class="num" data-label="7d"><span class="muted">—</span></td>
          <td class="num" data-label="Market Cap"><span class="muted">—</span></td>
          <td class="num" data-label="Volume (24h)"><span class="muted">—</span></td>
          <td class="row-actions">
            <a class="btn primary watch-open" data-open href="#/coin/${esc(id)}">Open research</a>
            <button class="icon-btn" data-unwatch="${esc(id)}" title="Remove from watchlist" aria-label="Remove ${name} from watchlist">✕</button>
          </td>
        </tr>
      `;
    }

    const name = esc(c.name || id);
    const symbol = esc(String(c.symbol || "").toUpperCase());
    const rank = rankText(c.market_cap_rank);
    return `
      <tr class="watch-row" data-coin="${esc(c.id)}">
        <td class="cell-rank muted">${esc(rank)}</td>
        <td class="coin-cell">
          ${avatarHTML(c)}
          <div class="coin-copy">
            <b><a class="link" data-open href="#/coin/${esc(c.id)}">${name}</a></b>
            <span class="muted small watch-symbol">${symbol || "—"}</span>
            ${identityLine(row.identity)}
          </div>
        </td>
        <td class="num watch-price" data-label="Price">${esc(price(c.current_price))}</td>
        <td class="num ${pctClass(c.price_change_percentage_24h_in_currency)}" data-label="24h">${esc(pct(c.price_change_percentage_24h_in_currency))}</td>
        <td class="num ${pctClass(c.price_change_percentage_7d_in_currency)}" data-label="7d">${esc(pct(c.price_change_percentage_7d_in_currency))}</td>
        <td class="num" data-label="Market Cap">${esc(money(c.market_cap))}</td>
        <td class="num" data-label="Volume (24h)">${esc(money(c.total_volume))}</td>
        <td class="row-actions">
          <a class="btn primary watch-open" data-open href="#/coin/${esc(c.id)}">Open research</a>
          <button class="icon-btn" data-unwatch="${esc(c.id)}" title="Remove from watchlist" aria-label="Remove ${(c.name || c.id || "asset").replace(/[<>&"']/g, "")} from watchlist">✕</button>
        </td>
      </tr>
    `;
  }

  // ── Exports ─────────────────────────────────────────
  return {
    render,
    list,
    has,
    toggle,
    add,
    remove,
    setIdentity,
    getIdentity,
  };
})();

console.log("[Watchlist] Module loaded.");
