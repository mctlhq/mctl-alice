// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(function () {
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
      // Profile and session creation are complete. Only this fresh request
      // can attach a source to a new account. Never delay the next navigation.
      var flow = document.getElementById("continue-login").dataset.flow;
      var saved = window.sessionStorage.getItem(key);
      if (saved === flow + ":" + marker) {
        window.sessionStorage.removeItem(key);
        window.fetch("/guide-event", {
          method: "POST", headers: { "X-Guide-Step": "registration", "X-Guide-Flow": flow }, keepalive: true,
          credentials: "same-origin", referrerPolicy: "origin"
        }).catch(function () {});
      }
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  window.location.replace(document.getElementById("continue-login").href);
})();
