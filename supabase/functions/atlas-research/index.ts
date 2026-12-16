import { handle } from "./handler.ts";
Deno.serve((request: Request) =>
  handle(request, Deno.env.get("SUPABASE_ANON_KEY") ?? ""),
);
