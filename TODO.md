# ghproxy-plus 重构 TODO

> 权威方案：`docs/DESIGN.md`
>
> 当前状态：P16 待线上验证，P20 待手动推送及发布，P23 完整兜底重试 E2E 待补充（2027-01-01）。

本文件只记录 `docs/DESIGN.md` 中尚未落地的工作。开始任何新需求前，必须先确认并
更新 `docs/DESIGN.md`，再按方案优先级把未实施事项写入本文件。

## P16：Safari 真实部署下载路由（待验证）

- 增加真实部署 Safari WebDriver 验证：点击 Download 后文件落盘。
- 用户完成 Wrangler 认证后部署，并在 `https://gpp.natsuu.top` 重新验证。

## P20：v2.1.0 发布（待手动推送及发布）

- 用户手动推送发布提交及 `v2.1.0` tag 后，发布 GitHub Release。

## P23：Release 兜底重试（完整浏览器流程待补充）

- 现有 Chromium E2E 与组件回归已通过；完整 HTML 兜底成功、返回预填表单、提交有效 Token 的路径目前由组件测试覆盖，待补充浏览器 E2E。
