import { describe, it, expect, vi, beforeEach } from "vitest";

const kvStore = new Map<string, string>();
const kv = {
  get: vi.fn(async (key: string) => kvStore.get(key) ?? null),
  put: vi.fn(async (key: string, value: string) => {
    kvStore.set(key, value);
  }),
  delete: vi.fn(async (key: string) => {
    kvStore.delete(key);
  }),
};

const d1First = vi.fn();
const d1Run = vi.fn();
const d1All = vi.fn();
const d1Bind = vi.fn(() => ({ first: d1First, run: d1Run, all: d1All }));
const d1Prepare = vi.fn(() => ({ bind: d1Bind }));

vi.mock("./shared", () => ({
  getDB: () => ({ prepare: d1Prepare }),
  getKV: () => kv,
  generateToken: () => "tok",
}));

import { getSession } from "./auth";

describe("getSession (expired/revoked rejection)", () => {
  beforeEach(() => {
    kvStore.clear();
    vi.clearAllMocks();
  });

  it("rejects an expired KV session and deletes the stale cache entry", async () => {
    kvStore.set(
      "session:tok1",
      JSON.stringify({ userId: "u1", role: "admin", email: "a@b.com", name: "A", expiresAt: "2000-01-01T00:00:00.000Z" })
    );

    const session = await getSession("tok1");

    expect(session).toBeNull();
    expect(kv.delete).toHaveBeenCalledWith("session:tok1");
    expect(d1Prepare).not.toHaveBeenCalled();
  });

  it("rejects a non-expired KV session when D1 has no durable row (revoked)", async () => {
    kvStore.set(
      "session:tok2",
      JSON.stringify({ userId: "u1", role: "admin", email: "a@b.com", name: "A", expiresAt: "2099-01-01T00:00:00.000Z" })
    );
    d1First.mockResolvedValueOnce(null); // D1 revocation check misses

    const session = await getSession("tok2");

    expect(session).toBeNull();
    expect(d1Prepare).toHaveBeenCalled(); // confirmed against D1
    expect(kv.delete).toHaveBeenCalledWith("session:tok2");
  });

  it("rejects a D1 session whose expiry has passed (KV miss)", async () => {
    d1First.mockResolvedValueOnce({
      id: "u1",
      role: "admin",
      email: "a@b.com",
      name: "A",
      session_expires_at: "2000-01-01T00:00:00.000Z",
    });

    const session = await getSession("tok3");

    expect(session).toBeNull();
    expect(kv.put).not.toHaveBeenCalled();
  });

  it("returns a valid session from D1 and rehydrates KV on cache miss", async () => {
    d1First.mockResolvedValueOnce({
      id: "u1",
      role: "admin",
      email: "a@b.com",
      name: "A",
      session_expires_at: "2099-01-01T00:00:00.000Z",
    });

    const session = await getSession("tok4");

    expect(session).toEqual({
      userId: "u1",
      role: "admin",
      email: "a@b.com",
      name: "A",
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    expect(kv.put).toHaveBeenCalled();
  });

  it("returns null for an empty token", async () => {
    expect(await getSession("")).toBeNull();
    expect(kv.get).not.toHaveBeenCalled();
  });
});
