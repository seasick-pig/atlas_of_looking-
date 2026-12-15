import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import {
  type Archive,
  type Plate,
  type Work,
  normalizeRecord,
  safeURL,
} from "../lib/model";
import { resolveImage, supabase } from "../lib/backend";
import { collect, download, work } from "../lib/collect";

function Figure({ plate: p }: { plate: Plate }) {
  const [src, set] = useState("");
  useEffect(() => {
    let active = true;
    if (p.path)
      resolveImage(p.path)
        .then((url) => {
          if (active) set(url);
        })
        .catch(() => set(""));
    return () => {
      active = false;
    };
  }, [p.path]);
  return (
    <figure className="plate">
      {src && <img loading="lazy" src={src} alt={p.artist + " · " + p.view} />}
      <figcaption>
        <a href={safeURL(p.url)} target="_blank" rel="noreferrer">
          {p.view} ↗
        </a>{" "}
        · {p.artist} · {p.credit} · {p.license}
        <br />
        {p.match} · {p.retrieved.slice(0, 10)}
      </figcaption>
    </figure>
  );
}
export function Plates({ item }: { item: Work }) {
  return (
    <>
      {item.plates?.map((p, i) => (
        <Figure key={p.url + i + (p.path || "")} plate={p} />
      ))}
    </>
  );
}
export function WorkPage({ artist, item }: { artist: Archive; item: Work }) {
  return (
    <article className="detail research">
      <a href={"#/archive/" + artist.id}>← {artist.name}</a>
      <p className="eyebrow">
        WORK · {item.year} {item.medium}
      </p>
      <h1>{item.title}</h1>
      <Plates item={item} />
      <p style={{ whiteSpace: "pre-wrap" }}>
        {item.analysis || "作品分析待补充"}
      </p>
    </article>
  );
}

type Ticket = {
  id: string;
  target: string;
  base_version: string;
  payload: Partial<Archive>;
};
export function Review({
  records,
  refresh,
}: {
  records: Archive[];
  refresh: () => Promise<void>;
}) {
  const [jobs, set] = useState<Ticket[]>([]);
  const [status, say] = useState("");
  async function load() {
    say("正在读取…");
    const { data, error } = await supabase!
      .from("research_queue")
      .select("id,target,base_version,payload")
      .eq("state", "pending")
      .order("submitted")
      .limit(100);
    set(error ? [] : data);
    say(
      error ? "无法读取审核队列，请检查迁移与权限" : data.length + " 项待审核",
    );
  }
  async function decide(job: Ticket, accept: boolean) {
    const a = records.find((x) => x.id === job.target);
    const { body, sources, works, tags, related_ids } = job.payload;
    try {
      if (!a && accept) throw Error("未找到目标");
      let additions = null;
      if (accept && a) {
        const row = normalizeRecord({
          id: a.id,
          name: a.name,
          number: a.number,
          body,
          sources,
          works,
          tags,
          related_ids,
        });
        if (row.works.some((w) => w.plates?.some((p) => p.path)))
          throw Error("投稿只能提交图版来源，请在编辑器中核实并采集");
        if (
          row.related_ids.some(
            (id) =>
              !records.some((x) => x.id === id && x.status === "published"),
          )
        )
          throw Error("请先核实非公开关联，私人札记仅保留在审核记录中");
        normalizeRecord({
          ...a,
          body: a.body + "\n\n" + body,
          sources: a.sources.concat(row.sources),
          works: a.works.concat(row.works),
          tags: a.tags.concat(row.tags),
          related_ids: a.related_ids.concat(row.related_ids),
        });
        additions = {
          sources: row.sources,
          works: row.works,
          tags: row.tags,
          related_ids: row.related_ids,
        };
      }
      if (
        !confirm(
          accept
            ? a?.status === "published"
              ? "追加内容将立即公开，确认已核实正文、关联、版权和来源？"
              : "确认追加到草稿？"
            : "确认驳回并保留记录？",
        )
      )
        return;
      const { error } = await supabase!.rpc("review_research", {
        ticket: job.id,
        expected: a?.updated_at ?? null,
        additions,
      });
      if (error) throw Error("审核失败，请刷新并核对版本");
      await refresh();
    } catch (e) {
      say(String(e));
    }
  }
  return (
    <details
      className="research"
      onToggle={(e) => {
        if (e.target === e.currentTarget && e.currentTarget.open) void load();
      }}
    >
      <summary>研究投稿 · 待核实列表</summary>
      <p role="status">{status}</p>
      {jobs.map((j) => (
        <details key={j.id}>
          <summary>
            {j.target} · {j.base_version}
          </summary>
          <a href={"#/archive/" + j.target} target="_blank" rel="noreferrer">
            对照当前档案 ↗
          </a>
          {records.find((a) => a.id === j.target)?.updated_at !==
            j.base_version && <strong> 基础版本已改变，请重新逐项比对</strong>}
          <pre>{JSON.stringify(j.payload, null, 2)}</pre>
          <button className="button" onClick={() => decide(j, true)}>
            核实并追加
          </button>
          <button className="button" onClick={() => decide(j, false)}>
            驳回
          </button>
        </details>
      ))}
    </details>
  );
}
type Results = Awaited<ReturnType<typeof collect>>;
export function Collector({
  a,
  setA,
}: {
  a: Archive;
  setA: Dispatch<SetStateAction<Archive>>;
}) {
  const [query, change] = useState({
    artist: a.en || a.name,
    title: "",
    year: "",
    medium: "",
  });
  const [result, set] = useState<Results>();
  const [status, say] = useState("");
  const [busy, lock] = useState(false);
  async function task(run: () => Promise<string>) {
    lock(true);
    say("处理中…");
    try {
      say(await run());
    } catch (e) {
      say("失败，可重试 · " + String(e));
    } finally {
      lock(false);
    }
  }
  function add(w: Work) {
    setA((old) => {
      const match = old.works.find(
        (x) =>
          x.title === w.title &&
          x.year === w.year &&
          (!x.medium || x.medium === w.medium),
      );
      if (!match) return { ...old, works: [...old.works, w] };
      const plates = [...(match.plates || [])];
      for (const p of w.plates || []) {
        const i = plates.findIndex(
          (x) => x.url === p.url || (p.path && x.path === p.path),
        );
        if (i < 0) plates.push(p);
        else if (p.path) plates[i] = p;
      }
      return {
        ...old,
        works: old.works.map((x) => (x === match ? { ...x, plates } : x)),
      };
    });
  }
  async function upload(c: Results["candidates"][number]) {
    const { plate, data } = await download(c);
    const blob = new Blob([data], { type: "image/jpeg" });
    const bitmap = await createImageBitmap(blob);
    bitmap.close();
    const bucket = supabase!.storage.from("archive-images");
    const { error } = await bucket.upload(plate.path, blob, { upsert: false });
    if (error) {
      const { data: existing } = await bucket.download(plate.path);
      if (
        !existing ||
        existing.size !== data.length ||
        !new Uint8Array(await existing.arrayBuffer()).every(
          (v, i) => v === data[i],
        )
      )
        throw Error("上传失败或哈希冲突");
    }
    add(work(c, plate));
    return "已核验并加入编辑稿，保存后生效";
  }
  return (
    <details className="research">
      <summary>自动采集 · 图版与文献</summary>
      <p>
        检索词将发送至两家美术馆和
        Crossref，请仅使用公开信息。四项与馆藏完全匹配且明确开放时才可存图。
      </p>
      {(["artist", "title", "year", "medium"] as const).map((k, i) => (
        <label key={k}>
          {["艺术家", "作品", "年代", "媒介"][i]}
          <input
            disabled={busy}
            value={query[k]}
            onChange={(e) => {
              change({ ...query, [k]: e.target.value });
              set(undefined);
            }}
          />
        </label>
      ))}
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() =>
          task(async () => {
            set(undefined);
            const r = await collect(query);
            set(r);
            return (
              "图版候选 " + r.candidates.length + " · 题录 " + r.sources.length
            );
          })
        }
      >
        检索 / 重试
      </button>
      <p role="status">{status}</p>
      {result?.issues.map((x) => (
        <p key={x}>{x}</p>
      ))}
      {result?.candidates.map((c, i) => (
        <section key={i}>
          <strong>
            {c.title} · {c.year} · {c.medium}
          </strong>
          <Figure plate={c.plate} />
          <button type="button" className="button" onClick={() => add(work(c))}>
            保留来源
          </button>
          {c.image && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => task(() => upload(c))}
            >
              确认 CC0 并存入私有图库
            </button>
          )}
        </section>
      ))}
      {result?.sources.map((s) => (
        <p key={s.url}>
          <a href={safeURL(s.url)} target="_blank" rel="noreferrer">
            {s.label} ↗
          </a>{" "}
          <button
            type="button"
            className="button"
            disabled={a.sources.some((x) => x.url === s.url)}
            onClick={() =>
              setA((old) => ({ ...old, sources: [...old.sources, s] }))
            }
          >
            添加待核实题录
          </button>
        </p>
      ))}
    </details>
  );
}
