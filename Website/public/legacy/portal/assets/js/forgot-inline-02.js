
      const $ = (id) => document.getElementById(id);
      let email = "";
      async function send(btn, msg) {
        email = $("e").value.trim();
        if (!email) return V.say(msg, "Enter your email.");
        await V.busy(btn, "Sending…", async () => {
          try {
            await V.api("forgot", { email });
            $("s1").style.display = "none";
            $("s2").style.display = "block";
            $("sent").textContent =
              "If " + email + " has an account, a code is on its way. It expires in 10 minutes.";
            $("c").focus();
          } catch (e) {
            V.say(msg, e.message);
          }
        });
      }
      $("f1").addEventListener("submit", (e) => {
        e.preventDefault();
        send($("g1"), $("m1"));
      });
      $("again").addEventListener("click", async () => {
        try {
          await V.api("forgot", { email });
          V.toast("If the account exists, a new code was sent.");
        } catch (e) {
          V.toast(e.message, true);
        }
      });
      $("f2").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        V.say($("m2"), "");
        const code = $("c").value.trim(),
          n = $("n").value;
        if (!/^\d{6}$/.test(code)) return V.say($("m2"), "Enter the 6-digit code.");
        if (n !== $("n2").value) return V.say($("m2"), "The two passwords do not match.");
        await V.busy($("g2"), "Saving…", async () => {
          try {
            await V.api("reset", { email, code, new_password: n });
            $("s2").style.display = "none";
            $("s3").style.display = "block";
          } catch (e) {
            V.say($("m2"), e.message);
          }
        });
      });
    