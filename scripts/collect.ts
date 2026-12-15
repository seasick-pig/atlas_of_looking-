import { collect, download } from "../src/lib/collect.ts";
const [artist, title = "", year = "", medium = ""] = process.argv.slice(2);
const result = await collect({ artist, title, year, medium });
for (const c of result.candidates)
  if (c.image) {
    try {
      const { plate } = await download(c);
      console.error("JPEG", plate.width, plate.height, plate.path);
    } catch (e) {
      result.issues.push(String(e));
    }
  }
console.log(JSON.stringify(result));
