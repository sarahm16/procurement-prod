// server.js — hosts one built frontend (the ops app or a portal) on an Azure
// Web App, and forwards /api to the API web app.
//
// Why forward instead of calling the API directly: the browser then only ever
// talks to this site, so the vendor portal's sign-in cookie is a same-site
// cookie and there's no CORS to set up. It's what Vite's dev proxy does
// locally.
//
// App settings on the web app:
//   API_URL   the API web app, e.g. https://nfc-api.azurewebsites.net (required)
//   PORT      set by Azure; 8080 locally
//
// The built app goes in ./public (copy your dist folder's contents there).
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createProxyMiddleware } from "http-proxy-middleware";

const API_URL = (process.env.API_URL || "").replace(/\/+$/, "");
if (!API_URL) {
  console.error("API_URL isn't set. Add it in the web app's settings, e.g. https://nfc-api.azurewebsites.net");
  process.exit(1);
}
const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);

// Health check for Azure (and you): GET /healthz
app.get("/healthz", (req, res) => res.json({ ok: true, api: API_URL }));

// /api/... → the API web app, untouched: same path, body streamed (uploads
// work), Set-Cookie passed back so cookies belong to this site.
app.use(
  createProxyMiddleware({
    target: API_URL,
    changeOrigin: true,
    pathFilter: "/api",
    xfwd: true,
    proxyTimeout: 120_000,
    on: {
      error: (err, req, res) => {
        console.error("API proxy error:", err.message);
        if (res.writeHead && !res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json" });
        }
        res.end(JSON.stringify({ error: "Can't reach the server right now. Try again in a minute." }));
      },
    },
  }),
);

// The built files. Hashed assets cache for a year; index.html never, so a
// new deploy shows up on the next load.
app.use(
  express.static(PUBLIC, {
    index: false,
    setHeaders: (res, file) => {
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    },
  }),
);

// Everything else is a page in the app (e.g. /work-orders/123 from an email).
app.get(/.*/, (req, res) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(PUBLIC, "index.html"));
});

app.listen(PORT, () => console.log(`Serving ${PUBLIC} on :${PORT}, /api → ${API_URL}`));
