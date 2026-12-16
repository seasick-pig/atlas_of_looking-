import type { Plate, Source, Work } from "./model.ts";
type Query = { artist: string; title: string; year: string; medium: string };
type Candidate = {
  plate: Plate;
  image?: string;
  title: string;
  year: string;
  medium: string;
};
const met = "https://collectionapi.metmuseum.org/public/collection/";
const cma = "https://openaccess-api.clevelandart.org/api/artworks/";
const crossref = "https://api.crossref.org/works";
const today = () => new Date().toISOString();
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
async function bytes(url: string, jpeg = false) {
  const u = new URL(url);
  if (
    jpeg &&
    (u.origin !== "https://openaccess-cdn.clevelandart.org" ||
      u.username ||
      u.password ||
      !/^\/[\w.-]+\/[\w.-]+\.jpg$/.test(u.pathname))
  )
    throw Error("图片域名或路径不允许");
  const limit = jpeg ? 5_000_000 : 2_000_000;
  const res = await fetch(u, {
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok || !res.body) throw Error("HTTP " + res.status);
  const reader = res.body.getReader();
  if (
    Number(res.headers.get("content-length")) > limit ||
    (jpeg && res.headers.get("content-type")?.split(";")[0] !== "image/jpeg")
  ) {
    await reader.cancel();
    throw Error("文件过大或格式错误");
  }
  const buffer = new Uint8Array(limit);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > limit) {
      await reader.cancel();
      throw Error("下载超限");
    }
    buffer.set(value, offset);
    offset += value.length;
  }
  return buffer.slice(0, offset);
}
async function json(url: string) {
  return JSON.parse(new TextDecoder().decode(await bytes(url)));
}
function candidate(
  q: Query,
  artist: string,
  title: string,
  year: string,
  medium: string,
  url: string,
  credit: string,
  open: boolean,
  image?: string,
): Candidate {
  const exact = [q.artist, q.title, q.year, q.medium].every(
    (v, i) => norm(v) && norm(v) === norm([artist, title, year, medium][i]),
  );
  return {
    title,
    year,
    medium,
    plate: {
      artist,
      url,
      credit,
      license: open ? "CC0" : "许可待核实",
      view: "馆藏图版",
      retrieved: today(),
      match: exact ? "作者、标题、年代、媒介一致" : "待核实 · 字段缺失或不一致",
    },
    image: exact && open && credit ? image : undefined,
  };
}
export async function collect(q: Query) {
  if (!norm(q.artist)) throw Error("缺少艺术家");
  const issues: string[] = [],
    candidates: Candidate[] = [],
    sources: Source[] = [];
  const params = (key: string, value: string) =>
    new URLSearchParams({ [key]: value }).toString();
  async function attempt(label: string, run: () => Promise<void>) {
    try {
      await run();
    } catch (e) {
      issues.push(
        label + " · " + (e instanceof Error ? e.message : "请求失败"),
      );
    }
  }
  await Promise.all([
    attempt("Cleveland", async () => {
      const result = await json(
        cma +
          "?" +
          params("q", q.title.split(" (")[0] || q.artist) +
          "&limit=5",
      );
      for (const a of result.data.slice(0, 5)) {
        const artist = a.creators?.[0]?.description?.split(" (")[0] || "";
        if (norm(artist) !== norm(q.artist)) continue;
        const open =
          a.share_license_status === "CC0" &&
          a.creators.length === 1 &&
          !a.creators[0].qualifier &&
          a.creators[0].role === "artist";
        candidates.push(
          candidate(
            q,
            artist,
            a.title,
            a.creation_date,
            a.technique,
            a.url,
            "Cleveland Museum of Art · " + (a.creditline || artist),
            open,
            a.images?.web?.url,
          ),
        );
      }
    }),
    attempt("The Met", async () => {
      const result = await json(
        met +
          "v1.1/search?artistOrCulture=true&" +
          params("q", q.artist) +
          "&limit=5",
      );
      for (const id of (result.objectIDs || []).slice(0, 5)) {
        if (!Number.isSafeInteger(id)) continue;
        const a = await json(met + "v1/objects/" + id);
        if (norm(a.artistDisplayName) === norm(q.artist))
          candidates.push(
            candidate(
              q,
              a.artistDisplayName,
              a.title,
              a.objectDate,
              a.medium,
              a.objectURL,
              a.creditLine || "The Met",
              a.isPublicDomain === true,
            ),
          );
      }
    }),
    attempt("Crossref", async () => {
      const result = await json(
        crossref +
          "?" +
          params(
            "query.bibliographic",
            [q.artist, q.title, q.year, q.medium].filter(Boolean).join(" "),
          ) +
          "&rows=3",
      );
      for (const item of result.message.items) {
        const label = item.title?.[0];
        if (
          !label ||
          !item.URL?.startsWith("https://") ||
          !q.artist
            .toLowerCase()
            .split(/\s+/)
            .every((n) => norm(label).includes(norm(n)))
        )
          continue;
        sources.push({
          label,
          url: item.URL,
          author:
            item.author
              ?.map((a: { given: string; family: string }) =>
                [a.given, a.family].filter(Boolean).join(" "),
              )
              .join(", ") ||
            item.publisher ||
            "未知",
          category: /interview|conversation with|访谈/i.test(label)
            ? "访谈候选"
            : item.type || "文献",
          date: item.issued?.["date-parts"]?.[0]?.join("-") || "未知",
          subject: [q.artist, q.title].filter(Boolean).join(" · "),
          doi: item.DOI || "",
          provider: "Crossref",
          retrieved: today(),
          check: "待核实",
          note:
            "仅题录，未读取正文 · " +
            (item["container-title"]?.[0] || item.publisher || "出版物未知"),
        });
      }
    }),
  ]);
  return { issues, candidates, sources };
}
// Never fetch an image URL from the queue. Only fresh institutional results are eligible.
export async function download(c: Candidate) {
  if (!c.image || c.plate.license !== "CC0" || !c.plate.match.endsWith("一致"))
    throw Error("仅保留来源");
  const data = await bytes(c.image, true);
  if (
    data[0] !== 255 ||
    data[1] !== 216 ||
    data.at(-2) !== 255 ||
    data.at(-1) !== 217
  )
    throw Error("JPEG 无效");
  let width = 0,
    height = 0;
  const view = new DataView(data.buffer);
  for (let i = 2; i + 9 < data.length;) {
    if (data[i] !== 255) break;
    if ([192, 193, 194].includes(data[i + 1])) {
      height = view.getUint16(i + 5);
      width = view.getUint16(i + 7);
      break;
    }
    if (data[i + 1] === 218) break;
    i += 2 + view.getUint16(i + 2);
  }
  if (Math.min(width, height) < 100 || width * height > 16000000)
    throw Error("尺寸异常");
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", data)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return {
    data,
    plate: { ...c.plate, width, height, path: "plates/" + hash + ".jpg" },
  };
}
export function work(c: Candidate, plate = c.plate): Work {
  return {
    title: c.title,
    year: c.year,
    medium: c.medium,
    analysis: "",
    plates: [plate],
  };
}
