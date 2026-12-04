/* VERITAS public site shell: top bar, navigation, footer, sign-in state and logout. Needs api.js (global V) loaded first.
   SITE.mount({ active: "home" | "register" | "track" | "login" | ... }) */
const SITE = (() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const LINKS = [
    { k: "home", href: "index.html", label: "Home" },
    { k: "about", href: "index.html#about", label: "About" },
    { k: "services", href: "index.html#services", label: "Services" },
    { k: "contact", href: "index.html#contact", label: "Contact Us" },
    { k: "track", href: "track.html", label: "Track Registration", btn: true },
    { k: "register", href: "3-register.html", label: "Vehicle Registration", btn: true },
  ];
  function header(active) {
    const signed = !!V.store.get();
    const links = LINKS.map((l) => `<a href="${l.href}" data-k="${l.k}"${l.btn ? ' class="nbtn"' : ""}${l.k === active ? ' aria-current="page"' : ""}>${esc(l.label)}</a>`).join("");
    const acct = signed
      ? `<a href="app.html" class="acct">My Account</a><button type="button" class="out" id="site-out">Log out</button>`
      : `<a href="login.html" class="acct"${active === "login" ? ' aria-current="page"' : ""}>Log in</a>`;
    return (
      `<a class="skip" href="#main">Skip to main content</a>` +
      `<div class="util"><div class="wrap"><span>VERITAS Traffic Management Platform</span><span><a href="admin-login.html">Administrator Login</a></span></div></div>` +
      `<header class="hdr"><div class="wrap"><a class="brand" href="index.html"><img src="assets/img/logo-200.webp" width="54" height="40" alt=""><span><b>VERITAS</b><small>Vehicle Registration &amp; Verification</small></span></a>` +
      `<button class="burger" id="site-burger" aria-label="Open menu" aria-expanded="false" aria-controls="site-nav"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>` +
      `<nav class="nav" id="site-nav" aria-label="Main navigation">${links}${acct}</nav></div></header>`
    );
  }
  function footer() {
    return (
      `<footer class="ftr"><div class="wrap">` +
      `<div><h3>VERITAS</h3><p>A traffic-management project by Robotic Cubs. Cameras detect vehicles and read plates; staff review and verify.</p></div>` +
      `<div><h3>Quick links</h3><a href="index.html">Home</a><a href="index.html#services">Services</a><a href="3-register.html">Vehicle Registration</a><a href="track.html">Track Registration</a><a href="index.html#faq">FAQ</a></div>` +
      `<div><h3>Accounts</h3><a href="login.html">Log in</a><a href="signup.html">Create an account</a><a href="forgot.html">Forgot password</a><a href="admin-login.html">Administrator Login</a></div>` +
      `<div><h3>Legal</h3><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms and Conditions</a><a href="index.html#contact">Contact Us</a></div>` +
      `</div><div class="legal"><div class="wrap">&copy; ${new Date().getFullYear()} VERITAS, Robotic Cubs. All rights reserved.</div></div></footer>`
    );
  }
  function confirmOut() {
    const bg = document.createElement("div");
    bg.className = "modal-bg";
    bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="lo-t"><h2 id="lo-t">Log out?</h2><p class="mut">You will be signed out of this device and will need to log in again to see your account.</p><div class="row"><button class="pri" id="lo-y" style="width:auto">Log out</button><button id="lo-n" class="ghost" style="width:auto">Stay signed in</button></div></div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.querySelector("#lo-n").onclick = close;
    bg.addEventListener("click", (e) => e.target === bg && close());
    document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
    const y = bg.querySelector("#lo-y");
    y.onclick = () => { y.disabled = true; y.textContent = "Logging out…"; V.logout(); };
    y.focus();
  }
  /* The green box in the top menu is a car: on every menu click it drives from the old item to the new one, and on the next
     page it starts where the last page left it (remembered in sessionStorage) so the trip looks continuous. */
  function carNav(nav, bur) {
    if (typeof CarNav === "undefined" || !nav.animate) return;
    const car = CarNav.nav(nav);
    nav._car = car;
    const KEY = "veritas_car_from";
    const links = [...nav.querySelectorAll("a[data-k]")].filter((a) => !a.classList.contains("acct") && !a.classList.contains("nbtn"));
    const file = () => location.pathname.split("/").pop() || "index.html";
    const save = (k) => { try { sessionStorage.setItem(KEY, k || ""); } catch (e) {} };
    const pick = () => (location.hash && links.find((a) => a.getAttribute("href") === file() + location.hash)) || links.find((a) => a.getAttribute("aria-current") === "page") || null;
    const mobile = () => getComputedStyle(bur).display !== "none";
    let from = "";
    try { from = sessionStorage.getItem(KEY) || ""; } catch (e) {}
    const cur = pick(), start = links.find((a) => a.dataset.k === from);
    if (cur) {
      if (start && start !== cur && !mobile()) {
        car.place(start);
        setTimeout(() => car.to(cur), 220);
      } else car.place(cur);
      save(cur.dataset.k);
    } else save("");
    addEventListener("hashchange", () => { const t = pick(); if (t) { car.to(t); save(t.dataset.k); } });
    nav.addEventListener("click", (e) => {
      const a = e.target.closest("a[data-k]");
      if (!a || a.classList.contains("acct") || a.classList.contains("nbtn") || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      save(a.dataset.k);
      if (mobile()) return; // the dropdown closes at once, so just go
      const href = a.getAttribute("href"), parts = href.split("#"), samePage = parts[0] === file();
      if (samePage) {
        if (!parts[1]) { e.preventDefault(); scrollTo({ top: 0, behavior: "smooth" }); try { history.replaceState(null, "", file()); } catch (x) {} }
        car.to(a);
        return;
      }
      e.preventDefault();
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        const reactTarget = window.__VERITAS_REACT_ROUTE__?.(href);
        location.href = reactTarget || href;
      };
      car.to(a).then(go);
      setTimeout(go, 1200);
    });
  }
  function mount(opts) {
    opts = opts || {};
    if (opts.rise) document.body.classList.add("rise");
    document.body.insertAdjacentHTML("afterbegin", header(opts.active));
    document.body.insertAdjacentHTML("beforeend", footer());
    const nav = document.getElementById("site-nav"), bur = document.getElementById("site-burger");
    bur.addEventListener("click", () => { const o = nav.classList.toggle("open"); bur.setAttribute("aria-expanded", o); bur.setAttribute("aria-label", o ? "Close menu" : "Open menu"); if (o && nav._car) nav._car.refresh(true); });
    nav.addEventListener("click", (e) => { if (e.target.closest("a")) nav.classList.remove("open"); });
    carNav(nav, bur);
    const out = document.getElementById("site-out");
    if (out) out.addEventListener("click", confirmOut);
    V.guard();
    // A session whose token the server no longer accepts should not look signed in.
    if (V.store.get()) V.api("me", {}, { noRedirect: true }).catch((e) => { if (e.code === "auth") { V.store.clear(); location.reload(); } });
  }
  /* Small FAQ accordion shared by the home page */
  function accordion(box) {
    box.addEventListener("click", (e) => {
      const q = e.target.closest(".acc-q");
      if (!q) return;
      const open = q.getAttribute("aria-expanded") === "true";
      box.querySelectorAll(".acc-q").forEach((b) => { b.setAttribute("aria-expanded", "false"); b.nextElementSibling.classList.remove("open"); });
      if (!open) { q.setAttribute("aria-expanded", "true"); q.nextElementSibling.classList.add("open"); }
    });
  }
  const fmt = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
  return { mount, accordion, fmt, esc };
})();
// React mounts the same shared shell on routes whose page workflow has been migrated.
window.SITE = SITE;
