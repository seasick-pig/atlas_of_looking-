# 已创建 Cloudflare Workers 项目时继续部署

Workers 也支持静态站点，不必为本网站重建 Pages 项目。仓库的 `wrangler.jsonc` 将 `dist` 配置为静态资产目录，不部署服务端特权 API。

## 当前项目的设置

本网站已在 `config/public-site.json` 保存用户提供的 Supabase 项目 URL 与浏览器公开密钥。未填写构建变量时也会连接该项目，并显示管理员登录表单；不会自动变为本地预览。

只有需要覆盖默认项目时，才打开 Workers & Pages → atlas-of-looking → **Settings → Build**，添加成对的构建变量：

| 名称                            | 内容                            |
| ------------------------------- | ------------------------------- |
| `NODE_VERSION`                  | `24`                            |
| `VITE_SUPABASE_URL`             | Supabase 项目 URL               |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | 同一项目的 publishable/anon key |

这些必须是构建变量。只在 Worker 的 Runtime Variables and Secrets 中添加 `VITE_*`，无法改变已经打包的浏览器代码。不要添加管理员密码、数据库密码、service_role 或 secret key。

将构建配置改为：

| 设置              | 值                    |
| ----------------- | --------------------- |
| Build command     | `npm run build:cloud` |
| Deploy command    | `npx wrangler deploy` |
| Root directory    | `/`，仓库根目录       |
| Production branch | `main`                |

`build:cloud` 使用统一的构建和浏览器连接配置，拒绝私密密钥、成对覆盖缺项及演示模式。无构建变量时会使用默认公开配置，正式产物不包含演示档案。Wrangler 使用锁文件中的版本，配置中的 Worker 名称是 `atlas-of-looking`，对应当前项目名称。如使用其他 Worker 名称，需同步调整配置。

保存后，回到 **Deployments** 对最新 `main` 提交发起构建。GitHub 集成也可能在提交推送后自动触发；需确认构建使用的是最新包含 `wrangler.jsonc` 的提交。若 Retry build 仅重试旧提交，请从项目的 Deployments 页面选择基于最新 `main` 的部署。

## PR 分支预览

在 Workers Builds 的 Settings → Build 中核对生产分支仍为 `main`，分支预览使用单独的 Preview command `npx wrangler preview`。不要把生产部署命令复制到预览命令栏。预览会由 Git 集成随分支推送触发。

[Worker Previews 配置](https://developers.cloudflare.com/workers/previews/configuration/)要求在 Wrangler 文件中显式声明 `previews`。本站只托管静态资产，因此使用空对象，`assets.directory` 和兼容日期保留在顶层。该配置不会替换已打包到前端的公开 Supabase 项目地址。预览验收不要操作生产数据。

运行 `npm test -- tests/worker-preview.test.ts` 检查 Wrangler 解析结果，再运行 `npm run build:cloud` 检查产物。`wrangler versions upload --dry-run` 不检查 Preview 命令的前置条件。远端结果请核对 PR 最新提交的 Workers Builds 检查与 Cloudflare 机器人返回的预览链接。

## 找到网站地址

构建和部署成功后，在 **Domains** 或 **Settings → Domains & Routes** 找到实际 `*.workers.dev` 地址。不要根据项目名猜测完整域名。打开后应连接 Supabase，不再显示本地预览横幅；尚未发布档案时，公开首页为空是正常的。

将实际生产地址加入 Supabase Authentication → URL Configuration → Site URL。使用管理员邮箱与密码登录网站的管理员入口，导入 `data/archives.seed.json`，审核后逐份发布。

## 验证范围

已通过云端模式构建、Wrangler dry-run 和本地 Workers 模拟器的功能检查：首页与脚本正常返回，CSP 等安全响应头生效，`demo-data.json` 返回 404，缺少数据库配置的云端模式构建被拒绝。Cloudflare 账户中的构建变量、线上部署、真实 Auth／Storage 和 RLS 验收仍需使用实际项目继续验证。既有历史“Build succeeded”状态不表示数据库连接和权限已经验收通过。
