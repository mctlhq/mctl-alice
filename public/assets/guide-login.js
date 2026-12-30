// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(async function () {
  try {
    var key = "alice-guide-login";
    var marker = window.localStorage.getItem("alice-guide-consent-revision");
    if (marker) {
      var form = document.getElementById("guide-login");
      if (form) {
        // Keep the grant in this tab only. The flow is a separate, single-use
        // correlation value, never a credential or the local consent marker.
        window.sessionStorage.setItem(key, form.dataset.flow + ":" + marker);
        form.submit();
        return;
      }
      // Share the consent lock until the request finishes, so another tab
      // cannot replace the grant between the final check and cookie dispatch.
      // Skip if the lock is busy and bound the wait before continuing login.
      var revision = "alice-guide-consent-revision";
      await window.navigator.locks.request(revision, { ifAvailable: true }, async function (lock) {
        if (!lock || marker !== window.localStorage.getItem(revision)) return;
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
  window.location.replace(document.getElementById("continue-login").href);
})();
