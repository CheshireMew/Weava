# 网站故障应修在哪一层

同类网站应该共享框架修复。修改一个站点的数据、代理或扩展，只能证明该站恢复；框架修复还需要公共实现、正常入口和不依赖原站的回归证据。

| 问题 | Weava 承担的职责 | 来源适配器、业务扩展或外部系统承担的职责 |
| --- | --- | --- |
| 启动窗口空白、找不到网址 | 创建站点的启动器立即显示进度；启动成功输出实际端口、站点名及配置后的后台路径；保留失败退出码 | 实例选择自己的名称、端口及后台路径 |
| 文字越界、组件错位、留白消失 | 内置主题隔离默认页头、容器、行高等样式；区块结构与 CSS 一致；布局属性可校验和保存 | 来源适配器识别原站组件并保留图标、列数、课程顺序等数据；站点保有作者编辑 |
| 框架更新了，业务仍是旧代码 | 分别展示框架与扩展状态；提供按扩展编号更新的公共流程；扩展更新进入同一次预检、恢复点和回退 | 扩展包声明自身代码文件及版本；账号、来源快照、缓存和站点模板不能混入代码更新清单 |
| HTML 正常，CSS、脚本或视频失效 | 升级检查实际依赖；HEAD 失败后用限定 Range 的 GET 核实；拒绝把 HTML 兜底页当成样式或脚本；比较新增依赖的失败；为缓存页面保留其旧版本 CSS/JS | 外部来源需要说明访问要求；反向代理映射属于部署配置，必须与预检一致 |
| 视频跳转到无法抓取的临时地址 | 提供同源媒体流式响应、Range、HEAD、条件请求、取消下载及代理缓冲控制 | 来源扩展负责鉴权、签名续期、域名校验和来源错误；Notion 接口规则不进入核心 |
| 迁移后搜索标题、canonical、索引策略改变 | 提供独立于主题的导入 SEO 元数据和运行时 SEO；普通/视频地图正确分组；升级前后逐页比较 | 适配器读取旧站真实元数据，说明有意的 noindex 和旧网址映射；Google 决定最终收录 |
| 更新丢内容或统计、牵连其他网站 | 实例数据与不可变程序分离；保留内容修订、统计库和恢复流程；逐站选择版本和更新 | 来源统计表的字段映射由该来源的导入器承担；服务器服务和域名由部署工具管理 |
| 不知道 Google 为什么没收录 | 给出本地可证明的 HTTP、robots、canonical、地图和资源证据，区分技术故障与有意排除 | Search Console 的账号、导出和 Google 抓取状态属于外部服务，HTTP 200 不能作为已收录的证据 |

## 下一站使用的入口

`site create` 共用启动器；Weava 默认主题样式只作用于其自身的 `data-theme="default"` 页面。资料库主题不依赖 Crypto 扩展。普通正文、讨论、广告和代码块等共享组件仍保留通用样式。

升级预检及正式选择都会保存 `assetProgramIds`。缓存页面引用旧 `/_astro/` 或 `/_admin/assets/` 文件时，只从该站选用过、仍登记且摘要一致的不可变程序中读取对应公开文件。其它站点的版本不会自动进入候选；真正缺失或摘要不符的资源继续返回 404。保留的版本仍是这些缓存资源的来源，不能仅因已切换程序就删掉它们。

框架和扩展独立选择。普通 `site update` 保留站点扩展代码；需要同时更新扩展时使用：

```text
weava site status my-site
weava site update my-site --to PROGRAM_ID --refresh-extension catalog,weather --check
weava site update my-site --to PROGRAM_ID --refresh-extension catalog,weather
```

若 SEO 有差异，按既有流程审阅报告并使用对应的 `--accept-seo` 指纹。预检缓存绑定扩展编号，不能把“更新框架”的预检套到“同时更新扩展”的操作。旧 `--refresh-crypto` 仅为通用选项的兼容别名。

不可变程序中的 `runtime/extension-packages.json` 声明包编号、版本、编译入口和文件映射。每个来源包维护自己的映射；托管器不内置来源目录。更新仅接受已安装且入口匹配的扩展，并记录代码摘要。`site status` 显示 `installedVersion`、`suppliedVersion`、`codeUpdateAvailable` 和 `locallyModified`，以免把框架版本等同于业务版本。旧程序没有包清单时不会臆测更新文件。

扩展工厂及站点 SDK 都能调用 `remoteMediaResponse(request, load, options)`。`load` 接收应向来源发送的请求头及取消信号，返回上游 Response。框架不整段缓存媒体；来源凭据及签名缓存由扩展保管。

迁移入口使用 `importedPageMetadata` 保存来源完整搜索标题、描述及 canonical，不重新套用新主题的标题后缀。有冲突的来源 metadata 必须先处理。Crypto 的 `migrate library --dry-run` 对已转换站点会从不可变原始修订计算缺失布局属性；正式执行只发布有变化且没有未发布编辑的页面。找不到原始修订及跳过的草稿在结果中明确列出，重复执行不创建重复修订。

## 回归范围

`start-message`、`theme-isolation`、`library`、`library-repair`、`imported-seo`、`video-sitemap`、`remote-media-response`、`extension-update`、`program-assets` 和既有 `seo-upgrade`、`upgrade-activation` 测试加入常规架构验证。它们覆盖独立站名和主题、两个非 Crypto 扩展、非视频文件流、错误资源响应、旧资源保留与真正的缺失文件、布局修复的草稿与重复执行，以及回退。

这些自动检查不声称能判断完整视觉等价。内置主题或组件布局变化仍需对照真实桌面与窄屏；换主题本身也不承诺复刻另一主题的外观。检查应覆盖本次变动，不自动扩展成全部网站巡检或服务器发布。
