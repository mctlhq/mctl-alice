// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(async function () {
  var next = document.getElementById("continue-login");
  var fallback = next.dataset.fallback || next.href;
  // This parser-blocking script precedes the manual link. Only a blocked
  // script leaves that link visible during initial navigation.
  if (next.dataset.fallback) {
    next.hidden = true;
    window.addEventListener("pageshow", function (event) {
      if (event.persisted) next.hidden = false;
    });
  }
  try {
    var key = "alice-guide-login";
    var marker = window.localStorage.getItem("alice-guide-consent-revision");
    if (marker) {
      var form = document.getElementById("guide-login");
      var loginRequest;
      var loginTimer;
      // Check consent immediately before form submission and keep the
      // registration confirmation under the same shared lock.
      // Skip if the lock is busy and bound the wait before continuing login.
      var revision = "alice-guide-consent-revision";
      var granted = function () {
        var cookies = document.cookie.split(/;\s*/);
        var retry = cookies.find(function (c) { return c.startsWith("__Host-alice_retry=!"); });
        var version = window.localStorage.getItem("alice-withdrawal") || "";
        if (retry) version += "~" + retry.split("=")[1];
        if (cookies.some(function (c) { return c.startsWith("__Host-alice_guide_pending="); }) || !marker.startsWith(version + ":")) return false;
        return !cookies.includes("__Host-alice_guide_stop=1") && marker === window.localStorage.getItem(revision);
      };
      await window.navigator.locks.request(revision, { mode: "shared", ifAvailable: true }, async function (lock) {
        if (!lock || !granted()) return;
        if (form) {
          window.sessionStorage.setItem(key, form.dataset.flow + ":" + marker);
          if (!granted()) return;
          // Native form history can resend an offline submission without
          // checking consent again. Only this script can start a measured
          // login. The response is not measured until a second check.
          var loginController = new AbortController();
          loginTimer = setTimeout(function () { loginController.abort(); }, 30000);
          loginRequest = window.fetch(form.action, {
            method: "POST", credentials: "same-origin", redirect: "error",
            headers: { "X-Guide-Login": "start" }, signal: loginController.signal
          });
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
            if (response.status !== 409 && response.status !== 503) break;
            await new Promise(function (resolve) { setTimeout(resolve, 30); });
          }
        } finally {
          clearTimeout(timeout);
          if (window.sessionStorage.getItem(key) === flow + ":" + marker) window.sessionStorage.removeItem(key);
        }
      });
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  if (!loginRequest) return window.location.replace(fallback);
  try {
    var response = await loginRequest;
    if (!response.ok) throw Error("Sign-in unavailable");
    var result = await response.json();
    var target = new URL(result.url);
    if (target.origin !== "https://oauth.yandex.ru") throw Error("Unexpected login destination");
    if (result.receipt) {
      try {
        await window.navigator.locks.request(revision, { mode: "shared", ifAvailable: true }, async function (lock) {
          if (!lock || !granted()) return;
          var ack = new AbortController();
          var timeout = setTimeout(function () { ack.abort(); }, 750);
          try {
            await window.fetch("/guide-event", {
              method: "POST", headers: { "X-Guide-Step": "login_confirm", "X-Guide-Flow": result.receipt },
              credentials: "same-origin", referrerPolicy: "origin", signal: ack.signal
            });
          } finally { clearTimeout(timeout); }
        });
      } catch (_) { /* Optional confirmation never owns the redirect. */ }
    }
    window.location.replace(target.href);
  } catch (_) {
    // Never spend another login slot automatically after a slow response.
    next.hidden = false;
  } finally { clearTimeout(loginTimer); }
})();
