import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { parseTurn, renderReply } from "./dialogs.ts";
import { hasDuplicateKeys } from "./json.ts";
import { logLine, type LogSink } from "./log.ts";
import type { InterviewSkill } from "./skill.ts";

const BODY_LIMIT = 64 * 1024;
const BODY_TIMEOUT_MS = 1_000;

/** Local pages. Each file carries its own policy that forbids requests and form submission where none are needed. */
const PAGES: Record<string, string> = {
  "/": "simulator.html",
  "/pilot": "pilot.html",
  "/report": "report.html",
};

/**
 * Dialogs requests are not signed, and everything inside one, the user id
 * included, is written by the caller. The last path segment is therefore the
 * credential: only a caller that knows it may speak for a conversation.
 */
export const webhookPath = (secret: string) => `/dialogs/${secret}`;

const sha256 = (value: string) => createHash("sha256").update(value).digest();

/** Browsers leave out the port when it is the default one of HTTP. */
export function isLocalHost(header: string | undefined, port: number | undefined): boolean {
  return ["127.0.0.1", "localhost"].some((host) => header === `${host}:${port}` || (port === 80 && header === host));
}

class BadRequest extends Error {}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => reject(new BadRequest()), BODY_TIMEOUT_MS);
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        req.pause();
        reject(new BadRequest());
      } else chunks.push(chunk);
    });
    req.on("error", reject);
    req.on("close", () => clearTimeout(timer));
    req.on("end", () => {
      clearTimeout(timer);
      try {
        // Broken UTF-8 is refused: replacing the bad bytes could turn a known
        // field, such as the safety flag, into an unknown one.
        const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
        const body = JSON.parse(text);
        if (hasDuplicateKeys(text)) reject(new BadRequest());
        else resolve(body);
      } catch {
        reject(new BadRequest());
      }
    });
  });
}

export function createServer(skill: InterviewSkill, log: LogSink, secret: string): http.Server {
  if (!/^[A-Za-z0-9_-]{16,}$/.test(secret)) throw new Error("the webhook secret must have at least 16 URL-safe characters");
  const expected = sha256(webhookPath(secret));
  const send = (res: http.ServerResponse, status: number, type: string, body: string | Buffer): void => {
    res.writeHead(status, {
      "Content-Type": `${type}; charset=utf-8`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(status === 400 ? { Connection: "close" } : {}),
    });
    res.end(body);
  };

  const server = http.createServer(async (req, res) => {
    const receivedAt = Date.now();
    const path = (req.url ?? "/").split("?")[0];
    try {
      // A page elsewhere can point its own host name at this address (DNS
      // rebinding) and read the answers; its requests still carry that name.
      if (!isLocalHost(req.headers.host, req.socket.localPort)) {
        return send(res, 403, "text/plain", "Forbidden");
      }
      if (req.method === "POST" && timingSafeEqual(sha256(path), expected)) {
        const turn = parseTurn(await readJson(req));
        if (!turn) throw new BadRequest();
        const reply = await skill.handle(turn, receivedAt);
        res.once("finish", () => skill.delivered(turn, reply));
        return send(res, 200, "application/json", JSON.stringify(renderReply(reply)));
      }
      if (req.method === "GET" && path === "/stats") {
        return send(res, 200, "application/json", JSON.stringify(skill.stats(), null, 2));
      }
      if (req.method === "GET" && Object.hasOwn(PAGES, path)) {
        return send(res, 200, "text/html", await readFile(new URL(`../web/${PAGES[path]}`, import.meta.url)));
      }
      send(res, 404, "text/plain", "Not found");
    } catch (error) {
      const bad = error instanceof BadRequest;
      log(logLine({ event: "rejected", outcome: bad ? "bad_request" : "internal_error" }));
      if (!res.headersSent) send(res, bad ? 400 : 500, "text/plain", bad ? "Bad request" : "Internal error");
    }
  });
  const sweep = setInterval(() => skill.expire(), 30_000);
  sweep.unref();
  server.on("close", () => clearInterval(sweep));
  return server;
}
