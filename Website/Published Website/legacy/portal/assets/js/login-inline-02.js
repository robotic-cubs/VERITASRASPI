
      const $ = (id) => document.getElementById(id);
      if (V.qs("expired")) $("exp").style.display = "block";
      if (V.qs("out")) $("outn").style.display = "block";
      if (V.store.get()) {
        V.api("me", {}, { noRedirect: true })
          .then((r) =>
            location.replace(V.home(r.user) === "app.html" ? V.safeNext(V.qs("next")) : V.home(r.user)),
          )
          .catch(() => V.store.clear());
      }
      $("f").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        V.say($("msg"), "");
        $("vrow").style.display = "none";
        const email = $("e").value.trim(),
          password = $("p").value;
        if (!email || !password) return V.say($("msg"), "Enter your email and password.");
        await V.busy($("go"), "Logging in…", async () => {
          try {
            const r = await V.api("login", { email, password }, { noRedirect: true });
            V.store.set(r.token);
            location.href = V.home(r.user) === "app.html" ? V.safeNext(V.qs("next")) : V.home(r.user); // administrators go to the dashboard, drivers to the portal
          } catch (e) {
            V.say($("msg"), e.message);
            if (e.code === "unverified") {
              $("vrow").style.display = "flex";
              $("vlink").href = "signup.html?verify=" + encodeURIComponent(email);
            }
          }
        });
      });
    