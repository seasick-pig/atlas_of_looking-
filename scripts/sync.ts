import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  validate,
  missing,
  sync,
  transport,
  type Entry,
} from "./research-core.ts";
export { validate, missing, sync, transport } from "./research-core.ts";
async function main() {
  const [file, mode = "--dry-run"] = process.argv.slice(2);
  if (!["--dry-run", "--preview", "--apply"].includes(mode)) throw Error();
  let input = "";
  if (file === "-") {
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) input += chunk;
  } else input = await readFile(file, "utf8");
  const entries: Entry[] = JSON.parse(input);
  validate(entries);
  const env = process.env;
  const rpc =
    mode === "--dry-run"
      ? null
      : transport(
          env.ATLAS_SUPABASE_URL!,
          env.ATLAS_SUPABASE_PUBLISHABLE_KEY!,
          env.ATLAS_AGENT_ACCESS_TOKEN!,
        );
  const report = [];
  for (const p of entries) {
    let result;
    try {
      result = rpc
        ? await sync(p, rpc, env.ATLAS_SITE_URL!, mode === "--apply")
        : { state: "dry-run", proposed: p.id };
    } catch (e) {
      process.exitCode = 1;
      result = {
        state: "failed",
        reason:
          String(e).match(/HTTP \d+/)?.[0] ||
          "Check configuration or verify receipt before retry",
      };
    }
    report.push({
      serial: p.serial ?? null,
      origin: p.origin ?? null,
      key: p.key,
      original: "present",
      ...result,
    });
  }
  console.log(JSON.stringify({ report, missing: missing(entries) }, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      "Check private input, duplicate keys and environment configuration",
    );
    process.exitCode = 1;
  });
