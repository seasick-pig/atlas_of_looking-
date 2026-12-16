# ATLAS 投稿插件

把以下地址作为远程 MCP 服务器加入 [ChatGPT 插件](https://chatgpt.com/plugins)。选择 OAuth，保持插件私有。客户端须支持 Streamable HTTP 和受保护资源发现。账户或工作区策略可能限制写入、自动调用及插件安装。

```text
https://ffkgamjmbiwmmurazdue.supabase.co/functions/v1/atlas-research/mcp
```

## 连接前提

- 只在拥有并长期控制的 HTTPS 域名上托管独立页面 `/consent`。可用受控的分支预览做临时测试，生产请使用稳定的正式地址。预览被删除前先更换 Auth 配置。绝不要把不受信任的预览或宽泛通配符加入 Auth。
- 核对 Supabase Auth 的 Site URL。OAuth Authorization Path 填 `/consent`，应得到该页面的完整 URL。将这条精确地址加入允许的 Redirect URLs。Site URL 也影响已有邮件跳转，修改前记录旧值。不要覆盖其他允许的回调。
- 启用 [Supabase OAuth 2.1](https://supabase.com/docs/guides/auth/oauth-server/getting-started)。优先手动注册专用 ChatGPT 客户端，使用 ChatGPT 显示的精确回调。不要把 Client Secret 写到聊天或项目。若账户仅支持动态注册，另行评估注册范围后再启用。
- 从 [ChatGPT MCP 插件入口](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/) 发起连接。只用专用投稿账户的 Supabase 密码登录，切勿输入邮箱服务密码。也可选择邮件登录，在同一浏览器的另一个标签页打开邮件。回到原页核对回调、权限和客户端后同意。若权限不足或发现文档返回 feature_disabled，先联系工作区或项目所有者。

## 凭据和调用

客户端管理 OAuth 会话和刷新。授权页只在内存中保存 PKCE 验证信息和短期登录，不接受管理员身份。仅 OAuth 授权页和服务端持有专用账户 ID 的 SHA-256 指纹。该指纹是身份约束，不是凭据。对新环境不要复制密码、access token 或 refresh token。服务端使用 Supabase 注入的匿名客户端配置及调用者本人的 Bearer，逐次校验 Auth 用户、角色及数据库成员权限。函数网关 verify_jwt 仅对此函数关闭，以便开放发现。调用工具仍需身份验证。不得设置服务角色作为投稿人。

只暴露 preview_research 和 submit_research。提交用同一请求回读回执。已有记录传预览得到的 expected。返回的详情地址是管理员预览，审核内容在工作室。撤销时先从 research_agents 移除相应授权，再从客户端断开并撤销 OAuth 授权。不能以工作区中曾经登录作为新聊天连接成功的证明。

测试使用 npm test、npm run test:cloud 和 npm run build:cloud。部署时保留函数相对依赖 scripts/research-core.ts 和 src/lib/model.ts。更新签名身份或站点地址时同时检查 settings.ts 与 OAuth 配置。旧版 OpenAPI 适配器是独立的手动方式，不供 MCP 连接。
