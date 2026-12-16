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
const fragment = new URLSearchParams(location.hash.slice(1));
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
  status("使用 Supabase 投稿账户密码（请勿输入 Gmail 密码），或选择邮件登录。");
  let awaiting = false;
  const password = el("password") as HTMLInputElement;
  const signin = el("signin") as HTMLButtonElement;
  function busy(value: boolean) {
    send.disabled = signin.disabled = value;
  }
  signin.onclick = async () => {
    if (!input.reportValidity() || !password.reportValidity()) return;
    busy(true);
    const secret = password.value;
    password.value = "";
    status("正在登录…");
    try {
      const result = await auth.signInWithPassword({
        email: input.value.trim(),
        password: secret,
      });
      if (result.error || !result.data.user) throw Error();
      el("login").hidden = true;
      await verify(result.data.user);
    } catch {
      busy(false);
      status("投稿账户登录失败，请检查账户和密码，或改用邮件登录。");
    }
  };
  password.onkeydown = (e) => {
    if (e.key === "Enter") signin.click();
  };
  send.onclick = async () => {
    if (!input.reportValidity()) return;
    password.value = "";
    busy(true);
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
    } catch (err) {
      busy(false);
      if (
        err &&
        typeof err === "object" &&
        "status" in err &&
        err.status === 429
      ) {
        status("邮件发送已达频率限制，请稍后再试或使用投稿账户密码登录。");
        return;
      }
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
      await verify(login.data.user);
    } catch {
      await closeLogin();
      status("邮件登录失败，请从 ChatGPT 重新连接。");
    }
  };
  async function verify(user: { id: string; email_confirmed_at?: string }) {
    try {
      await checkIdentity(user);
      const details = await auth.oauth.getAuthorizationDetails(id);
      if (details.error || !details.data) throw Error();
      const a = details.data;
      if ("redirect_url" in a) {
        const url = callback(a.redirect_url);
        await closeLogin();
        location.replace(url.href);
        return;
      }
      if (a.user.id !== user.id || a.authorization_id !== id) throw Error();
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
  }
}
const id = params.get("authorization_id");
if (fragment.get("error_code") === "otp_expired")
  status("链接已失效，请重新申请邮件。");
else if (fragment.get("type") === "recovery")
  void recover(fragment.get("access_token"));
else if (params.has("code")) {
  channel.postMessage(params.get("code"));
  status("已将验证结果交给本浏览器中的授权页。请返回原标签页核对并完成授权。");
} else if (id && /^[\w-]{8,160}$/.test(id)) void start(id);
else status("请从 ChatGPT 的 ATLAS 插件发起连接，此页不接受直接登录。");

async function recover(token: string | null) {
  fragment.delete("access_token");
  fragment.delete("refresh_token");
  document.querySelector("h1")!.textContent = "重置投稿账户密码";
  status("正在验证专用投稿账户…");
  const headers = {
    apikey: config.supabasePublishableKey,
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  const endpoint = project + "/auth/v1/user";
  try {
    if (!token) throw Error();
    const response = await fetch(endpoint, {
      headers,
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw Error();
    const user = await response.json();
    await checkIdentity(user);
    status(
      "请设置新的 Supabase 投稿密码并保存到密码管理器。请勿使用邮箱密码。",
    );
    const first = el("newPass") as HTMLInputElement;
    const second = el("repeatPass") as HTMLInputElement;
    const save = el("savePass") as HTMLButtonElement;
    el("reset").hidden = false;
    save.onclick = async () => {
      if (!first.reportValidity() || !second.reportValidity()) return;
      if (first.value !== second.value) {
        status("两次密码不一致，请重新输入。");
        return;
      }
      save.disabled = true;
      try {
        const result = await fetch(endpoint, {
          method: "PUT",
          headers,
          redirect: "error",
          body: JSON.stringify({ password: first.value }),
        });
        if (!result.ok || (await result.json()).id !== user.id) throw Error();
        el("reset").hidden = true;
        save.onclick = null;
        status(
          "密码已更新。请关闭此页，从 ChatGPT 重新连接 ATLAS，选择密码登录。",
        );
        await fetch(project + "/auth/v1/logout?scope=local", {
          method: "POST",
          headers,
          redirect: "error",
        }).catch(() => {});
      } catch {
        status("未能确认更新。请检查链接有效期，使用未用过的强密码。");
        save.disabled = false;
      } finally {
        first.value = second.value = "";
      }
    };
  } catch {
    status("无法验证专用投稿账户。请使用该账户最新的重置邮件。");
  }
}
