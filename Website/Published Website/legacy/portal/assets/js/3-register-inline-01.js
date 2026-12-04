
      SITE.mount({ active: "register", rise: true });
      if (window.__VERITAS_REACT_REGISTER__) {
        // React owns this route's form and workflow; retain SITE's shared portal shell.
      } else {
      const $ = (id) => document.getElementById(id);
      const show = (id) => ["gate", "out", "form", "done"].forEach((x) => ($(x).hidden = x !== id));
      const IDS = ["plate_number", "vehicle_type", "color", "make", "model", "year", "or_number", "cr_number", "registration_expiry"];
      (async () => {
        if (!V.store.get()) return show("out");
        try {
          await V.api("me", {}, { noRedirect: true });
          show("form");
        } catch (e) {
          V.store.clear();
          show("out");
        }
      })();
      $("f").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        V.say($("msg"), "");
        document.querySelectorAll("[aria-invalid]").forEach((x) => x.removeAttribute("aria-invalid"));
        const b = {};
        IDS.forEach((i) => (b[i] = $(i).value.trim()));
        b.plate_number = b.plate_number.toUpperCase();
        for (const [k, label] of [["plate_number", "plate number"], ["make", "make"], ["model", "model"], ["or_number", "OR number"], ["cr_number", "CR number"]])
          if (!b[k]) { $(k).setAttribute("aria-invalid", "true"); $(k).focus(); return V.say($("msg"), "Please fill in: " + label + "."); }
        await V.busy($("go"), "Submitting…", async () => {
          try {
            const r = await V.api("vehicles/add", b, { noRedirect: false });
            $("dp").textContent = r.vehicle.plate_number;
            $("dref").textContent = r.vehicle.link_id;
            show("done");
          } catch (e) {
            if (e.field && $(e.field)) { $(e.field).setAttribute("aria-invalid", "true"); $(e.field).focus(); }
            V.say($("msg"), e.message);
          }
        });
      });
      $("again").onclick = () => { IDS.forEach((i) => { if ($(i).tagName === "INPUT") $(i).value = ""; }); show("form"); $("plate_number").focus(); };
      }
    
