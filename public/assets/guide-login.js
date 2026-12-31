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
      await window.navigator.locks.request(revision, { mode: "shared", ifAvailable: true }, async function (lock) {
        if (!lock || marker !== window.localStorage.getItem(revision)) return;
        if (form) {
          window.sessionStorage.setItem(key, form.dataset.flow + ":" + marker);
          var login = new AbortController();
          var deadline = setTimeout(function () { login.abort(); }, 1500);
          try {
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
        window.sessionStorage.removeItem(key);
        var controller = new AbortController();
        var timeout = setTimeout(function () { controller.abort(); }, 750);
        try {
          await window.fetch("/guide-event", {
            method: "POST", headers: { "X-Guide-Step": "registration", "X-Guide-Flow": flow },
            credentials: "same-origin", referrerPolicy: "origin", signal: controller.signal
          });
        } finally { clearTimeout(timeout); }
      });
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  window.location.replace(destination || document.getElementById("continue-login").href);
})();
