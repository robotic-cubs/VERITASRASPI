
      SITE.mount({ active: "home" });
      (async () => {
        const box = document.getElementById("faqbox");
        const draw = (faq) => {
          box.innerHTML = faq
            .map((f) => `<div class="acc-item"><button class="acc-q" aria-expanded="false">${SITE.esc(f.q)}</button><div class="acc-a"><p>${SITE.fmt(f.a)}</p></div></div>`)
            .join("");
        };
        let shown = false;
        try { // show the last-seen questions instantly, then refresh them quietly
          const c = JSON.parse(localStorage.getItem("veritas.faq") || "null");
          if (c && c.faq && c.faq.length) { draw(c.faq); shown = true; SITE.accordion(box); }
        } catch (e) {}
        try {
          const r = await V.api("faq", {}, { noRedirect: true });
          try { localStorage.setItem("veritas.faq", JSON.stringify({ t: Date.now(), faq: r.faq })); } catch (e) {}
          if (!shown) { draw(r.faq); SITE.accordion(box); }
        } catch (e) {
          if (!shown) box.innerHTML = `<p class="empty">The questions could not be loaded right now. Please try again later, or ask the Help assistant.</p>`;
        }
      })();
    