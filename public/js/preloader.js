(function () {
  var config = {
    logo: "/images/Tech1.webp",
    name: "Tech Twist Lead Guard",
    subtitle: "Your Calling Agent Helper",
    // Brand colors extracted from logo - purple gradient theme
    brandColor: "#7347b8",
    brandColorLight: "#9b7fd6",
    brandColorDark: "#4c2a7a",
    background: "linear-gradient(135deg, #dff3e9 0%, #e8e0f7 55%, #fdebe3 100%)",
    minShowMs: 1000
  };

  // --- Robust detection: fresh tab/window open OR hard reload (F5/Ctrl+R) ---
  var shouldShow = false;
  var navType = "unknown";
  (function () {
    try {
      // 1) Navigation Timing API Level 2 (modern, preferred)
      if (performance.getEntriesByType) {
        var navEntries = performance.getEntriesByType("navigation");
        if (navEntries && navEntries.length) {
          navType = navEntries[0].type; // "navigate" | "reload" | "back_forward" | "prerender"
        }
      }

      // 2) Fallback: PerformanceNavigation (deprecated but widely supported)
      if (navType === "unknown" && window.performance && window.performance.navigation) {
        var t = window.performance.navigation.type;
        // 0 = TYPE_NAVIGATE, 1 = TYPE_RELOAD, 2 = TYPE_BACK_FORWARD, 255 = TYPE_RESERVED
        navType = t === 1 ? "reload" : t === 2 ? "back_forward" : "navigate";
      }

      // 3) Detect if page is restored from bfcache (back/forward cache) - should NOT show preloader
      var isBfcacheRestore = false;
      window.addEventListener("pageshow", function (e) {
        if (e.persisted) isBfcacheRestore = true;
      }, { once: true });

      // Decision logic
      var isHardReload = navType === "reload";
      var isFreshTabOpen = navType === "navigate" && !isBfcacheRestore;

      // sessionStorage flag is PER-TAB (per browsing context)
      // Use a separate flag for hard reload tracking
      var isFirstLoadInThisTab = !sessionStorage.getItem("tt_first_load_done");
      var hardReloadKey = "tt_hard_reload_" + Date.now(); // Unique per session to allow hard reload to show

      // Show on: hard reload OR (fresh tab open AND first load in this tab)
      shouldShow = isHardReload || (isFreshTabOpen && isFirstLoadInThisTab);

      // Mark first load as done for this tab
      if (isFreshTabOpen) {
        sessionStorage.setItem("tt_first_load_done", "1");
      }
      // On hard reload, always allow show (don't set the flag to block it)

      // Debug
      console.log("[Preloader] navType:", navType, "isHardReload:", isHardReload, "isFreshTabOpen:", isFreshTabOpen, "isFirstLoadInThisTab:", isFirstLoadInThisTab, "shouldShow:", shouldShow);
    } catch (e) {
      console.warn("[Preloader] Detection error, defaulting to show:", e);
      shouldShow = true;
    }
  })();

  // --- Styles ---
  var css = "#pl-overlay{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;background:" + config.background + ";opacity:1;visibility:visible;transition:opacity .5s cubic-bezier(0.4,0,0.2,1),visibility .5s;perspective:1000px}#pl-overlay.pl-hide{opacity:0;visibility:hidden;pointer-events:none;transform:scale(0.96)}#pl-logo{width:130px;height:130px;object-fit:contain;animation:pl-rotate3d 3.5s cubic-bezier(0.4,0,0.2,1) infinite;transform-style:preserve-3d;filter:drop-shadow(0 20px 40px rgba(115,71,184,0.4))}#pl-badge{display:inline-flex;align-items:center;gap:8px;padding:8px 20px;border-radius:999px;background:rgba(255,255,255,0.95);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(139,95,207,0.35);font:700 11px/1 Inter,system-ui,sans-serif;letter-spacing:2px;text-transform:uppercase;color:" + config.brandColorDark + ";box-shadow:0 10px 30px rgba(115,71,184,0.18)}#pl-badge-dot{width:8px;height:8px;border-radius:50%;background:linear-gradient(135deg," + config.brandColor + "," + config.brandColorDark + ");box-shadow:0 0 14px " + config.brandColor + ",0 0 28px rgba(115,71,184,0.5);animation:pl-pulse 2s infinite ease-in-out}#pl-name{margin:8px 0 0;font:900 clamp(56px, 11vw, 88px)/1.05 Inter,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;letter-spacing:-0.02em;text-align:center;padding:0 32px;background:linear-gradient(135deg," + config.brandColorDark + " 0%," + config.brandColor + " 35%," + config.brandColor + " 65%," + config.brandColorLight + " 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text;filter:drop-shadow(0 12px 32px rgba(115,71,184,0.35));position:relative;text-shadow:0 2px 8px rgba(115,71,184,0.15)}#pl-name::after{content:'';position:absolute;bottom:-14px;left:50%;transform:translateX(-50%);width:100px;height:5px;border-radius:3px;background:linear-gradient(90deg,transparent," + config.brandColor + "," + config.brandColorLight + "," + config.brandColor + ",transparent);opacity:0.9;box-shadow:0 0 20px " + config.brandColor + ",0 0 40px " + config.brandColorLight + "}#pl-sub{margin:0;font:600 clamp(18px, 3vw, 26px)/1.3 Inter,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;letter-spacing:0.08em;text-transform:uppercase;text-align:center;padding:0 40px;color:" + config.brandColor + ";opacity:0.95;position:relative}#pl-sub::before{content:'';position:absolute;top:-22px;left:50%;transform:translateX(-50%);width:60px;height:2px;border-radius:1px;background:linear-gradient(90deg,transparent," + config.brandColor + ",transparent);opacity:0.6}@keyframes pl-rotate3d{0%{transform:rotateY(0deg) rotateX(0deg)}25%{transform:rotateY(180deg) rotateX(10deg)}50%{transform:rotateY(360deg) rotateX(0deg)}75%{transform:rotateY(540deg) rotateX(-10deg)}100%{transform:rotateY(720deg) rotateX(0deg)}}@keyframes pl-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:0.6;transform:scale(0.9)}}@media (prefers-reduced-motion:reduce){#pl-logo{animation:none}#pl-badge-dot{animation:none}}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  // --- DOM ---
  var overlay = document.createElement("div");
  overlay.id = "pl-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");

  // Initially hidden unless shouldShow
  if (!shouldShow) {
    overlay.className = "pl-hide";
    overlay.style.display = "none";
  }
  overlay.innerHTML = '<img id="pl-logo" alt=""><div id="pl-badge"><span id="pl-badge-dot"></span>System Ready</div><h1 id="pl-name"></h1><p id="pl-sub"></p>';
  var logo = overlay.querySelector("#pl-logo");
  logo.src = config.logo;
  logo.addEventListener("error", function () { logo.hidden = true; });
  overlay.querySelector("#pl-name").textContent = config.name;
  overlay.querySelector("#pl-sub").textContent = config.subtitle;

  // Wait for body to be available (script runs in <head>)
  function appendOverlay() {
    if (document.body) {
      document.body.appendChild(overlay);
    } else {
      document.addEventListener("DOMContentLoaded", appendOverlay, { once: true });
    }
  }
  appendOverlay();

  var visible = shouldShow;
  var hasCompletedInitialShow = false;

  function hide() {
    if (!visible) return;
    visible = false;
    overlay.classList.add("pl-hide");
    window.setTimeout(function () {
      if (!visible) {
        overlay.style.display = "none";
        hasCompletedInitialShow = true;
        shouldShow = false; // Prevent any future shows
      }
    }, 500);
  }

  // Expose API for router (no-op after initial load)
  window.PagePreloader = {
    show: function (force) {
      if (hasCompletedInitialShow || !shouldShow) return;
      if (!force) return; // Ignore router calls - we auto-show/hide
    },
    hide: hide
  };

  // Auto-show is immediate (overlay already in DOM without pl-hide if shouldShow)
  // Auto-hide after minShowMs once page is loaded
  if (shouldShow) {
    var startTime = Date.now();
    function doHide() {
      var elapsed = Date.now() - startTime;
      var wait = Math.max(0, config.minShowMs - elapsed);
      window.setTimeout(hide, wait);
    }

    if (document.readyState === "complete") {
      doHide();
    } else {
      window.addEventListener("load", doHide, { once: true });
    }

    // Safety timeout
    window.setTimeout(function () {
      if (visible) hide();
    }, 8000);
  } else {
    // Not showing - mark complete so router calls are no-ops
    hasCompletedInitialShow = true;
  }

  // Clear session flag on unload so next fresh tab open shows preloader
  window.addEventListener("unload", function () {
    sessionStorage.removeItem("tt_first_load_done");
  }, { once: true });
})();