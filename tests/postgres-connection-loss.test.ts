import { describe, it, expect, afterEach, vi } from "vitest";
import net from "node:net";
import pg from "pg";
import { PostgresStorage, PostgresTelemetryStorage } from "../src/storage/postgres-storage.js";

// Just enough of the Postgres wire protocol on loopback for the real pg driver,
// so a lost connection raises the events it raises in production.

function message(type: string, ...parts: Array<Buffer | string>): Buffer {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
const int = (value: number, bytes: 2 | 4) => {
  const b = Buffer.alloc(bytes);
  b.writeIntBE(value, 0, bytes);
  return b;
};
const readyForQuery = message("Z", "I");
const complete = message("C", "SELECT 1\0");
const countRow = Buffer.concat([
  message("T", int(1, 2), "n\0", int(0, 4), int(0, 2), int(25, 4), int(-1, 2), int(-1, 4), int(0, 2)),
  message("D", int(1, 2), int(1, 4), "0"),
]);
const adminShutdown = message("E", "SFATAL\0VFATAL\0C57P01\0Mterminating connection due to administrator command\0\0");

class FakePostgres {
  private sockets = new Set<net.Socket>();
  private server = net.createServer((socket) => this.serve(socket));
  /** Terminate the connection right after answering this statement, once. */
  terminateAfter: string | null = null;
  /** Terminate the next connection in the same packet as its handshake. */
  terminateOnConnect = false;
  port = 0;

  async listen(port = 0): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(port, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
  }

  get url(): string {
    return `postgres://test@127.0.0.1:${this.port}/test`;
  }

  terminateAll(): void {
    for (const socket of this.sockets) socket.end(adminShutdown);
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private serve(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    socket.on("error", () => {});
    let started = false;
    let buffer = Buffer.alloc(0);
    socket.on("data", (data) => {
      buffer = Buffer.concat([buffer, data]);
      if (!started) {
        if (buffer.length < 4 || buffer.length < buffer.readInt32BE(0)) return;
        buffer = buffer.subarray(buffer.readInt32BE(0));
        started = true;
        const handshake = Buffer.concat([message("R", int(0, 4)), readyForQuery]);
        if (this.terminateOnConnect) {
          this.terminateOnConnect = false;
          socket.end(Buffer.concat([handshake, adminShutdown]));
        } else socket.write(handshake);
      }
      while (buffer.length >= 5 && buffer.length > buffer.readInt32BE(1)) {
        const type = String.fromCharCode(buffer[0]);
        const text = buffer.subarray(5, 1 + buffer.readInt32BE(1)).toString();
        buffer = buffer.subarray(1 + buffer.readInt32BE(1));
        // Simple queries, and the parts of the extended protocol pg sends.
        if (type === "Q") {
          const answer = Buffer.concat([text.includes("count(*)") ? countRow : Buffer.alloc(0), complete, readyForQuery]);
          if (this.terminateAfter && text.startsWith(this.terminateAfter)) {
            this.terminateAfter = null;
            socket.end(Buffer.concat([answer, adminShutdown]));
          } else socket.write(answer);
        } else if (type === "P") socket.write(message("1"));
        else if (type === "B") socket.write(message("2"));
        else if (type === "D") socket.write(message("n"));
        else if (type === "E") socket.write(complete);
        else if (type === "S") socket.write(readyForQuery);
      }
    });
  }
}

const stores = [
  ["PostgresStorage", PostgresStorage],
  ["PostgresTelemetryStorage", PostgresTelemetryStorage],
] as const;

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step();
  vi.restoreAllMocks();
});

async function database(): Promise<FakePostgres> {
  const server = new FakePostgres();
  await server.listen();
  cleanup.push(() => server.close());
  return server;
}

function open<T extends PostgresStorage | PostgresTelemetryStorage>(store: T): T {
  cleanup.push(() => store.close());
  return store;
}

const logged = () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  return () => spy.mock.calls.map((call) => call.join(" "));
};

describe.each(stores)("%s connection loss", (name, Store) => {
  it("survives the server terminating an idle client and reconnects", async () => {
    const lines = logged();
    const server = await database();
    const store = open(new Store({ connectionString: server.url, ssl: false }));
    await store.ready();

    server.terminateAll();

    await vi.waitFor(() => expect(lines()).toContain(`❌ [${name}] connection error: 57P01`));
    // The code alone: the error object carries the client and its password.
    expect((console.error as any).mock.calls.every((call: unknown[]) => call.length === 1 && typeof call[0] === "string")).toBe(true);
    await expect((store as any).pool.query("SELECT 1")).resolves.toBeDefined();
  });

  it("recovers when the database is unreachable at startup", async () => {
    const lines = logged();
    const server = new FakePostgres();
    await server.listen();
    const { port } = server;
    await server.close();

    const store = open(new Store({ connectionString: server.url, ssl: false }));
    // Nobody awaits the startup attempt: it must not become an unhandled rejection.
    await vi.waitFor(() => expect(lines().some((l) => l.includes("Failed to initialize tables"))).toBe(true));
    await expect(store.ready()).rejects.toThrow("ECONNREFUSED");

    await server.listen(port);
    cleanup.unshift(() => server.close());
    await expect(store.ready()).resolves.toBeUndefined();
  });
});

it("shares one initialisation between the telemetry store and its user views", async () => {
  const query = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue({ rows: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  const store = new PostgresTelemetryStorage({ pool: { query, on: vi.fn() } as any });
  await expect(store.ready()).rejects.toThrow("down");

  await (store.forUser("a") as PostgresTelemetryStorage).ready();
  await (store.forUser("b") as PostgresTelemetryStorage).ready();
  await store.ready();

  expect(query).toHaveBeenCalledTimes(2);
});

describe.each(stores)("%s pools", (name, Store) => {
  it("listens on a pool passed in without a listener of its own", async () => {
    const lines = logged();
    const server = await database();
    const pool = new pg.Pool({ connectionString: server.url, ssl: false });
    const store = open(new Store({ pool }));
    await store.ready();

    server.terminateAll();

    await vi.waitFor(() => expect(lines()).toContain(`❌ [${name}] connection error: 57P01`));
    await expect(pool.query("SELECT 1")).resolves.toBeDefined();
  });
});

it("listens on the clients a passed pool already has, idle and checked out", async () => {
  const lines = logged();
  const server = await database();
  const pool = new pg.Pool({ connectionString: server.url, ssl: false });
  const held = await pool.connect();
  await pool.query("SELECT 1"); // leaves a second, idle client
  const store = open(new PostgresStorage({ pool }));
  await store.ready();

  server.terminateAll();

  // Both early clients, plus none lost: an unheard 'error' would end the run.
  try {
    await vi.waitFor(() => expect(lines().filter((l) => l.includes("connection error: 57P01")).length).toBeGreaterThanOrEqual(2));
  } finally {
    // pool.end() in teardown waits for every checked-out client.
    held.release();
  }
});

describe("connection lost while a client is checked out", () => {
  it("survives a shutdown arriving with the handshake of a new connection", async () => {
    const lines = logged();
    const server = await database();
    server.terminateOnConnect = true;
    const store = open(new PostgresStorage({ connectionString: server.url, ssl: false }));

    await expect(store.ready()).rejects.toThrow();
    await expect(store.ready()).resolves.toBeUndefined();
    expect(lines()).toContain("❌ [PostgresStorage] connection error: 57P01");
  });

  it("fails table initialisation, then succeeds on the next attempt", async () => {
    const lines = logged();
    const server = await database();
    server.terminateAfter = "BEGIN";
    const store = open(new PostgresStorage({ connectionString: server.url, ssl: false }));

    await expect(store.ready()).rejects.toThrow();
    await expect(store.ready()).resolves.toBeUndefined();
    expect(lines()).toContain("❌ [PostgresStorage] connection error: 57P01");
  });

  const operations: Array<[string, string, (url: string) => Promise<() => Promise<unknown>>]> = [
    ["deleteUser", "BEGIN", async (url) => {
      const store = open(new PostgresStorage({ connectionString: url, ssl: false }));
      await store.ready();
      return () => store.deleteUser("usr_1");
    }],
    ["a guide transaction", "BEGIN", async (url) => {
      const store = open(new PostgresStorage({ connectionString: url, ssl: false }));
      await store.ready();
      return () => store.saveBrowserTransaction("guide-grant:x", "{}", Date.now() + 60_000);
    }],
    ["insertSamples", "BEGIN", async (url) => {
      const store = open(new PostgresTelemetryStorage({ connectionString: url, ssl: false }));
      await store.ready();
      return () => store.insertSamples([{ deviceId: "d", deviceName: "n", metric: "power", value: 1, timestamp: 1 }]);
    }],
  ];

  it.each(operations)("rejects %s and keeps the process alive", async (_name, statement, prepare) => {
    const lines = logged();
    const server = await database();
    const run = await prepare(server.url);
    server.terminateAfter = statement;

    await expect(run()).rejects.toThrow();
    expect(lines().some((l) => l.includes("connection error: 57P01"))).toBe(true);
    await expect(run()).resolves.not.toThrow();
  });
});

describe("a ROLLBACK that fails too", () => {
  /** A pool whose client fails the first statement inside a transaction, then the ROLLBACK. */
  function brokenPool() {
    let failing = false;
    let inTransaction = false;
    const release = vi.fn();
    const query = vi.fn(async (text: string) => {
      if (failing && text === "ROLLBACK") throw new Error("rollback failed");
      if (failing && inTransaction) throw new Error("original failure");
      if (text === "BEGIN") inTransaction = true;
      return { rows: [{ n: "0" }], rowCount: 0 };
    });
    const pool = { query, connect: vi.fn(async () => ({ query, release })), on: vi.fn() } as any;
    return { pool, release, fail: () => { failing = true; inTransaction = false; } };
  }

  const transactions: Array<[string, (pool: pg.Pool, fail: () => void) => Promise<unknown>]> = [
    ["table initialisation", (pool, fail) => {
      fail();
      return new PostgresStorage({ pool }).ready();
    }],
    ["deleteUser", async (pool, fail) => {
      const store = new PostgresStorage({ pool });
      await store.ready();
      fail();
      return store.deleteUser("usr_1");
    }],
    ["insertSamples", async (pool, fail) => {
      const store = new PostgresTelemetryStorage({ pool });
      await store.ready();
      fail();
      return store.insertSamples([{ deviceId: "d", deviceName: "n", metric: "power", value: 1, timestamp: 1 }]);
    }],
  ];

  it.each(transactions)("keeps the original error of %s and destroys the client", async (_name, run) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { pool, release, fail } = brokenPool();

    await expect(run(pool, fail)).rejects.toThrow("original failure");
    expect(release).toHaveBeenLastCalledWith(true);
  });
});
