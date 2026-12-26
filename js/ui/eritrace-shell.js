// EriTrace UX-01 shell helpers — search/theme only.
(function(){
  "use strict";
  window.W = window.W || {};
  const esc = (v) => W.fmt && typeof W.fmt.escapeHTML === "function" ? W.fmt.escapeHTML(String(v == null ? "" : v)) : String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", "\"":"&quot;", "'":"&#39;" }[c]));
  function bindTheme(){
    const btn=document.getElementById("btn-theme"); if(!btn || btn._eritraceBound) return;
    btn._eritraceBound=true;
    const sync=()=>{
      const current = document.documentElement.getAttribute("data-theme")==="light" ? "light" : "dark";
      if (W.theme) W.theme.current = current;
      btn.textContent=current==="light"?"☀":"◐";
    };
    btn.onclick=()=>{
      sync();
      const next=W.theme?.toggle?.() || "dark";
      const raw=W.store?.get?.("settings",{}) || {};
      W.store?.set?.("settings",{...raw,theme:next});
      sync();
    };
    sync();
  }
  function bindSearch(){
    const input=document.getElementById("eritrace-global-search"), results=document.getElementById("eritrace-search-results"), clear=document.getElementById("eritrace-global-search-clear");
    if(!input || !results || input._eritraceBound) return;
    input._eritraceBound=true;
    let timer=0, requestSeq=0;
    const close=()=>{results.hidden=true;results.innerHTML="";};
    const render=(coins)=>{
      if(!coins.length){results.innerHTML="<div class=\"eritrace-search-empty\">No matching assets. Nothing is inferred.</div>";results.hidden=false;return;}
      results.innerHTML=coins.slice(0,8).map(c=>`<button type="button" class="eritrace-search-result" data-id="${esc(c.id)}"><span><strong>${esc(c.name||"Unknown")}</strong><small>${esc(String(c.symbol||"").toUpperCase())}</small></span><span>›</span></button>`).join("");
      results.querySelectorAll("[data-id]").forEach(el=>el.addEventListener("click",()=>{ const id=el.dataset.id; input.value=""; clear.hidden=true; close(); location.hash="#/coin/"+encodeURIComponent(id); }));
      results.hidden=false;
    };
    input.addEventListener("input",()=>{
      const q=input.value.trim(); clear.hidden=!q; window.clearTimeout(timer); const seq=++requestSeq;
      if(q.length<2){close();return;}
      if(/^0x[a-fA-F0-9]{40}$/.test(q)){
        results.innerHTML=`<button type="button" class="eritrace-search-result" data-address="${esc(q)}"><span><strong>Investigate contract</strong><small>${esc(q.slice(0,10)+"…"+q.slice(-8))}</small></span><span>›</span></button>`;
        results.hidden=false; results.querySelector("[data-address]").onclick=()=>{input.value="";clear.hidden=true;close();location.hash="#/token/"+encodeURIComponent(q);}; return;
      }
      timer=window.setTimeout(async()=>{
        try{ const fixture=window.__ERITRACE_UI_FIXTURE__;
          const mapped = fixture?.searchByQuery && fixture.searchByQuery[q] ? fixture.searchByQuery[q] : fixture?.search;
          const response = mapped ? { coins: mapped } : await W.api?.search?.(q);
          if (fixture?.searchDelayMs) await new Promise((resolve) => setTimeout(resolve, Number(fixture.searchDelayMs) || 0)); if(seq!==requestSeq) return; render(Array.isArray(response?.coins)?response.coins:[]); }
        catch{ if(seq!==requestSeq) return; results.innerHTML="<div class=\"eritrace-search-empty\">Search unavailable. The source did not respond.</div>"; results.hidden=false; }
      },280);
    });
    clear.addEventListener("click",()=>{input.value="";clear.hidden=true;++requestSeq;close();input.focus();});
    document.addEventListener("click",e=>{if(!input.contains(e.target)&&!results.contains(e.target))close();});
  }
  function start(){bindTheme();bindSearch();}
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",start,{once:true}); else start();
})();