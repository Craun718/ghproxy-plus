# ghproxy-plus 前端重构技术方案

## 文档状态

- 状态：当前工作区权威方案（Source of Truth）；P15 API 文档 ping 示例动态使用
  当前 origin 已完成；P16 Safari 下载路由代码已落地，真实部署待验证；P17 Release 页面解析
  兜底、P18 Vite 迁移及跨主版本依赖升级、P19 HTTPS Git 克隆支持已完成；P20 v2.1.0 本地发布准备完成，待手动推送及发布；P21 页脚版本号与构建日期、P22 v2.1.1 版本升级已完成；P23 下载兼容性、分享恢复与 Release 分页已实现；P24 Hono 5.x 升级已实现，CI 浏览器验证待完成
- 最近更新：2027-01-02
- 适用范围：前端产品交互、前端架构、前后端数据边界、工程规范与验收标准
- 配套清单：根目录 `TODO.md`

除用户当前对话中的明确指令外，本文件优先于已有实现、历史约定、代码注释和
`TODO.md`。开始任何开发需求前，必须先检查本文件是否仍准确；如需求或决策发生
变化，先更新本文件，再按本文件的优先级同步 `TODO.md`，最后才能实施代码。

在用户明确要求开始实现或修改代码之前，只允许维护方案和任务文档，不得修改
业务代码、样式、依赖、构建配置、质量配置或锁文件。现有实现与本方案的差异都是
待迁移事项，而不是立即修改代码的授权。

## 1. 背景与结论

ghproxy-plus 是一个面向 GitHub Release 资产和 GitHub 文件的下载代理。后端的
Hono、Cloudflare Workers 部署形态以及 `/api/ghproxy/` 代理能力继续保留。本次
重构聚焦前端交互、状态管理和数据访问边界，不重写已稳定的代理传输核心。

当前前端不是单纯的视觉问题，而是存在核心流程断点：

- 结果区依赖 `tagList.length > 1`，只有一个 Release 或回退默认分支时无法下载。
- 资产匹配在零关键词命中时仍可能返回列表中的最后一个资产。
- Zod 校验没有连接到实际表单提交流程。
- URL 只回填仓库输入，不会恢复查询结果、版本和资产选择。
- Cloudflare Worker 匿名访问 GitHub API 会共享出口限额，实际预览环境无法稳定完成
  默认查询流程。
- 组件、依赖和业务规模失衡，当前包含大量未使用的 shadcn/ui 组件和依赖。
- 当前依赖目录与清单不一致，类型检查和本地预览不能稳定通过。
- 缺少核心逻辑单元测试、组件测试和端到端测试。

因此，采用“保留代理后端、重建前端应用层与数据边界”的方案。

### 1.1 上游迁移与同步边界

原仓库与 `https://github.com/Craun718/ghproxy-plus` 从提交 `a68ed3e` 后形成了两条
开发线。当前工作区的前端重构、架构、组件、样式、数据模型和测试是唯一实施基线；
不得把 `Craun718/main` 的旧前端源码、依赖清单或组件树整体合并回来。

选择性同步以 `Craun718/main` 的 `1741aa3` 为审查基线，只迁移仍有价值的产品行为：

- 仓库归属与面向用户的源码链接改为 `Craun718/ghproxy-plus`。
- 吸收 `00ee5b9` 与 `c88a72e` 的下载响应意图：强制附件下载，并在 GitHub CDN
  重定向后保留原始 URL 的文件名；具体实现必须重新做安全编码和自动化测试，不能
  直接复制未经清理的 header 拼接代码。
- 吸收 `1741aa3` 的可搜索 Release/Asset 选择能力，但使用当前 Luma + Base UI
  架构重新实现。单 Release、完整 Release 列表和不可靠匹配问题已经由当前模型解决，
  不重复移植旧状态逻辑。

以下上游变化不属于本轮同步：Radix/new-york 组件树、Tabler 图标迁移、旧的单文件
页面与浏览器直连 GitHub API、sessionStorage 缓存、双锁文件、camelCase 文件、自动
修复并推送的 CI、排除 shadcn/ui 的 Biome 配置、pre-commit 和纯格式化提交。
`wrangler.jsonc` 的 Worker 名称同步为上游的 `ghproxy-plus-backend`。该名称是新的
唯一部署目标；不得继续以旧名称 `gpp-hono` 发布。名称迁移本身不授权真实部署，也
不自动复制 Cloudflare 环境中的自定义域、变量、路由或其他资源绑定。

## 2. 产品目标

### 2.1 核心目标

用户粘贴 GitHub 仓库地址后，应在一次查询内看到适合当前设备的推荐下载资产，
并能直接下载或复制代理链接。版本和资产的手动选择属于高级操作，不应阻塞默认
路径。

核心流程：

```text
输入仓库地址
  -> 校验并解析仓库
  -> 进入下载结果页并加载仓库与 Release
  -> 展示推荐资产及推荐依据
  -> 下载或复制代理链接
  -> 在结果页选择其他版本或文件
```

### 2.2 成功标准

- 0、1、多个 Release 的仓库都能得到明确且可操作的结果。
- 无匹配资产时不得静默选择任意文件。
- 推荐结果显示平台、架构、格式、大小、版本及推荐原因。
- 仓库、版本、资产选择可以通过 URL 分享并在刷新后恢复。
- 手机、桌面、键盘和屏幕阅读器用户都能完成核心流程。
- GitHub API 原始响应只允许进入客户端 API/归一化层，组件与 Zustand 模型不得直接
  依赖原始字段结构。
- GitHub 匿名 API 额度不足时，用户可以临时提供 Token 后重试，不影响默认 URL
  查询主流程。
- 开发环境、构建、类型检查和测试可重复执行。

### 2.3 非目标

- 不在本轮重写 `/api/ghproxy/` 的代理传输实现；P19 仅扩展只读 Git Smart HTTP
  所需的路由和二进制请求体转发。
- 不引入账号、收藏、下载历史同步或服务端持久化。
- GitHub Token 只用于提高 GitHub API 查询额度；本轮不承诺私有仓库浏览能力，
  不保存、同步或代管用户凭据。
- 不为了展示组件库能力而增加与下载任务无关的交互。
- 不改变当前品牌色调和语义色值。

## 3. 强制技术决策

### 3.1 技术栈

- 运行时：React 19。
- 构建工具：Vite。
- 服务端/API：Hono 5.x（ESM），部署到 Cloudflare Workers。
- 样式：Tailwind CSS。
- UI 体系：shadcn/ui。
- shadcn/ui 风格：Luma style。
- shadcn/ui 组件原语：Base UI（`@base-ui/react`），不再以 Radix UI 作为目标原语。
- 图标：Lucide；仅按实际使用导入。GitHub 官方品牌语义图标使用内置
  GitHub Mark SVG，不为此引入品牌图标依赖。
- 共享数据管理：Zustand。
- 数据校验：使用 Zod 标准入口 `zod` 与完整 schema API；业务 schema 不使用
  `zod/mini`。依赖升级允许跨主版本；升级后的 Zod 与 Vite 生产 bundle 必须通过
  浏览器启动检查。所有依赖升级须保持本方案的技术架构、品牌与交互要求，并通过
  类型检查、Biome、测试和构建。
- 代码审查与格式化：Biome.js。

引入、替换或移除核心技术前，必须先更新本文件。迁移 shadcn/ui 时应使用支持
Luma 和 Base UI 的正式 CLI/schema 生成结果，不手写猜测不受当前 schema 支持的
配置字段。

### 3.2 视觉约束

- 保留 `src/globals.css` 当前 light/dark 语义色 token 的 OKLCH 色值。
- 主色继续使用当前青绿色，不引入新的品牌主色或渐变色系。
- Luma 负责组件形态、密度、边框、排版和层级，不覆盖现有品牌色 token。
- 页面保持首屏设计风格；内容高度尽可能小，尽量不让用户上下滚动。
- 减少与任务无关的发光球、持续脉冲和大面积装饰；动效只表达状态变化。
- 所有非必要动效必须遵守 `prefers-reduced-motion`。
- 正文与控件对比度至少满足 WCAG 2.2 AA。
- 字体必须真实加载或使用明确的系统字体栈，不声明不存在的字体。

### 3.3 CSS 约束

- 所有页面和组件样式使用 Tailwind CSS utility class。
- `src/globals.css` 仅承载 Tailwind 导入、设计 token、基础 reset 和必须的全局规则。
- 禁止新增 CSS Modules、Sass、Less、styled-components、Emotion 或另一套 CSS-in-JS。
- Base UI 的状态样式通过其 data attribute 与 Tailwind variant 表达。
- 只有运行时计算值可以通过 CSS variable 传递；不得用内联样式复制静态 Tailwind
  样式。

### 3.4 文件与代码规范

- 所有代码文件名必须使用 kebab-case，例如 `repository-search-form.tsx`、
  `asset-matcher.test.ts`。
- 目录名也使用 kebab-case；React 组件和 TypeScript 类型在代码中仍使用
  PascalCase。
- JavaScript、TypeScript、JSX 和 TSX 使用单引号。
- 缩进使用 space，不使用 tab；缩进宽度为 2 spaces。
- 使用 Biome.js 格式化、lint 和组织导入。
- Biome 必须覆盖业务代码和纳入仓库的 shadcn/ui 组件；不得用全目录排除隐藏问题。
- CI 运行只读检查，不允许在 push 流程中自动修复并提交到用户分支。
- 只保留一种包管理器和一个锁文件；目标包管理器为 pnpm。

## 4. 目标信息架构与交互

### 4.1 页面结构

主页（`/`）按以下顺序组织：

1. 精简 Header：品牌、`API Docs`、指向 `Craun718/ghproxy-plus` 的 GitHub 链接和
   可选服务状态；左上角品牌徽标与右上角 GitHub 链接都使用 GitHub Mark 品牌图标。
2. 任务标题：说明“粘贴仓库地址，获取适合当前设备的 Release 资产”。
3. 仓库搜索表单：支持仓库 URL、`owner/repo` 和 Release URL。
4. 空状态、本地校验和可恢复的查询错误；匿名限流时仍在此页自动展开临时 Token 区域。
5. 精简 Footer：项目与必要法律信息，不展示技术栈广告；显示 GPP 自身版本号和
   构建日期。版本取自 `package.json`，构建时间由 Vite 在构建时注入，日期统一
   显示为 `YYYY-MM-DD UTC`，不使用浏览器访问日期。开发模式使用开发服务启动时间。
   保留完整 ISO 时间供 `<time>` 的 `dateTime` 和悬停提示使用；所有路由共享页脚，
   窄屏允许换行且不产生水平溢出。本次只增加构建信息，不处理既有技术栈链接。

下载结果页（`/download`）承载一次成功查询的所有结果与选择操作：

1. 紧凑顶部栏：返回主页入口、页面标题和简短说明；返回按钮与 API 文档页一致，
   位于标题之前，使用 `ghost`/`sm` 样式，并默认叠加 `bg-muted`（dark 下
   `bg-muted/50`）保持浅色可见背景；hover 使用 `bg-foreground/30`（dark 下
   同理）提供深色反馈。
2. 结果卡：仓库上下文（名称、描述、当前版本、发布日期和仓库链接）、推荐资产或
   无自动匹配提示，以及下载、复制代理链接操作；仅源码提示并入无自动匹配结果卡。
3. 版本与文件选择：直接内嵌在结果卡中，常驻可见，不提供独立折叠入口；桌面端
   Release/Asset 并排，移动端保持上下排列。
4. 返回主页以查询其他仓库的入口。

`/download` 本身按路由懒加载，因此 Release/Asset 选择器可以作为结果页的静态组成
部分加载；不得再为同一段交互叠加嵌套的动态 import，避免结果页展开时产生额外的
代码分块加载边界。

主页在仓库查询得到可展示的仓库结果（`ready` 或 `empty`）后跳转到结果页；这使
临时 GitHub Token 始终只停留在首页组件内存中，不进入 URL、路由 state 或 Zustand。
直接访问带有效查询参数的结果页时，结果页自行进行匿名查询；没有 `repo` 参数时返回
主页。结果页的可恢复错误应提供返回预填仓库地址的主页入口，以便用户使用临时 Token
重试。返回预填重试表单时不自动查询；未提交即点击首页徽标也不得触发旧仓库查询。

API 文档迁移为独立 `/docs` 页面，不再在主页初始化时下载 Markdown，也不使用底部
Drawer 承载桌面端长文档。

API 文档中的 `/api/ping` curl 示例使用当前浏览器 origin 动态生成，不再展示
`https://[host]` 占位符；开发与部署环境的协议、域名和端口保持一致。

浏览器文档标题固定为 `GitHub Proxy Plus`。主页空状态使用
`noctisynth/semifold` 作为可点击示例仓库。

### 4.2 仓库查询与可选 Token

- 仓库 URL 输入和“Find assets”操作始终是首要交互。
- GitHub Token 放在搜索表单内的折叠“可选认证”区域；匿名查询或正常结果不应被
  Token 控件打断。
- GitHub 返回限流错误时，自动展开 Token 区域，并在错误信息中提供重试指引。
- Token 输入使用密码控件，建议用户使用只有公开仓库只读权限的 fine-grained
  Token，并明确说明浏览器会把 Token 直接发送给 GitHub API，当前部署不会接收、
  转发或保存 Token。
- Token 仅保存在当前页面的 React 局部状态中。不得写入 URL、Zustand、
  localStorage、sessionStorage、Cookie、日志或分析事件；刷新或离开页面后即丢弃。
- 无 Token 时的现有查询、URL 恢复和分享行为保持不变；从分享 URL 自动恢复查询时
  不携带 Token。
- 表单组合遵循 shadcn/ui 官方 Base UI
  [Field](https://ui.shadcn.com/docs/components/base/field)、
  [Input Group](https://ui.shadcn.com/docs/components/base/input-group) 和
  [Collapsible](https://ui.shadcn.com/docs/components/base/collapsible) 用例；使用正式 CLI
  生成的 `Field` 与 `InputGroup` 组件，不在业务组件中重新实现其状态和结构样式。
- 仓库地址和 Token 都以 `Field` 组织 label、description、control 与 error。Token
  密码框使用 `InputGroup` 承载前置图标和显示/隐藏按钮，保持正确的 DOM 与焦点顺序。
- Token 折叠触发器使用轻量 `Button` 和 `Badge` 表达“可选”，不得使用完整描边容器、
  分隔线和多层大圆角制造 Card 套 Card。展开内容使用单层低对比度 surface，并与主
  字段保持清晰的间距和层级。

### 4.3 推荐资产

推荐资产区域必须显示：

- 文件名、文件大小和文件格式。
- Release tag 和发布时间。
- 推断的平台与架构。
- 推荐理由和置信度：`exact`、`likely` 或 `none`。
- 主操作“下载”。
- 次操作“复制代理链接”。
- 桌面操作行中“复制代理链接”位于左侧，“下载”位于右侧；小屏幕纵向排列时
  “下载”保持在上方。
- 结果卡内的 Release 与资产选择控件。
- `ready` 状态将仓库上下文与推荐资产合并到同一结果卡，不再单独渲染仓库摘要卡。
- 桌面断点使用左右布局：左侧展示匹配标识、文件名和推荐理由（包概览），右侧展示
  平台、架构、格式、大小、Release 与发布时间（属性）；小屏幕回退为上下布局。

`none` 表示没有可靠匹配，此时不预选下载项，用户必须手动确认。Source Code 与
可执行资产分组展示，校验和、签名及 `yml/yaml/json/xml` 等配置文件不参与默认推荐。

### 4.4 高级选择

- Release 选择不限制为前 5 个；列表可以搜索或渐进加载。
- Release 名称为空时回退到 `tag_name`。
- 资产列表展示平台、架构、格式、大小和下载量，而不是只有文件名。
- 当前推荐项在列表中有明确标记。
- Release 与资产搜索使用 shadcn/ui 官方 Base UI
  [Combobox](https://ui.shadcn.com/docs/components/base/combobox)，通过正式 CLI 生成
  `src/components/ui/combobox.tsx`。不得移植上游 Radix `Command + Popover` 组合。
- Release Combobox 对名称和 tag 检索，选择值继续使用稳定 Release ID；Asset
  Combobox 使用官方 groups、collection 与 custom item 组合，保留 binary、source、
  checksum/signature、config 分组以及平台、架构、格式、大小和下载量。
- 搜索关键字、弹层开关和高亮项属于组件局部 UI 状态，不进入 Zustand、URL 或
  持久化存储；过滤结果必须由当前 releases/assets 派生，不新增重复列表状态。
- 空搜索结果只显示明确的 empty message，不得改变现有 Release、Asset 或推荐结果。
- 触屏目标至少 44 x 44 CSS pixels。
- 桌面端 Release/Asset 选择器并排展示，移动端纵向排列；选择器内嵌于结果卡并
  常驻可见，不提供独立的“选择其他版本或文件”折叠入口。
- 小屏幕上的主次操作纵向排列，不能依赖横向挤压。

### 4.5 状态和错误反馈

页面状态定义为：

```text
idle -> validating -> loading -> ready
                         |-> empty
                         |-> error
```

- `idle`：显示输入提示和示例。
- `validating`：执行本地格式校验，不发送请求。
- `loading`：保留输入和页面结构，展示可访问的加载反馈。
- `ready`：展示仓库、推荐资产和高级选择。
- `empty`：区分无 Release、Release 无资产和仅有源码。
- `error`：区分格式错误、仓库不存在、GitHub 限流、网络错误和服务错误。

无效或被撤销的 Token 必须与匿名限流区分，提供可恢复的认证错误，不得回显 Token。

错误文案不得都使用“Failed to fetch releases”。Clipboard 被拒绝或下载启动失败时，
必须在对应操作附近提供可恢复反馈；操作反馈必须位于结果卡外部、独占一行，
显示在 Download / Copy proxy link 操作行下方，不得与按钮共享同一行。Toast
只能作为补充，不能承载唯一结果。

## 5. 前端架构

### 5.1 目录约束

shadcn/ui 是组件源码分发与 CLI 约定，不规定 `app/`、`features/`、`services/` 等
应用分层。目录设计必须以 `components.json` 的标准别名为基础，即
`components`、`ui`、`lib`、`hooks` 和 `utils`，并保留 Vite SPA 现有的入口与页面
组织。`models/` 是本项目为落实 Zustand 数据模型而增加的唯一领域目录。

目标文件树：

```text
src/
  components/
    ui/                         # shadcn/ui + Base UI 原语
    repository-download/
      repository-search-form.tsx
      repository-summary.tsx
      recommended-asset.tsx
      release-picker.tsx
      asset-list.tsx
    app-header.tsx
    app-footer.tsx
  hooks/
    use-repository-url-state.ts
  lib/
    utils.ts
    asset-matcher.ts
    repository-api.ts
  models/
    repository-download-model.ts
    repository-download-types.ts
    repository-download-schema.ts
  pages/
    home-page.tsx
    download-page.tsx
    docs-page.tsx
  globals.css
  index.tsx
  main.tsx
```

边界规则：

- `components/ui/` 只包含通用 shadcn/ui 原语，不包含业务请求或 Zustand 访问。
- `components/` 下的业务子目录包含面向用户任务的组合组件。
- `hooks/` 包含可复用的 React 行为和 URL 同步逻辑。
- `models/` 包含领域类型、Zod schema、Zustand store、actions 和 selectors。
- `lib/` 包含 shadcn 工具函数、浏览器 GitHub API client、响应转换和无副作用的
  匹配算法；API 模块不得持有 React 或 Zustand 状态，原始 GitHub 响应不得越过
  该层进入组件。
- `pages/` 只负责路由级页面组合，保留 Vite SPA 的框架边界。
- 不为了抽象形式新增 `app/`、`features/`、`services/` 或其他 shadcn/ui 未要求且
  当前规模不需要的顶层目录。
- 页面不得同时承担请求、缓存、数据转换、推荐算法和完整渲染。

### 5.2 Zustand 数据模型

只要状态需要跨组件共享、驱动异步数据或需要持久化，就使用 Zustand，并将模型放在
`src/models/`。临时的控件开关、hover、单个输入草稿等局部 UI 状态可以使用 React
本地状态。

`repository-download-model.ts` 至少包含：

- `status`、`repository`、`releases`、`selectedReleaseId`、
  `selectedAssetId`、`recommendation`、`error`。
- `resolveRepository`、`selectRelease`、`selectAsset`、`reset` actions。
- 派生当前 Release、资产列表和代理 URL 的 selectors。
- 请求序列或 `AbortController` 管理，防止后发请求被旧响应覆盖。

不得同时保存可以从现有状态推导的 `tagList`、`assetList` 等重复数组。URL 状态与
Zustand 模型必须有单向、可测试的同步入口，禁止多个 effect 相互覆盖选择。

GitHub Token 是敏感的临时表单值，不属于共享领域状态。模型 action 可以接收它作为
单次查询参数，但不得把它存入 Zustand state。

### 5.3 URL 状态

目标结果 URL：

```text
/download?repo=owner/repo&release=v1.2.0&asset=asset-id
```

- 首页成功查询后使用上述 URL 进入下载结果页；旧的 `/?repo=…` 分享链接仍应在查询
  成功后迁移至该 URL。
- 首次加载下载结果页时自动解析并查询 `repo`。
- 数据加载后恢复 `release` 与 `asset`；无效值回退到可解释状态。
- 用户切换 Release 或资产时使用 replace 更新 URL，避免污染历史记录。
- URL 中使用稳定标识，不依赖完整 GitHub 下载 URL。

## 6. 数据与后端边界

### 6.1 浏览器 GitHub 查询

PR #2 的 Cloudflare 预览环境已经验证：匿名 GitHub API 请求经 Worker 发出时会命中
共享出口限额并返回 429。仓库元数据和 Release 查询因此必须由浏览器直接请求：

```text
GET https://api.github.com/repos/:owner/:repo
GET https://api.github.com/repos/:owner/:repo/releases?per_page=20
```

- `src/lib/repository-api.ts` 是唯一允许访问这些端点和接触 GitHub 原始响应的客户端
  边界，负责请求、源码资产补全、默认分支回退、归一化和稳定错误映射。
- 组件和 Zustand 模型只依赖项目自己的 `RepositoryResponse`，不得读取 GitHub 原始
  字段或自行发送 GitHub 请求。
- 匿名查询使用浏览器所在网络的 GitHub 限额；本轮不新增持久缓存，当前查询结果只
  保存在 Zustand 内存状态中。
- 可选 Token 仅通过浏览器请求的 `Authorization: Bearer …` 发送给
  `api.github.com`，不得发送给当前 Worker，也不得进入 URL、Zustand、浏览器存储、
  Cookie、日志或分析事件。
- 请求统一发送 GitHub media type 与 API version header。GitHub `401` 映射为
  `invalid-token`，`403`/`429` 映射为 `rate-limit`，`404` 映射为 `not-found`，网络
  与其他服务错误保持可恢复且不得回显 Token。
- 同源 `/api/repos/:owner/:repo/releases` 端点与相关 Worker LRU 缓存必须删除，避免
  留下一个默认不可用且可能误收 Token 的入口。

GitHub REST API 被浏览器额度限制（`403`/`429`）时，`repository-api.ts` 会启用
Release 页面解析兜底：

- 通过现有同源 `/api/ghproxy/https://github.com/:owner/:repo/releases/latest`
  获取 Release HTML；浏览器不得直接跨域请求 GitHub 页面。
- `release-page-parser.ts` 从当前 GitHub 页面结构中解析最新 tag，再读取页面声明的
  `releases/expanded_assets/:tag` 片段获取资产链接、大小和发布时间。
- 页面解析输出必须回到同一个 `RepositoryResponse` 归一化模型，并标记数据来源；
  组件与 Zustand 仍不得理解 GitHub HTML。
- 只允许解析匹配当前 `owner/repo` 的 GitHub Release 下载链接；源码归档可以按
  已解析 tag 稳定重建。
- 该兜底只承诺最新 Release，不提供完整 Release 历史、仓库描述、默认分支或下载
  次数；这些字段允许为空值。前端保留 `console.warn` 日志，并在结果页明确提示仅最新
  Release 可用，允许返回预填表单并提交临时 Token 恢复 REST 查询并获取首批结果；
  后续分页仍以匿名请求发起，继续受匿名额度限制，分页失败时保留已有结果与选择。
- Token 不发送给 `/api/ghproxy/` 或 GitHub 页面；页面解析失败时保留原 API 限流
  错误语义。

资产推荐算法保持为纯函数，输出资产、匹配理由、置信度和命中的关键词。零命中必须
返回 `none`，不得回退为数组最后一项。设备信息只影响推荐，不得过滤高级选择中的
其他平台、架构、源码或校验文件；只有用户在 Asset Combobox 主动输入搜索词时才可
缩小当前可见结果。

### 6.2 Worker 下载边界

旧 `/api/download/:github-repository-url` 需要 Worker 查询 GitHub Release 后替用户
选择资产，与上述可靠性约束冲突，因此连同专用处理器和文档一起退役。页面使用浏览器
已经取得的归一化资产生成 `/api/ghproxy/` URL，不再依赖该兼容入口。

`/api/ghproxy/` 的下载响应额外遵循：

- 对成功的 GET/HEAD 文件响应设置 `Content-Disposition: attachment`，使浏览器和命令
  行客户端都获得稳定的下载语义。
- 在首次解析 GitHub URL 时保存原始路径文件名，并在所有受支持的 CDN 重定向中继续
  传递；不得使用最终 CDN URL 的内部对象名覆盖它。
- 文件名必须去除路径分隔符、控制字符、引号和 header 注入字符。响应同时提供安全
  的 ASCII `filename` fallback 与 RFC 5987 UTF-8 `filename*`；解码失败时回退到
  上游安全文件名或通用名称。
- 保留上游状态码、`Content-Type`、`Content-Length`、range 与缓存相关 header；除
  `Content-Disposition` 和现有安全/CORS 处理外，不得改写文件内容或下载协议。

### 6.3 HTTPS Git 克隆代理

- 使用 `git clone https://<host>/api/ghproxy/https://github.com/<owner>/<repo>.git`
  克隆公开 GitHub 仓库；同一 remote 支持后续 `fetch` 与 `pull`。
- 支持 Git Smart HTTP 的 `GET .../info/refs?service=git-upload-pack` 和
  `POST .../git-upload-pack`，保留 `Git-Protocol`、Content-Type、查询参数及上游
  状态码，兼容协议 v0 和 v2、浅克隆与完整克隆。
- POST 仅允许精确的 GitHub `/<owner>/<repo>/git-upload-pack` 路径。推送所需的
  `git-receive-pack`（含服务发现）不开放，不新增 SSH、私有仓库认证、Git LFS 或
  子模块地址自动改写能力；原有文件下载仍只接受 GET/HEAD。
- POST 请求体按原始二进制读取并转发，不转字符串、不传未等待的 Promise；GET/HEAD
  不附加请求体。上游响应继续流式返回，Git 协议响应不添加附件下载 header。
- 上游请求移除代理域名的 Host 及连接专用 header，保留 Git 协议 header。重定向
  继续使用代理地址，兼容 GitHub 的绝对和相对 Location。
- README 与 `/docs` 提供克隆示例，`/docs` 使用当前 origin；增加路由、二进制转发、
  协议 header、非法 POST 和推送拒绝回归。真实验证通过本地 Worker 克隆本项目
  `Craun718/ghproxy-plus`，克隆命令使用 `--depth=1`。
- 参考 [Git HTTP 协议](https://git-scm.com/docs/http-protocol)。本次不部署线上环境。

## 7. 可访问性、响应式与性能

- 所有字段有程序化关联的 label、description 和 error message。
- Base UI 组件必须保留其键盘、焦点和 ARIA 能力。
- 焦点样式清晰可见；不得只依赖颜色表示推荐、错误或选择状态。
- 加载状态使用 `aria-live` 或等效语义；图标装饰正确设置为隐藏。
- 支持 320px 以上视口，重点验证 320px、390px、768px、1280px 和 1440px。
- 搜索主操作和 Token 高级区域在窄屏下纵向排列、占满可用宽度，不得产生水平
  滚动；触屏目标继续保持至少 44 x 44 CSS pixels。
- API 文档按路由懒加载。
- 删除未使用组件与依赖。
- 目标 Web Vitals：LCP < 2.5s、CLS < 0.1、INP < 200ms（第 75 百分位）。

## 8. 测试与质量门禁

### 8.1 必需测试

- 单元测试：URL 解析、资产过滤、匹配置信度、代理 URL 生成。
- 模型测试：状态转换、请求竞态、URL 恢复、错误归一化。
- API/模型测试：浏览器 GitHub 请求、默认分支回退、认证与限流错误、Token 仅进入
  GitHub `Authorization` header，且模型不保存 Token。
- 代理 API 测试：直接文件、多跳 CDN 重定向、百分号/Unicode 文件名、恶意 header
  字符、GET/HEAD 与 range 响应的 `Content-Disposition` 和原 header 保留行为。
- 组件测试：0、1、多个 Release，空资产，Clipboard 拒绝，Token 折叠与限流展开。
- 组件测试：Release/Asset Combobox 搜索、空结果、分组、自定义元数据、选择后 URL
  同步，以及搜索状态不进入 Zustand。
- 路由组件测试：主页成功查询后进入 `/download`，结果页直接加载、缺少 `repo` 的
  回退、错误时返回预填首页，以及 Token 不进入结果页、URL 或 Zustand。
- E2E：桌面和移动端查询、推荐、手动切换、下载、复制和刷新恢复。
- E2E：从首页查询后进入下载结果页，结果 URL 分享与刷新恢复，以及结果页返回主页后
  的 Token 重试路径。
- E2E：浏览器 GitHub 查询与 Token `Authorization` header、`noctisynth/semifold`
  示例、320px Token 展开态无溢出，并确认 Token 不发送给 Worker。
- E2E：大量 Release/Asset 下的筛选、键盘选择、清空/无结果、下载文件名，以及
  320px Combobox 弹层无水平溢出。
- 可访问性：键盘路径和自动化 axe 检查。

### 8.2 CI 门禁

每次变更至少运行：

```text
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

核心交互变更还必须运行 E2E。Biome 检查不得自动写入，自动修复只能由开发者在明确
范围内本地执行后提交。

### 8.3 本地全栈开发工作流

本地全栈调试必须提供单一入口和单一浏览器 origin：

- Vite dev server 默认监听 `http://127.0.0.1:3000`，负责 SPA 页面、React/CSS
  HMR，并将 `/api/*` 代理到 Wrangler；`VITE_PORT` 可覆盖监听端口。
- Wrangler dev server 默认监听 `http://127.0.0.1:8787`，继续以 Cloudflare Workers
  运行时执行 `/api/*`，源码变化由 Wrangler 重新构建 Worker；`WRANGLER_PORT` 可覆盖
  监听端口，且 Vite 代理必须同步使用该端口。
- 浏览器和 API 文档只使用 `127.0.0.1:3000` 的当前 origin，不得要求前后端分开
  访问或引入跨域行为。
- `pnpm dev:fullstack` 必须同时启动两个 dev server，任一进程意外退出时终止另一个，
  并支持一次 Ctrl-C 同时清理。实现不得为了进程编排新增运行时依赖。
- 保留 `pnpm dev` 作为纯前端调试入口，保留 `pnpm dev:wrangler` 作为构建产物与
  Cloudflare Assets fallback 的本地预览入口。

## 9. 迁移顺序

### P0：恢复可信基线

- 统一 pnpm 与锁文件，修复依赖和类型版本。
- 将 Biome 切换为单引号、2 spaces，并覆盖 shadcn/ui 文件。
- 建立 typecheck、test 和只读 CI 门禁。
- 为已知核心回归添加失败测试，再修复单 Release、无匹配和表单校验问题。

### P1：建立目标基础设施

- 将 shadcn/ui 迁移为 Luma style + Base UI，并精简到实际使用的组件。
- 在保持现有色值的前提下整理 Tailwind token 和全局样式。
- 按 kebab-case 和目标目录迁移文件。
- 建立归一化仓库 API、Zustand 模型、纯推荐算法和 URL 状态。

### P2：重建核心体验

- 实现搜索、仓库摘要、推荐资产和主次操作。
- 实现高级 Release/资产选择、空状态和分类型错误反馈。
- 完成移动端、键盘操作、reduced-motion 和屏幕阅读器支持。

### P3：文档、性能与发布

- 建立独立文档页并消除主页 Markdown 预加载。
- 删除旧组件、旧依赖和过期实现。
- 完成 E2E、可访问性、性能预算和发布回归验证。
- 同步 README、部署说明和最终架构文档。

### P4：查询可靠性与产品文案后续（已完成）

- P0：实现临时 GitHub Token 的安全传递、无缓存查询、错误反馈和自动展开交互。
- P1：将首页示例切换为 `noctisynth/semifold`，统一 `API Docs` 文案和
  `GitHub Proxy Plus` 浏览器标题。
- P2：补齐 320px 与 Token 展开态的组件、E2E、键盘和 axe 回归。
- P3：通过全部质量门禁并同步本文档和 `TODO.md` 的实施状态。

### P5：搜索表单视觉精炼（已完成）

- P0：通过正式 shadcn/ui CLI 增加 Base UI `Field` 与 `InputGroup` 源码组件。
- P1：以官方组合重构仓库输入、错误反馈和 Token 折叠区域，移除 Card 内部的重边框
  嵌套布局，不改变数据流与安全策略。
- P2：验证 Token 密码显示/隐藏、限流自动展开、键盘焦点顺序、axe，以及 320px
  至 1440px 布局。
- P3：通过全部质量门禁并同步本文档和 `TODO.md` 的实施状态。

### P6：Input Group 图标定位回归修复（已完成）

- P0：保留 shadcn/ui 官方要求的 DOM 顺序，即 `InputGroupAddon` 位于
  `InputGroupInput` 之后；前置 GitHub/Key 图标使用 `align="inline-start"`，Token
  显示/隐藏按钮使用 `align="inline-end"`，不得通过交换 DOM 顺序规避样式问题。
- P1：清理 Farm 的可再生构建缓存并重新生成 Tailwind CSS，确保产物包含
  `order-first` 与 `order-last` utility；缓存和构建产物不得提交到仓库。
- P2：增加桌面与移动端 E2E 位置回归，断言前置 addon 位于输入控件左侧、后置
  addon 位于 Token 输入控件右侧，同时保留既有键盘焦点顺序和 320px 无溢出验收。
- P3：完整 Tailwind CSS 冷构建保留正式 shadcn/ui `Field` 与 `InputGroup`
  源码及其完整样式，并复核 1440px 与 320px Token 展开态截图；通过全部质量
  门禁后同步本文档和 `TODO.md` 的完成状态。

### P7：Craun718 上游选择性同步（已完成）

- P0：将应用 Header、Footer、README 与部署入口中的 canonical repository 统一为
  `https://github.com/Craun718/ghproxy-plus`，并将 Wrangler Worker 名称统一为
  `ghproxy-plus-backend`；保留当前前端源码和全部强制技术决策。
- P1：先为原始文件名、附件下载、重定向、编码和 header 注入建立失败测试，再在
  `src/api/ghproxy.ts` 安全实现 `Content-Disposition`，不直接 cherry-pick 上游实现。
- P2：通过正式 shadcn/ui CLI 增加 Base UI Combobox，以当前 Zustand 模型和 URL
  状态为数据源重做 Release/Asset 搜索；删除因此不再使用的 Select 原语和样式。
- P3：补齐组件、E2E、axe、320px 与下载协议回归，运行全部质量门禁和
  Wrangler dry-run。
- P4：同步 README、本文档和 `TODO.md`，并在不覆盖新仓库 `main` 的前提下另行确认
  Git remote/分支迁移方式。真实 Cloudflare 部署与现有环境资源迁移仍需单独授权。

### P8：PR #2 review 修订（已完成）

- P0：将仓库与 Release 查询迁移到浏览器 GitHub API client，保持归一化响应、
  Zustand 单向状态流、竞态取消和 URL 恢复；Token 只直接发送给 GitHub。
- P1：删除 Worker `/api/repos/:owner/:repo/releases`、LRU 仓库查询缓存及旧
  `/api/download/:github-repository-url`，保留 `/api/ghproxy/` 下载代理。
- P2：确保设备探测只用于推荐，Asset Combobox 默认展示全部平台和类型；补齐浏览器
  查询、Token、错误映射、全部资产可见性和 E2E 回归。
- P3：同步 README、API Docs、本文档和 `TODO.md`，通过全部质量门禁后推送 PR #2。

### P9：下载结果子页面（已完成）

- P0：将仓库摘要、仅源码提示、推荐资产和版本/文件选择从首页迁移到 `/download`
  结果页；首页只保留查询入口与可恢复的查询反馈。
- P1：保持 URL 恢复、推荐、手动选择、下载、复制与高级选择语义，并为直接结果页
  访问和缺失参数提供可解释的回退。
- P2：确保临时 Token 不跨路由传递；限流和其他可恢复查询错误仍能返回预填的首页重试。
- P3：补齐路由组件与 E2E 回归，运行全部质量门禁并同步本文档与 `TODO.md`。

### P10：RecommendedAsset 左右布局（已完成）

- P0：将推荐资产卡片由上下三段式改为桌面左右两栏；左栏保留匹配标识、文件名和
  推荐理由（概览），右栏展示平台、架构、格式、大小、Release 与发布时间（属性），
  下载与复制操作仍位于卡片底部。
- P1：保持无自动匹配状态与 320px 上下布局，补充桌面/移动位置回归并同步本文档
  与 `TODO.md`。

### P11：下载结果页垂直紧凑化（已完成）

- P0：收紧 `/download` 的页面 section 间距、标题区、推荐卡内边距和元数据行距；
  下载/复制按钮与高级选择入口继续保留 44px 以上触屏高度。
- P1：复核 320px 无水平溢出与 axe，运行全部质量门禁并同步本文档与 `TODO.md`。

### P12：下载结果页核心前置与垂直紧凑化（已完成）

- P0：`ready` 状态将仓库上下文并入结果卡顶部，移除独立仓库摘要卡；仅源码提示并入
  无自动匹配结果卡，非 `ready` 状态仍保留仓库摘要用于空 Release 等回退场景。
- P1：将返回入口与页面标题合并为紧凑顶部栏；无自动匹配时高级选择保持自动展开，
  桌面端 Release/Asset 并排，移动端继续上下排列。
- P2：补充组件、路由和 E2E 布局回归，运行全部质量门禁并同步本文档与 `TODO.md`。

### P13：资产推荐后缀与配置文件优先级（已完成）

- P0：资产平台推断优先使用已知安装包后缀，再回退到文件名中的 OS 词；`dmg/pkg`
  推导为 macOS，`exe/msi` 推导为 Windows，`appimage/deb/rpm` 推导为 Linux，
  `apk` 推导为 Android，`ipa` 推导为 iOS。
- P1：新增 `config` 资产类型，`yml/yaml/json/xml` 及同类配置/更新元数据不参与默认
  推荐；推荐评分加入格式优先级：`.exe/.msi/.dmg/.pkg/.appimage/.deb/.rpm/.apk/.ipa`
  最高，`.7z/.tar.gz/.tar.xz/.tar.zst/.tgz/.zip` 次之，`.gz` 最低。
- P2：增加 draw.io `draw.io-arm64-31.1.8.dmg` 优先于 `latest-mac.yml` 的回归测试，
  并同步本文档与 `TODO.md`。

### P14：返回入口浅色常显与深色 hover（已完成）

- P0：将 `/download` 的 `Search another repository` 与 `/docs` 的
  `Back to downloads` 保留 `ghost`/`sm`，默认叠加 `bg-muted`（dark 下
  `bg-muted/50`）使浅色背景常显，hover 使用 `bg-foreground/30`（dark 下同理）
  提供深色反馈；路由和文案不变。
- P1：通过 Biome、typecheck、单元/组件测试和构建门禁，并同步本文档与
  `TODO.md`。

### P15：API 文档 ping 示例动态使用当前 origin（已完成）

- P0：将 `/docs` 中 `curl https://[host]/api/ping` 的静态占位符替换为当前
  `window.location.origin`，使开发与部署环境的协议、域名和端口自动匹配。
- P1：补充 `/docs` 回归覆盖并运行全部质量门禁，同步本文档与 `TODO.md`。

### P16：Safari 真实部署下载路由（代码已落地，待验证）

已在 `https://gpp.natsuu.top` 的真实部署上稳定复现：Safari 在 `/download`
点击 Download 后，顶层导航到 `/api/ghproxy/...` 会被 Cloudflare Assets 的
`single-page-application` fallback 接管，返回 SPA HTML，而不是文件字节；
`~/Downloads` 不会出现新文件。同一 URL 通过 `fetch()` 发出时 Worker 返回
200 `application/octet-stream` 和 `Content-Disposition: attachment`，blob
下载可以落盘，因此 CSP 错误不是本次失败原因。

- P0（已完成）：在 `wrangler.jsonc` 的 `assets` 中增加 `run_worker_first: ["/api/*"]`，
  确保 `/api/ghproxy/*` 先进入 Worker，再由静态资产 SPA fallback 处理未知
  前端路由。
- P1（已完成）：`src/api/ghproxy.ts` 已兼容 Cloudflare 文档导航重写后的编码路径，
  例如 `https%3A/github.com/...` 或 `https%3A%2F%2Fgithub.com/...`。归一化和单元测试
  覆盖原始、编码冒号和编码斜杠三种路径。
- P2：补充真实部署验证脚本，用 Safari WebDriver 点击 Download，确认
  `~/Downloads` 出现对应文件且页面不跳转到 SPA HTML。
- P3：用户完成 Wrangler 认证后部署，再用真实部署重新跑 Safari 验证；通过后
  同步 README、本文档与 `TODO.md`。

### P17：Release 页面解析兜底（已完成）

- P0：已扩展归一化响应的数据来源字段，在 GitHub API `403`/`429` 后通过同源
  `/api/ghproxy/` 获取 `/releases/latest` 页面。
- P1：已解析最新 tag 与 `expanded_assets` 片段中的当前仓库下载链接，按 tag 重建
  源码归档，并复用既有资产分类、推荐、选择和代理下载流。
- P2：已补充 API 兜底、跨仓库链接拒绝、解析失败错误保持、前端日志警告与 URL
  恢复回归；Token 不会进入页面请求。
- P3：已通过 Biome、typecheck、相关测试和构建门禁，并同步本文档与 `TODO.md`。

### P18：迁移到 Vite 并升级全部依赖（已完成）

- P0：已用 Vite 和 React 插件替换 Farm，保留 `dist/`、React HMR、全栈开发入口、
  Wrangler Workers 运行时及 Cloudflare 静态资产部署行为；`/api/*` 由 Vite 代理到
  Wrangler。开发端口默认值保持为 3000/8787，并支持 `VITE_PORT`、`WRANGLER_PORT`
  覆盖。
- P1：已移除 Farm 配置和依赖，升级全部直接依赖与锁文件中的传递依赖，允许跨主版本。
  Markdown 文档改由 Vite URL asset 导入，保持只在 API 文档路由按需加载。
- P2：已通过 typecheck、Biome、83 个单元测试、24 个桌面/移动端端到端测试及 Vite
  生产构建；本地 Vite + Wrangler 页面启动成功，`/api/ping` 代理返回 200。
- P3：Vite 浏览器启动另有一个未阻断功能的 `/favicon.ico` 404；项目没有 favicon
  资源。后续可单独补充站点图标。

### P19：HTTPS Git 克隆支持（已完成）

- P0：已开放只读 Git Smart HTTP 服务发现与 upload-pack POST，修正二进制请求体和
  上游 header 转发，保持文件下载及 Git 响应语义。
- P1：已补充实际路由、协议 v0/v2 header、二进制请求/响应、重定向、只读边界及
  Git 路径不被误判为附件下载的回归。
- P2：已同步 README、API 文档和当前 origin 克隆示例，通过类型检查、Biome、
  109 项单元/组件测试、24 项 E2E、生产构建与 Wrangler dry-run。本地 Worker
  使用协议 v0、v2 分别对 `Craun718/ghproxy-plus` 执行 `clone --depth=1` 成功，
  并通过代理完成 `fetch --depth=1`、`pull --ff-only --depth=1` 与 `git fsck`。
- P3：已同步本文档与 `TODO.md`，纳入 P20 v2.1.0 发布；未推送、未执行真实部署。

### P20：v2.1.0 发布（待手动推送及发布）

- 本次新增只读 HTTPS Git 克隆能力，按次版本升级为 `2.1.0`；保留已同步的
  v2.0.2 依赖更新与现有文件下载行为。
- 已更新 `package.json` 为 `2.1.0`，发布说明见 `docs/releases/v2.1.0.md`；
  typecheck、Biome、109 项单元/组件测试、24 项 E2E、生产构建与 Wrangler dry-run
  均已通过。本地发布提交与 `v2.1.0` tag 已获用户授权；远端推送和 GitHub
  Release 尚未执行。
- P16 Safari 真实部署下载路由仍待线上验证，不计入本次发布，不宣称线上已修复或部署。
- 创建提交需用户明确授权；Git 分支及 tag 必须由用户手动推送。远端具备对应
  提交和 tag 后再发布 GitHub Release，发布不得触发未授权的代码推送或真实部署。

### P21：页脚版本号与构建日期（已完成）

- 已在 Vite 构建时从 `package.json` 注入版本号及当前 UTC ISO 时间，提供前端类型声明。
- 共享 Footer 显示 `v<version>` 与 `Built YYYY-MM-DD UTC`，保留完整时间语义和
  悬停提示，保持现有配色与紧凑布局。
- 类型检查、Biome、109 项单元/组件测试、24 项 E2E 与生产构建通过；生产预览确认
  1280px/320px 均展示正确版本及构建日期、无水平溢出。已提交 `3bf4664`，未部署。

### P22：v2.1.1 版本升级（已完成）

- 已将 `package.json` 版本从 `2.1.0` 升为 `2.1.1`，纳入页脚版本号与构建日期展示，
  新增 `docs/releases/v2.1.1.md` 发布说明。
- 单独创建版本升级提交；仅纳入版本字段与相关文档，不纳入工作区已有包管理器及
  锁文件改动。本次不创建 tag、不推送、不发布远端 Release 或部署。
- 已通过类型检查、Biome、109 项测试与生产构建，并确认产物包含新版本。

### P23：下载兼容性、分享恢复与 Release 分页（已实现，完整兜底重试 E2E 待补充）

- 保留推荐候选和评分。在结果卡及资产列表标记推荐项，当前选择出现已知的设备平台或
  架构冲突时，在下载按钮前给出文字警告，允许继续下载或复制链接。
- 分享参数保持 repo、release、asset。以 tag、资产来源和完整文件名生成跨数据
  来源的标识。兼容旧链接，仅在相同版本内恢复唯一匹配的旧资产。无匹配时保留推荐
  标记，由用户确认下载项。
- 生成源码归档 URL 时逐段编码 tag 或分支名，保留 ref 中的斜杠。
- REST Release 首批加载 20 条，后续按需分页。在已加载范围搜索，合并时按 tag 去重。
  分享指定版本不在首批时按 tag 查找，兼容旧数字 ID。后续分页匿名发起，失败保留
  已有结果与选择。HTML 兜底仍仅支持最新 Release。
- HTML 兜底提示仅最新 Release；返回预填重试表单或点击首页徽标不得自动重查旧仓库。
  提交临时 Token 后恢复 REST 首批结果，后续分页仍受匿名额度限制。修订 `63bab42` 的
  [Quality CI](https://github.com/Craun718/ghproxy-plus/actions/runs/53011484471)
  中类型检查、Biome、122 项单元/组件测试、构建及现有 26 项桌面/移动 Chromium E2E 均通过。
  HTML 兜底成功、返回预填表单并提交有效 Token 的完整路径由组件测试覆盖，尚未补充浏览器 E2E。
- 本地 Chrome 使用 101 个 Release、每个 Release 28 个资产的模拟仓库重复测量 9 次。
  首次查询仍发出 2 个 GET。Release 首批 JSON 从 606,496 B 降至 121,135 B，
  gzip 从 19,592 B 降至 4,217 B。提交查询到下载按钮可见的中位耗时从 91 ms 降至
  86 ms。耗时反映本地模拟环境。

### P24：Hono 5.x 大版本升级（已实现，CI 验证待完成）

- 依据 Hono v5 迁移指南升级主依赖，保持 pnpm 11.9.0 和依赖最低发布年龄策略，不关闭
  或豁免该策略。优先选择满足策略的最新稳定 5.x；5.0.8 尚未满足 24 小时发布年龄时使用 5.0.7。
- 现有 ESM 与 TypeScript Bundler 模块解析保持不变，Node.js 最低版本声明同步为 22.12。
  Cloudflare Workers 继续使用原生 fetch 入口，不额外引入未使用的运行时 adapter。
- 保留现有 API 路由、代理行为、静态资源与前端架构；仅修正 v5 不兼容处。
  冻结锁文件安装、类型检查、Biome、125 项单元/组件测试（含新增 Worker 入口 ping
  回归）、Vite 构建和 Wrangler dry-run 已在 Node.js 24 环境通过。原有 API 代码无需
  修改；shadcn 间接依赖仍独立使用 Hono 4.x。Chromium E2E 因本地浏览器下载返回 403
  待 CI 验证；Wrangler 本地运行因环境的网络接口限制未能启动。未实际发布或部署。

## 10. 验收定义

重构只有在以下条件全部满足时才算完成：

- 本文件中的强制约束全部落实，`TODO.md` 不再存在本轮未完成项。
- 所有代码文件与目录符合 kebab-case。
- shadcn/ui 使用 Luma style 和 Base UI 原语，品牌色值未变化。
- 共享数据由 `models/` 下的 Zustand 模型管理，不存在重复派生状态。
- CSS 仅使用 Tailwind CSS 和允许的全局 token/base 规则。
- Biome 以单引号、space、2 spaces 检查全部目标代码。
- 核心流程覆盖 0、1、多个 Release 及所有规定错误状态。
- 匿名浏览器查询仍是默认路径；Token 只能由浏览器临时直接传递给 GitHub，认证失败
  可恢复且不会进入 Worker、Zustand 或持久化存储。
- 首页示例为 `noctisynth/semifold`，导航显示 `API Docs`，浏览器标题为
  `GitHub Proxy Plus`。
- 页面保持首屏设计风格，内容高度尽可能小；除必要的长列表或高级选择外，尽量不让
  用户上下滚动。
- 320px 以上视口在 Token 收起和展开状态均无水平溢出。
- 搜索表单使用 shadcn/ui 官方 `Field`、`InputGroup`、`Collapsible`、`Button` 和
  `Badge` 组合；Token 区域视觉上从属于仓库主输入，不形成 Card 套 Card。
- GitHub 与 Key 前置 addon 在桌面和移动端都必须位于对应输入文字左侧；Token
  显示/隐藏按钮必须位于输入文字右侧。实现保持 addon 在 input 后的官方 DOM 顺序，
  并由 `align` 与 Tailwind flex order utility 控制视觉位置。
- 应用与文档不再包含 `NtskwK/ghproxy-plus` canonical 链接；所有面向用户的源码和
  部署入口指向 `Craun718/ghproxy-plus`。
- `wrangler.jsonc` 的 Worker 名称为 `ghproxy-plus-backend`，Wrangler dry-run 能以该
  名称完成配置解析；Wrangler 配置不得继续使用旧名称 `gpp-hono`。
- GitHub 代理下载在直接响应和 CDN 重定向后都使用安全的原始文件名，并强制附件
  下载；Unicode 与恶意文件名不会造成乱码、路径逃逸或 header 注入。
- 真实部署的顶层文档导航下载必须由 Worker 处理 `/api/ghproxy/*`，不能被
  Cloudflare Assets SPA fallback 接管；Safari 点击 Download 应直接在
  `~/Downloads` 出现文件，而不是跳转后渲染 SPA HTML。
- Release/Asset 可以通过 Base UI Combobox 搜索，保留现有分组、元数据、推荐、URL
  恢复和 Zustand 单向状态流；设备匹配不隐藏其他资产，单 Release 仍可下载，空搜索
  不会改变选择。
- 资产推荐按已知文件后缀优先：真实安装包/归档包优先于 `yml/yaml/json/xml` 等
  配置/更新元数据；后缀可推导平台时优先于文件名中的 OS 词，平台或架构冲突仍不得
  压过匹配项。
- RecommendedAsset 在桌面断点将包概览与属性左右分栏，320px 回退为上下布局；
  `/download` 垂直节奏已收紧，主操作触屏高度继续不低于 44px。
- `/download` 在 `ready` 状态将仓库上下文、推荐资产、仅源码提示和 Release/Asset
  选择器合并到结果卡；选择器常驻可见，桌面端并排，移动端上下排列。
- 浏览器直接请求 GitHub Repository/Releases API，Worker 不再暴露 `/api/repos` 或
  `/api/download`；组件与 Zustand 仍只接收归一化的项目响应模型。
- `/docs` 中 `/api/ping` 的 curl 示例使用当前浏览器 origin，不再出现 `[host]`
  占位符。
- CI 的类型检查、lint、测试、构建和必要 E2E 全部通过。
- README、`DESIGN.md`、`TODO.md` 与实际实现一致。

## 11. 当前实施基线

Craun718 选择性同步于 2026-08-09 完成。2026-08-10 根据 PR #2 review 和预览环境
429 证据批准并完成 P8 数据边界修订；P9 已将下载结果迁移至独立子页面。

当前基线：

- Node.js 支持版本为 22.12 及以上，包管理器固定为 pnpm 11.9.0；仓库仅保留
  `pnpm-lock.yaml`。
- Cloudflare Worker 名称为 `ghproxy-plus-backend`，构建和 Wrangler dry-run 已通过；
  真实部署、自定义域、变量、路由和其他 Cloudflare 环境资源迁移尚未执行。
- canonical repository、Header、Footer、README 与 Cloudflare 一键部署入口统一指向
  `https://github.com/Craun718/ghproxy-plus`；本地 `craun718` remote 跟踪该仓库，完整
  重构通过新分支 `refactor-v2` 交付，不覆盖 `Craun718/main`。
- shadcn/ui 使用 `base-luma` 风格与 Base UI 原语；业务实际使用的通用原语保留在
  `src/components/ui/`，Radix 目标组件和未使用组件已移除。搜索表单使用官方 CLI
  生成并经 Biome 审查的 `Field`、`InputGroup`、`Collapsible`、`Button` 和 `Badge`
  组合。GitHub 与 Key addon 显式使用 `inline-start`，Token 显示/隐藏 addon 使用
  `inline-end`；三者保持在 input 后的官方 DOM 顺序，并由 E2E 校验实际视觉位置。
- `src/models/repository-download-model.ts` 管理异步状态、请求取消、竞态保护和选择；
  URL 通过单一 hook 恢复并 replace 同步 `repo`、`release` 和 `asset`。
- `src/lib/repository-api.ts` 由浏览器直接访问 GitHub、执行默认分支回退、数据归一化
  和稳定错误映射；Worker 仓库查询、LRU 缓存与旧 `/api/download` 已退出运行路径，
  `/api/ghproxy/` 保持不变。
- 仓库查询表单提供折叠的临时 GitHub Token 输入；Token 只存在于页面局部状态并由
  浏览器直接发送给 GitHub API，不经过当前 Worker。无效 Token 映射为
  `invalid-token`，限流时自动展开认证区域。Token disclosure 为
  轻量辅助操作，展开后使用单层 muted surface 和带显示/隐藏操作的密码 Input Group。
- 首页只承载仓库查询、输入校验与可恢复查询错误；成功的查询在同一页完成后进入
  路由懒加载的 `/download` 结果页，因此临时 Token 不会穿过路由、URL 或 Zustand。
  `/download` 直接访问时匿名恢复查询，缺少 `repo` 时返回首页，错误时提供预填
  首页的 Token 重试入口。仓库摘要、仅源码提示、推荐资产、下载/复制操作与高级
  Release/Asset 选择全部位于该结果页；高级选择器随结果页静态加载，不进入首页
  初始 JavaScript。
- `/docs` 使用路由懒加载，Worker 静态资源启用 SPA fallback，主页不加载 API
  Markdown；API 文档的 `/api/ping` curl 示例在渲染前将 `https://[host]` 替换为
  当前 `window.location.origin`。
- `/download` 结果页使用紧凑垂直节奏；`ready` 状态由单一结果卡承载仓库上下文、
  推荐资产、仅源码提示、Release/Asset 选择器和下载/复制操作，`empty-release` 等
  非 `ready` 回退状态仍使用仓库摘要卡。RecommendedAsset 在桌面将包概览与属性左右
  分栏，内嵌选择器桌面并排，下载/复制操作保持底部布局和 44px 触屏目标；操作反馈
  位于结果卡外部、独占一行并显示在操作行下方，不与按钮共享同一行。
- `/download` 的 `Search another repository` 与 `/docs` 的 `Back to downloads`
  使用 `ghost`/`sm` 按钮样式，并默认叠加 `bg-muted`（dark 下 `bg-muted/50`），
  浅色背景常显；hover 使用 `bg-foreground/30`（dark 下同理）显示深色反馈。
- 资产推荐为纯函数；平台推断先看 `.exe/.dmg/.pkg/.appimage/.deb/.rpm/.apk/.ipa`
  等已知后缀，再看文件名平台词。评分区分格式优先级、平台匹配/冲突和架构匹配/冲突，
  `yml/yaml/json/xml` 等配置文件作为独立类型展示，不会参与默认推荐或压过真实
  安装包。
- Release 与 Asset 高级选择使用正式 shadcn/ui CLI 生成并经精简审查的 Base UI
  Combobox。Release 按名称与 tag 搜索，Asset 按名称、类型、平台、架构和格式搜索并
  保留分组、元数据及推荐标记；稳定 ID 仍是 Zustand 与 URL 的唯一选择标识。搜索词
  和弹层状态只存在于组件本地，空结果不改变当前选择。高级选择器随路由懒加载的
  下载结果页一起加载，不进入首页初始 JavaScript。
- `/api/ghproxy/` 支持成功 GET/HEAD 文件响应的强制附件下载，在多级 CDN 重定向后
  保留初始 GitHub URL 文件名，并输出安全 ASCII `filename` 与 RFC 5987 `filename*`；
  Unicode、非法百分号、路径分隔符、控制字符和 header 注入均有自动化回归覆盖。
- `/api/ghproxy/` 支持公开 GitHub 仓库的 HTTPS `clone`、`fetch` 和 `pull`，仅为
  `git-upload-pack` 开放 POST；Git 协议 header 与二进制数据保持原样，Git 响应
  不添加附件下载 header。协议 v0/v2 的本项目 `--depth=1` 克隆均已在本地 Worker
  验证；线上部署尚未更新。
- 首页示例为 `noctisynth/semifold`，顶部导航显示 `API Docs`，浏览器标题为
  `GitHub Proxy Plus`。
- `src/globals-css.test.ts` 锁定迁移前全部 light/dark OKLCH 值。为满足 WCAG AA，
  控件只调整现有语义前景 token 的使用方式，没有修改任何原始 OKLCH 数值。
- Biome 以单引号、2 spaces 检查全部业务与 shadcn/ui 源码；CI 只读运行
  typecheck、lint、unit/component、build、Playwright 和 axe 门禁。
- 下载结果页与其高级选择器不进入首页初始 JavaScript。
- 自动化覆盖 320px、390px、768px、1280px、1440px 断点，Token 展开态、桌面和
  移动核心流程、键盘路径、axe，以及 LCP < 2.5s、CLS < 0.1、INP < 200ms 的
  本地浏览器冒烟预算。修订 `63bab42` 的 [Quality CI](https://github.com/Craun718/ghproxy-plus/actions/runs/53011484471)
  中 Vitest 122/122、现有 Playwright 26/26 通过；完整 HTML 兜底后提交 Token 路径的浏览器 E2E 待补充。
