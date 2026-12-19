// Claude ke tools. Kisi tool mein user_id ka parameter nahi hai: user hamesha server se
// (login token se) aata hai, is liye bot kisi aur ka data maang hi nahi sakta.

const adapter = require("./dataAdapter");

const collectionNames = Object.keys(adapter.collections);

const toolDefinitions = [
  {
    name: "get_my_summary",
    description:
      "Current user ke panel ka mukhtasar summary: leads status ke hisaab se, aaj ki call attempts aur baat-cheet ka waqt, pending reminders. " +
      "Jab user poochay 'mera summary / aaj ka haal / meri leads kitni hain' to ye use karein.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "get_performance",
    description:
      "Call attempts ki performance ek muddat ke liye: total attempts, status ke hisaab se, talk time. " +
      "Agent ke liye sirf apni, manager/team leader ke liye apni branch ki aur agent-wise bhi.",
    input_schema: {
      type: "object",
      properties: {
        period: { type: "string", enum: Object.keys(adapter.PERIODS), description: "Default: today" },
      },
      required: [],
    },
  },
  {
    name: "list_my_records",
    description:
      "Current user ko panel mein jo records nazar aate hain unki list. 'collection' batati hai kaun sa data. " +
      "Collections: " +
      collectionNames.map((n) => `${n} (${adapter.collections[n].description})`).join("; "),
    input_schema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: collectionNames },
        status: {
          type: "string",
          description:
            "Optional filter. leads: new, locked, retry_scheduled, callback_scheduled, in_progress, converted, closed, do_not_call, invalid, interested. " +
            "team_calls: answered, missed, declined. my_reminders: pending, done. campaigns: active, paused, archived.",
        },
        search: { type: "string", description: "Optional: naam / phone / city / text se talash" },
        date_from: { type: "string", description: "Optional, format YYYY-MM-DD" },
        date_to: { type: "string", description: "Optional, format YYYY-MM-DD (is din samet)" },
        limit: { type: "integer", description: "Kitne records (default 10, max 25)" },
      },
      required: ["collection"],
    },
  },
  {
    name: "get_my_record",
    description: "Ek record ki poori detail id se (list_my_records se mili hui id). Lead ke sath uski recent attempts bhi aati hain.",
    input_schema: {
      type: "object",
      properties: {
        collection: { type: "string", enum: collectionNames },
        id: { type: "string" },
      },
      required: ["collection", "id"],
    },
  },
];

function pickCollection(name, user) {
  const col = adapter.collections[name];
  if (!col) throw new Error(`Unknown collection: ${name}`);
  if (col.allowedRoles && !col.allowedRoles.includes(user.role)) {
    throw new Error("Is role ko is data ka access nahi hai.");
  }
  return col;
}

async function runTool(name, input, user) {
  switch (name) {
    case "get_my_summary":
      return adapter.getSummary(user);

    case "get_performance":
      return adapter.getPerformance(user, { period: input.period || "today" });

    case "list_my_records": {
      const col = pickCollection(input.collection, user);
      const limit = Math.min(Math.max(parseInt(input.limit, 10) || 10, 1), 25);
      const rows = await col.list(user, {
        status: input.status,
        search: input.search ? String(input.search).slice(0, 100) : undefined,
        dateFrom: input.date_from,
        dateTo: input.date_to,
        limit,
      });
      return { collection: input.collection, count: rows.length, rows };
    }

    case "get_my_record": {
      const col = pickCollection(input.collection, user);
      const row = await col.get(user, String(input.id));
      return row || { message: "Record nahi mila (ya ye aapko nazar nahi aata)." };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

module.exports = { toolDefinitions, runTool };
