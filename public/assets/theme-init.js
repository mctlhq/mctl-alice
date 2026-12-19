// Sets the theme before first paint. Loaded as an external script
// so the Content-Security-Policy can forbid inline scripts.
// The theme follows the system setting only, including changes while the page
// is open. There is no switch, so a choice saved by an older version is ignored.
(function () {
  var dark = matchMedia("(prefers-color-scheme: dark)");
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", dark.matches ? "dark" : "light");
  }
  applyTheme();
  dark.addEventListener("change", applyTheme);
})();
