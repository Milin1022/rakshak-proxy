const express = require("express");
const https = require("https");

const app = express();
const GROQ_API_KEY = process.env.GROQ_API_KEY;

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

app.use(express.json({ limit: "10mb" }));

// ── Helper: fetch URL server-side (no CORS) ──────────────────────────────────
function fetchURL(url, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout")), timeout);
    https.get(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; RakshakBot/1.0)" } }, (res) => {
      let data = "";
      res.on("data", chunk => data += chunk);
      res.on("end", () => { clearTimeout(timer); resolve(data); });
    }).on("error", e => { clearTimeout(timer); reject(e); });
  });
}

// ── FUEL PRICES endpoint ──────────────────────────────────────────────────────
app.get("/fuel-prices", async (req, res) => {
  const CITIES = [
    { city: "Mumbai",    petrol: "petrol-price-in-mumbai",    diesel: "diesel-price-in-mumbai" },
    { city: "Delhi",     petrol: "petrol-price-in-delhi",     diesel: "diesel-price-in-delhi" },
    { city: "Chennai",   petrol: "petrol-price-in-chennai",   diesel: "diesel-price-in-chennai" },
    { city: "Bengaluru", petrol: "petrol-price-in-bangalore", diesel: "diesel-price-in-bangalore" },
    { city: "Hyderabad", petrol: "petrol-price-in-hyderabad", diesel: "diesel-price-in-hyderabad" },
    { city: "Kolkata",   petrol: "petrol-price-in-kolkata",   diesel: "diesel-price-in-kolkata" },
  ];

  const extractPrice = (html) => {
    // Multiple patterns to find price
    const patterns = [
      /₹\s*(\d{2,3}\.\d{2})/,
      /Rs\.?\s*(\d{2,3}\.\d{2})/i,
      /price[^0-9]{0,30}(\d{2,3}\.\d{2})/i,
      /(\d{2,3}\.\d{2})\s*per\s*litre/i,
      /today[^0-9]{0,50}(\d{2,3}\.\d{2})/i,
    ];
    for (const p of patterns) {
      const m = html.match(p);
      if (m) {
        const v = parseFloat(m[1]);
        if (v > 70 && v < 200) return v;
      }
    }
    return null;
  };

  try {
    const results = await Promise.allSettled(
      CITIES.map(async ({ city, petrol: pSlug, diesel: dSlug }) => {
        const [pHtml, dHtml] = await Promise.all([
          fetchURL(`https://www.goodreturns.in/${pSlug}.html`),
          fetchURL(`https://www.goodreturns.in/${dSlug}.html`),
        ]);
        const petrolPrice = extractPrice(pHtml);
        const dieselPrice = extractPrice(dHtml);
        if (!petrolPrice || !dieselPrice) throw new Error(`No price for ${city}`);
        return { city, petrol: petrolPrice, diesel: dieselPrice, change: "+0.00" };
      })
    );

    const prices = results
      .filter(r => r.status === "fulfilled")
      .map(r => r.value);

    if (prices.length >= 3) {
      console.log(`✅ Fuel prices fetched: ${prices.length} cities`);
      return res.json({ success: true, prices, source: "goodreturns.in", updatedAt: new Date().toISOString() });
    }

    // Fallback: try main petrol page
    const mainHtml = await fetchURL("https://www.goodreturns.in/petrol-price.html");
    const cityAliases = {
      "Mumbai": ["Mumbai"], "Delhi": ["Delhi", "New Delhi"],
      "Chennai": ["Chennai"], "Bengaluru": ["Bengaluru", "Bangalore"],
      "Hyderabad": ["Hyderabad"], "Kolkata": ["Kolkata", "Calcutta"],
    };
    const fallback = [];
    for (const [city, aliases] of Object.entries(cityAliases)) {
      let idx = -1;
      for (const a of aliases) { idx = mainHtml.indexOf(a); if (idx > -1) break; }
      if (idx > -1) {
        const chunk = mainHtml.slice(Math.max(0, idx - 50), idx + 400);
        const matches = [...chunk.matchAll(/(\d{2,3}\.\d{2})/g)]
          .map(m => parseFloat(m[1])).filter(x => x > 70 && x < 200);
        if (matches.length >= 2) {
          fallback.push({ city, petrol: matches[0], diesel: matches[1], change: "+0.00" });
        }
      }
    }

    if (fallback.length >= 3) {
      return res.json({ success: true, prices: fallback, source: "goodreturns.in", updatedAt: new Date().toISOString() });
    }

    throw new Error("Could not extract prices");
  } catch (e) {
    console.error("Fuel price fetch error:", e.message);
    res.status(500).json({ success: false, error: e.message });
  }
});

// ── RSS PROXY endpoint (server-side fetch, no CORS) ───────────────────────────
app.get("/rss", async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: "No URL" });
  try {
    const xml = await fetchURL(decodeURIComponent(url));
    res.setHeader("Content-Type", "application/xml");
    res.send(xml);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── GROQ AI endpoint ──────────────────────────────────────────────────────────
function callGroq(groqBody, res, attempt = 1) {
  const options = {
    hostname: "api.groq.com",
    path: "/openai/v1/chat/completions",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(groqBody),
      "Authorization": `Bearer ${GROQ_API_KEY}`,
    },
  };
  const proxyReq = https.request(options, (proxyRes) => {
    let data = "";
    proxyRes.on("data", chunk => data += chunk);
    proxyRes.on("end", () => {
      try {
        const groqRes = JSON.parse(data);
        if (proxyRes.statusCode === 429 && attempt < 3) {
          console.log(`Rate limited. Retry ${attempt + 1} in 5s...`);
          return setTimeout(() => callGroq(groqBody, res, attempt + 1), 5000);
        }
        const text = groqRes.choices?.[0]?.message?.content || "";
        if (!text) return res.status(500).json({ error: "Empty Groq response" });
        console.log(`✅ Groq call success (attempt ${attempt})`);
        res.json({ content: [{ type: "text", text }], stop_reason: "end_turn" });
      } catch (e) {
        res.status(500).json({ error: "Parse error: " + e.message });
      }
    });
  });
  proxyReq.on("error", (e) => {
    if (attempt < 3) return setTimeout(() => callGroq(groqBody, res, attempt + 1), 3000);
    res.status(500).json({ error: "Network error: " + e.message });
  });
  proxyReq.setTimeout(30000, () => {
    proxyReq.destroy();
    if (attempt < 3) return setTimeout(() => callGroq(groqBody, res, attempt + 1), 2000);
    res.status(500).json({ error: "Timeout" });
  });
  proxyReq.write(groqBody);
  proxyReq.end();
}

app.post("/api/anthropic/v1/messages", (req, res) => {
  const messages = req.body.messages || [];
  const system = req.body.system || "";
  const groqBody = JSON.stringify({
    model: "llama-3.3-70b-versatile",
    max_tokens: 1000,
    temperature: 0.7,
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      ...messages.map(m => ({
        role: m.role,
        content: typeof m.content === "string" ? m.content
          : Array.isArray(m.content)
            ? m.content.filter(b => b && b.type === "text").map(b => b.text).join("\n")
            : String(m.content || "")
      }))
    ]
  });
  callGroq(groqBody, res);
});

process.on("uncaughtException", (err) => console.error("Uncaught:", err.message));
process.on("unhandledRejection", (err) => console.error("Unhandled:", err));

app.listen(3001, () => {
  console.log("✅ Rakshak Proxy running on port 3001");
  console.log("  → /api/anthropic/v1/messages  (AI chatbot)");
  console.log("  → /fuel-prices                (live fuel data)");
  console.log("  → /rss?url=...                (RSS proxy)");
});
