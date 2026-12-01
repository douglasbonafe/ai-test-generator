// Static server for the fixture site. FIXTURE_BUG injects one defect, so CI can
// prove that the generated tests fail when the page is broken.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "site");
const BUGS = {
  "accepts-any-password": [" || password !== 'demo'", ""],
  "accepts-empty-fields": ["if (!email || !password) return fail('Email and password are required.');", ""],
  "silent-error": ["error.hidden = false;", ""],
  "broken-reset-link": ['href="/reset.html"', 'href="/missing.html"'],
  "no-welcome": ["Welcome, demo", "Error"],
};
const bug = process.env.FIXTURE_BUG;
if (bug && !BUGS[bug]) throw new Error(`Unknown FIXTURE_BUG: ${bug}`);

const files = { "/": "index.html", "/index.html": "index.html", "/reset.html": "reset.html" };
http
  .createServer((req, res) => {
    const name = files[new URL(req.url, "http://localhost").pathname];
    if (!name) return res.writeHead(404).end("not found");
    let html = fs.readFileSync(path.join(root, name), "utf8");
    if (bug && name === "index.html") {
      const [from, to] = BUGS[bug];
      if (!html.includes(from)) throw new Error(`Bug ${bug} no longer matches the fixture`);
      html = html.replace(from, to);
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  })
  .listen(Number(process.env.PORT || 43173), "127.0.0.1");
