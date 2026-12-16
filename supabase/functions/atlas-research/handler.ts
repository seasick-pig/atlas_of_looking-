import { validate, transport, sync } from "../../../scripts/research-core.ts";
import { identityHash, project, site } from "./settings.ts";
import { schema } from "./schema.ts";
const resource = project + "/functions/v1/atlas-research/mcp";
const metadata = resource + "/oauth-protected-resource";
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const gates = {
  "WWW-Authenticate": 'Bearer resource_metadata="' + metadata + '"',
};
const tools = ["preview_research", "submit_research"].map((name, i) => ({
  name,
  title: i ? "提交待审核研究" : "核对档案与版本",
  description: i
    ? "Save one artist contribution in the private review queue and verify receipt. Never publishes. Reuse the exact key and content on retry. Include expected from preview for existing targets."
    : "Check target and version for an artist before submission. No changes. Use the same entry and key for submission. If a receipt already exists, do not submit a new key.",
  inputSchema: {
    type: "object",
    properties: { entry: schema },
    additionalProperties: false,
    required: ["entry"],
  },
  annotations: {
    readOnlyHint: i === 0,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  securitySchemes: [{ type: "oauth2", scopes: [] }],
}));
function json(v: unknown, status = 200, extra: Record<string, string> = {}) {
  return Response.json(v, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
}
async function read(req: Request) {
  if (!req.body) throw Error();
  const reader = req.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let s = "",
    size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 1000000) throw Error();
      s += decoder.decode(value, { stream: true });
    }
    return JSON.parse(s + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}
export async function handle(
  req: Request,
  apikey: string,
  agentHash = identityHash,
) {
  const path = new URL(req.url).pathname.replace(/\/$/, "");
  if (req.method === "GET" && path.endsWith("/oauth-protected-resource"))
    return json({
      resource,
      authorization_servers: [project + "/auth/v1"],
      bearer_methods_supported: ["header"],
    });
  if (!path.endsWith("/mcp")) return json({ error: "Not found" }, 404);
  if (req.method !== "POST")
    return json({ error: "POST required" }, 405, { Allow: "POST" });
  if (req.headers.has("origin"))
    return json({ error: "Server clients only" }, 403);
  if (
    req.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
  )
    return json({}, 415);
  let msg;
  try {
    msg = await read(req);
  } catch {
    return json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid or oversized JSON" },
      },
      400,
    );
  }
  if (
    msg?.jsonrpc !== "2.0" ||
    typeof msg.method !== "string" ||
    !("id" in msg || msg.method.startsWith("notifications/"))
  )
    return json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid request" },
      },
      400,
    );
  const { method, id, params } = msg;
  if (method.startsWith("notifications/"))
    return new Response(null, { status: 202 });
  const result = (result: unknown) => json({ jsonrpc: "2.0", id, result });
  const error = (code: number, message: string) =>
    json({ jsonrpc: "2.0", id, error: { code, message } });
  if (method === "initialize")
    return result({
      protocolVersion: versions.includes(params?.protocolVersion)
        ? params.protocolVersion
        : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "atlas-research", version: "1.0.0" },
      instructions:
        "Preview, then submit one reviewed artist research entry as pending. Never include private notes.",
    });
  if (method === "ping") return result({});
  if (method === "tools/list") return result({ tools });
  if (method !== "tools/call" || !tools.some((t) => t.name === params?.name))
    return error(-32601, "Unknown operation");
  const auth = req.headers.get("authorization");
  const denied = () => json({ error: "Authentication required" }, 401, gates);
  if (!auth?.match(/^Bearer [A-Za-z0-9_.-]+$/) || !apikey) return denied();
  const headers = {
    apikey,
    Authorization: auth,
    "Content-Type": "application/json",
  };
  try {
    const user = await fetch(project + "/auth/v1/user", {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(7500),
    });
    if (!user.ok) return denied();
    const u = await user.json();
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(u.id)),
      ),
      (v) => v.toString(16).padStart(2, "0"),
    ).join("");
    if (
      hash !== agentHash ||
      u.role !== "authenticated" ||
      !u.email_confirmed_at ||
      u.is_anonymous
    )
      return json({ error: "Not an authorized agent" }, 403);
    const role = await fetch(project + "/rest/v1/rpc/is_site_admin", {
      method: "POST",
      headers,
      body: "{}",
      redirect: "error",
      signal: AbortSignal.timeout(7500),
    });
    if (!role.ok || (await role.json()) !== false)
      return json({ error: "Role check failed" }, 403);
  } catch {
    return json({ error: "Identity unavailable" }, 503);
  }
  const entry = params.arguments?.entry;
  try {
    if (
      Object.keys(params.arguments).length !== 1 ||
      entry.private_ids !== undefined ||
      entry.expected === "" ||
      entry.expected === null
    )
      throw Error();
    validate([entry]);
  } catch {
    return error(
      -32602,
      "Invalid entry. Check fields and remove private notes, status and media paths.",
    );
  }
  const fail = (text: string) =>
    result({ isError: true, content: [{ type: "text", text }] });
  try {
    const rpc = transport(project, apikey, auth.slice(7));
    const apply = params.name === "submit_research";
    const guarded: typeof rpc = async (e, preview) => {
      const response = await rpc(e, preview);
      if (
        apply &&
        preview &&
        response.state === "preview" &&
        response.version &&
        !entry.expected
      )
        throw Error("HTTP 409");
      return response;
    };
    const receipt = await sync(entry, guarded, site, apply);
    return result({
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ...receipt,
            linkType: "admin preview",
            published: false,
          }),
        },
      ],
    });
  } catch (e) {
    if (/HTTP 401/.test(String(e))) return denied();
    return fail(
      /HTTP 409/.test(String(e))
        ? "Conflict. Check identity, key or expected version."
        : "Unverified. Preview the same key and payload before retrying.",
    );
  }
}
