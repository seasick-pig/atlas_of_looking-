import { it, expect, afterEach, vi } from "vitest";
import { collect, download } from "../src/lib/collect";
import { validate, missing, transport, sync } from "../scripts/sync";
import { normalizeRecord } from "../src/lib/model";
afterEach(() => vi.unstubAllGlobals());
const query = { artist: "Sample", title: "Test", year: "2000", medium: "Oil" };
const image = "https://openaccess-cdn.clevelandart.org/1/1_web.jpg";
function mock(license: string) {
  const fetcher = vi.fn(async (url: URL, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    if (url.hostname === "api.crossref.org")
      return new Response(null, { status: 429 });
    if (url.hostname === "collectionapi.metmuseum.org")
      return Response.json({ objectIDs: [] });
    if (url.href === image)
      return new Response(
        new Uint8Array([
          255, 216, 255, 192, 0, 11, 8, 1, 0, 2, 0, 1, 1, 1, 1, 255, 217,
        ]),
        { headers: { "content-type": "image/jpeg" } },
      );
    return Response.json({
      data: [
        {
          creators: [{ description: "Sample", role: "artist" }],
          title: "Test",
          creation_date: "2000",
          technique: "Oil",
          url: "https://example.org/work",
          images: { web: { url: image } },
          share_license_status: license,
        },
      ],
    });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
it("keeps uncertain rights and identity link-only and isolates outages", async () => {
  mock("Copyrighted");
  const r = await collect(query);
  expect(r.issues).toEqual(["Crossref · HTTP 429"]);
  expect(r.candidates[0].image).toBeUndefined();
  mock("CC0");
  expect(
    (await collect({ ...query, year: "2001" })).candidates[0].image,
  ).toBeUndefined();
});
it("checks hashes, host restrictions, stream limit and plate roundtrip", async () => {
  const f = mock("CC0");
  const c = (await collect(query)).candidates[0];
  const { plate } = await download(c);
  expect(plate.width).toBe(512);
  expect((await download(c)).plate.path).toEqual(plate.path);
  await expect(
    download({ ...c, image: "https://127.0.0.1/foo.jpg" }),
  ).rejects.toThrow();
  expect(f).toHaveBeenCalledTimes(5);
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(new Uint8Array(5000001), {
        headers: { "content-type": "image/jpeg" },
      }),
  );
  await expect(download(c)).rejects.toThrow(/超限/);
  expect(
    normalizeRecord({
      id: "x",
      number: 1,
      name: "a",
      works: [{ plates: [plate] }],
    }).works[0].plates,
  ).toEqual([plate]);
});
const p = {
  name: "a",
  body: "b",
  id: "x",
  key: "k",
  serial: "081",
  origin: "fixture",
};
it("does not infer serial numbers from the seed or accept duplicate inputs", () => {
  validate([p]);
  expect(missing([])).toHaveLength(81);
  expect(missing([p])).toHaveLength(80);
  expect(() => validate([p, p])).toThrow();
  expect(() => validate([{ ...p, serial: "082" }])).toThrow();
});
it("retries transient responses only and requires a matching private receipt", async () => {
  const f = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({ id: "x", state: "preview", version: null }),
    )
    .mockResolvedValue(new Response(null, { status: 409 }));
  vi.stubGlobal("fetch", f);
  const rpc = transport("https://example.supabase.co", "test", "test");
  await expect(sync(p, rpc, "https://example.org", true)).rejects.toThrow(
    "409",
  );
  expect(f).toHaveBeenCalledTimes(3);
  await expect(
    sync(
      p,
      async () => ({ id: "x", state: "pending", version: null }),
      "https://example.org",
      true,
    ),
  ).rejects.toThrow("Verification");
});

import { agentServer } from "../scripts/agent-api.ts";
import { once } from "node:events";
it("checks bearer authorization over loopback HTTP and returns a verified detail link", async () => {
  const secret = "t".repeat(40);
  let written = false;
  const server = agentServer(
    secret,
    "https://example.org",
    async (entry, preview) => {
      const replay = written;
      written ||= !preview;
      return {
        id: entry.id,
        state: written ? "pending" : "preview",
        receipt: written ? "ticket" : undefined,
        version: null,
        replay,
      };
    },
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error();
    const post = (token: string, entry: object) =>
      fetch("http://127.0.0.1:" + address.port + "/research", {
        method: "POST",
        body: JSON.stringify({ entry, apply: true }),
        headers: {
          "Content-type": "application/json",
          Authorization: "Bearer " + token,
        },
      });
    expect((await post("wrong", p)).status).toBe(401);
    expect((await post(secret, { ...p, status: "published" })).status).toBe(
      400,
    );
    expect(written).toBeFalsy();
    expect(await (await post(secret, p)).json()).toMatchObject({
      url: "https://example.org/#/archive/x",
      state: "pending",
    });
  } finally {
    server.close();
  }
});
