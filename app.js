(() => {
  const STORAGE_KEY = "homepage.apps.v1";
  const $ = (id) => document.getElementById(id);

  const grid = $("grid"), search = $("search"), tagFilter = $("tagFilter");
  const dialog = $("dialog"), form = $("form"), deleteBtn = $("deleteBtn");

  let apps = load();
  let activeTag = null;
  let editingIndex = -1;

  // ---------- storage ----------
  function load() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return normalize(JSON.parse(saved));
    } catch { /* storage unavailable or corrupt – fall back to apps.js */ }
    return normalize(window.APPS || []);
  }

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(apps)); }
    catch { toast("Couldn't save in this browser – use Export to keep changes."); }
  }

  function normalize(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter((a) => a && a.name && a.url)
      .map((a) => ({
        name: String(a.name).trim(),
        url: String(a.url).trim(),
        repo: a.repo ? String(a.repo).trim() : "",
        icon: a.icon ? String(a.icon).trim() : "",
        description: a.description ? String(a.description).trim() : "",
        tags: Array.isArray(a.tags)
          ? a.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
          : [],
      }));
  }

  // ---------- rendering ----------
  function safeUrl(u) {
    try {
      const url = new URL(u);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "#";
    } catch { return "#"; }
  }

  function hostOf(u) {
    try { const url = new URL(u); return url.host + url.pathname.replace(/\/$/, ""); }
    catch { return u; }
  }

  function colorFor(name) {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return `hsl(${h} 55% 45%)`;
  }

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    for (const c of children) if (c != null) node.append(c);
    return node;
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    const visible = apps
      .map((app, i) => ({ app, i }))
      .filter(({ app }) => !activeTag || app.tags.includes(activeTag))
      .filter(({ app }) =>
        !q || [app.name, app.description, app.url, app.repo, ...app.tags]
          .join(" ").toLowerCase().includes(q))
      .sort((a, b) => a.app.name.localeCompare(b.app.name));

    grid.replaceChildren(...visible.map(({ app, i }) => card(app, i)));
    $("count").textContent = apps.length;
    $("empty").hidden = apps.length > 0;
    $("noMatch").hidden = apps.length === 0 || visible.length > 0;
    renderTags();
  }

  function card(app, index) {
    const avatar = el("div", { className: "avatar", textContent: app.name[0].toUpperCase() });
    avatar.style.background = colorFor(app.name);
    applyIcon(avatar, app);

    const title = el("h3", {}, el("a", {
      href: safeUrl(app.url), target: "_blank", rel: "noopener noreferrer", textContent: app.name,
    }));

    const head = el("div", { className: "card-head" }, avatar,
      el("div", { style: "min-width:0" }, title, el("div", { className: "host", textContent: hostOf(app.url) })));

    const desc = app.description ? el("p", { className: "desc", textContent: app.description }) : el("p", { className: "desc" });

    const tags = app.tags.length
      ? el("div", { className: "tags" }, ...app.tags.map((t) => el("span", { className: "chip", textContent: t })))
      : null;

    const foot = el("div", { className: "card-foot" },
      app.repo ? el("a", {
        className: "link", href: safeUrl(app.repo), target: "_blank",
        rel: "noopener noreferrer", textContent: "Source ↗",
      }) : null,
      el("button", { className: "edit", type: "button", textContent: "Edit", onclick: () => openDialog(index) }),
    );

    return el("article", { className: "card" }, head, desc, tags, foot);
  }

  // ---------- site icons ----------
  // Uses app.icon if set; otherwise reads the app page's <link rel="icon">
  // tags (GitHub Pages allows cross-origin reads), then tries /favicon.ico.
  // Falls back to the coloured letter if nothing loads.
  const ICON_CACHE_KEY = "homepage.icons.v1";
  const ICON_TTL = 24 * 60 * 60 * 1000;
  const iconCache = (() => {
    try { return JSON.parse(localStorage.getItem(ICON_CACHE_KEY)) || {}; } catch { return {}; }
  })();
  const iconLookups = {};

  function cacheIcon(url, icon) {
    iconCache[url] = { icon, at: Date.now() };
    try { localStorage.setItem(ICON_CACHE_KEY, JSON.stringify(iconCache)); } catch { /* optional */ }
  }

  function findIcon(pageUrl) {
    const hit = iconCache[pageUrl];
    if (hit && Date.now() - hit.at < ICON_TTL) return Promise.resolve(hit.icon);
    return (iconLookups[pageUrl] ??= discoverIcon(pageUrl).then((icon) => {
      cacheIcon(pageUrl, icon);
      return icon;
    }));
  }

  async function discoverIcon(pageUrl) {
    try {
      const res = await fetch(pageUrl, { mode: "cors" });
      if (res.ok) {
        const doc = new DOMParser().parseFromString(await res.text(), "text/html");
        const links = [...doc.querySelectorAll("link[rel][href]")]
          .filter((l) => /\b(icon|apple-touch-icon)\b/i.test(l.getAttribute("rel")));
        const score = (l) => {
          const rel = l.getAttribute("rel").toLowerCase();
          const type = (l.getAttribute("type") || "").toLowerCase();
          const href = l.getAttribute("href");
          if (type.includes("svg") || /\.svg(\?|$)/i.test(href) || href.startsWith("data:image/svg")) return 10000;
          const size = parseInt((l.getAttribute("sizes") || "").split("x")[0], 10) || 0;
          return size || (rel.includes("apple-touch") ? 180 : 32);
        };
        links.sort((a, b) => score(b) - score(a));
        if (links[0]) return new URL(links[0].getAttribute("href"), res.url).href;
      }
    } catch { /* blocked by CORS or offline – try the default favicon */ }
    const fallback = new URL("favicon.ico", pageUrl).href;
    return (await imageLoads(fallback)) ? fallback : "";
  }

  function imageLoads(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0);
      img.onerror = () => resolve(false);
      img.src = src;
    });
  }

  function applyIcon(avatar, app) {
    const source = app.icon ? Promise.resolve(app.icon) : findIcon(safeUrl(app.url));
    source.then((icon) => {
      if (!icon || safeIcon(icon) === "#") return;
      // Not lazy: the image is detached until it loads, and lazy images never load off-DOM.
      const img = el("img", { src: safeIcon(icon), alt: "", decoding: "async" });
      img.onload = () => {
        avatar.textContent = "";
        avatar.style.background = "";
        avatar.classList.add("has-icon");
        avatar.append(img);
      };
    });
  }

  function safeIcon(u) {
    if (/^data:image\//i.test(u)) return u;
    try { return safeUrl(new URL(u, location.href).href); } catch { return "#"; }
  }

  function renderTags() {
    const all = [...new Set(apps.flatMap((a) => a.tags))].sort();
    if (activeTag && !all.includes(activeTag)) activeTag = null;
    tagFilter.hidden = all.length === 0;
    const chip = (label, value) => el("button", {
      className: "chip", type: "button", textContent: label,
      ariaPressed: String(activeTag === value),
      onclick: () => { activeTag = value; render(); },
    });
    tagFilter.replaceChildren(chip("All", null), ...all.map((t) => chip(t, t)));
  }

  // ---------- add / edit ----------
  function openDialog(index = -1) {
    editingIndex = index;
    const app = apps[index] || { name: "", url: "", repo: "", icon: "", description: "", tags: [] };
    $("dialogTitle").textContent = index >= 0 ? "Edit app" : "Add app";
    form.name.value = app.name;
    form.url.value = app.url;
    form.repo.value = app.repo;
    form.icon.value = app.icon;
    form.description.value = app.description;
    form.tags.value = app.tags.join(", ");
    deleteBtn.hidden = index < 0;
    dialog.showModal();
    form.name.focus();
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const [app] = normalize([{
      name: form.name.value,
      url: form.url.value,
      repo: form.repo.value,
      icon: form.icon.value,
      description: form.description.value,
      tags: form.tags.value.split(","),
    }]);
    if (!app) return;
    if (editingIndex >= 0) apps[editingIndex] = app; else apps.push(app);
    save(); render(); dialog.close();
    toast(editingIndex >= 0 ? "App updated" : "App added");
  });

  deleteBtn.addEventListener("click", () => {
    const app = apps[editingIndex];
    if (!app || !confirm(`Delete "${app.name}"?`)) return;
    apps.splice(editingIndex, 1);
    save(); render(); dialog.close();
    toast("App deleted");
  });

  $("cancelBtn").addEventListener("click", () => dialog.close());
  $("addBtn").addEventListener("click", () => openDialog());
  $("emptyAdd").addEventListener("click", () => openDialog());
  search.addEventListener("input", render);

  // ---------- export / import ----------
  $("exportBtn").addEventListener("click", () => {
    const body = "// Exported from My Apps homepage\nwindow.APPS = " + JSON.stringify(apps, null, 2) + ";\n";
    const a = el("a", {
      href: URL.createObjectURL(new Blob([body], { type: "text/javascript" })),
      download: "apps.js",
    });
    a.click();
    URL.revokeObjectURL(a.href);
    toast("Downloaded apps.js – replace the one in your project to make it permanent.");
  });

  $("importInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      // Accept plain JSON or an exported apps.js ("window.APPS = [...];")
      const json = text.slice(text.indexOf("["), text.lastIndexOf("]") + 1);
      const imported = normalize(JSON.parse(json));
      if (!imported.length) throw new Error("empty");
      apps = imported;
      save(); render();
      toast(`Imported ${imported.length} app${imported.length === 1 ? "" : "s"}`);
    } catch {
      toast("That file doesn't look like an exported app list.");
    }
  });

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    document.querySelector(".toast")?.remove();
    const t = el("div", { className: "toast", role: "status", textContent: msg });
    document.body.append(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 3500);
  }

  render();
})();
