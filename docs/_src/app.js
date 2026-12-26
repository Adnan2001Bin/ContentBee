/* TrendBerry blueprint — shared behaviour: decisions, notes, edit mode, export. */
(function(){
"use strict";
var KEY = "contentbee-blueprint-v1"; // the first name: choices already saved in a browser stay
var PAGE = document.body.dataset.page || "page";
var D = window.CB_DECISIONS || [];
var DMAP = {}; D.forEach(function(d){ DMAP[d.id] = d; });

/* ---------- store ---------- */
function blank(){ return {v:1, choices:{}, dnotes:{}, secNotes:{}, global:"", edits:{}, updated:null}; }
function load(){ try{ var s = JSON.parse(localStorage.getItem(KEY)); if(s && s.v===1){ var b=blank(); for(var k in b) if(!(k in s)) s[k]=b[k]; return s; } }catch(e){} return blank(); }
var S = load();
function save(){ S.updated = new Date().toISOString(); try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){ toast("Could not save (storage blocked)"); } refreshCounts(); }
window.addEventListener("storage", function(e){ if(e.key===KEY){ S = load(); renderAllDecisions(); refreshCounts(); } });

function esc(t){ return String(t==null?"":t).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];}); }
function hash(str){ var h=5381; for(var i=0;i<str.length;i++){ h=((h<<5)+h+str.charCodeAt(i))|0; } return (h>>>0).toString(36); }
function norm(t){ return t.replace(/\s+/g," ").trim(); }
var toastT;
function toast(msg){ var t=document.getElementById("cb-toast"); if(!t){ t=document.createElement("div"); t.id="cb-toast"; t.className="toast"; document.body.appendChild(t);} t.textContent=msg; t.classList.add("show"); clearTimeout(toastT); toastT=setTimeout(function(){t.classList.remove("show");},1900); }

/* ---------- theme ---------- */
var TKEY="contentbee-theme";
function applyTheme(t){ document.documentElement.setAttribute("data-theme", t); }
applyTheme(localStorage.getItem(TKEY) || (matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"));

/* ---------- decisions ---------- */
function status(id){
  var c = S.choices[id];
  if(!c || !c.v) return "pending";
  return c.v==="__other" ? "other" : "chosen";
}
function chosenLabel(d){
  var c=S.choices[d.id]; if(!c||!c.v) return null;
  if(c.v==="__other") return "Other: " + (c.custom||"(not written yet)");
  var o=d.opts.filter(function(o){return o.v===c.v;})[0]; return o?o.l:null;
}
function recLabel(d){ var o=d.opts.filter(function(o){return o.rec;})[0]; return o?o.l:"—"; }

function renderDecision(el){
  var d = DMAP[el.dataset.id]; if(!d){ el.innerHTML="<b>Unknown decision "+esc(el.dataset.id)+"</b>"; return; }
  var c = S.choices[d.id] || {}; var st = status(d.id);
  el.classList.toggle("done", st!=="pending");
  el.classList.toggle("is-custom", c.v==="__other");
  var name = "dc-"+d.id+"-"+Math.random().toString(36).slice(2,7);
  var h = '<div class="dh"><span class="q">'+esc(d.q)+'</span>'+
    '<span class="dstat '+(st==="pending"?"pend":st==="other"?"other":"ok")+'">'+(st==="pending"?"PENDING · uses recommended":st==="other"?"CUSTOM":"CHOSEN")+'</span>'+
    '<span class="id">'+esc(d.id)+'</span></div>';
  if(d.why) h += '<div class="why">'+esc(d.why)+'</div>';
  h += '<div class="opts">';
  d.opts.concat([{v:"__other", l:"Other — my own idea", d:"Write what you want instead."}]).forEach(function(o){
    var sel = c.v===o.v;
    h += '<label class="opt'+(sel?" sel":"")+'"><input type="radio" name="'+name+'" value="'+esc(o.v)+'"'+(sel?" checked":"")+'>'+
      '<div class="ol">'+esc(o.l)+(o.rec?' <span class="rec">Recommended</span>':'')+'</div>'+(o.d?'<div class="od">'+esc(o.d)+'</div>':'')+'</label>';
  });
  h += '</div><div class="custom-in"><input type="text" placeholder="Describe your own option…" value="'+esc(c.custom||"")+'"></div>';
  h += '<div class="dnote"><textarea placeholder="Note for Claude about this choice (optional)…">'+esc(S.dnotes[d.id]||"")+'</textarea>'+
       (st!=="pending"?'<button class="btn sm" data-clear>Clear</button>':'')+'</div>';
  el.innerHTML = h;
  el.querySelectorAll("input[type=radio]").forEach(function(r){
    r.addEventListener("change", function(){ S.choices[d.id] = {v:r.value, custom:(S.choices[d.id]||{}).custom||""}; save(); renderAllDecisions(); });
  });
  el.querySelector(".custom-in input").addEventListener("input", function(e){ S.choices[d.id]=S.choices[d.id]||{v:"__other"}; S.choices[d.id].custom=e.target.value; save(); });
  el.querySelector(".dnote textarea").addEventListener("input", function(e){ if(e.target.value.trim()) S.dnotes[d.id]=e.target.value; else delete S.dnotes[d.id]; save(); });
  var cl = el.querySelector("[data-clear]"); if(cl) cl.addEventListener("click", function(){ delete S.choices[d.id]; save(); renderAllDecisions(); });
}
function renderAllDecisions(){
  document.querySelectorAll(".decision[data-id]").forEach(function(el){
    // keep focus in a textarea that is being typed in
    if(el.contains(document.activeElement) && document.activeElement.tagName!=="INPUT") return;
    if(el.contains(document.activeElement) && document.activeElement.type==="text") return;
    renderDecision(el);
  });
  if(window.CB_onChange) window.CB_onChange();
}

/* ---------- section notes ---------- */
function setupSectionNotes(){
  document.querySelectorAll("section.sec[id]").forEach(function(sec){
    var head = sec.querySelector(".sec-head"); if(!head) return;
    var key = PAGE+"#"+sec.id;
    var tools = document.createElement("span"); tools.className="sec-tools";
    var b = document.createElement("button"); b.className="btn sm note-btn"; b.type="button";
    tools.appendChild(b); head.appendChild(tools);
    var box = document.createElement("div"); box.className="sec-note";
    box.innerHTML = '<textarea placeholder="Your note on this section — what to change, add or remove. Claude will follow it."></textarea>';
    head.insertAdjacentElement("afterend", box);
    var ta = box.querySelector("textarea"); ta.value = S.secNotes[key]||"";
    function upd(){ var has=!!(S.secNotes[key]||"").trim(); b.textContent = has?"✎ Note ●":"✎ Add note"; b.classList.toggle("has",has); if(has) box.classList.add("show"); }
    b.addEventListener("click", function(){ box.classList.toggle("show"); if(box.classList.contains("show")) ta.focus(); });
    ta.addEventListener("input", function(){ if(ta.value.trim()) S.secNotes[key]=ta.value; else delete S.secNotes[key]; save(); upd(); });
    upd();
  });
}

/* ---------- edit mode ---------- */
var EDIT_SEL = "main h1, main h2, main h3, main h4, main p, main li, main td, main th, main .flow .st b, main .flow .st span, main .lead, main .wf-meta .purpose";
function setupEdits(){
  var seen = {};
  document.querySelectorAll(EDIT_SEL).forEach(function(el){
    if(el.closest(".decision, .sec-note, .drawer, svg, .wf, [data-noedit]")) return;
    if(el.parentElement && el.parentElement.closest("[data-ed]")) return;
    var sec = el.closest("section[id]"); var sid = sec?sec.id:"top";
    var orig = norm(el.textContent); if(!orig) return;
    var base = PAGE+"|"+sid+"|"+hash(orig); var n = (seen[base]||0); seen[base]=n+1;
    var key = base+(n?"~"+n:"");
    el.setAttribute("data-ed", key);
    el.dataset.orig = el.innerHTML;
    var e = S.edits[key];
    if(e && e.html!=null){ el.innerHTML = e.html; el.classList.add("edited"); }
    el.addEventListener("input", function(){
      var now = norm(el.textContent);
      if(now === orig){ delete S.edits[key]; el.classList.remove("edited"); }
      else { S.edits[key] = {page:PAGE, section:sid, orig:orig, now:now, html:el.innerHTML}; el.classList.add("edited"); }
      save();
    });
  });
}
function setEditing(on){
  document.body.classList.toggle("editing", on);
  document.querySelectorAll("[data-ed]").forEach(function(el){ if(on) el.setAttribute("contenteditable","true"); else el.removeAttribute("contenteditable"); });
  var b=document.getElementById("cb-edit"); if(b){ b.classList.toggle("on",on); b.textContent = on?"✓ Done editing":"✎ Edit text"; }
}
function revertPageEdits(){
  if(!confirm("Revert all text edits on this page?")) return;
  Object.keys(S.edits).forEach(function(k){ if(S.edits[k].page===PAGE) delete S.edits[k]; });
  save();
  document.querySelectorAll("[data-ed]").forEach(function(el){ el.innerHTML = el.dataset.orig; el.classList.remove("edited"); });
  toast("Edits on this page reverted");
}

/* ---------- export ---------- */
function groups(){ var g=[], m={}; D.forEach(function(d){ if(!m[d.group]){ m[d.group]=[]; g.push(d.group);} m[d.group].push(d); }); return {order:g, map:m}; }
function buildMarkdown(){
  var L=[], now=new Date();
  L.push("# TrendBerry — blueprint decisions & notes");
  L.push("");
  L.push("Exported: "+now.toISOString().slice(0,16).replace("T"," "));
  L.push("");
  L.push("> **For Claude:** follow this file. A *chosen* option overrides the recommended one. *Pending* items use the recommended option. Custom (\"Other\") answers are the user's own idea: follow them. Notes are instructions from the user. Text edits show wording the user changed in the blueprint pages: keep the new wording.");
  L.push("");
  var cnt = D.filter(function(d){return status(d.id)!=="pending";}).length;
  L.push("Progress: "+cnt+" / "+D.length+" decisions made.");
  L.push("");
  L.push("## General notes");
  L.push("");
  L.push(S.global.trim()? S.global.trim() : "_(none)_");
  L.push("");
  L.push("## Decisions");
  var G=groups();
  G.order.forEach(function(gn){
    L.push(""); L.push("### "+gn); L.push("");
    L.push("| ID | Question | Decision | Status | Note |");
    L.push("|---|---|---|---|---|");
    G.map[gn].forEach(function(d){
      var st=status(d.id); var lab = chosenLabel(d) || ("(recommended) "+recLabel(d));
      var cell=function(t){return String(t||"").replace(/\|/g,"\\|").replace(/\n+/g," ");};
      L.push("| `"+d.id+"` | "+cell(d.q)+" | "+cell(lab)+" | "+(st==="pending"?"pending":st==="other"?"custom":"chosen")+" | "+cell(S.dnotes[d.id]||"")+" |");
    });
  });
  L.push(""); L.push("## Section notes"); L.push("");
  var sk=Object.keys(S.secNotes);
  if(!sk.length) L.push("_(none)_");
  sk.sort().forEach(function(k){ L.push("- **"+k+"** — "+S.secNotes[k].trim().replace(/\n+/g," / ")); });
  L.push(""); L.push("## Text edits made in the pages"); L.push("");
  var ek=Object.keys(S.edits);
  if(!ek.length) L.push("_(none)_");
  ek.sort().forEach(function(k){ var e=S.edits[k]; L.push("- **"+e.page+" › "+e.section+"**"); L.push("  - was: "+e.orig); L.push("  - now: "+e.now); });
  L.push("");
  return L.join("\n");
}
function download(name, text, type){
  var a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([text],{type:type||"text/plain"})); a.download=name;
  document.body.appendChild(a); a.click(); setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportMd(){ download("blueprint-decisions.md", buildMarkdown(), "text/markdown"); toast("Saved blueprint-decisions.md — put it in docs/decisions/"); }
function copyMd(){ var t=buildMarkdown(); (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(function(){toast("Copied — paste it to Claude");},function(){ var ta=document.createElement("textarea"); ta.value=t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("Copied — paste it to Claude"); }); }
function exportJson(){ download("trendberry-blueprint-backup.json", JSON.stringify(S,null,2), "application/json"); toast("Backup saved"); }
function importJson(){
  var i=document.createElement("input"); i.type="file"; i.accept=".json,application/json";
  i.onchange=function(){ var f=i.files[0]; if(!f) return; var r=new FileReader(); r.onload=function(){ try{ var s=JSON.parse(r.result); if(s.v!==1) throw 0; S=s; save(); toast("Imported — reloading"); setTimeout(function(){location.reload();},600);}catch(e){ alert("Not a TrendBerry backup file."); } }; r.readAsText(f); };
  i.click();
}

/* ---------- notes drawer ---------- */
function buildDrawer(){
  var sc=document.createElement("div"); sc.className="scrim";
  var dr=document.createElement("aside"); dr.className="drawer";
  dr.innerHTML='<header><h3>📝 Notes for Claude</h3><button class="btn sm" data-x style="margin-left:auto">Close</button></header>'+
   '<div class="body"><h4>General notes</h4><textarea id="cb-global" placeholder="Anything you want Claude to follow across the whole project: ideas, changes, things to avoid…"></textarea>'+
   '<div class="hint">Saved automatically in this browser. Use <b>Export for Claude</b> to hand everything over.</div>'+
   '<div class="row" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px"><button class="btn primary sm" data-md>⬇ Export for Claude (.md)</button><button class="btn sm" data-copy>Copy</button></div>'+
   '<h4>All notes</h4><div class="note-list"></div></div>';
  document.body.appendChild(sc); document.body.appendChild(dr);
  var g=dr.querySelector("#cb-global"); g.value=S.global||"";
  g.addEventListener("input",function(){ S.global=g.value; save(); });
  function close(){ dr.classList.remove("open"); sc.classList.remove("open"); }
  sc.onclick=close; dr.querySelector("[data-x]").onclick=close;
  dr.querySelector("[data-md]").onclick=exportMd; dr.querySelector("[data-copy]").onclick=copyMd;
  window.CB_openNotes=function(){ fillNoteList(); dr.classList.add("open"); sc.classList.add("open"); };
  document.addEventListener("keydown",function(e){ if(e.key==="Escape") close(); });
}
function fillNoteList(){
  var box=document.querySelector(".drawer .note-list"); if(!box) return;
  var h="";
  Object.keys(S.secNotes).sort().forEach(function(k){ var p=k.split("#"); h+='<div class="ni"><div class="w">SECTION · '+esc(k)+'<a href="'+esc(p[0])+'.html#'+esc(p[1])+'">open</a></div>'+esc(S.secNotes[k])+'</div>'; });
  Object.keys(S.dnotes).sort().forEach(function(k){ h+='<div class="ni"><div class="w">DECISION · '+esc(k)+'<a href="decisions.html#d-'+esc(k)+'">open</a></div>'+esc(S.dnotes[k])+'</div>'; });
  box.innerHTML = h || '<div class="hint">No section or decision notes yet. Use “✎ Add note” on any section, or the note field under any decision.</div>';
}
function refreshCounts(){
  var n = Object.keys(S.secNotes).length + Object.keys(S.dnotes).length + (S.global.trim()?1:0);
  var c=document.getElementById("cb-note-count"); if(c){ c.textContent=n; c.style.display=n?"":"none"; }
  var made = D.filter(function(d){return status(d.id)!=="pending";}).length;
  var dc=document.getElementById("cb-dec-count"); if(dc) dc.textContent = made+"/"+D.length;
}

/* ---------- top bar ---------- */
function buildTopbar(){
  var pages=[["index","Overview"],["architecture","Architecture"],["wireframes","Wireframes"],["decisions","Decisions"]];
  var bar=document.createElement("header"); bar.className="topbar";
  bar.innerHTML='<a class="brand" href="index.html"><span class="mark"></span>TrendBerry</a><nav class="nav">'+
    pages.map(function(p){ return '<a href="'+p[0]+'.html" class="'+(PAGE===p[0]?"on":"")+'">'+p[1]+(p[0]==="decisions"?' <span class="mono" id="cb-dec-count" style="font-size:11px;opacity:.7"></span>':'')+'</a>'; }).join("")+
    '</nav><div class="tools"><button class="btn" id="cb-edit" title="Change any text on this page">✎ Edit text</button>'+
    '<button class="btn" id="cb-notes">📝 Notes <span class="badge-count" id="cb-note-count"></span></button>'+
    '<button class="btn primary" id="cb-export" title="Download all decisions, notes and edits for Claude">⬇ Export</button>'+
    '<button class="btn" id="cb-theme" title="Light / dark">◐</button></div>';
  document.body.insertBefore(bar, document.body.firstChild);
  document.getElementById("cb-theme").onclick=function(){ var t=document.documentElement.getAttribute("data-theme")==="dark"?"light":"dark"; applyTheme(t); localStorage.setItem(TKEY,t); };
  document.getElementById("cb-notes").onclick=function(){ window.CB_openNotes(); };
  document.getElementById("cb-export").onclick=exportMd;
  document.getElementById("cb-edit").onclick=function(){ setEditing(!document.body.classList.contains("editing")); };
  var eb=document.createElement("div"); eb.className="edit-banner";
  eb.innerHTML='<span>Edit mode — click any text to change it. Changes save automatically.</span><button class="btn sm" data-rv>Revert page</button><button class="btn sm" data-dn>Done</button>';
  document.body.appendChild(eb);
  eb.querySelector("[data-rv]").onclick=revertPageEdits; eb.querySelector("[data-dn]").onclick=function(){ setEditing(false); };
  var ft=document.createElement("footer"); ft.className="foot";
  ft.innerHTML='TrendBerry blueprint · choices, notes and edits are saved in this browser · <a href="decisions.html#export">Export for Claude</a>';
  document.body.appendChild(ft);
}

/* ---------- TOC highlight ---------- */
function setupToc(){
  var links=[].slice.call(document.querySelectorAll(".toc a[href^='#']")); if(!links.length) return;
  var map={}; links.forEach(function(a){ map[a.getAttribute("href").slice(1)]=a; });
  var io=new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ links.forEach(function(a){a.classList.remove("on");}); var a=map[e.target.id]; if(a) a.classList.add("on"); } }); },{rootMargin:"-30% 0px -65% 0px"});
  Object.keys(map).forEach(function(id){ var s=document.getElementById(id); if(s) io.observe(s); });
}

/* ---------- public API for pages ---------- */
window.CB = {S:function(){return S;}, save:save, status:status, chosenLabel:chosenLabel, recLabel:recLabel, groups:groups, buildMarkdown:buildMarkdown,
  exportMd:exportMd, copyMd:copyMd, exportJson:exportJson, importJson:importJson, renderAllDecisions:renderAllDecisions, esc:esc,
  reset:function(){ if(confirm("Erase ALL choices, notes and edits on every page? (Export a backup first.)")){ S=blank(); save(); location.reload(); } }};

document.addEventListener("DOMContentLoaded", function(){
  buildTopbar(); buildDrawer();
  if(window.CB_beforeInit) window.CB_beforeInit();
  renderAllDecisions(); setupSectionNotes(); setupEdits(); setupToc(); refreshCounts();
  if(location.hash){ var t=document.getElementById(location.hash.slice(1)); if(t) setTimeout(function(){ t.scrollIntoView(); },50); }
});
})();
