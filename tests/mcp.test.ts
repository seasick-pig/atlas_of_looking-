import { it, expect, vi, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { handle } from "../supabase/functions/atlas-research/handler";
import { project } from "../supabase/functions/atlas-research/settings";
const hash = createHash("sha256").update("agent").digest("hex");
const p = { key: "fixture", id: "example", name: "Example", body: "text" };
const endpoint = project + "/functions/v1/atlas-research/mcp";
function call(name: string, entry: object = p, token = "test") {
  return handle(
    new Request(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "tools/call",
        id: 1,
        params: { name, arguments: { entry } },
      }),
    }),
    "public",
    hash,
  );
}
const submit = "submit_research";
afterEach(() => vi.unstubAllGlobals());
it("advertises OAuth and rejects missing credentials before reading records", async () => {
  const r = await call(submit, p, "");
  expect(r.status).toBe(401);
  expect(r.headers.get("www-authenticate")).toContain(
    endpoint + "/oauth-protected-resource",
  );
  const meta = await handle(
    new Request(endpoint + "/oauth-protected-resource"),
    "test",
  );
  expect(await meta.json()).toMatchObject({
    resource: endpoint,
    authorization_servers: [project + "/auth/v1"],
  });
});
it("limits the MCP tools to the pinned non-admin and verifies pending receipts", async () => {
  let uid = "wrong",
    admin = false,
    writes = 0;
  vi.stubGlobal("fetch", async (url: string, o: RequestInit) => {
    expect(o.redirect).toBe("error");
    if (url.endsWith("/user"))
      return Response.json({
        id: uid,
        email_confirmed_at: "today",
        role: "authenticated",
      });
    if (url.endsWith("/is_site_admin")) return Response.json(admin);
    expect(url).toBe(project + "/rest/v1/rpc/submit_research");
    const { preview } = JSON.parse(String(o.body));
    if (!preview) writes++;
    return Response.json(
      writes
        ? {
            id: "example",
            receipt: "one",
            replay: preview,
            state: "pending",
            version: "1",
          }
        : { id: "example", state: "preview", version: "1" },
    );
  });
  expect((await call(submit)).status).toBe(403);
  uid = "agent";
  admin = true;
  expect((await call(submit)).status).toBe(403);
  admin = false;
  for (const entry of [
    { ...p, status: "published" },
    { ...p, private_ids: ["secret"] },
    { ...p, body: "" },
  ])
    expect((await (await call(submit, entry)).json()).error.code).toBe(-32602);
  expect((await (await call("review_research")).json()).error.code).toBe(
    -32601,
  );
  expect((await (await call(submit)).json()).result.isError).toBe(true);
  expect(writes).toBe(0);
  const res = await (await call(submit, { ...p, expected: "1" })).json();
  expect(JSON.parse(res.result.content[0].text)).toMatchObject({
    receipt: "one",
    state: "pending",
    published: false,
  });
  expect(writes).toBe(1);
});
