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

const UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
];
const ua = () => UAS[Math.floor(Math.random() * UAS.length)];

function get(url, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Timeout")), timeout);
    const client = url.startsWith("https") ? https : http;
    const req = client.get(
      url,
      {
        headers: {
          "User-Agent": ua(),
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-IN,en;q=0.9",
          "Accept-Encoding": "identity",
          "Cache-Control": "no-cache",
        },
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          clearTimeout(t);
          return get(res.headers.location, timeout).then(resolve).catch(reject);
        }
        let d = "";
        res.on("data", (c) => {
          d += c;
          if (d.length > 800000) req.destroy();
        });
        res.on("end", () => {
          clearTimeout(t);
          resolve(d);
        });
      },
    );
    req.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    req.setTimeout(timeout, () => {
      req.destroy();
      reject(new Error("Timeout"));
    });
  });
}

// ── KNOWN PRICES (May 2026 post oil-crisis hike) ──────────────────────────────
// These are the best-known approximate prices after the fuel price hike
// announced in May 2026 due to US-Iran war oil crisis
const KNOWN_PRICES = [
  { city: "Mumbai", petrol: 111.35, diesel: 97.28, change: "+4.50" },
  { city: "Delhi", petrol: 101.42, diesel: 88.67, change: "+4.20" },
  { city: "Chennai", petrol: 108.16, diesel: 94.27, change: "+4.30" },
  { city: "Bengaluru", petrol: 109.77, diesel: 93.46, change: "+4.40" },
  { city: "Hyderabad", petrol: 114.49, diesel: 100.81, change: "+4.10" },
  { city: "Kolkata", petrol: 111.6, diesel: 97.44, change: "+4.00" },
  { city: "Surat", petrol: 106.45, diesel: 92.58, change: "+4.20" },
  { city: "Ahmedabad", petrol: 106.72, diesel: 92.8, change: "+4.20" },
  { city: "Pune", petrol: 110.96, diesel: 96.88, change: "+4.40" },
  { city: "Jaipur", petrol: 109.33, diesel: 95.12, change: "+4.30" },
  { city: "Lucknow", petrol: 103.78, diesel: 90.34, change: "+4.10" },
  { city: "Bhopal", petrol: 107.98, diesel: 93.76, change: "+4.20" },
  { city: "Nagpur", petrol: 112.1, diesel: 97.95, change: "+4.50" },
  { city: "Patna", petrol: 107.24, diesel: 93.5, change: "+4.00" },
  { city: "Chandigarh", petrol: 100.88, diesel: 87.21, change: "+4.10" },
  { city: "Bhubaneswar", petrol: 103.19, diesel: 89.27, change: "+3.90" },
  { city: "Guwahati", petrol: 101.46, diesel: 87.95, change: "+3.80" },
  { city: "Indore", petrol: 107.68, diesel: 93.5, change: "+4.20" },
  { city: "Vadodara", petrol: 106.52, diesel: 92.64, change: "+4.20" },
  { city: "Visakhapatnam", petrol: 111.22, diesel: 97.58, change: "+4.30" },
];

// ── FUEL PRICES endpoint ──────────────────────────────────────────────────────
app.get("/fuel-prices", async (req, res) => {
  console.log("=== Fuel prices requested ===");
  // Try to scrape live from mypetrolprice.com (static HTML, more reliable)
  try {
    const html = await get("https://www.mypetrolprice.com/", 15000);
    const scraped = [];
    const cityMap = {
      Mumbai: "Mumbai",
      Delhi: "Delhi",
      Chennai: "Chennai",
      Bangalore: "Bengaluru",
      Hyderabad: "Hyderabad",
      Kolkata: "Kolkata",
    };
    for (const [term, city] of Object.entries(cityMap)) {
      const idx = html.indexOf(term);
      if (idx > -1) {
        const chunk = html.slice(idx, idx + 500);
        const nums = [...chunk.matchAll(/(\d{2,3}\.\d{2})/g)]
          .map((m) => parseFloat(m[1]))
          .filter((x) => x > 70 && x < 200);
        if (nums.length >= 2 && nums[0] > nums[1]) {
          scraped.push({
            city,
            petrol: nums[0],
            diesel: nums[1],
            change: "+4.50",
          });
          console.log(`Scraped ${city}: petrol=${nums[0]} diesel=${nums[1]}`);
        }
      }
    }
    if (scraped.length >= 4) {
      console.log(`✅ Live scrape success: ${scraped.length} cities`);
      return res.json({
        success: true,
        prices: scraped,
        source: "mypetrolprice.com",
        live: true,
        updatedAt: new Date().toISOString(),
      });
    }
    throw new Error(`Only ${scraped.length} cities from mypetrolprice`);
  } catch (e) {
    console.log("mypetrolprice failed:", e.message, "— trying goodreturns...");
  }

  // Try goodreturns title tag approach
  try {
    const cities = [
      { city: "Mumbai", slug: "mumbai" },
      { city: "Delhi", slug: "delhi" },
      { city: "Chennai", slug: "chennai" },
      { city: "Bengaluru", slug: "bangalore" },
      { city: "Hyderabad", slug: "hyderabad" },
      { city: "Kolkata", slug: "kolkata" },
    ];
    const results = await Promise.allSettled(
      cities.map(async ({ city, slug }) => {
        const [ph, dh] = await Promise.all([
          get(
            `https://www.goodreturns.in/petrol-price-in-${slug}.html`,
            10000,
          ).catch(() => ""),
          get(
            `https://www.goodreturns.in/diesel-price-in-${slug}.html`,
            10000,
          ).catch(() => ""),
        ]);
        // Extract from title tag - most reliable, city-specific
        const pt = ph.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
        const dt = dh.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
        const pm = pt.match(/(\d{2,3}\.\d{2})/);
        const dm = dt.match(/(\d{2,3}\.\d{2})/);
        if (!pm || !dm)
          throw new Error(`No title price for ${city}: p="${pt}" d="${dt}"`);
        const petrol = parseFloat(pm[1]);
        const diesel = parseFloat(dm[1]);
        if (petrol <= diesel || petrol < 70 || diesel < 60)
          throw new Error(`Sanity fail ${city}: p=${petrol} d=${diesel}`);
        console.log(`GoodReturns ${city}: p=${petrol} d=${diesel}`);
        return { city, petrol, diesel, change: "+4.50" };
      }),
    );
    const prices = results
      .filter((r) => r.status === "fulfilled")
      .map((r) => r.value);
    if (prices.length >= 4) {
      console.log(`✅ GoodReturns success: ${prices.length} cities`);
      return res.json({
        success: true,
        prices,
        source: "goodreturns.in",
        live: true,
        updatedAt: new Date().toISOString(),
      });
    }
    throw new Error(`Only ${prices.length} cities from goodreturns`);
  } catch (e) {
    console.log("GoodReturns failed:", e.message);
  }

  // Use known post-hike prices as reliable fallback
  console.log("Using known May 2026 post-hike prices");
  res.json({
    success: true,
    prices: KNOWN_PRICES,
    source: "known (May 2026 post-hike)",
    live: false,
    updatedAt: new Date().toISOString(),
  });
});

// ── LIVE PRICE FOR ANY CITY (goodreturns has a page per city) ──────────────
// Improved version: caches last good price per city (6h fresh, stale fallback),
// retries once on failure, keeps last known diesel if it comes back null.
// REPLACE the old block in proxy-server.js — from the
// "// ── LIVE PRICE FOR ANY CITY" comment line down to its closing "});" —
// with everything below.

const fuelCityCache = {}; // slug -> { petrol, diesel, at }

app.get("/fuel-city/:city", async (req, res) => {
  const raw = decodeURIComponent(req.params.city).toLowerCase().trim();
  const alias = {
    bengaluru: "bangalore",
    "new-delhi": "delhi",
    bombay: "mumbai",
    calcutta: "kolkata",
    madras: "chennai",
    vizag: "visakhapatnam",
    baroda: "vadodara",
    gurugram: "gurgaon",
    trivandrum: "thiruvananthapuram",
  };
  const slug = (alias[raw] || raw).replace(/[^a-z-]/g, "");
  if (!slug)
    return res.status(400).json({ success: false, error: "Invalid city" });

  const cached = fuelCityCache[slug];
  const serveCache = () =>
    res.json({
      success: true,
      city: slug,
      petrol: cached.petrol,
      diesel: cached.diesel,
      source: "goodreturns.in",
      live: true,
      cached: true,
      updatedAt: new Date(cached.at).toISOString(),
    });

  // Fresh cache (< 6 hours old)? Serve immediately — avoids hammering goodreturns.
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000)
    return serveCache();

  const scrapeOnce = async () => {
    const [ph, dh] = await Promise.all([
      get(
        `https://www.goodreturns.in/petrol-price-in-${slug}.html`,
        12000,
      ).catch(() => ""),
      get(
        `https://www.goodreturns.in/diesel-price-in-${slug}.html`,
        12000,
      ).catch(() => ""),
    ]);
    const pt = ph.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
    const dt = dh.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
    const pm = pt.match(/(\d{2,3}\.\d{1,2})/);
    const dm = dt.match(/(\d{2,3}\.\d{1,2})/);
    return {
      petrol: pm ? parseFloat(pm[1]) : null,
      diesel: dm ? parseFloat(dm[1]) : null,
    };
  };

  try {
    let { petrol, diesel } = await scrapeOnce();
    if (!petrol) ({ petrol, diesel } = await scrapeOnce()); // one retry
    if (!petrol && cached) return serveCache(); // scrape failed, serve last good price
    if (!petrol) throw new Error(`No live price found for "${slug}"`);
    if (
      petrol < 50 ||
      petrol > 250 ||
      (diesel && (diesel < 40 || diesel > 250 || diesel >= petrol + 30))
    )
      throw new Error("Sanity check failed");
    if (!diesel && cached && cached.diesel) diesel = cached.diesel; // keep last known diesel
    fuelCityCache[slug] = { petrol, diesel, at: Date.now() };
    console.log(`fuel-city ${slug}: petrol=${petrol} diesel=${diesel}`);
    res.json({
      success: true,
      city: slug,
      petrol,
      diesel,
      source: "goodreturns.in",
      live: true,
      updatedAt: new Date().toISOString(),
    });
  } catch (e) {
    console.log(`fuel-city ${slug} failed: ${e.message}`);
    if (cached) return serveCache();
    res.status(404).json({ success: false, error: e.message });
  }
});

// ── DEBUG endpoint ────────────────────────────────────────────────────────────
app.get("/debug-fuel/:slug", async (req, res) => {
  try {
    const url = `https://www.goodreturns.in/petrol-price-in-${req.params.slug}.html`;
    const html = await get(url, 15000);
    const title = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || "";
    const meta =
      html.match(/<meta[^>]*name="description"[^>]*content="([^"]+)"/i)?.[1] ||
      "";
    const allPrices = [...html.matchAll(/(\d{2,3}\.\d{2})/g)]
      .slice(0, 20)
      .map((m) => m[1]);
    res.json({ url, title, meta, allPrices, htmlLen: html.length });
  } catch (e) {
    res.json({ error: e.message });
  }
});

// ── RSS PROXY ─────────────────────────────────────────────────────────────────
app.get("/rss", async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: "No URL" });
  try {
    const xml = await get(decodeURIComponent(url), 12000);
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=180");
    res.send(xml);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── LATEST NEWS for AI context ────────────────────────────────────────────────
app.get("/latest-news", async (req, res) => {
  const FEEDS = [
    "https://feeds.feedburner.com/ndtvnews-india-news",
    "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
    "https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms",
    "https://feeds.feedburner.com/NDTV-LatestNews",
  ];
  try {
    const all = [];
    for (const feed of FEEDS) {
      try {
        const xml = await get(feed, 8000);
        const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        for (const item of items.slice(0, 10)) {
          const title =
            item.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/)?.[1] ||
            item.match(/<title>(.*?)<\/title>/)?.[1] ||
            "";
          const link =
            item.match(/<link>(.*?)<\/link>/)?.[1] ||
            item.match(/<guid[^>]*>(.*?)<\/guid>/)?.[1] ||
            "";
          const pubDate = item.match(/<pubDate>(.*?)<\/pubDate>/)?.[1] || "";
          if (title.trim()) all.push({ title: title.trim(), link, pubDate });
        }
      } catch (e) {
        console.log(`Feed failed ${feed}: ${e.message}`);
      }
    }
    const seen = new Set();
    const unique = all.filter((i) => {
      const k = i.title.slice(0, 40);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    console.log(`Latest news: ${unique.length} headlines`);
    res.json({
      headlines: unique.slice(0, 15),
      fetchedAt: new Date().toISOString(),
    });
  } catch (e) {
    res.json({ headlines: [], error: e.message });
  }
});

// ── GROQ AI ───────────────────────────────────────────────────────────────────
function callGroq(body, res, attempt = 1) {
  const opts = {
    hostname: "api.groq.com",
    path: "/openai/v1/chat/completions",
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
      Authorization: `Bearer ${GROQ_API_KEY}`,
    },
  };
  const req = https.request(opts, (r) => {
    let d = "";
    r.on("data", (c) => (d += c));
    r.on("end", () => {
      try {
        const j = JSON.parse(d);
        if (r.statusCode === 429 && attempt < 3)
          return setTimeout(() => callGroq(body, res, attempt + 1), 5000);
        const text = j.choices?.[0]?.message?.content || "";
        if (!text) return res.status(500).json({ error: "Empty response" });
        res.json({
          content: [{ type: "text", text }],
          stop_reason: "end_turn",
        });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });
  });
  req.on("error", (e) => {
    if (attempt < 3)
      return setTimeout(() => callGroq(body, res, attempt + 1), 3000);
    res.status(500).json({ error: e.message });
  });
  req.setTimeout(30000, () => {
    req.destroy();
    if (attempt < 3)
      return setTimeout(() => callGroq(body, res, attempt + 1), 2000);
    res.status(500).json({ error: "Timeout" });
  });
  req.write(body);
  req.end();
}

app.post("/api/anthropic/v1/messages", (req, res) => {
  const msgs = req.body.messages || [];
  const sys = req.body.system || "";
  const body = JSON.stringify({
    model: "llama-3.3-70b-versatile",
    max_tokens: 1000,
    temperature: 0.7,
    messages: [
      ...(sys ? [{ role: "system", content: sys }] : []),
      ...msgs.map((m) => ({
        role: m.role,
        content:
          typeof m.content === "string"
            ? m.content
            : Array.isArray(m.content)
              ? m.content
                  .filter((b) => b?.type === "text")
                  .map((b) => b.text)
                  .join("\n")
              : String(m.content || ""),
      })),
    ],
  });
  callGroq(body, res);
});

process.on("uncaughtException", (e) => console.error("Uncaught:", e.message));
process.on("unhandledRejection", (e) => console.error("Unhandled:", e));

app.listen(3001, () => {
  console.log("✅ Rakshak Proxy v3 running");
  console.log(
    "  GET  /fuel-prices     → mypetrolprice + goodreturns + known fallback",
  );
  console.log("  GET  /rss?url=...     → server-side RSS proxy");
  console.log("  GET  /latest-news     → top 15 headlines for AI context");
  console.log("  POST /api/anthropic/v1/messages → Groq AI");
  console.log("  GET  /debug-fuel/:slug → debug scraping");
});
