// ================================================================
// EriTrace Research Workspace — UI-only composition layer
// Keeps existing API/storage/data contracts intact.
// ================================================================
window.W = window.W || {};

W.researchWorkspace = (() => {
  const esc = (v) =>
    W.fmt && typeof W.fmt.escapeHTML === "function"
      ? W.fmt.escapeHTML(String(v == null ? "" : v))
      : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));

  function statusLabel(kind, label) {
    const text = label || kind || "Unknown";
    return \`<span class="eritrace-status status-\${esc(String(kind || "unknown").toLowerCase())}">\${esc(text)}</span>\`;
  }

  function actionCard({key, eyebrow, title, description, route, icon}) {
    return \`
      <a class="eritrace-action eritrace-action-\${esc(key)}" href="#\${esc(route)}" data-eritrace-action>
        <span class="eritrace-action-icon" aria-hidden="true">\${icon}</span>
        <span class="eritrace-action-copy">
          <span class="eritrace-eyebrow">\${esc(eyebrow)}</span>
          <strong>\${esc(title)}</strong>
          <span>\${esc(description)}</span>
        </span>
        <span class="eritrace-action-arrow" aria-hidden="true">↗</span>
      </a>\`;
  }

  function renderDiscoverySnapshot() {
    const theses = Array.isArray(W.theses?.all?.()) ? W.theses.all() : [];
    const recent = theses
      .filter((t) => t && t.createdAt)
      .sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 3);
    if (!recent.length) {
      return \`
        <div class="eritrace-panel eritrace-panel-muted">
          <div class="eritrace-panel-head"><span>Discovery snapshot</span>\${statusLabel("unknown","No saved research")}</div>
          <p class="muted small">No discovery records are saved yet. Start with Discover to create a research trail.</p>
        </div>\`;
    }
    const latest = recent[0];
    const latestAt = latest.createdAt ? new Date(latest.createdAt).toLocaleString() : "Unknown";
    return \`
      <div class="eritrace-panel">
        <div class="eritrace-panel-head"><span>Discovery snapshot</span>\${statusLabel("available","Available")}</div>
        <div class="eritrace-snapshot-grid">
          <div><span class="eritrace-metric-label">Saved research</span><strong>\${recent.length}</strong></div>
          <div><span class="eritrace-metric-label">Latest update</span><strong class="eritrace-value-small">\${esc(latestAt)}</strong></div>
        </div>
        <div class="eritrace-recent-list">
          \${recent.map((t) => \`
            <a href="#/theses" class="eritrace-recent-row">
              <span><strong>\${esc(t.asset || "Unknown asset")}</strong><small>\${esc(t.signals || "Research record")}</small></span>
              <span aria-hidden="true">›</span>
            </a>\`).join("")}
        </div>
      </div>\`;
  }

  async function renderOverview(root) {
    const fixture = window.__ERITRACE_UI_FIXTURE__ || null;
    const globalPromise = fixture?.global
      ? Promise.resolve({data: fixture.global})
      : (W.api?.global ? W.api.global().catch(() => null) : Promise.resolve(null));
    const researchPromise = fixture && Array.isArray(fixture.provenance)
      ? Promise.resolve(fixture.provenance)
      : (W.evidenceCard?.fetchProvenance
        ? W.evidenceCard.fetchProvenance(4).catch(() => null)
        : Promise.resolve(null));

    const [globalData, research] = await Promise.all([globalPromise, researchPromise]);
    if (!root.isConnected) return;

    const g = globalData && globalData.data ? globalData.data : null;
    const watchList = W.watchlist?.list?.();
    const watchCount = Array.isArray(watchList) ? watchList.length : null;
    const latestUpdate = new Date().toLocaleString();

    const marketPanel = g
      ? \`
        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Market overview</span>\${statusLabel("available","Live / reported")}</div>
          <div class="eritrace-metric-grid">
            <div><span class="eritrace-metric-label">Total market cap</span><strong>\${W.fmt?.money ? W.fmt.money(g.total_market_cap?.usd, {compact:true}) : "—"}</strong></div>
            <div><span class="eritrace-metric-label">24h volume</span><strong>\${W.fmt?.money ? W.fmt.money(g.total_volume?.usd, {compact:true}) : "—"}</strong></div>
            <div><span class="eritrace-metric-label">BTC dominance</span><strong>\${Number.isFinite(g.market_cap_percentage?.btc) ? g.market_cap_percentage.btc.toFixed(1) + "%" : "Unknown"}</strong></div>
            <div><span class="eritrace-metric-label">Last checked</span><strong class="eritrace-value-small">\${esc(latestUpdate)}</strong></div>
          </div>
        </div>\`
      : \`
        <div class="eritrace-panel eritrace-panel-muted">
          <div class="eritrace-panel-head"><span>Market overview</span>\${statusLabel("unknown","Unavailable")}</div>
          <p class="muted small">Live market data is unavailable. Existing dashboard modules may still show cached or snapshot data where available.</p>
        </div>\`;

    const watchPanel = \`
      <a class="eritrace-panel eritrace-link-panel" href="#/watchlist">
        <div class="eritrace-panel-head"><span>Watchlist</span>\${statusLabel(watchCount == null ? "unknown" : "available", watchCount == null ? "Unknown" : String(watchCount) + " tracked")}</div>
        <div class="eritrace-watch-big">\${watchCount == null ? "—" : watchCount}</div>
        <p class="muted small">Track the assets you are actively researching.</p>
      </a>\`;

    let researchPanel;
    if (research === null) {
      researchPanel = \`
        <div class="eritrace-panel eritrace-panel-muted">
          <div class="eritrace-panel-head"><span>Recent research</span>\${statusLabel("unknown","Unavailable")}</div>
          <p class="muted small">The research evidence service could not be reached. No conclusion is inferred from the missing response.</p>
        </div>\`;
    } else if (!research.length) {
      researchPanel = \`
        <div class="eritrace-panel eritrace-panel-muted">
          <div class="eritrace-panel-head"><span>Recent research</span>\${statusLabel("unknown","No records")}</div>
          <p class="muted small">No investigation records are available yet.</p>
        </div>\`;
    } else {
      researchPanel = \`
        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Recent research</span>\${statusLabel("available","Evidence trail")}</div>
          <div class="eritrace-recent-list">
            \${research.slice(0,4).map((entry) => \`
              <a href="#/investigate" class="eritrace-recent-row">
                <span>
                  <strong>\${esc(entry.symbol || "Unknown asset")}</strong>
                  <small>\${esc(entry.status === "SIGNAL" ? "Signal recorded" : entry.status === "REFUSED_ANALYSIS" ? "No signal" : entry.status === "REFUSED_PIPELINE" ? "Analysis incomplete" : "Unknown result")}</small>
                </span>
                <span>\${entry.status === "SIGNAL" ? "•" : "›"}</span>
              </a>\`).join("")}
          </div>
        </div>\`;
    }

    root.innerHTML = \`
      <section class="eritrace-workspace" aria-labelledby="eritrace-workspace-title">
        <div class="eritrace-workspace-head">
          <div>
            <div class="eritrace-kicker">Research workspace <span class="eritrace-beta">${fixture ? "Fixture preview" : "Research Beta"}</span></div>
            <h2 id="eritrace-workspace-title">Follow the evidence.</h2>
            <p>Discover assets. Investigate what the data actually supports. Monitor what changes.</p>
          </div>
          <div class="eritrace-updated" aria-live="polite">Checked \${esc(latestUpdate)}</div>
        </div>

        <div class="eritrace-action-grid">
          \${actionCard({key:"discover",eyebrow:"01",title:"Discover",description:"Find new research candidates and review the evidence trail.",route:"/gems",icon:"⌕"})}
          \${actionCard({key:"investigate",eyebrow:"02",title:"Investigate",description:"Trace sources, contradictions and unknowns before drawing a conclusion.",route:"/investigate",icon:"◎"})}
          \${actionCard({key:"monitor",eyebrow:"03",title:"Monitor",description:"Keep selected assets and research records visible over time.",route:"/watchlist",icon:"◌"})}
        </div>

        <div class="eritrace-overview-grid">
          \${marketPanel}
          \${renderDiscoverySnapshot()}
          \${watchPanel}
          \${researchPanel}
        </div>
      </section>\`;
  }

  function mount(root) {
    if (!root) return;
    root.innerHTML = '<div class="eritrace-workspace eritrace-loading"><div class="eritrace-workspace-head"><div><div class="eritrace-kicker">Research workspace</div><h2>Follow the evidence.</h2><p>Loading current research context…</p></div></div></div>';
    renderOverview(root).catch((error) => {
      console.warn("[EriTrace] workspace overview failed:", error?.message);
      root.innerHTML = \`
        <section class="eritrace-workspace eritrace-panel-muted" aria-labelledby="eritrace-workspace-title">
          <div class="eritrace-kicker">Research workspace <span class="eritrace-beta">Research Beta</span></div>
          <h2 id="eritrace-workspace-title">Follow the evidence.</h2>
          <p class="muted small">The workspace could not load its summary. Existing routes remain available.</p>
        </section>\`;
    });
  }

  return Object.freeze({mount, renderOverview});
})();

console.log("[EriTrace] Research workspace UI loaded.");
