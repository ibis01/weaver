// EriTrace UX-01 shell adapter.
// Presentation-only: preserves existing routes, storage keys, API paths and engines.
(function(){
  "use strict";
  window.W=window.W||{};

  const labels={
    dashboard:["⌂","Research workspace"],
    gems:["⌕","Discover"],
    token:["◎","Research detail"],
    shield:["◇","Security"],
    watchlist:["◌","Monitor"],
    investigate:["⊙","Investigate"]
  };

  const esc=(v)=>W.fmt&&typeof W.fmt.escapeHTML==="function"
    ? W.fmt.escapeHTML(String(v==null?"":v))
    : String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

  function currentPage(){return (location.hash||"#/dashboard").slice(2).split("/")[0]||"dashboard";}

  function decorateNav(){
    document.querySelectorAll("#nav a").forEach(a=>{
      const id=a.dataset.id;
      const meta=labels[id];
      if(!meta)return;
      const icon=a.querySelector(".nav-ico");
      if(icon)icon.textContent=meta[0];
      const text=[...a.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());
      if(text)text.textContent=" "+meta[1]+" ";
    });
  }

  function mountDashboard(){
    const view=document.getElementById("view");
    if(!view||!W.researchWorkspace?.mount)return;
    if(currentPage()!=="dashboard")return;
    view.dataset.route="dashboard";
    W.researchWorkspace.mount(view);
    const title=document.getElementById("page-title");
    if(title)title.textContent="Research workspace";
  }

  function bindTheme(){
    const btn=document.getElementById("btn-theme");
    if(!btn||btn._eritraceBound)return;
    btn._eritraceBound=true;
    const sync=()=>{btn.textContent=document.documentElement.getAttribute("data-theme")==="light"?"☀":"◐";};
    btn.addEventListener("click",()=>{
      const next=(W.theme?.toggle?.()||"dark");
      const raw=W.store?.get?.("settings",{})||{};
      W.store?.set?.("settings",{...raw,theme:next});
      sync();
    });
    sync();
  }

  function bindSearch(){
    const input=document.getElementById("eritrace-global-search");
    const results=document.getElementById("eritrace-search-results");
    const clear=document.getElementById("eritrace-global-search-clear");
    if(!input||!results||input._eritraceBound)return;
    input._eritraceBound=true;
    let timer=0;

    const close=()=>{results.hidden=true;results.innerHTML="";};
    const render=(coins)=>{
      if(!coins.length){results.innerHTML='<div class="eritrace-search-empty">No matching assets. Nothing is inferred.</div>';results.hidden=false;return;}
      results.innerHTML=coins.slice(0,8).map(c=>\`<button type="button" class="eritrace-search-result" data-id="\${esc(c.id)}"><span><strong>\${esc(c.name||"Unknown")}</strong><small>\${esc(String(c.symbol||"").toUpperCase())}</small></span><span>›</span></button>\`).join("");
      results.querySelectorAll("[data-id]").forEach(el=>el.addEventListener("click",()=>{
        const id=el.dataset.id; input.value=""; clear.hidden=true; close(); location.hash="#/coin/"+encodeURIComponent(id);
      }));
      results.hidden=false;
    };

    input.addEventListener("input",()=>{
      const q=input.value.trim(); clear.hidden=!q; window.clearTimeout(timer);
      if(q.length<2){close();return;}
      if(/^0x[a-fA-F0-9]{40}$/.test(q)){
        results.innerHTML=\`<button type="button" class="eritrace-search-result" data-address="\${esc(q)}"><span><strong>Investigate contract</strong><small>\${esc(q.slice(0,10)+"…"+q.slice(-8))}</small></span><span>›</span></button>\`;
        results.hidden=false;
        results.querySelector("[data-address]").onclick=()=>{input.value="";clear.hidden=true;close();location.hash="#/token/"+encodeURIComponent(q);};
        return;
      }
      timer=window.setTimeout(async()=>{
        try{
          const data=window.__ERITRACE_UI_FIXTURE__?.search;
          const response=data ? {coins:data} : await W.api?.search?.(q);
          render(Array.isArray(response?.coins)?response.coins:[]);
        }catch{
          results.innerHTML='<div class="eritrace-search-empty">Search unavailable. The source did not respond.</div>';
          results.hidden=false;
        }
      },280);
    });
    clear.addEventListener("click",()=>{input.value="";clear.hidden=true;close();input.focus();});
    document.addEventListener("click",e=>{if(!input.contains(e.target)&&!results.contains(e.target))close();});
  }

  function relabelStatus(){
    const title=document.getElementById("page-title");
    if(title&&currentPage()!=="dashboard"){
      const active=document.querySelector("#nav a.active span:not(.nav-ico)");
      if(active)title.textContent=active.textContent.trim();
    }
    decorateNav();
  }

  function start(){
    decorateNav();bindTheme();bindSearch();relabelStatus();mountDashboard();
    window.addEventListener("hashchange",()=>{
      window.setTimeout(()=>{decorateNav();relabelStatus();if(currentPage()==="dashboard")mountDashboard();},0);
    });
  }

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();
})();