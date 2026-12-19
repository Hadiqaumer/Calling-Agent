/*
 * LeadGuard Chatbot widget.
 * index.html mein ek line: <script src="/api/chatbot/widget.js" defer></script>
 * Ye khud login token (localStorage "leadguard_token") dekhta hai:
 * login hone par chat bubble nazar aata hai, logout par ghayab ho jata hai aur history saaf.
 */
(function () {
  "use strict";
  if (window.__leadguardChatbot) return;
  window.__leadguardChatbot = true;

  var TOKEN_KEY = "leadguard_token";
  var ENDPOINT = "/api/chatbot/chat";

  var CSS = [
    ".lgcb-btn{position:fixed;right:20px;bottom:20px;width:56px;height:56px;border-radius:50%;border:0;cursor:pointer;background:#2563eb;color:#fff;font-size:26px;box-shadow:0 6px 20px rgba(0,0,0,.25);z-index:99998;display:none}",
    ".lgcb-win{position:fixed;right:20px;bottom:88px;width:370px;max-width:calc(100vw - 24px);height:520px;max-height:calc(100vh - 110px);background:#fff;color:#111827;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.28);display:none;flex-direction:column;overflow:hidden;z-index:99999;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}",
    ".lgcb-win.lgcb-open{display:flex}",
    ".lgcb-head{background:#2563eb;color:#fff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;font-weight:600}",
    ".lgcb-head button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer;margin-left:10px}",
    ".lgcb-msgs{flex:1;overflow-y:auto;padding:12px;background:#f3f4f6;display:flex;flex-direction:column;gap:8px}",
    ".lgcb-m{max-width:88%;padding:8px 12px;border-radius:12px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}",
    ".lgcb-u{align-self:flex-end;background:#2563eb;color:#fff;border-bottom-right-radius:4px}",
    ".lgcb-b{align-self:flex-start;background:#fff;color:#111827;border-bottom-left-radius:4px;box-shadow:0 1px 2px rgba(0,0,0,.08)}",
    ".lgcb-e{align-self:flex-start;background:#fee2e2;color:#991b1b}",
    ".lgcb-form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb;background:#fff}",
    ".lgcb-in{flex:1;border:1px solid #d1d5db;border-radius:8px;padding:9px 10px;font-size:14px;outline:none;color:#111827;background:#fff}",
    ".lgcb-in:focus{border-color:#2563eb}",
    ".lgcb-send{border:0;background:#2563eb;color:#fff;border-radius:8px;padding:0 14px;cursor:pointer;font-weight:600}",
    ".lgcb-send:disabled{opacity:.5;cursor:default}",
  ].join("");

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text; // textContent => XSS se mehfooz
    return n;
  }

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
  }

  function start() {
    var style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);

    var history = [];
    var busy = false;
    var greeting = "Assalam o Alaikum! Apne panel ke data ke bare mein kuch bhi poochein, jaise \"aaj ka summary\" ya \"meri interested leads\".";

    var btn = el("button", "lgcb-btn", "\uD83D\uDCAC");
    btn.setAttribute("aria-label", "Assistant kholein");

    var win = el("div", "lgcb-win");
    var head = el("div", "lgcb-head");
    head.appendChild(el("span", "", "LeadGuard Assistant"));
    var headBtns = el("span");
    var clearBtn = el("button", "", "\u21BA");
    clearBtn.setAttribute("aria-label", "Nayi chat");
    clearBtn.title = "Nayi chat";
    var closeBtn = el("button", "", "\u00D7");
    closeBtn.setAttribute("aria-label", "Band karein");
    headBtns.appendChild(clearBtn);
    headBtns.appendChild(closeBtn);
    head.appendChild(headBtns);

    var msgs = el("div", "lgcb-msgs");
    var form = el("form", "lgcb-form");
    var input = el("input", "lgcb-in");
    input.type = "text";
    input.maxLength = 2000;
    input.placeholder = "Apna sawal likhein...";
    var send = el("button", "lgcb-send", "Bhejein");
    send.type = "submit";
    form.appendChild(input);
    form.appendChild(send);

    win.appendChild(head);
    win.appendChild(msgs);
    win.appendChild(form);
    document.body.appendChild(btn);
    document.body.appendChild(win);

    function add(text, cls) {
      var m = el("div", "lgcb-m " + cls, text);
      msgs.appendChild(m);
      msgs.scrollTop = msgs.scrollHeight;
      return m;
    }

    function reset() {
      history = [];
      msgs.textContent = "";
      add(greeting, "lgcb-b");
    }
    reset();

    function toggle(open) {
      win.classList.toggle("lgcb-open", open);
      if (open) input.focus();
    }
    btn.addEventListener("click", function () { toggle(!win.classList.contains("lgcb-open")); });
    closeBtn.addEventListener("click", function () { toggle(false); });
    clearBtn.addEventListener("click", function () { if (!busy) reset(); });

    // Login/logout ke hisaab se dikhao ya chhupao
    var wasLoggedIn = false;
    function syncAuth() {
      var loggedIn = !!getToken();
      btn.style.display = loggedIn ? "block" : "none";
      if (!loggedIn) {
        toggle(false);
        if (wasLoggedIn) reset(); // logout: pichli chat saaf
      }
      wasLoggedIn = loggedIn;
    }
    syncAuth();
    setInterval(syncAuth, 1500);
    window.addEventListener("storage", syncAuth);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var text = input.value.trim();
      var token = getToken();
      if (!text || busy) return;
      if (!token) { add("Pehle login karein.", "lgcb-e"); return; }

      input.value = "";
      add(text, "lgcb-u");
      history.push({ role: "user", content: text });

      busy = true;
      send.disabled = true;
      var typing = add("Soch raha hoon...", "lgcb-b");

      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ messages: history.slice(-12) }),
      })
        .then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
        })
        .then(function (res) {
          typing.remove();
          if (!res.ok) {
            var msg = res.status === 401 ? "Session khatam ho gaya, dobara login karein." : (res.data.error || "Kuch masla aa gaya.");
            add(msg, "lgcb-e");
            history.pop(); // fail hone wala sawal history se hata do
            return;
          }
          history.push({ role: "assistant", content: res.data.reply });
          add(res.data.reply, "lgcb-b");
        })
        .catch(function () {
          typing.remove();
          history.pop();
          add("Server se rabta nahi ho saka.", "lgcb-e");
        })
        .then(function () {
          busy = false;
          send.disabled = false;
          input.focus();
        });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
