import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectScorecard } from "./collect.js";
import { loadConfig } from "./config.js";
import type { Scorecard } from "./jlp.js";
import { renderPage } from "./render.js";

loadEnv(join(dirname(fileURLToPath(import.meta.url)), "..", ".env"));

const config = loadConfig();
const styles = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "public", "styles.css"));
const TTL_MS = 20_000;

let cache: { at: number; scorecard: Scorecard } | null = null;
let pending: Promise<Scorecard> | null = null;

async function scorecard(fresh: boolean): Promise<Scorecard> {
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.scorecard;
  if (!fresh && pending) return pending;
  pending = collectScorecard()
    .then((value) => {
      cache = { at: Date.now(), scorecard: value };
      pending = null;
      return value;
    })
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  try {
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === "/styles.css") {
      res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache" });
      res.end(styles);
      return;
    }
    if (url.pathname === "/api/scorecard") {
      const body = JSON.stringify(await scorecard(url.searchParams.get("fresh") === "1"), jsonReplacer, 2);
      res.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(body);
      return;
    }
    if (url.pathname === "/") {
      const page = renderPage(await scorecard(url.searchParams.get("fresh") === "1"));
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      res.end(page);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request failed.";
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end(message);
  }
});

server.listen(config.port, "0.0.0.0", () => {
  console.log(`MERIDIAN Vault Exit Check at http://127.0.0.1:${config.port}`);
});

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function loadEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
