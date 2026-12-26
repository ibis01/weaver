// EriTrace Research Workspace — presentation-only composition layer.
window.W = window.W || {};
W.researchWorkspace = (() => {
  let renderGeneration = 0;
  const esc = (v) => W.fmt && typeof W.fmt.escapeHTML === "function"
    ? W.fmt.escapeHTML(String(v == null ? "" : v))
    : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", "\"":"&quot;", "'":"&#39;" }[c]));

  function currentRoute() { return (location.hash || "#/dashboard").slice(2).split("/")[0] || "dashboard"; }
  function statusLabel(kind, label) {
    return `<span class="eritrace-status status-${esc(String(kind || "unknown").toLowerCase())}">${esc(label || kind || "Unknown")}</span>`;
  }
  function actionCard({ key, eyebrow, title, description, route, icon }) {
    return `<a class="eritrace-action eritrace-action-${esc(key)}" href="#${esc(route)}" data-eritrace-action>` +
      `<span class="eritrace-action-icon" aria-hidden="true">${icon}</span>` +
      `<span class="eritrace-action-copy"><span class="eritrace-eyebrow">${esc(eyebrow)}</span><strong>${esc(title)}</strong><span>${esc(description)}</span></span>` +
      `<span class="eritrace-action-arrow" aria-hidden="true">↗</span></a>`;
  }
  function freshnessState() {
    const fixtureState = window.__ERITRACE_UI_FIXTURE__?.globalState;
    if (fixtureState && typeof fixtureState === "object") {
      return {
        state: fixtureState.state || "unknown",
        label: fixtureState.label || (fixtureState.state === "stale" ? "Stale" : fixtureState.state === "available" ? "Reported" : "Unavailable"),
      };
    }
    const health = W.dataHealth?.get?.("global-market");
    const source = W.api?.source || "unknown";
    if (source === "unavailable") return { state: "unknown", label: "Unavailable" };
    if (health?.state === "stale" || /stale/i.test(source)) return { state: "stale", label: "Stale" };
    if (source === "cache") return { state: "cached", label: "Cached" };
    if (health?.state === "fresh" && source && source !== "unknown") return { state: "available", label: "Reported" };
    return { state: "unknown", label: "Unknown" };
  }
  function renderDiscoverySnapshot() {
    const fixtureSaved = window.__ERITRACE_UI_FIXTURE__?.savedResearch;
    const saved = Array.isArray(fixtureSaved)
      ? fixtureSaved
      : (Array.isArray(W.theses?.all?.()) ? W.theses.all() : []);
    const recent = saved.filter((t) => t && t.createdAt).sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 4);
    if (!recent.length) return `<div class="eritrace-panel eritrace-panel-muted"><div class="eritrace-panel-head"><span>Saved research</span>${statusLabel("unknown","No saved research")}</div><p class="muted small">No saved research records are present yet.</p></div>`;
    const latest = recent[0];
    const latestAt = Number.isFinite(Date.parse(latest.createdAt)) ? new Date(latest.createdAt).toLocaleString() : "Unknown";
    return `<div class="eritrace-panel"><div class="eritrace-panel-head"><span>Saved research</span>${statusLabel("available", String(recent.length) + " records")}</div>` +
      `<div class="eritrace-snapshot-grid"><div><span class="eritrace-metric-label">Saved research count</span><strong>${recent.length}</strong></div><div><span class="eritrace-metric-label">Latest saved update</span><strong class="eritrace-value-small">${esc(latestAt)}</strong></div></div>` +
      `<div class="eritrace-recent-list">${recent.map((t) => `<a href="#/theses" class="eritrace-recent-row"><span><strong>${esc(t.asset || "Unknown asset")}</strong><small>${esc(t.signals || "Saved research record")}</small></span><span aria-hidden="true">›</span></a>`).join("")}</div></div>`;
  }
  async function renderOverview(root) {
    const generation = ++renderGeneration;
    const fixture = window.__ERITRACE_UI_FIXTURE__ || null;
    const delayed = (value, ms) => ms > 0 ? new Promise((resolve) => setTimeout(() => resolve(value), ms)) : Promise.resolve(value);
    const hasFixtureGlobal = !!fixture && Object.prototype.hasOwnProperty.call(fixture, "global");
    const globalPromise = hasFixtureGlobal
      ? delayed({ data: fixture.global }, Number(fixture.globalDelayMs) || 0)
      : (W.api?.global ? W.api.global().catch(() => null) : Promise.resolve(null));
    const researchPromise = fixture && Array.isArray(fixture.provenance)
      ? delayed(fixture.provenance, Number(fixture.provenanceDelayMs) || 0)
      : (W.evidenceCard?.fetchProvenance ? W.evidenceCard.fetchProvenance(4).catch(() => null) : Promise.resolve(null));
    const [globalData, research] = await Promise.all([globalPromise, researchPromise]);
    if (!root.isConnected || generation !== renderGeneration || currentRoute() !== "dashboard") return;
    const g = globalData?.data || null;
    const health = freshnessState();
    const hasValidMarket = g && Number.isFinite(g.total_market_cap?.usd) && Number.isFinite(g.total_volume?.usd);
    const watchList = W.watchlist?.list?.();
    const watchCount = Array.isArray(watchList) ? watchList.length : null;
    const checkedAt = new Date().toLocaleString();
    const marketPanel = hasValidMarket ? `<div class="eritrace-panel"><div class="eritrace-panel-head"><span>Market overview</span>${statusLabel(health.state, health.label)}</div><div class="eritrace-metric-grid">` +
      `<div><span class="eritrace-metric-label">Total market cap</span><strong aria-label="${esc(W.fmt?.money ? W.fmt.money(g.total_market_cap.usd,{compact:false}) : "Unknown")}" title="${esc(W.fmt?.money ? W.fmt.money(g.total_market_cap.usd,{compact:false}) : "Unknown")}">${esc(W.fmt?.money ? W.fmt.money(g.total_market_cap.usd,{compact:true}) : "—")}</strong></div>` +
      `<div><span class="eritrace-metric-label">24h volume</span><strong aria-label="${esc(W.fmt?.money ? W.fmt.money(g.total_volume.usd,{compact:false}) : "Unknown")}" title="${esc(W.fmt?.money ? W.fmt.money(g.total_volume.usd,{compact:false}) : "Unknown")}">${esc(W.fmt?.money ? W.fmt.money(g.total_volume.usd,{compact:true}) : "—")}</strong></div>` +
      `<div><span class="eritrace-metric-label">BTC dominance</span><strong>${Number.isFinite(g.market_cap_percentage?.btc) ? g.market_cap_percentage.btc.toFixed(1)+"%" : "Unknown"}</strong></div>` +
      `<div><span class="eritrace-metric-label">Provider status</span><strong class="eritrace-value-small">${esc(W.api?.source || "Unknown")}</strong></div></div></div>` :
      `<div class="eritrace-panel eritrace-panel-muted"><div class="eritrace-panel-head"><span>Market overview</span>${statusLabel(health.state, health.label)}</div><p class="muted small">The market source did not provide complete current fields. Missing information is shown as unknown rather than zero or safe.</p><p class="muted small">Checked ${esc(checkedAt)}</p></div>`;
    const watchPanel = `<a class="eritrace-panel eritrace-link-panel" href="#/watchlist"><div class="eritrace-panel-head"><span>Monitor</span>${statusLabel(watchCount == null ? "unknown":"available",watchCount == null ? "Unknown" : String(watchCount)+" tracked")}</div><div class="eritrace-watch-big">${watchCount == null ? "—" : watchCount}</div><p class="muted small">Saved assets you are monitoring.</p></a>`;
    let researchPanel;
    if (research === null) researchPanel = `<div class="eritrace-panel eritrace-panel-muted"><div class="eritrace-panel-head"><span>Recent research</span>${statusLabel("unknown","Unavailable")}</div><p class="muted small">The research evidence service did not respond. No conclusion is inferred.</p></div>`;
    else if (!research.length) researchPanel = `<div class="eritrace-panel eritrace-panel-muted"><div class="eritrace-panel-head"><span>Recent research</span>${statusLabel("unknown","No records")}</div><p class="muted small">No investigation records are available yet.</p></div>`;
    else researchPanel = `<div class="eritrace-panel"><div class="eritrace-panel-head"><span>Recent research</span>${statusLabel("available","Evidence trail")}</div><div class="eritrace-recent-list">${research.slice(0,4).map((e) => `<a href="#/investigate" class="eritrace-recent-row"><span><strong>${esc(e.symbol || "Unknown asset")}</strong><small>${esc(e.status === "SIGNAL" ? "Signal recorded" : e.status === "REFUSED_ANALYSIS" ? "No signal" : e.status === "REFUSED_PIPELINE" ? "Analysis incomplete" : "Unknown result")}</small></span><span>›</span></a>`).join("")}</div></div>`;
    root.innerHTML = `<section class="eritrace-workspace" aria-labelledby="eritrace-workspace-title"><div class="eritrace-workspace-head"><div><div class="eritrace-kicker">Research workspace <span class="eritrace-beta">${fixture ? "Fixture preview" : "Research Beta"}</span></div><h2 id="eritrace-workspace-title">Follow the evidence.</h2><p>Discover assets. Investigate what the data actually supports. Monitor what changes.</p></div><div class="eritrace-updated" aria-live="polite">Checked ${esc(checkedAt)}</div></div><div class="eritrace-action-grid">` +
      actionCard({key:"discover",eyebrow:"01",title:"Discover",description:"Find new research candidates.",route:"/gems",icon:"⌕"}) +
      actionCard({key:"investigate",eyebrow:"02",title:"Investigate",description:"Trace sources, contradictions and unknowns.",route:"/investigate",icon:"◎"}) +
      actionCard({key:"monitor",eyebrow:"03",title:"Monitor",description:"Keep selected assets visible over time.",route:"/watchlist",icon:"◌"}) +
      `</div><div class="eritrace-overview-grid">${marketPanel}${renderDiscoverySnapshot()}${watchPanel}${researchPanel}</div></section>`;
  }
  function mount(root) {
    if (!root) return;
    root.dataset.route = "dashboard";

    // Keep the accepted EriTrace overview as the first, always-present
    // surface, but restore functional compatibility with the established
    // Dashboard renderer below it. This deliberately reuses the production
    // decision-engine consumption, renderSignals/renderEvidencePreview and
    // openSignalDrawer wiring instead of cloning intelligence logic here.
    root.innerHTML = `<section class="eritrace-workspace eritrace-loading" aria-labelledby="eritrace-workspace-title">
      <div class="eritrace-workspace-head">
        <div>
          <div class="eritrace-kicker">Research workspace <span class="eritrace-beta">Research Beta</span></div>
          <h2 id="eritrace-workspace-title">Follow the evidence.</h2>
          <p>Discover assets. Investigate what the data actually supports. Monitor what changes.</p>
        </div>
        <div class="eritrace-updated" aria-live="polite">Loading current research context…</div>
      </div>
    </section>
    <section class="eritrace-functional-section" aria-labelledby="eritrace-functional-title">
      <div class="eritrace-functional-head">
        <div>
          <div class="eritrace-kicker">Decision intelligence</div>
          <h3 id="eritrace-functional-title">Recent signals &amp; evidence</h3>
          <p class="muted small">Live dashboard decisions, supporting/contradicting/unknown evidence, and the existing market and portfolio panels.</p>
        </div>
      </div>
      <div id="eritrace-legacy-dashboard" class="eritrace-legacy-dashboard card" aria-label="Dashboard intelligence"></div>
    </section>`;

    const legacy = root.querySelector("#eritrace-legacy-dashboard");
    const dashboardRender = W.dashboard?.render;
    if (legacy && typeof dashboardRender === "function") {
      Promise.resolve(dashboardRender(legacy)).catch((e) => {
        if (!root.isConnected || currentRoute() !== "dashboard") return;
        console.warn("[EriTrace] functional dashboard render failed:", e?.message);
        legacy.innerHTML = `<div class="card"><p class="muted">The decision dashboard could not load. Existing routes remain available.</p></div>`;
      });
    }

    renderOverview(root.querySelector(".eritrace-workspace")).catch((e) => {
      if (!root.isConnected || currentRoute() !== "dashboard") return;
      console.warn("[EriTrace] workspace overview failed:", e?.message);
      const overview = root.querySelector(".eritrace-workspace");
      if (overview) {
        overview.classList.remove("eritrace-loading");
        overview.innerHTML += `<p class="muted small">The summary could not be refreshed; the decision intelligence panels below remain available.</p>`;
      }
    });
  }
  return Object.freeze({ mount, renderOverview });
})();
console.log("[EriTrace] Research workspace UI loaded.");