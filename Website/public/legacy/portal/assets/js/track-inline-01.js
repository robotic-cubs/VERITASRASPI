
      SITE.mount({ active: "track", rise: true });
      const $ = (id) => document.getElementById(id);
      const { esc } = V;
      let ALL = [];
      const NOTE = { Pending: "Awaiting administrator verification.", Verified: "Verified. This vehicle is linked to your account.", Rejected: "Rejected." };
      function draw() {
        const q = $("q").value.trim().toLowerCase(), st = $("st").value;
        const rows = ALL.filter((v) => (!st || v.verification_status === st) && (!q || [v.plate_number, v.link_id, v.make, v.model].join(" ").toLowerCase().includes(q)));
        if (!ALL.length) return ($("list").innerHTML = `<p class="empty">You have not registered a vehicle yet. <a href="3-register.html">Register your vehicle</a>.</p>`);
        if (!rows.length) return ($("list").innerHTML = `<p class="empty">No registrations match your search.</p>`);
        $("list").innerHTML = `<table><thead><tr><th>Reference</th><th>Plate</th><th>Vehicle</th><th>Submitted</th><th>Status</th><th>Decision</th></tr></thead><tbody>${rows
          .map((v) => `<tr><td>${esc(v.link_id)}</td><td>${V.plate(v.plate_number)}</td><td>${esc([v.year, v.make, v.model].filter(Boolean).join(" "))}<br><small class="mut">${esc(v.vehicle_type)}${v.color ? " · " + esc(v.color) : ""}</small></td><td>${V.date(v.added)}</td><td>${V.badge(v.verification_status)}</td><td>${v.decided_at ? V.date(v.decided_at) + "<br>" : ""}<small class="mut">${esc(v.verification_status === "Rejected" && v.remarks ? v.remarks : NOTE[v.verification_status] || "")}</small></td></tr>`)
          .join("")}</tbody></table>`;
      }
      async function load() {
        $("list").innerHTML = `<p class="empty" role="status"><span class="spin"></span>Loading…</p>`;
        try {
          ALL = (await V.api("vehicles")).vehicles;
          draw();
        } catch (e) {
          $("list").innerHTML = `<p class="empty">${esc(e.message)}</p>`;
        }
      }
      let t;
      $("q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(draw, 200); });
      $("st").addEventListener("change", draw);
      $("refresh").addEventListener("click", load);
      (async () => {
        if (!V.store.get()) { $("gate").hidden = true; return ($("out").hidden = false); }
        $("gate").hidden = true; $("main2").hidden = false;
        load();
      })();
    