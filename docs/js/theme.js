// Light/dark toggle shared by every page (choice kept per browser).
(function () {
  var root = document.documentElement;
  try { var t = localStorage.getItem("aab-theme"); if (t) root.setAttribute("data-theme", t); } catch (e) {}
  var btn = document.getElementById("themeToggle");
  if (!btn) return;
  btn.addEventListener("click", function () {
    var current = root.getAttribute("data-theme") ||
      (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    var next = current === "dark" ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("aab-theme", next); } catch (e) {}
  });
})();
