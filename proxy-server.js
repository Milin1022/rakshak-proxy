const express = require("express");
const https = require("https");
const http = require("http");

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

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
];
const getUA = () => USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];

function fetchURL(url, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout")), timeout);
    const client = url.startsWith("https") ? https : http;
    const req = client.get(url, {
      headers: {
        "User-Agent": getUA(),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-IN,en;q=0.9",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
      }
    }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        clearTimeout(timer);
        return fetchURL(response.headers.location, timeout).then(resolve).catch(reject);
      }
      let data = "";
      response.on("data", chunk => { data += chunk; if (data.length > 600000) req.destroy(); });
      response.on("end", () => { clearTimeout(timer); resolve(data); });
    });
    req.on("error", e => { clearTimeout(timer); reject(e); });
    req.setTimeout(timeout, () => { req.destroy(); reject(new Error("Request timeout")); });
  });
}

function extractPriceFromPage(html, cityName) {
  if (!html || html.length < 200) return null;

  // Strategy 1: JSON-LD structured data
  const jsonLds = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const jld of jsonLds) {
    try {
      const raw = jld.replace(/<\/?script[^>]*>/gi, "").trim();
      const obj = JSON.parse(raw);
      const price = obj?.offers?.price || obj?.price;
      if (price) {
        const v = parseFloat(String(price).replace(/[^\d.]/g, ""));
        if (v > 70 && v < 200) { console.log(`JSON-LD ${cityName}: ${v}`); return v; }
      }
    } catch {}
  }

  // Strategy 2: Title tag (most reliable - always city-specific)
  const title = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
  const titlePrices = [...title.matchAll(/(\d{2,3}\.\d{2})/g)].map(m => parseFloat(m[1])).filter(x => x > 70 && x < 200);
  if (titlePrices.length > 0) { console.log(`Title ${cityName}: ${titlePrices[0]}`); return titlePrices[0]; }

  // Strategy 3: Meta description
  const meta = html.match(/content="[^"]*?(\d{2,3}\.\d{2})[^"]*?(?:per litre|litre|liter|petrol|diesel)/i)?.[1];
  if (meta) {
    const v = parseFloat(meta);
    if (v > 70 && v < 200) { console.log(`Meta ${cityName}: ${v}`); return v; }
  }

  // Strategy 4: Look at the FIRST 5000 chars for a price near "today" or "rate"
  const top = html.slice(0, 5000);
  const todayIdx = top.toLowerCase().search(/today.{0,30}rate|rate.{0,30}today|current.{0,30}price/i);
  if (todayIdx > -1) {
    const zone = top.slice(todayIdx, todayIdx + 300);
    const prices = [...zone.matchAll(/(\d{2,3}\.\d{2})/g)].map(m => parseFloat(m[1])).filter(x => x > 70 && x < 200);
    if (prices.length > 0) { console.log(`Zone ${cityName}: ${prices[0]}`); return prices[0]; }
  }

  return null;
}

// ── FUEL PRICES ───────────────────────────────────────────────────────────────
app.get("/fuel-prices", async (req, res) => {
  console.log("=== Fuel prices requested ===");

  const STATIC = [
    { city: "Mumbai",    petrol: 111.35, diesel: 97.28,  change: "+4.50" },
    { city: "Delhi",     petrol: 101.42, diesel: 88.67,  change: "+4.20" },
    { city: "Chennai",   petrol: 108.16, diesel: 94.27,  change: "+4.30" },
    { city: "Bengaluru", petrol: 109.77, diesel: 93.46,  change: "+4.40" },
    { city: "Hyderabad", petrol: 114.49, diesel: 100.81, change: "+4.10" },
    { city: "Kolkata",   petrol: 111.60, diesel: 97.44,  change: "+4.00" },
  ];

  const CITIES = [
    { city: "Mumbai",    slug: "mumbai" },
    { city: "Delhi",     slug: "delhi" },
    { city: "Chennai",   slug: "chennai" },
    { city: "Bengaluru", slug: "bangalore" },
    { city: "Hyderabad", slug: "hyderabad" },
    { city: "Kolkata",   slug: "kolkata" },
  ];

  try {
    // Method 1: Individual city pages from goodreturns.in
    const results = await Promise.allSettled(
      CITIES.map(async ({ city, slug }) => {
        const [pHtml, dHtml] = await Promise.all([
          fetchURL(`https://www.goodreturns.in/petrol-price-in-${slug}.html`, 12000).catch(() => ""),
          fetchURL(`https://www.goodreturns.in/diesel-price-in-${slug}.html`, 12000).catch(() => ""),
        ]);
        const petrol = extractPriceFromPage(pHtml, `${city}-petrol`);
        const diesel = extractPriceFromPage(dHtml, `${city}-diesel`);
        console.log(`${city}: petrol=${petrol} diesel=${diesel}`);
        if (!petrol || !diesel) throw new Error(`Missing prices for ${city}`);
        if (petrol <= diesel) throw new Error(`Sanity fail for ${city}: p=${petrol} d=${diesel}`);
        return { city, petrol, diesel, change: "+4.50" };
      })
    );

    const prices = results.filter(r => r.status === "fulfilled").map(r => r.value);
    console.log(`City pages: ${prices.length} cities scraped`);

    if (prices.length >= 4) {
      return res.json({ success: true, prices, source: "goodreturns.in", updatedAt: new Date().toISOString() });
    }

    // Method 2: Main listing pages
    console.log("Trying main pages...");
    const [petrolHtml, dieselHtml] = await Promise.all([
      fetchURL("https://www.goodreturns.in/petrol-price.html", 15000).catch(() => ""),
      fetchURL("https://www.goodreturns.in/diesel-price.html", 15000).catch(() => ""),
    ]);

    const aliases = {
      "Mumbai":    ["Mumbai"],
      "Delhi":     ["Delhi", "New Delhi"],
      "Chennai":   ["Chennai"],
      "Bengaluru": ["Bengaluru", "Bangalore"],
      "Hyderabad": ["Hyderabad"],
      "Kolkata":   ["Kolkata"],
    };

    const mainPrices = [];
    for (const [city, terms] of Object.entries(aliases)) {
      let petrol = null, diesel = null;
      for (const term of terms) {
        if (!petrol && petrolHtml) {
          const idx = petrolHtml.indexOf(term);
          if (idx > -1) {
            const chunk = petrolHtml.slice(idx, idx + 600);
            const nums = [...chunk.matchAll(/(\d{2,3}\.\d{2})/g)].map(m => parseFloat(m[1])).filter(x => x > 70 && x < 200);
            if (nums.length) petrol = nums[0];
          }
        }
        if (!diesel && dieselHtml) {
          const idx = dieselHtml.indexOf(term);
          if (idx > -1) {
            const chunk = dieselHtml.slice(idx, idx + 600);
            const nums = [...chunk.matchAll(/(\d{2,3}\.\d{2})/g)].map(m => parseFloat(m[1])).filter(x => x > 70 && x < 200);
            if (nums.length) diesel = nums[0];
          }
        }
      }
      if (petrol && diesel && petrol > diesel) mainPrices.push({ city, petrol, diesel, change: "+4.50" });
    }

    console.log(`Main pages: ${mainPrices.length} cities`);
    if (mainPrices.length >= 3) {
      return res.json({ success: true, prices: mainPrices, source: "goodreturns.in (list)", updatedAt: new Date().toISOString() });
    }

    // Static fallback
    console.log("Using static fallback");
    res.json({ success: true, prices: STATIC, source: "estimated (May 2026)", updatedAt: new Date().toISOString() });

  } catch (e) {
    console.error("Fuel error:", e.message);
    res.json({ success: true, prices: STATIC, source: "estimated (error)", updatedAt: new Date().toISOString() });
  }
});

// Debug endpoint
app.get("/debug-fuel/:slug", async (req, res) => {
  try {
    const url = `https://www.goodreturns.in/petrol-price-in-${req.params.slug}.html`;
    const html = await fetchURL(url, 15000);
    const title = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
    const meta = html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i)?.[1] || "";
    const allPrices = [...html.matchAll(/(\d{2,3}\.\d{2})/g)].slice(0, 15).map(m => m[1]);
    res.json({ url, title, meta, allPrices, htmlLen: html.length, preview: html.slice(0, 3000) });
  } catch (e) { res.json({ error: e.message }); }
});

// ── RSS PROXY ─────────────────────────────────────────────────────────────────
app.get("/rss", async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: "No URL" });
  try {
    const xml = await fetchURL(decodeURIComponent(url), 12000);
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=180");
    res.send(xml);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── LATEST NEWS for AI context ────────────────────────────────────────────────
app.get("/latest-news", async (req, res) => {
  const FEEDS = [
    "https://feeds.feedburner.com/ndtvnews-india-news",
    "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms",
  ];
  try {
    const all = [];
    for (const feed of FEEDS) {
      try {
        const xml = await fetchURL(feed, 8000);
        const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        for (const item of items.slice(0, 8)) {
          const title = item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/)?.[1]
            || item.match(/<title>(.*?)<\/title>/)?.[1] || "";
          const link = item.match(/<link>(.*?)<\/link>/)?.[1] || "";
          if (title.trim()) all.push({ title: title.trim(), link });
        }
      } catch {}
    }
    const seen = new Set();
    const unique = all.filter(i => { const k = i.title.slice(0, 40); if (seen.has(k)) return false; seen.add(k); return true; });
    res.json({ headlines: unique.slice(0, 10), fetchedAt: new Date().toISOString() });
  } catch (e) { res.json({ headlines: [], error: e.message }); }
});

// ── GROQ AI ───────────────────────────────────────────────────────────────────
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
          return setTimeout(() => callGroq(groqBody, res, attempt + 1), 5000);
        }
        const text = groqRes.choices?.[0]?.message?.content || "";
        if (!text) return res.status(500).json({ error: "Empty response" });
        res.json({ content: [{ type: "text", text }], stop_reason: "end_turn" });
      } catch (e) { res.status(500).json({ error: e.message }); }
    });
  });
  proxyReq.on("error", (e) => {
    if (attempt < 3) return setTimeout(() => callGroq(groqBody, res, attempt + 1), 3000);
    res.status(500).json({ error: e.message });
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
          : Array.isArray(m.content) ? m.content.filter(b => b?.type === "text").map(b => b.text).join("\n")
          : String(m.content || "")
      }))
    ]
  });
  callGroq(groqBody, res);
});

process.on("uncaughtException", err => console.error("Uncaught:", err.message));
process.on("unhandledRejection", err => console.error("Unhandled:", err));

app.listen(3001, () => {
  console.log("✅ Rakshak Proxy v2 running");
  console.log("  POST /api/anthropic/v1/messages");
  console.log("  GET  /fuel-prices");
  console.log("  GET  /rss?url=...");
  console.log("  GET  /latest-news");
  console.log("  GET  /debug-fuel/:slug");
});
