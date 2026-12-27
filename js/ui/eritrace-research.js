// EriTrace UX-02R — canonical token research composition.
// Reuses Explorer, Watchlist, Shield, Evidence Card and dataHealth.
// No intelligence scoring/methodology is implemented here.

window.W = window.W || {};

W.eritraceResearch = (() => {
  const esc = (v) =>
    W.fmt?.escapeHTML
      ? W.fmt.escapeHTML(String(v == null ? "" : v))
      : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({
          "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));

  function finite(v) { return typeof v === "number" && Number.isFinite(v); }

  function money(v) { return finite(v) ? W.fmt.money(v, { compact: true }) : "—"; }
  function price(v) { return finite(v) ? W.fmt.price(v) : "—"; }

  function identityForCoin(raw) {
    const A = W.assetIdentity;
    if (!A || typeof A.createAssetIdentity !== "function") {
      return { identity: null, status: "unknown", chainLabel: "Unknown chain" };
    }
    const platforms = raw?.platforms && typeof raw.platforms === "object" ? raw.platforms : {};
    const entries = Object.keys(platforms);

    const ethAddress = platforms.ethereum;
    if (typeof ethAddress === "string" && ethAddress.trim()) {
      const id = A.createAssetIdentity({ chainId: "ethereum", address: ethAddress, symbol: raw?.symbol || null });
      if (id) return { identity: id, status: "verified-ethereum", chainLabel: "🔷 Ethereum" };
    }

    if (String(raw?.id || "").toLowerCase() === "ethereum" && !entries.length) {
      const id = A.createAssetIdentity({ chainId: "ethereum", native: "ETH", symbol: raw?.symbol || "ETH" });
      if (id) return { identity: id, status: "verified-native", chainLabel: "🔷 Ethereum · native" };
    }

    for (const chainKey of entries) {
      const address = platforms[chainKey];
      if (typeof address !== "string" || !address.trim()) continue;
      const id = A.createAssetIdentity({ chainId: chainKey, address, symbol: raw?.symbol || null });
      if (id) {
        return {
          identity: id,
          status: id.chainId === "eip155:1" ? "verified-ethereum" : "verified-non-ethereum",
          chainLabel: id.chainId === "eip155:1" ? "🔷 Ethereum" : id.chainId,
        };
      }
    }

    return { identity: null, status: "unknown", chainLabel: "Unknown chain" };
  }

  function healthFor(resource) {
    const h = W.dataHealth?.get?.(resource);
    const source = String(W.api?.source || "").toLowerCase();
    if (source.includes("unavailable") || source.includes("provider failure")) {
      return { key: "unknown", label: "Unavailable", health: h };
    }
    if (!h || h.state === "unknown") return { key: "unknown", label: "Unknown", health: h };
    return h.state === "stale"
      ? { key: "stale", label: "Stale", health: h }
      : { key: "fresh", label: "Fresh", health: h };
  }

  function badge(state) {
    const cls = state.key === "fresh"
      ? "status-available"
      : state.key === "stale"
        ? "status-stale"
        : "status-unknown";
    return `<span class="eritrace-status ${cls}">${esc(state.label)}</span>`;
  }

  function ageText(genesis) {
    if (!genesis || !/^\d{4}-\d{2}-\d{2}$/.test(String(genesis))) return "—";
    const ts = Date.parse(genesis + "T00:00:00Z");
    if (!Number.isFinite(ts)) return "—";
    const days = Math.max(0, Math.floor((Date.now() - ts) / 864e5));
    return days < 30 ? days + "d" : Math.floor(days / 30) + "mo";
  }

  function canonicalFromEvidence(entry) {
    const A = W.assetIdentity;
    if (!A) return null;
    const signal = entry?.result?.signal || entry?.signal || {};
    const candidate = signal.assetId || entry?.assetId || entry?.result?.assetId || null;
    if (!candidate) return null;

    if (typeof candidate === "string" && typeof A.parseAssetIdentity === "function") {
      return A.parseAssetIdentity(candidate);
    }
    if (typeof candidate === "object") {
      const chainId = candidate.chainId || candidate.chain || null;
      const address = candidate.contractAddress || candidate.address || null;
      if (chainId && address) {
        return A.createAssetIdentity({ chainId, address, symbol: candidate.symbol || entry?.symbol || null });
      }
      const native = candidate.native || candidate.nativeAsset || null;
      if (chainId && native) {
        return A.createAssetIdentity({ chainId, native, symbol: candidate.symbol || entry?.symbol || null });
      }
    }
    return null;
  }

  function evidenceGroups(entries, targetIdentity) {
    const supporting = [], contradicting = [], unknown = [];
    let matchedCount = 0, quarantinedCount = 0;

    if (!Array.isArray(entries)) {
      return {
        supporting, contradicting,
        unknown: ["Evidence provider failed or returned no usable response."],
        matchedCount: 0, quarantinedCount: 0,
      };
    }

    for (const entry of entries) {
      const entryIdentity = canonicalFromEvidence(entry);
      if (!entryIdentity || !targetIdentity || !W.assetIdentity?.sameAsset?.(entryIdentity, targetIdentity)) {
        if (entry?.symbol || entry?.result?.signal?.assetId?.symbol) quarantinedCount++;
        continue;
      }
      matchedCount++;
      const ev = entry?.result?.signal?.evidence;
      if (Array.isArray(ev?.supporting)) supporting.push(...ev.supporting.map(String));
      if (Array.isArray(ev?.contradicting)) contradicting.push(...ev.contradicting.map(String));
      if (Array.isArray(ev?.unknowns)) unknown.push(...ev.unknowns.map(String));
      if (!ev) unknown.push(entry?.reason || "The canonical evidence record contains no evidence buckets.");
    }

    if (!matchedCount) {
      unknown.push(
        quarantinedCount
          ? "No canonical evidence record matched this token. Symbol-only or differently-identified records were quarantined as unknown."
          : "No canonical evidence record exists for this token.",
      );
    }

    return { supporting, contradicting, unknown, matchedCount, quarantinedCount };
  }

  function evidenceSection(title, items, icon, empty) {
    const content = items.length
      ? `<ul>${items.slice(0, 6).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`
      : `<p class="muted small">${esc(empty)}</p>`;
    return `<section class="eritrace-research-evidence"><h4>${icon} ${esc(title)}</h4>${content}</section>`;
  }

  function renderSecurityPanel(panel, result) {
    if (!panel) return;
    const rawScore = result?.riskScore;
    const score = typeof rawScore === "number" ? rawScore : NaN;
    const complete =
      result &&
      Array.isArray(result.riskLevel) &&
      result.riskLevel.length >= 2 &&
      typeof result.scoreVersion === "string" &&
      finite(score) &&
      score >= 0 &&
      score <= 100;

    if (!complete || typeof W.shield?.isHighRisk !== "function") {
      panel.innerHTML = `
        <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unknown</span></div>
        <p class="muted small">The Shield assessment is incomplete or its authoritative risk predicate is unavailable. No numeric safety conclusion is shown.</p>`;
      return;
    }

    const highRisk = W.shield.isHighRisk(result);
    const riskClass = highRisk ? "status-stale" : "status-available";
    const riskLevel = String(result.riskLevel[0] || (highRisk ? "High identified risk" : "No identified high risk"));
    const risks = Array.isArray(result.risks) ? result.risks : [];

    panel.innerHTML = `
      <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status ${riskClass}">${esc(riskLevel)}</span></div>
      <div class="eritrace-research-kv"><span>Risk score</span><strong>${esc(score + "/100")}</strong></div>
      <div class="eritrace-research-findings">${risks.length ? risks.slice(0, 8).map((x) => `<div>• ${esc(x)}</div>`).join("") : "<div class=\"muted small\">No specific risk findings were returned.</div>"}</div>
      <p class="muted text-2xs">Shield methodology: ${esc(result.scoreVersion)} · authoritative threshold: 40 via W.shield.isHighRisk()</p>`;
  }

  function renderResearchPanel(view, coin) {
    const md = coin?.marketData || {};
    const currentUsd = md.current_price?.usd;
    const marketCap = md.market_cap?.usd;
    const volume = md.total_volume?.usd;
    const change24h = md.price_change_percentage_24h;
    const health = healthFor("coin");
    const identityInfo = coin.identityInfo;
    const identity = identityInfo.identity;
    const watched = W.watchlist?.has?.(coin.id) === true;

    const panel = document.createElement("section");
    panel.className = "eritrace-research-detail";
    panel.setAttribute("aria-labelledby", "eritrace-research-title");
    panel.innerHTML = `
      <div class="eritrace-research-head">
        <div>
          <div class="eritrace-kicker">EriTrace token research</div>
          <h2 id="eritrace-research-title">${esc(coin.name || "Unknown token")} <span class="muted">${esc(String(coin.symbol || "").toUpperCase())}</span></h2>
          <p class="muted small">Canonical research identity only. Symbol alone never establishes attribution or chain.</p>
        </div>
        <div class="qa">
          <button type="button" class="btn primary" id="eritrace-watch-toggle" aria-pressed="${watched ? "true" : "false"}">${watched ? "★ Watching" : "☆ Watch"}</button>
          ${identity?.assetNamespace === "erc20" && identity?.chainId === "eip155:1" ? '<button type="button" class="btn ghost" id="eritrace-security-rerun">Refresh security</button>' : ""}
        </div>
      </div>

      <div class="eritrace-research-grid">
        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Identity</span>${badge({ key: identityInfo.status.startsWith("verified") ? "fresh" : "unknown", label: identityInfo.status.startsWith("verified") ? "Verified" : "Unknown" })}</div>
          <div class="eritrace-research-kv"><span>Chain</span><strong>${esc(identityInfo.chainLabel)}</strong></div>
          <div class="eritrace-research-kv"><span>Contract</span><code>${esc(identity?.assetReference || "Unknown")}</code></div>
          <div class="eritrace-research-kv"><span>Canonical asset</span><code>${esc(identity?.assetId || "Unresolved")}</code></div>
          <div class="eritrace-research-kv"><span>Token age</span><strong>${esc(ageText(coin.genesisDate))}</strong></div>
          <div class="eritrace-research-kv"><span>Market provider health</span><strong>${esc(health.label)}</strong> ${badge(health)}</div>
        </div>

        <div class="eritrace-panel">
          <div class="eritrace-panel-head"><span>Market snapshot</span>${badge(health)}</div>
          <div class="eritrace-research-metrics">
            <div><span>Price</span><strong>${esc(price(currentUsd))}</strong></div>
            <div><span>Market cap</span><strong>${esc(money(marketCap))}</strong></div>
            <div><span>24h volume</span><strong>${esc(money(volume))}</strong></div>
            <div><span>24h change</span><strong>${esc(finite(change24h) ? W.fmt.pct(change24h) : "—")}</strong></div>
          </div>
          <p class="muted text-2xs">Fresh/stale state comes from the existing per-resource health record. Missing observation timestamps remain unknown; retrieval time is never presented as observation time.</p>
        </div>
      </div>

      <div class="eritrace-panel" id="eritrace-security-panel">
        <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Loading</span></div>
        <p class="muted small">No security conclusion is inferred until the verified Ethereum contract is checked.</p>
      </div>

      <div class="eritrace-panel" id="eritrace-evidence-panel">
        <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status status-unknown">Loading</span></div>
        <p class="muted small">Loading canonical provenance…</p>
      </div>
    `;

    view.appendChild(panel);

    const watchBtn = panel.querySelector("#eritrace-watch-toggle");
    if (watchBtn) {
      watchBtn.addEventListener("click", () => {
        const next = W.watchlist.toggle(coin.id);
        if (next && typeof W.watchlist.setIdentity === "function") W.watchlist.setIdentity(coin.id, identity);
        watchBtn.textContent = next ? "★ Watching" : "☆ Watch";
        watchBtn.setAttribute("aria-pressed", String(next));
        W.ui?.toast?.(next ? "Saved to Watchlist" : "Removed from Watchlist", next ? "ok" : "info");
      });
    }

    const securityPanel = panel.querySelector("#eritrace-security-panel");
    const runSecurity = async () => {
      if (!securityPanel) return;
      if (!identity || identity.chainId !== "eip155:1" || identity.assetNamespace !== "erc20") {
        securityPanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unknown</span></div>
          <p class="muted small">No verified Ethereum contract identity is available, so Shield security cannot be attributed to this token.</p>`;
        return;
      }

      securityPanel.innerHTML = `
        <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Checking</span></div>
        <p class="muted small">Checking the existing Token Shield provider…</p>`;

      try {
        const result = await W.shield.check(identity.assetReference, "ethereum");
        renderSecurityPanel(securityPanel, result);
      } catch (e) {
        securityPanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Risk &amp; security findings</span><span class="eritrace-status status-unknown">Unavailable</span></div>
          <p class="muted small">Shield data could not be retrieved. ${esc(String(e?.message || "Provider error").slice(0, 160))}</p>`;
      }
    };

    const evidencePanel = panel.querySelector("#eritrace-evidence-panel");
    const loadEvidence = async () => {
      if (!evidencePanel) return;
      const entries = await W.evidenceCard?.fetchProvenance?.(50);
      if (entries === null) {
        evidencePanel.innerHTML = `
          <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status status-unknown">Provider failure</span></div>
          <p class="muted small">The evidence provider could not be reached. This is distinct from a token with no evidence records.</p>`;
        return;
      }

      const groups = evidenceGroups(entries, identity);
      evidencePanel.innerHTML = `
        <div class="eritrace-panel-head"><span>Evidence</span><span class="eritrace-status ${groups.matchedCount ? "status-available" : "status-unknown"}">${esc(String(groups.matchedCount))} canonical match${groups.matchedCount === 1 ? "" : "es"}</span></div>
        <div class="eritrace-evidence-grid">
          ${evidenceSection("Supporting", groups.supporting, "🟢", "None recorded.")}
          ${evidenceSection("Contradicting", groups.contradicting, "🔴", "None recorded.")}
          ${evidenceSection("Unknown", groups.unknown, "❓", "No unknowns recorded.")}
        </div>
        ${groups.quarantinedCount ? `<p class="muted text-2xs">${esc(groups.quarantinedCount)} non-canonical/symbol-only record(s) were quarantined and not attributed.</p>` : ""}
      `;
    };

    panel.querySelector("#eritrace-security-rerun")?.addEventListener("click", runSecurity);
    runSecurity();
    loadEvidence();
  }

  async function renderCoin(view, id) {
    if (!view) return;
    const generation = (Number(view.dataset.eritraceGeneration || 0) || 0) + 1;
    view.dataset.eritraceGeneration = String(generation);
    const isCurrent = () =>
      view.isConnected &&
      view.dataset.eritraceGeneration === String(generation) &&
      location.hash.slice(2).split('/')[0] === 'coin';

    const legacyMarket = document.createElement('div');
    legacyMarket.className = 'eritrace-legacy-market-detail';

    try {
      await W.explorer.renderCoin(legacyMarket, id);
      if (!isCurrent()) return;

      const raw = await W.api.coin(id);
      if (!raw) throw new Error('Coin not found');
      const identityInfo = identityForCoin(raw);
      const coin = {
        id: String(raw.id || id),
        symbol: String(raw.symbol || '').toUpperCase(),
        name: String(raw.name || id),
        genesisDate: raw.genesis_date || null,
        platforms: raw.platforms || {},
        marketData: raw.market_data || {},
        identityInfo,
      };

      view.innerHTML = '';
      renderResearchPanel(view, coin);
      if (!isCurrent()) return;

      const details = document.createElement('section');
      details.className = 'eritrace-panel eritrace-detailed-market';
      details.setAttribute('aria-labelledby', 'eritrace-detailed-market-title');
      const heading = document.createElement('h3');
      heading.id = 'eritrace-detailed-market-title';
      heading.textContent = 'Detailed market data';
      details.appendChild(heading);
      const intro = document.createElement('p');
      intro.className = 'muted small';
      intro.textContent = 'Existing Explorer market/chart functionality is retained below the research hierarchy.';
      details.appendChild(intro);
      details.appendChild(legacyMarket);
      view.appendChild(details);
    } catch (e) {
      if (!isCurrent()) return;
      view.innerHTML = '';
      const fallback = document.createElement('section');
      fallback.className = 'eritrace-research-detail';
      const card = document.createElement('div');
      card.className = 'eritrace-panel eritrace-panel-muted';
      const head = document.createElement('div');
      head.className = 'eritrace-panel-head';
      head.innerHTML = '<span>EriTrace research</span><span class="eritrace-status status-unknown">Unavailable</span>';
      const msg = document.createElement('p');
      msg.className = 'muted small';
      msg.textContent = String(e?.message || 'The token detail provider did not respond.').slice(0, 180);
      card.appendChild(head);
      card.appendChild(msg);
      fallback.appendChild(card);
      view.appendChild(fallback);
    }
  }

  return Object.freeze({
    renderCoin,
    _internal: Object.freeze({ identityForCoin, canonicalFromEvidence, evidenceGroups }),
  });
})();
