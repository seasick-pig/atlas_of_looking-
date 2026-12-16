import { createClient } from "@supabase/supabase-js";
import {
  project,
  identityHash,
} from "../supabase/functions/atlas-research/settings";
import config from "../config/public-site.json";
const el = (id: string) => document.getElementById(id)!;
const status = (s: string) => {
  el("notice").textContent = s;
};
const params = new URL(location.href).searchParams;
history.replaceState(null, "", location.pathname);
const channel = new BroadcastChannel("atlas-consent-v1");
const { auth } = createClient(project, config.supabasePublishableKey, {
  auth: {
    flowType: "pkce",
    storageKey: "atlas-consent-v1",
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
});
function callback(raw: string) {
  const u = new URL(raw);
  if (
    u.origin !== "https://chatgpt.com" ||
    u.username ||
    u.password ||
    u.hash ||
    !/^\/connector(?:_platform_oauth_redirect|\/oauth\/[A-Za-z0-9_-]+)$/.test(
      u.pathname,
    )
  )
    throw Error();
  return u;
}
async function checkIdentity(user: {
  id: string;
  email_confirmed_at?: string;
}) {
  const d = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(user.id),
  );
  if (
    !user.email_confirmed_at ||
    Array.from(new Uint8Array(d), (n) => n.toString(16).padStart(2, "0")).join(
      "",
    ) !== identityHash
  )
    throw Error();
}
async function closeLogin() {
  await auth.signOut({ scope: "local" }).catch(() => {});
}
async function start(id: string) {
  const send = el("send") as HTMLButtonElement;
  const input = el("email") as HTMLInputElement;
  el("login").hidden = false;
  status(
    "从 ChatGPT 发起连接后，请在同一浏览器的新标签页打开验证邮件，保留本页。",
  );
  let awaiting = false;
  send.onclick = async () => {
    if (!input.reportValidity()) return;
    send.disabled = true;
    try {
      const { error } = await auth.signInWithOtp({
        email: input.value.trim(),
        options: {
          shouldCreateUser: false,
          emailRedirectTo: location.origin + "/consent",
        },
      });
      if (error) throw error;
      awaiting = true;
      el("login").hidden = true;
      status("请在同一浏览器打开邮件中的登录链接，然后回到这里。");
    } catch {
      send.disabled = false;
      status("发送失败，请检查专用邮箱、回跳地址及发送频率。");
    }
  };
  channel.onmessage = async ({ data }) => {
    if (!awaiting || typeof data !== "string" || !data || data.length > 1024)
      return;
    awaiting = false;
    status("正在核对登录账户及请求方…");
    try {
      const login = await auth.exchangeCodeForSession(data);
      if (login.error || !login.data.user) throw Error();
      await checkIdentity(login.data.user);
      const details = await auth.oauth.getAuthorizationDetails(id);
      if (details.error || !details.data) throw Error();
      const a = details.data;
      if ("redirect_url" in a) {
        const url = callback(a.redirect_url);
        await closeLogin();
        location.replace(url.href);
        return;
      }
      if (a.user.id !== login.data.user.id || a.authorization_id !== id)
        throw Error();
      const redirect = callback(a.redirect_uri);
      if (redirect.search) throw Error();
      status("请确认本次连接由你在 ChatGPT 中发起。");
      el("info").textContent = [
        "客户端　" + a.client.name,
        "客户端 ID　" + a.client.id,
        "回调　" + redirect.href,
        "请求范围　" + (a.scope || "未指定"),
      ].join("\n");
      el("decision").hidden = false;
      async function decide(yes: boolean) {
        el("decision").hidden = true;
        status("正在返回 ChatGPT…");
        try {
          const opt = { skipBrowserRedirect: true };
          const r = yes
            ? await auth.oauth.approveAuthorization(id, opt)
            : await auth.oauth.denyAuthorization(id, opt);
          if (r.error || !r.data) throw Error();
          const target = callback(r.data.redirect_url);
          if (target.pathname !== redirect.pathname) throw Error();
          await closeLogin();
          location.replace(target.href);
        } catch {
          await closeLogin();
          status("授权未完成，请从 ChatGPT 重新连接。");
        }
      }
      el("approve").onclick = () => void decide(true);
      el("deny").onclick = () => void decide(false);
    } catch {
      await closeLogin();
      status("账户、请求或回调地址未通过验证。请从 ChatGPT 重新发起授权。");
    }
  };
}
const id = params.get("authorization_id");
if (params.has("code")) {
  channel.postMessage(params.get("code"));
  status("已将验证结果交给本浏览器中的授权页。请返回原标签页核对并完成授权。");
} else if (id && /^[\w-]{8,160}$/.test(id)) void start(id);
else status("请从 ChatGPT 的 ATLAS 插件发起连接，此页不接受直接登录。");
