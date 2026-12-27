# ghproxy-plus 重构 TODO

> 权威方案：`docs/DESIGN.md`
>
> 当前状态：P16 待线上验证，P20 待手动推送及发布，P23 实施中（2026-12-27）。

本文件只记录 `docs/DESIGN.md` 中尚未落地的工作。开始任何新需求前，必须先确认并
更新 `docs/DESIGN.md`，再按方案优先级把未实施事项写入本文件。

## P16：Safari 真实部署下载路由（待验证）

- 增加真实部署 Safari WebDriver 验证：点击 Download 后文件落盘。
- 用户完成 Wrangler 认证后部署，并在 `https://gpp.natsuu.top` 重新验证。

## P20：v2.1.0 发布（待手动推送及发布）

- 用户手动推送发布提交及 `v2.1.0` tag 后，发布 GitHub Release。

## P23：下载兼容性、分享恢复与 Release 分页

- 保留推荐评分，补充结果卡标记及设备兼容性警告。
- 统一资产分享 ID 并迁移旧链接。
- 修复源码归档 ref 编码。
- 实现 Release 渐进加载及指定版本恢复，运行质量门禁并同步状态。
