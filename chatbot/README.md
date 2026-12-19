# LeadGuard Chatbot

Panel ke andar ka AI assistant. Har logged-in user sawal poochta hai (jaise "aaj meri kitni calls hui?",
"meri interested leads dikhao") aur bot **sirf us user ke panel ka data** database se utha kar jawab deta hai.

Ye poora folder self-contained hai: **aapki kisi maujooda file ko haath nahi lagaya gaya.**
Aapko sirf neeche ke 5 chhote steps karne hain.

## Kaise kaam karta hai

```
Browser (widget)  -- Bearer token -->  POST /api/chatbot/chat
                                          |  authenticate (wahi purana login/session check)
                                          v
                                      Claude API  <--tool calls-->  tools.js  ->  dataAdapter.js  ->  Postgres
```

- User ki pehchan **server** token se nikaalta hai. Browser ya Claude user_id bhej hi nahi sakte.
- Har query role ke hisaab se scope hoti hai, bilkul `routes/leads.js` ki tarah.
- Bot sirf **parhta** hai. Koi lead badalna, delete ya export karna uske bas mein nahi.

## Role ke hisaab se kya nazar aata hai

| Data | agent | manager / team_leader / auditor | super_admin | hr |
|---|---|---|---|---|
| Leads, attempts | sirf apni | apni branch | sab | nahi |
| Performance (aaj / kal / 7 din / mahina) | sirf apni | branch + agent-wise | sab + agent-wise | nahi |
| Team calls | sirf jin mein shamil | sirf jin mein shamil | sab | sirf apni |
| Reminders, notes | sirf apni | sirf apni | sirf apni | sirf apni |
| Campaigns, announcements | apni branch | apni branch | sab | announcements |
| Team members | nahi | apni branch | sab | nahi |

## Setup (5 steps)

**1. Folder apne project mein laayein** (branch se sirf ye folder, baqi kuch nahi badlega):
```bash
git fetch origin
git checkout origin/chatbot-feature -- chatbot
```

**2. Package install karein** (project ke root mein):
```bash
npm install @anthropic-ai/sdk
```

**3. `.env` mein key daalein** (`chatbot/.env.example` dekhein):
```
ANTHROPIC_API_KEY=sk-ant-...
```
Key kabhi GitHub par na daalein. Production (Render / Vercel) ke environment variables mein bhi yehi daalni hogi.

**4. Server mein route lagayein.** `server/server.js` mein `app.use("/api/calls", callRoutes);` ke neeche:
```js
app.use("/api/chatbot", require("../chatbot"));
```

**5. Widget page mein lagayein.** `public/index.html` mein baqi `<script ... defer>` lines ke sath:
```html
<script src="/api/chatbot/widget.js" defer></script>
```
Widget khud `leadguard_token` dekhta hai: login par chat bubble nazar aata hai, logout par ghayab aur chat saaf.

Phir server restart karein (`npm run dev`).

## Test

Login karke neeche right mein chat bubble kholein aur poochein:
- "Mera summary batao"
- "Aaj ki performance kaisi hai?"
- "Meri interested leads dikhao"
- "Pichle 7 din mein kitni attempts hui?"

## Settings (optional, `.env`)

| Variable | Matlab | Default |
|---|---|---|
| `CHATBOT_MODEL` | Kaun sa Claude model | `claude-sonnet-5-5` |
| `CHATBOT_NAME` | Bot ka naam | `LeadGuard Assistant` |

Rate limit (20 sawal/minute per user) `chatbot/index.js` mein `RATE_LIMIT` se badalta hai.

## Nayi cheez add karni ho

Naya section (jaise `offers`) dikhana ho to `chatbot/dataAdapter.js` ke `collections` mein ek entry add karein
(`list` aur `get` function, aur role scope ke sath). `tools.js` ko badalne ki zaroorat nahi.

## Kharcha aur hadood

- Har sawal Claude API ka call hai, is liye usage ke hisaab se kharcha hota hai. Sasta chalane ke liye `CHATBOT_MODEL` mein chhota model set kar sakti hain.
- Chat history sirf browser ki memory mein rehti hai (refresh par saaf), database mein save nahi hoti.
- Rate limit server ki memory mein hai; agar server kai instances par chale to har instance ka apna hisaab hoga.
- Lead ke notes jaisa free text bot ko data ke tor par milta hai, hidayat ke tor par nahi (system prompt mein ye rule hai).

## Security checklist

- [x] User token se aata hai, kisi tool mein user_id parameter nahi
- [x] Har query mein role / branch ka filter, parameterized SQL (injection se mehfooz)
- [x] Browser se aayi history saaf hoti hai (sirf user/assistant, sirf text, 2000 chars)
- [x] Widget `textContent` use karta hai (XSS se mehfooz)
- [ ] `.env` GitHub par commit na ho (`.gitignore` mein pehle se hai)
- [ ] Do alag users se khud test karein ke ek ko doosre ka data nahi milta
