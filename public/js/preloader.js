(function () {
  var config = {
    logo: "/images/Tech1.webp",
    name: "Tech Twist",
    subtitle: "Your Calling Agent Helper",
    background: "linear-gradient(135deg, #dff3e9 0%, #e8e0f7 55%, #fdebe3 100%)",
    minShowMs: 350
  };
  var css = "#pl-overlay{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:" + config.background + ";opacity:1;visibility:visible;transition:opacity .35s ease,visibility .35s ease}#pl-overlay.pl-hide{opacity:0;visibility:hidden;pointer-events:none}#pl-logo{width:110px;height:110px;object-fit:contain;animation:pl-spin 1.6s linear infinite}#pl-name{margin:0;font:700 26px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;letter-spacing:.5px;text-align:center;padding:0 16px}#pl-sub{margin:0;font:400 14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#666;text-align:center;padding:0 16px}@keyframes pl-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){#pl-logo{animation:none}#pl-overlay{transition:none}}";
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  var overlay = document.createElement("div");
  overlay.id = "pl-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  overlay.innerHTML = '<img id="pl-logo" alt=""><h1 id="pl-name"></h1><p id="pl-sub"></p>';
  var logo = overlay.querySelector("#pl-logo");
  logo.src = config.logo;
  logo.addEventListener("error", function () { logo.hidden = true; });
  overlay.querySelector("#pl-name").textContent = config.name;
  overlay.querySelector("#pl-sub").textContent = config.subtitle;
  document.body.appendChild(overlay);

  var generation = 0;
  var shownAt = Date.now();
  var visible = true;

  function show() {
    generation++;
    shownAt = Date.now();
    visible = true;
    overlay.classList.remove("pl-hide");
  }

  function hide() {
    if (!visible) return;
    var currentGeneration = ++generation;
    var wait = Math.max(0, config.minShowMs - (Date.now() - shownAt));
    window.setTimeout(function () {
      if (currentGeneration !== generation) return;
      visible = false;
      overlay.classList.add("pl-hide");
    }, wait);
  }

  window.PagePreloader = { show: show, hide: hide };
  if (document.readyState === "complete") hide();
  else window.addEventListener("load", hide, { once: true });
  var initialGeneration = generation;
  window.setTimeout(function () {
    if (generation === initialGeneration) hide();
  }, 8000);
})();
