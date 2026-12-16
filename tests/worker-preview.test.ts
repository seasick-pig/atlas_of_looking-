import { expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";

it("opts into Worker Previews and keeps static assets at the top level", () => {
  const config = unstable_readConfig({ config: "wrangler.jsonc" });
  // Wrangler preview requires this block even for an assets-only Worker.
  expect(config.previews).toEqual({});
  expect(config.assets?.directory).toBe("./dist");
});
