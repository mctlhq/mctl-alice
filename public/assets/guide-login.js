// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(function () {
  try {
    if (window.localStorage.getItem("alice-guide-consent-revision")) {
      var form = document.getElementById("guide-login");
      if (form) {
        form.submit();
        return;
      }
      // Profile and session creation are complete. Only this fresh request
      // can attach a source to a new account. Never delay the next navigation.
      window.fetch("/guide-event", {
        method: "POST", headers: { "X-Guide-Step": "registration" }, keepalive: true,
        credentials: "same-origin", referrerPolicy: "origin"
      }).catch(function () {});
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  window.location.replace(document.getElementById("continue-login").href);
})();
