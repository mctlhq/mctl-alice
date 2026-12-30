// No source, marker, token or client URL is copied into the form.
// Without an active local grant the plain sign-in link skips analytics.
(function () {
  try {
    if (window.localStorage.getItem("alice-guide-consent-revision")) {
      document.getElementById("guide-login").submit();
      return;
    }
  } catch (_) { /* Storage blocked: continue without attribution. */ }
  window.location.replace(document.getElementById("continue-login").href);
})();
