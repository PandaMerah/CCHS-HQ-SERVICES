// Shared Light / Dark Mode Controller for Careclinics HQ Services
(function () {
  const STORAGE_KEY = "cchs_hq_theme_v1";

  function getSavedTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "light" || saved === "dark") return saved;
    } catch (_) {}
    return "dark";
  }

  function applyTheme(theme) {
    const mode = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", mode);
    updateButtons(mode);
  }

  function updateButtons(mode) {
    const btns = document.querySelectorAll(".theme-toggle-btn");
    btns.forEach((btn) => {
      if (mode === "light") {
        btn.innerHTML = "🌙 Dark";
        btn.setAttribute("title", "Switch to Dark Mode");
        btn.setAttribute("aria-label", "Switch to Dark Mode");
      } else {
        btn.innerHTML = "☀️ Light";
        btn.setAttribute("title", "Switch to Light Mode");
        btn.setAttribute("aria-label", "Switch to Light Mode");
      }
    });
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const next = current === "light" ? "dark" : "light";
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch (_) {}
    applyTheme(next);
  }

  // Apply immediately to avoid flash of wrong theme
  applyTheme(getSavedTheme());

  function wireToggleButtons() {
    const existing = document.querySelectorAll(".theme-toggle-btn");
    existing.forEach((btn) => {
      if (!btn.dataset.themeBound) {
        btn.dataset.themeBound = "1";
        btn.addEventListener("click", toggleTheme);
      }
    });
    updateButtons(document.documentElement.getAttribute("data-theme") || "dark");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireToggleButtons);
  } else {
    wireToggleButtons();
  }

  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && (e.newValue === "light" || e.newValue === "dark")) {
      applyTheme(e.newValue);
    }
  });

  window.cchsToggleTheme = toggleTheme;
})();
