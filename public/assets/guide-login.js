// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(async function () {
  try {
    var key = "alice-guide-login";
    var marker = window.localStorage.getItem("alice-guide-consent-revision");
    if (marker) {
      var form = document.getElementById("guide-login");
      var destination;
      // Share the consent lock until the request finishes, so another tab
      // cannot replace the grant between the final check and cookie dispatch.
      // Skip if the lock is busy and bound the wait before continuing login.
      var revision = "alice-guide-consent-revision";
      function granted() {
        var cookies = document.cookie.split(/;\s*/);
        var retry = cookies.find(function (c) { return c.startsWith("__Host-alice_retry=!"); });
        var version = window.localStorage.getItem("alice-withdrawal") || "";
        if (retry) version += "~" + retry.split("=")[1];
        if (version && window.localStorage.getItem("alice-withdrawal-receipt-" + version) !== "1" &&
            !cookies.includes("__Host-alice_receipt_" + version + "=1")) return false;
        return !cookies.includes("__Host-alice_guide_stop=1") && marker === window.localStorage.getItem(revision);
      }
      await window.navigator.locks.request(revision, { mode: "shared", ifAvailable: true }, async function (lock) {
        if (!lock || !granted()) return;
        if (form) {
          window.sessionStorage.setItem(key, form.dataset.flow + ":" + marker);
          var login = new AbortController();
          var deadline = setTimeout(function () { login.abort(); }, 1500);
          try {
            if (!granted()) return;
            var result = await window.fetch(form.action, {
              method: "POST", headers: { "X-Guide-Login": "start" }, redirect: "error",
              credentials: "same-origin", referrerPolicy: "origin", signal: login.signal
            });
            if (result.ok) {
              var target = new URL((await result.json()).url);
              if (target.origin === "https://oauth.yandex.ru" && target.pathname === "/authorize") {
                destination = target.href;
              }
            }
          } finally { clearTimeout(deadline); }
          return;
        }
        var flow = document.getElementById("continue-login").dataset.flow;
        if (window.sessionStorage.getItem(key) !== flow + ":" + marker) return;
        var controller = new AbortController();
        var timeout = setTimeout(function () { controller.abort(); }, 750);
        try {
          var step = "registration";
          while (!controller.signal.aborted) {
            if (controller.signal.aborted || !granted()) break;
            var response = await window.fetch("/guide-event", {
              method: "POST", headers: { "X-Guide-Step": step, "X-Guide-Flow": flow },
              credentials: "same-origin", referrerPolicy: "origin", signal: controller.signal
            });
            if (response.status === 202 && step === "registration") {
              step = "registration_confirm";
              continue;
            }
            if (response.status === 204) {
              window.sessionStorage.removeItem(key);
              break;
            }
            if (response.status !== 409) break;
            await new Promise(function (resolve) { setTimeout(resolve, 30); });
          }
        } finally {
          clearTimeout(timeout);
          if (window.sessionStorage.getItem(key) === flow + ":" + marker) window.sessionStorage.removeItem(key);
        }
      });
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  window.location.replace(destination || document.getElementById("continue-login").href);
})();
