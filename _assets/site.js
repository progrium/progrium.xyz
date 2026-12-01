// Small enhancements. The site works without any of this.
(function () {
  var root = document.documentElement;

  function stored() {
    try { return localStorage.getItem("theme"); } catch (e) { return null; }
  }
  function current() {
    var t = root.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function label() {
    var k = document.getElementById("modekey");
    if (k) k.querySelector(".mk-l").textContent = current() === "dark" ? "light" : "dark";
  }

  document.addEventListener("DOMContentLoaded", function () {
    // dark mode: follows the system until you press the key, then remembers
    var key = document.getElementById("modekey");
    if (key) {
      label();
      key.addEventListener("click", function () {
        var next = current() === "dark" ? "light" : "dark";
        root.setAttribute("data-theme", next);
        try { localStorage.setItem("theme", next); } catch (e) {}
        label();
      });
      if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () {
        if (!stored()) label();
      });
    }

    // 9/ux: boot into a full-viewport iframe. no way out but reload.
    var boot = document.getElementById("bootkey");
    if (boot) boot.addEventListener("click", function () {
      var f = document.createElement("iframe");
      f.src = "https://progrium.github.io/9ux/progrium.html";
      f.title = "9/ux";
      f.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;border:0;margin:0;padding:0;z-index:2147483647;background:#000";
      document.body.appendChild(f);
      document.body.style.overflow = "hidden";
      f.focus();
    });

    // language label on highlighted code
    document.querySelectorAll("pre > code[class^='language-']").forEach(function (c) {
      c.parentElement.setAttribute("data-lang", c.className.replace(/^language-/, "").split(" ")[0]);
    });

    // heading anchors: GitHub-style ids so #section links work in docs
    var used = {};
    document.querySelectorAll(".body h2, .body h3, .body h4").forEach(function (h) {
      if (h.id) { used[h.id] = 1; return; }
      var base = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
      var id = base, n = 1;
      while (used[id]) id = base + "-" + n++;
      used[id] = 1;
      h.id = id;
    });
    if (location.hash) {
      var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) target.scrollIntoView();
    }

    // mermaid: diagrams render client-side; without JS the source stays readable
    var diagrams = [];
    document.querySelectorAll("pre > code.language-mermaid").forEach(function (c) {
      var d = document.createElement("div");
      d.className = "mermaid-diagram";
      d.setAttribute("data-src", c.textContent);
      d.hidden = true;
      c.parentElement.after(d);
      diagrams.push(d);
      // wide diagrams fit the column; click for full size
      d.addEventListener("click", function () { d.classList.toggle("zoom"); });
    });
    if (diagrams.length) {
      import("https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs").then(function (m) {
        var mermaid = m.default, seq = 0;
        function draw() {
          mermaid.initialize({ startOnLoad: false, theme: current() === "dark" ? "dark" : "neutral", fontFamily: "inherit", flowchart: { useMaxWidth: false }, sequence: { useMaxWidth: false }, state: { useMaxWidth: false } });
          diagrams.forEach(function (d) {
            mermaid.render("mmd" + seq++, d.getAttribute("data-src")).then(function (r) {
              d.innerHTML = r.svg;
              d.hidden = false;
              d.previousElementSibling.hidden = true;
            }).catch(function () {});
          });
        }
        draw();
        new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
        if (window.matchMedia) matchMedia("(prefers-color-scheme: dark)").addEventListener("change", function () { if (!stored()) draw(); });
      }).catch(function () {});
    }

    // youtube: nothing loads from youtube until you press play
    document.querySelectorAll("a.vid[data-yt]").forEach(function (a) {
      a.addEventListener("click", function (ev) {
        ev.preventDefault();
        var f = document.createElement("iframe");
        f.className = "vid";
        f.src = "https://www.youtube-nocookie.com/embed/" + a.getAttribute("data-yt") + "?autoplay=1";
        f.title = a.getAttribute("data-title") || "YouTube video";
        f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
        f.allowFullscreen = true;
        a.replaceWith(f);
      });
    });
  });
})();
