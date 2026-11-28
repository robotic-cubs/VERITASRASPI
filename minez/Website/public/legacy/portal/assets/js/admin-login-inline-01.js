
      SITE.mount({ active: "admin" });
      const $ = (id) => document.getElementById(id);
      const dest = () => "../admin.html";
      if (V.qs("expired")) V.say($("msg"), "Your administrator session ended. Please sign in again.");
      // Already signed in as an administrator? Ask the server (admin-only route), then continue.
      async function isAdmin() {
        try {
          await V.api("admin/overview", {}, { noRedirect: true });
          return true;
        } catch (e) {
          return false;
        }
      }
      (async () => {
        if (V.store.get() && (await isAdmin())) {
          V.say($("msg"), "You are already signed in as an administrator. Redirecting…", true);
          location.replace(dest());
        } else if (V.store.get()) V.store.clear();
      })();
      let needCode = false;
      async function signIn() {
        const email = $("e").value.trim(), password = $("p").value;
        if (!email || !password) return V.say($("msg"), "Enter your email and password.");
        await V.busy($("go"), "Signing in…", async () => {
          try {
            if (needCode) {
              const code = $("c").value.trim();
              if (!code) return V.say($("msg"), "Enter the 6-digit code we emailed you.");
              await V.api("verify", { email, code, channel: "email" }, { noRedirect: true });
              needCode = false;
              $("cbox").hidden = true;
            }
            const r = await V.api("login", { email, password }, { noRedirect: true });
            V.store.set(r.token);
            // The role in the login reply is only a hint. The real check is an admin-only server route, which re-reads the role from the database.
            if (!["admin", "super_admin"].includes(r.user.role) || !(await isAdmin())) {
              await V.logout(location.pathname.split("/").pop() + "?denied=1");
              return;
            }
            V.say($("msg"), "Signed in. Redirecting…", true);
            location.replace(dest());
          } catch (e) {
            if (e.code === "unverified" && !needCode) {
              needCode = true;
              $("cbox").hidden = false;
              try { await V.api("resend", { email, channel: "email" }, { noRedirect: true }); } catch (x) {}
              V.say($("msg"), "First sign-in: we emailed a 6-digit code to " + email + ". Enter it below and press Sign in again.", true);
              $("c").focus();
            } else V.say($("msg"), e.message);
          }
        });
      }
      $("f").addEventListener("submit", (ev) => {
        ev.preventDefault();
        V.say($("msg"), "");
        signIn();
      });
      if (V.qs("denied")) V.say($("msg"), "That account does not have administrator access. You have been signed out.");
    