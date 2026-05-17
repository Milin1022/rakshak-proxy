const express = require("express");
const https = require("https");

const app = express();
const GROQ_API_KEY = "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"; // paste your key

app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

app.use(express.json({ limit: "10mb" }));

app.post("/api/anthropic/v1/messages", (req, res) => {
  // Convert Anthropic format to Groq format
  const messages = req.body.messages || [];
  const system = req.body.system || "";

  const groqBody = JSON.stringify({
    model: "llama-3.3-70b-versatile",
    max_tokens: 1000,
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      ...messages.map(m => ({
        role: m.role,
        content: typeof m.content === "string"
          ? m.content
          : m.content.filter(b => b.type === "text").map(b => b.text).join("\n")
      }))
    ]
  });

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
        // Convert Groq response back to Anthropic format
        const text = groqRes.choices?.[0]?.message?.content || "";
        res.json({
          content: [{ type: "text", text }],
          stop_reason: "end_turn"
        });
      } catch(e) {
        res.status(500).json({ error: "Parse error" });
      }
    });
  });

  proxyReq.on("error", (e) => {
    res.status(500).json({ error: e.message });
  });

  proxyReq.write(groqBody);
  proxyReq.end();
});

app.listen(3001, () => console.log("✅ Proxy running on http://localhost:3001"));