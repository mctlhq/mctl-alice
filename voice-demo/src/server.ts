import { readFile } from "node:fs/promises";
import http from "node:http";
import { parseTurn, renderReply } from "./dialogs.ts";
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

export const WEBHOOK_PATH = "/dialogs/demo";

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
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new BadRequest());
      }
    });
  });
}

export function createServer(skill: InterviewSkill, log: LogSink): http.Server {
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
      if (req.method === "POST" && path === WEBHOOK_PATH) {
        const turn = parseTurn(await readJson(req));
        if (!turn) throw new BadRequest();
        return send(res, 200, "application/json", JSON.stringify(renderReply(await skill.handle(turn, receivedAt))));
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
