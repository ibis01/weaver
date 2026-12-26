// EriTrace UX-02 — Token research composition layer.
// Presentation-only: reuses Explorer, Watchlist, Shield and Evidence Card.
// No scoring, prediction, trading decision, or intelligence methodology is changed.

window.W = window.W || {};

W.eritraceResearch = (() => {
  const ESC = (v) =>
    W.fmt?.escapeHTML
      ? W.fmt.escapeHTML(String(v == null ? "" : v))
      : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
        }[c]));

  function freshnessState(source) {
    const s = String(source || "").toLowerCase();
    if (s.includes("stale")) return { key: "stale", label: "Stale" };
    if (s === "cache" || s.includes("cache")) return { key: "cached", label: "Cached" };
    if (s === "unavailable" || !source) return { key: "unknown", label: "Unavailable" };
    return { key: "fresh", label: "Fresh" };
  }

  function stateBadge(state) {
    const cls = state.key === "fresh" ? "status-available" :
      state.key === "cached" ? "status-cached" :
      state.key === "stale" ? "status-stale" : "status-unknown";
    return `<span class="eritrace-status ${cls}">${ESC(state.label)}</span>`;
  }

  function finite(v) { return Number.isFinite(v); }

  function money(v) {
    return finite(v) ? W.fmt.money(v, { compact: true }) : "—";
  }

  function price(v) {
    return finite(v) ? W.fmt.price(v) : "—";
  }

  function ageText(genesis) {
    if (!genesis || !/^\d{4}-\d{2}-\d{2}$/.test(String(genesis))) return "—";
    const ts = Date.parse(genesis + "T00:00:00Z");
    if (!Number.isFinite(ts)) return "—";
    const days = Math.max(0, Math.floor((Date.now() - ts) / 864e5));
    if (days < 30) return days + "d";
    return Math.floor(days / 30) + "mo";
  }

  function sourceLine(source, observedAt) {
    const state = freshnessState(source);
    const when = Number.isFinite(observedAt) ? new Date(observedAt).toLocaleString() : "Unknown";
    return `<div class="eritrace-provenance-row"><span>Source</span><strong>${ESC(source || "Unknown")}</strong>${stateBadge(state)}<small>Observed ${ESC(when)}</small></div>`;
  }

  function evidenceGroups(entries, symbol) {
    const supporting = [];
    const contradicting = [];
    const unknown = [];
    const matched = (Array.isArray(entries) ? entries : []).filter((e) => {
      const es = String(e?.symbol || e?.result?.signal?.assetId?.symbol || "").toUpperCase();
      return es && es === String(symbol || "").toUpperCase();
    });

    for (const entry of matched) {
      const ev = entry?.result?.signal?.evidence;
      if (Array.isArray(ev?.supporting)) supporting.push(...ev.supporting.map(String));
      if (Array.isArray(ev?.contradicting)) contradicting.push(...ev.contradicting.map(String));
      if (Array.isArray(ev?.unknowns)) unknown.push(...ev.unknowns.map(String));
      if (!ev) {
        if (entry?.status === "REFUSED_ANALYSIS" || entry?.status === "REFUSED_PIPELINE") {
          unknown.push(entry?.reason || "No complete evidence record was produced.");
        } else {
          unknown.push("Evidence details were not included in the available provenance record.");
        }
      }
    }

    if (!matched.length) {
      unknown.push("No provenance record for this token was available in the current evidence source.");
    }
    return { supporting, contradicting, unknown, matchedCount: matched.length };
  }

  function evidenceSection(title, items, icon, empty) {
    const content = items.length
      ? `<ul>${items.slice(0, 6).map((x) => `<li>${ESC(x)}</li>`).join("")}</ul>`
      : `<p class="muted small">${ESC(empty)}</p>`;
    return `<section class="eritrace-research-evidence"><h4>${icon} ${ESC(title)}</h4>${content}</section>`;
  }

  function renderResearchPanel(view, coin) {
    const md = coin?.marketData || {};
    const market = (key) => md[key];
    const currentUsd = market("current_price")?.usd;
    const marketCap = market("market_cap")?.usd;
    const volume = market("total_volume")?.usd;
    const change24h = market("price_change_percentage_24h");
    const contract = coin?.platforms?.ethereum || "";
    const source = W.api?.source || "unknown";
    const sourceState = freshnessState(source);
    const watched = W.watchlist?.has?.(coin.id) === true;

    const panel = document.createElement("section");
    panel.className = "eritrace-research-detail";
    panel.setAttribute("aria-labelledby", "eritrace-research-title");
    panel.innerHTML = `
      <div class="eritrace-research-head">
        <div>
          <div class="eritrace-kicker">EriTrace token research</div>
          <h2 id="eritrace-research-title">${ESC(coin.name || "Unknown token")} <span class="muted">${ESC(String(coin.symbol || "").toUpperCase())}</span></h2>
          <p class="muted small">Research context only. Missing provider data remains unknown; this surface does not issue buy/sell recommendations.</p>
        </div>
        <div class="qa">
          <button type="button" class="btn primary" id="eritrace-watch-toggle" aria-pressed="${watched ? "true" : "false"}">${watched ? "★ Watching" : "☆ Watch"}</button>
          ${contract ? `<button type="button" class="btn ghost" id="eritrace-security-rerun">Refresh security</button>` : ""}
        </div>
      </div>

      <div class="eritrace-research-grid">
        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Identity</span>${stateBadge(sourceState)}</div>
          <div class="eritrace-research-kv"><span>Chain</span><strong>Ethereum</strong></div>
          <div class="eritrace-research-kv"><span>Contract</span><code>${ESC(contract || "Unknown")}</code></div>
          <div class="eritrace-research-kv"><span>Token age</span><strong>${ESC(ageText(coin.genesisDate))}</strong></div>
          <div class="eritrace-research-kv"><span>Market source</span><strong>${ESC(source || "Unknown")}</strong></div>
        </div>

        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Market snapshot</span>${stateBadge(sourceState)}</div>
          <div class="eritrace-research-metrics">
            <div><span>Price</span><strong>${ESC(price(currentUsd))}</strong></div>
            <div><span>Market cap</span><strong>${ESC(money(marketCap))}</strong></div>
            <div><span>24h volume</span><strong>${ESC(money(volume))}</strong></div>
            <div><span>24h change</span><strong>${ESC(finite(change24h) ? W.fmt.pct(change24h) : "—")}</strong></div>
          </div>
          <p class="muted text-2xs">Metrics are shown only when the current market source provides them.</p>
        </div>
      </div>

      <div class="eritrace-panel" id="eritrace-security-panel">
        <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Loading</span></div>
        <p class="muted small">No security conclusion is inferred until the selected Ethereum contract is actually checked.</p>
      </div>

      <div class="eritrace-panel" id="eritrace-evidence-panel">
        <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status status-unknown">Loading</span></div>
        <p class="muted small">Loading provenance from the existing evidence service…</p>
      </div>

      <div class="eritrace-panel" id="eritrace-source-panel">
        <div class="eritrace-panel-head"><span>Source provenance</span>${sourceLine(source, Date.now())}</div>
        <p class="muted small">The source indicator reflects the application's existing API status; no freshness is fabricated for unavailable data.</p>
      </div>
    `;

    view.appendChild(panel);

    const watchBtn = panel.querySelector("#eritrace-watch-toggle");
    if (watchBtn) {
      watchBtn.addEventListener("click", () => {
        const next = W.watchlist.toggle(coin.id);
        watchBtn.textContent = next ? "★ Watching" : "☆ Watch";
        watchBtn.setAttribute("aria-pressed", String(next));
        W.ui?.toast?.(next ? "Saved to Watchlist" : "Removed from Watchlist", next ? "ok" : "info");
      });
    }

    const securityPanel = panel.querySelector("#eritrace-security-panel");
    const runSecurity = async () => {
      if (!securityPanel) return;
      if (!contract) {
        securityPanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unknown</span></div>
          <p class="muted small">No Ethereum contract address is available for this token, so no contract-security conclusion is made.</p>`;
        return;
      }
      securityPanel.innerHTML = `
        <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-available">Fresh check</span></div>
        <p class="muted small">Checking the existing Token Shield provider…</p>`;
      try {
        const result = await W.shield.check(contract, "ethereum");
        if (!result) {
          securityPanel.innerHTML = `
            <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unavailable</span></div>
            <p class="muted small">The security provider returned no usable result. No safety conclusion is inferred.</p>`;
          return;
        }
        const score = Number(result.riskScore);
        const verdict = !finite(score) ? "Unknown" : score >= 70 ? "High identified risk" : score >= 20 ? "Risk indicators detected" : "No identified risk indicators";
        const cls = !finite(score) ? "status-unknown" : score >= 70 ? "status-stale" : "status-available";
        const risks = Array.isArray(result.risks) ? result.risks : [];
        securityPanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status ${cls}">${ESC(verdict)}</span></div>
          <div class="eritrace-research-kv"><span>Risk score</span><strong>${ESC(finite(score) ? score + "/100" : "Unknown")}</strong></div>
          <div class="eritrace-research-findings">${risks.length ? risks.slice(0, 8).map((x) => `<div>• ${ESC(x)}</div>`).join("") : "<div class=\"muted small\">No specific risk findings were returned.</div>"}</div>
          <p class="muted text-2xs">Source: Token Shield provider. This is a security finding surface, not a trading recommendation.</p>`;
      } catch (e) {
        securityPanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unavailable</span></div>
          <p class="muted small">Security data could not be retrieved. ${ESC(String(e?.message || "Provider error").slice(0, 160))}</p>`;
      }
    };

    const evidencePanel = panel.querySelector("#eritrace-evidence-panel");
    const loadEvidence = async () => {
      if (!evidencePanel) return;
      try {
        const entries = await W.evidenceCard?.fetchProvenance?.(50);
        const groups = evidenceGroups(entries, coin.symbol);
        evidencePanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status status-available">${ESC(String(groups.matchedCount))} matched records</span></div>
          <div class="eritrace-evidence-grid">
            ${evidenceSection("Supporting", groups.supporting, "🟢", "None recorded.")}
            ${evidenceSection("Contradicting", groups.contradicting, "🔴", "None recorded.")}
            ${evidenceSection("Unknown", groups.unknown, "❓", "No unknowns recorded.")}
          </div>`;
      } catch (e) {
        evidencePanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status status-unknown">Unavailable</span></div>
          <p class="muted small">The evidence provenance service did not respond. No conclusion is inferred.</p>`;
      }
    };

    panel.querySelector("#eritrace-security-rerun")?.addEventListener("click", runSecurity);
    runSecurity();
    loadEvidence();
  }

  async function renderCoin(view, id) {
    if (!view) return;
    const generation = (Number(view.dataset.eritraceGeneration || 0) || 0) + 1;
    view.dataset.eritraceGeneration = String(generation);
    await W.explorer.renderCoin(view, id);
    if (!view.isConnected || view.dataset.eritraceGeneration !== String(generation)) return;
    try {
      const raw = await W.api.coin(id);
      if (!raw) return;
      const md = raw.market_data || {};
      const coin = {
        id: String(raw.id || id),
        symbol: String(raw.symbol || "").toUpperCase(),
        name: String(raw.name || id),
        genesisDate: raw.genesis_date || null,
        platforms: raw.platforms || {},
        marketData: md,
      };
      renderResearchPanel(view, coin);
    } catch (e) {
      const fallback = document.createElement("section");
      fallback.className = "eritrace-research-detail";
      fallback.innerHTML = `
        <div class="eritrace-panel eritrace-panel-muted">
          <div class="eritrace-panel-head"><span>EriTrace research</span><span class="eritrace-status status-unknown">Unavailable</span></div>
          <p class="muted small">The token detail page loaded, but the research context could not be refreshed.</p>
        </div>`;
      view.appendChild(fallback);
    }
  }

  return Object.freeze({ renderCoin });
})();
