// Optional loopback adapter for a private ChatGPT Action. No static-site imports.
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import { validate, sync, transport } from "./sync.ts";
const digest = (s: string) => createHash("sha256").update(s).digest();
export function agentServer(
  secret: string,
  site: string,
  rpc: ReturnType<typeof transport>,
) {
  if (!secret || secret.length < 32)
    throw Error("Configure a random API bearer secret");
  const expected = digest("Bearer " + secret);
  return createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      function reply(status: number, body: object) {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(body));
      }
      if (req.method !== "POST" || req.url !== "/research")
        return reply(404, {});
      if (!timingSafeEqual(expected, digest(req.headers.authorization || "")))
        return reply(401, {});
      if (req.headers["content-type"]?.split(";")[0] !== "application/json")
        return reply(415, {});
      let input;
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          if ((size += chunk.length) > 1000000) return reply(413, {});
          chunks.push(chunk);
        }
        input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        validate([input.entry]);
        if (typeof input.apply !== "boolean") throw Error();
      } catch {
        return reply(400, { error: "Invalid entry or mode" });
      }
      try {
        reply(200, await sync(input.entry, rpc, site, input.apply));
      } catch (e) {
        const status = Number(
          String(e).match(/HTTP (400|401|403|409)/)?.[1] || 502,
        );
        reply(status, {
          error:
            status === 409
              ? "Identity, key or version conflict"
              : "Check credentials and receipt before retry",
        });
      }
    },
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  agentServer(
    env.ATLAS_ACTION_SECRET!,
    env.ATLAS_SITE_URL!,
    transport(
      env.ATLAS_SUPABASE_URL!,
      env.ATLAS_SUPABASE_PUBLISHABLE_KEY!,
      env.ATLAS_AGENT_ACCESS_TOKEN!,
    ),
  ).listen(8788, "127.0.0.1");
}
