import { Buffer } from "node:buffer";
import { normalizeRecord, type Archive } from "../src/lib/model.ts";
export type Entry = Pick<Archive, "id" | "name" | "body"> &
  Partial<
    Pick<Archive, "en" | "tags" | "works" | "sources" | "related_ids">
  > & {
    key: string;
    private_ids?: string[];
    aliases?: string[];
    expected?: string;
    origin?: string;
    serial?: string;
  };
type Receipt = {
  id: string;
  state: string;
  version: string | null;
  receipt?: string;
  replay?: boolean;
};
type RPC = (entry: Entry, preview: boolean) => Promise<Receipt>;

export function validate(entries: Entry[]) {
  if (!Array.isArray(entries) || entries.length > 1000)
    throw Error("Invalid batch");
  const seen = new Set();
  for (const p of entries) {
    const a = normalizeRecord({ ...p, number: 1 });
    if (
      !a.body.trim() ||
      typeof p.key !== "string" ||
      !/^[\w.:-]{1,150}$/.test(p.key) ||
      seen.has(p.key) ||
      (p.serial !== undefined &&
        (!/^0(?:[0-7]\d|8[01])$/.test(p.serial) ||
          p.serial === "000" ||
          typeof p.origin !== "string" ||
          !p.origin.trim())) ||
      (p.aliases !== undefined &&
        (!Array.isArray(p.aliases) ||
          p.aliases.some((x) => typeof x !== "string" || !x.trim()))) ||
      Object.keys(p).some(
        (k) =>
          ![
            "id",
            "name",
            "en",
            "aliases",
            "private_ids",
            "body",
            "tags",
            "related_ids",
            "sources",
            "works",
            "key",
            "origin",
            "serial",
            "expected",
          ].includes(k),
      ) ||
      a.sources.some((s) => !s.label || !s.url) ||
      a.works.some((w) => !w.title || w.plates?.some((p) => p.path)) ||
      Buffer.byteLength(JSON.stringify(p)) > 1000000
    )
      throw Error("Invalid entry");
    seen.add(p.key);
  }
}
export function missing(entries: Entry[]) {
  const have = new Set(entries.map((p) => p.serial));
  return Array.from({ length: 81 }, (_, i) =>
    String(i + 1).padStart(3, "0"),
  ).filter((n) => !have.has(n));
}
export async function sync(p: Entry, rpc: RPC, site: string, apply: boolean) {
  const base = new URL(site);
  if (base.protocol !== "https:" || base.username || base.password)
    throw Error("Invalid site");
  const check = await rpc(p, true);
  const entry =
    check.state === "preview" && check.version && !p.expected
      ? { ...p, expected: check.version }
      : p;
  const r = apply ? await rpc(entry, false) : check;
  if (apply) {
    const verified = await rpc(entry, true);
    if (
      !r.receipt ||
      !verified.replay ||
      verified.receipt !== r.receipt ||
      r.id !== verified.id ||
      r.id !== check.id
    )
      throw Error("Verification failed");
  }
  return { ...r, url: new URL("/#/archive/" + r.id, base).href };
}
export function transport(url: string, key: string, token: string): RPC {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) || !key || !token)
    throw Error("Missing configuration");
  return async (entry, preview) => {
    for (let i = 0; i < 3; i++) {
      let res;
      try {
        res = await fetch(url + "/rest/v1/rpc/submit_research", {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            "Content-Type": "application/json",
            apikey: key,
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ entry, preview }),
        });
      } catch {}
      if (res?.ok) return await res.json();
      if (res && res.status < 500 && res.status !== 429)
        throw Error("HTTP " + res.status);
      if (i < 2) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
    throw Error("Retries exhausted");
  };
}
