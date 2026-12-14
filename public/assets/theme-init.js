// Sets the theme and language before first paint. Loaded as an external script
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
try {
  // Pages with a URL per language already carry their language (data-lang-static).
  var l = localStorage.getItem("alice-lang");
  if ((l === "ru" || l === "en") && !document.documentElement.hasAttribute("data-lang-static")) document.documentElement.setAttribute("lang", l);
} catch (e) {}
