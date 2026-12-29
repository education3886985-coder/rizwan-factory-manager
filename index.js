const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Password"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders }
  });
}

async function authorized(request, env) {
  const configured = env.APP_PASSWORD;
  if (!configured) return true; // Set APP_PASSWORD in Cloudflare for private access.
  return request.headers.get("X-App-Password") === configured;
}

async function ensureTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS lots (
    lot_no TEXT PRIMARY KEY,
    master_name TEXT DEFAULT '',
    cut_date TEXT DEFAULT '',
    worker_name TEXT NOT NULL DEFAULT '',
    made_date TEXT DEFAULT '',
    pieces INTEGER DEFAULT 0,
    rate_per_piece REAL DEFAULT 0,
    status TEXT DEFAULT 'कारीगर के पास',
    notes TEXT DEFAULT '',
    photo_data TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
  // Existing database table may have been created earlier without photo_data.
  try {
    await db.prepare("ALTER TABLE lots ADD COLUMN photo_data TEXT DEFAULT ''").run();
  } catch (e) {
    // Ignore only the expected duplicate-column case; surface other schema errors.
    if (!String(e.message || e).toLowerCase().includes("duplicate column")) throw e;
  }
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS account_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_date TEXT NOT NULL,
      earned REAL NOT NULL DEFAULT 0,
      received REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (url.pathname.startsWith("/api/")) {
      if (!env.DB) return json({ error: "D1 database binding 'DB' is missing." }, 500);
      if (url.pathname === "/api/login" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        if (!env.APP_PASSWORD || body.password === env.APP_PASSWORD) {
          return json({ ok: true });
        }
        return json({ error: "गलत पासवर्ड" }, 401);
      }
      if (!(await authorized(request, env))) return json({ error: "पासवर्ड सही नहीं है।" }, 401);

      try {
        await ensureTable(env.DB);
if (url.pathname === "/api/account" && request.method === "GET") {
  const result = await env.DB.prepare(
    "SELECT * FROM account_entries ORDER BY entry_date DESC, id DESC"
  ).all();

  return json({ entries: result.results || [] });
}

if (url.pathname === "/api/account" && request.method === "POST") {
  const b = await request.json();
  const earned = Number(b.earned);
  const received = Number(b.received);

  if (!b.date || !Number.isFinite(earned) ||
      !Number.isFinite(received) || earned < 0 || received < 0) {
    return json({ error: "Please enter valid details" }, 400);
  }

  await env.DB.prepare(
    "INSERT INTO account_entries (entry_date, earned, received, notes) VALUES (?, ?, ?, ?)"
  ).bind(b.date, earned, received, String(b.notes || "")).run();

  return json({ ok: true, message: "Account entry saved" });
}
        if (url.pathname === "/api/lots" && request.method === "GET") {
          const q = (url.searchParams.get("q") || "").trim();
          let result;
          if (q) {
            result = await env.DB.prepare(
              `SELECT lot_no, master_name, cut_date, worker_name, made_date, pieces,
               rate_per_piece, status, notes, photo_data, created_at, updated_at
               FROM lots WHERE lot_no LIKE ? OR worker_name LIKE ? OR master_name LIKE ? OR CAST(pieces AS TEXT) = ?
               ORDER BY updated_at DESC LIMIT 200`
            ).bind("%" + q + "%", "%" + q + "%", "%" + q + "%", q).all();
          } else {
            result = await env.DB.prepare(
              `SELECT lot_no, master_name, cut_date, worker_name, made_date, pieces,
               rate_per_piece, status, notes, photo_data, created_at, updated_at
               FROM lots ORDER BY updated_at DESC LIMIT 200`
            ).all();
          }
          return json({ lots: result.results || [] });
        }

        if (url.pathname === "/api/lots" && request.method === "POST") {
          const b = await request.json();
          if (!b.lot_no || !String(b.lot_no).trim()) return json({ error: "लॉट नंबर जरूरी है।" }, 400);
          if (!b.worker_name || !String(b.worker_name).trim()) return json({ error: "कारीगर का नाम जरूरी है।" }, 400);
          const photo = b.photo_data || "";
          if (photo.length > 1500000) return json({ error: "फोटो बहुत बड़ी है। कृपया 1 MB से छोटी फोटो चुनें।" }, 413);
          await env.DB.prepare(`INSERT INTO lots
            (lot_no, master_name, cut_date, worker_name, made_date, pieces, rate_per_piece, status, notes, photo_data, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(lot_no) DO UPDATE SET
            master_name=excluded.master_name, cut_date=excluded.cut_date,
            worker_name=excluded.worker_name, made_date=excluded.made_date,
            pieces=excluded.pieces, rate_per_piece=excluded.rate_per_piece,
            status=excluded.status, notes=excluded.notes, photo_data=excluded.photo_data,
            updated_at=CURRENT_TIMESTAMP`
          ).bind(
            String(b.lot_no).trim(), b.master_name || "", b.cut_date || "",
            String(b.worker_name).trim(), b.made_date || "", Number(b.pieces || 0),
            Number(b.rate_per_piece || 0), b.status || "कारीगर के पास",
            b.notes || "", photo
          ).run();
          return json({ ok: true, message: "लॉट सेव हो गया।" });
        }

        const match = url.pathname.match(/^\/api\/lots\/(.+)$/);
        if (match && request.method === "DELETE") {
          await env.DB.prepare("DELETE FROM lots WHERE lot_no = ?").bind(decodeURIComponent(match[1])).run();
          return json({ ok: true });
        }
        return json({ error: "API route नहीं मिला।" }, 404);
      } catch (e) {
        return json({ error: "Database error: " + e.message }, 500);
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Factory Manager is ready. Configure the ASSETS binding.", { status: 200 });
  }
};
