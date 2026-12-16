---
name: atlas-archive-sync
description: 使用最小权限接口按幂等键提交观看图鉴研究草稿和历史批次。
---

读取 docs/v2.md。只用受保护环境提供的独立 Agent 身份。不要打印凭据，也不要使用管理 SQL 代替。
1. 从根目录将 Entry 数组经标准输入送到本目录 run.sh，默认离线校验。历史条目需 serial、origin、独立 key、原文 body 和来源。缺失编号留空，不推测映射。
2. 授权后用 --preview 核对目标和版本。需要固定版本时在 entry.expected 写入原时间戳。用 --apply 提交。脚本核验回执。核验失败先查询原 key，不要换 key 强行写入。
3. 向授权者报告状态、目标 ID、详情链接、待审回执和未取得的原文。冲突须重新核对身份与正文。严禁发布、删除或更改权限。

## ChatGPT 已连接远程插件时

优先使用 ATLAS 的 preview_research 和 submit_research。用同一份 entry 预览。若已返回 receipt，核对回执后停止。已有档案将 version 原样填入 expected 再提交，新档案省略 expected。只提交允许进入审核队列的内容，排除私人工作笔记、私密链接和聊天记录。只在返回匹配的 receipt、id 和 pending 状态时报告待审核成功。遇到 401 请重新连接插件，遇到冲突请保留全文并复核。禁止用管理 SQL 补写。

若插件不可用且没有专用环境授权，保留完整草稿并明确说明待入库。不要尝试在其他聊天中读取旧登录文件。
