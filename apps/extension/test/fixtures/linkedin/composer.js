/* LOCAL FIXTURE code (LI1): a post window like LinkedIn's web one, for the driver tests. Never the real site.
   cfg (from the test): actor (who it posts as), audience, shadow (draws the window inside an open shadow root), autoOpen
   (?share=true / ?shareActive=true opens it), picker ("hook": a detached input's click(), "page": an input in the
   window), after ("link", "words", "silent", "refused"), draft ("", "text", "photo"), swallow (its suggestions change
   the text even after a space). */
/* global document, fetch, File, getSelection, location, setTimeout, URLSearchParams, window */
(() => {
  const cfg = window.cfg;
  const outlet = () => {
    if (!cfg.shadow) return document.body;
    let host = document.getElementById("interop-outlet");
    if (!host) {
      host = document.createElement("div");
      host.id = "interop-outlet";
      document.body.append(host);
      host.attachShadow({ mode: "open" });
    }
    return host.shadowRoot;
  };
  const toast = (html) => {
    const t = document.createElement("div");
    t.setAttribute("role", "alert");
    t.innerHTML = html;
    document.body.append(t);
  };
  window.openComposer = () => {
    if (outlet().querySelector('[role="dialog"]')) return;
    const d = document.createElement("div");
    d.setAttribute("role", "dialog");
    d.setAttribute("aria-label", "Create post modal");
    d.style.cssText = "position:fixed;top:30px;left:200px;width:640px;background:#fff;border:1px solid #888;padding:12px;z-index:9";
    outlet().append(d);
    let files = [];
    let html = cfg.draft === "text" ? "<p>An old draft nobody finished</p>" : "<p><br></p>";
    if (cfg.draft === "photo") files = ["draft"];
    write();

    function write() {
      const limited = cfg.audience !== "Anyone";
      d.innerHTML = `
        <button type="button" aria-label="Dismiss">x</button>
        <h2>Create a post</h2>
        <button type="button" class="who"><img alt="${cfg.actorPicture ?? "Photo of " + cfg.actor}" width="48" height="48"><span><strong>${cfg.actor}</strong> <span>Post to ${cfg.audience}</span></span></button>
        <div style="min-height:80px;border:1px solid #ccc"><div contenteditable="true" role="textbox" aria-multiline="true" aria-label="Text editor for creating content" data-placeholder="What do you want to talk about?" style="min-height:60px">${html}</div></div>
        <div role="listbox" class="tags" style="display:none"><div role="option">#marketingdigital</div></div>
        <div class="media"></div>
        <button type="button" aria-label="Open emoji keyboard">:)</button>
        <button type="button" class="add" aria-label="Add media">+</button>
        <button type="button" aria-label="${limited ? "Connections only" : "Anyone"} can comment. Change who can comment">comments</button>
        <button type="button" aria-label="Schedule post">s</button>
        <button type="button" class="post" disabled>Post</button>`;
      const box = d.querySelector('[role="textbox"]');
      const post = d.querySelector(".post");
      const tags = d.querySelector(".tags");
      const text = () => [...box.childNodes].map((n) => n.textContent).join("\n");
      const media = d.querySelector(".media");
      for (const f of files) {
        const i = document.createElement(f.type?.startsWith("video") ? "video" : "img");
        i.width = 220;
        i.height = 120;
        i.style.cssText = "width:220px;height:120px;background:#ddd";
        i.setAttribute("alt", "");
        media.append(i);
      }
      const ready = () => (post.disabled = !text().trim() && !files.length);
      ready();
      // like the real editor: while the word at the end is a hashtag, suggestions are open and Enter takes the first
      const word = () => {
        const s = d.getRootNode().getSelection?.() ?? getSelection();
        const n = s?.anchorNode;
        return n && box.contains(n) ? /[#][\w]+$/.exec((n.textContent ?? "").slice(0, s.anchorOffset)) : null;
      };
      box.addEventListener("input", () => {
        ready();
        tags.style.display = word() ? "block" : "none";
      });
      box.addEventListener("keydown", (e) => {
        if (e.key === "Escape") document.body.dataset.discard = "1";
        if (e.key !== "Enter" || (tags.style.display === "none" && !cfg.swallow)) return;
        e.preventDefault();
        const p = [...box.querySelectorAll("p, div")].at(-1) ?? box;
        p.textContent = p.textContent.replace(/#?\w*\s*$/, "#marketingdigital ");
        tags.style.display = "none";
      });
      document.execCommand("defaultParagraphSeparator", false, "p");
      d.querySelector(".add").addEventListener("click", () => {
        html = box.innerHTML;
        pick();
      });
      post.addEventListener("click", async () => {
        if (cfg.after === "refused") return toast("<p>Something went wrong. Please try again.</p>");
        const body = { text: text(), actor: cfg.actor, audience: cfg.audience, media: files.map((f) => ({ name: f.name, type: f.type, size: f.size, isFile: f instanceof File })), open: tags.style.display !== "none", path: location.pathname };
        post.disabled = true;
        const { urn } = await (await fetch("/__post", { method: "POST", body: JSON.stringify(body) })).json();
        d.remove();
        if (cfg.after === "link") setTimeout(() => toast(`<p>Post successful. <a href="https://www.linkedin.com/feed/update/${urn}/?utm_source=toast">View post</a></p>`), 200);
        else if (cfg.after === "words") toast("<p>Post successful.</p>");
      });
    }

    function pick() {
      const take = (input) => {
        if (![...input.files].length) return;
        files = [...input.files];
        d.innerHTML = `<h2>Editor</h2><p>${files.length} selected</p><button type="button" aria-label="Back">b</button><button type="button" class="next">Next</button>`;
        if (cfg.badFile) d.innerHTML += '<p role="alert">File type not supported</p>';
        d.querySelector(".next").addEventListener("click", write);
      };
      d.innerHTML = '<h2>Editor</h2><p>Select files to begin</p><button type="button" class="up">Upload from computer</button>';
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = "image/gif,image/jpeg,image/png,image/webp,video/mp4,video/webm";
      input.addEventListener("change", () => take(input));
      if (cfg.picker === "hook") input.click();
      else {
        input.style.display = "none";
        d.append(input);
      }
      d.querySelector(".up").addEventListener("click", () => input.click());
    }
  };
  const q = new URLSearchParams(location.search);
  if (cfg.autoOpen && (q.has("share") || q.has("shareActive"))) setTimeout(window.openComposer, 300);
})();
