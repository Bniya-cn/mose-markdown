<p align="center">
  <img src="src/icon.svg" width="88" height="88" alt="墨色图标">
</p>

<h1 align="center">墨色 · Mose</h1>

<p align="center"><strong>打开就是正文的本地 Markdown 编辑器。</strong></p>
<p align="center">一页写作 · 原样保存 .md · 图表和公式离线渲染</p>

<p align="center">
  <a href="https://github.com/Bniya-cn/mose-markdown/releases/latest"><strong>下载墨色</strong></a> ·
  <a href="开始使用.md">开始使用</a> ·
  <a href="#从源码构建">从源码构建</a> ·
  <a href="CHANGELOG.md">更新记录</a>
</p>

<p align="center">
  <img src="docs/media/mose-editor.png" width="100%" alt="墨色的单栏编辑界面：正文中的流程图和时序图由旧 Markdown 语法直接渲染">
</p>

## 给习惯直接在正文里写的人

墨色是一个独立的简体中文桌面编辑器。菜单和排版工具用到时再打开；写作、搜索、版本历史和导出都在本机完成。文档还是普通 UTF-8 Markdown，可以交给其他编辑器继续使用。

**1.4 新增**：截图可以直接粘贴，图片也能拖进正文。附件留在文档旁边，另存到其他目录时跟着走。

<details>
  <summary>预览独立图表查看器</summary>
  <p><img src="docs/media/mose-diagram-viewer.png" width="100%" alt="墨色图表查看器：顶部是缩放、适应窗口与铺满窗口工具，独立画布中显示可拖动的交付流程图"></p>
</details>

| 你可以做什么 | 墨色怎么处理 |
| --- | --- |
| 写正文 | 在同一页编辑标题、列表、表格和任务；随时切换源码，按需打开大纲和专注模式。 |
| 打开已有技术文档 | 在正文显示 LaTeX、化学式、Mermaid、`flow` / `flowchart` 和 `sequence`；点击脚注可跳到定义再返回。 |
| 阅读大图和长流程 | 点击「放大查看」进入独立画布。支持拖动平移、滚轮缩放、输入比例和调整查看区，`Esc` 回到正文。 |
| 放大整个文档 | 点底部的百分比，选择 50%–300%。文字、表格、公式和图表一起缩放，源码模式沿用该比例。 |
| 整理截图和插图 | 粘贴、拖入或选取本地图片。磁盘上仍是普通 `.md` 与 `assets`，重复插入会复用相同图片。 |
| 继续写 Typora 或 GitHub 的文档 | 渲染文内目录、上下标、五种中文提示块和高亮，保存时保留 Markdown 写法。 |
| 沿用习惯的排版 | 内置三套主题，可调字体、字号、行距、正文宽度和段落间距。兼容一部分旧版 Typora CSS，详见 [外观与排版](开始使用.md#外观与排版)。 |
| 把旧文档带进来 | 内置 Word 导入，也能用本机 Pandoc 批量导入 EPUB、ODT、HTML 等旧稿。每份结果各自有 Markdown 与图片文件，原件保留。 |
| 编辑带扩展语法的旧稿 | 支持的段落继续可视编辑，混合文档里的 YAML、原始 HTML 和复杂语法保留原文。 |
| 管理一个本地文档目录 | 搜索文件名或用整词、正则搜索正文，跳转到命中行；本地链接和 Wiki 链接可以打开另一篇文档并定位到标题。 |
| 恢复和交付成稿 | 对照本机历史、恢复异常退出前的草稿；可导出 HTML、A4 PDF、Word、PNG/JPG 长图，也可交付 EPUB、ODT 或 LaTeX。 |

## 下载与使用

前往 [GitHub Releases](https://github.com/Bniya-cn/mose-markdown/releases/latest) 选择平台。解压后可以打开包里的 `图表查看示例.md` 试用缩放和拖动，或打开 `技术示例.md`、`兼容写法示例.md` 和 `链接示例/阅读入口.md`。

在「文件 → 导入 Word…」可以把已有 `.docx` 转成 Markdown；在「文件 → 导出」选择 **Word（.docx）** 可以把成稿交给使用 Word 的同事。两种操作都在本机完成。

文档较多时用「文件 → 批量导入文档…」，可混合选择文件，最后一次选择输出目录。需要 EPUB、ODT 或其他交换格式时，走「文件 → 导出 → 其他格式（Pandoc）」。完整格式和图片处理说明见 [开始使用](开始使用.md#批量导入和更多导出格式)。

想直接分享排好的成稿，在「文件 → 导出」选择 **PNG 图片** 或 **JPG 图片**，宽度可以选 480–1600 像素。长图会带上文中的表格、公式、流程图和可读取的本地图片，也会包含尚未保存的修改。

| 平台 | 下载哪份 | 启动方式 |
| --- | --- | --- |
| macOS 13+（Apple 芯片） | `mose-macos-arm64.zip` | 打开「墨色.app」。应用有本机签名，未做 Apple 公证。 |
| Windows x64 | `mose-windows-x64.zip` | 解压整个目录，运行 `Mose.exe`；常见 Intel / AMD 电脑用这一份。 |
| Windows ARM64 | `mose-windows-arm64.zip` | 解压整个目录，运行 `Mose.exe`；仅适用于 ARM 设备。 |

macOS 原生读写、导出和恢复有实测覆盖。Windows 提供两个架构的便携包，已验证构建和包内文件；Windows 真机验收仍待完成。当前兼容边界见 [替代范围与验收](替代范围与验收.md)。

## 从源码构建

共享编辑界面使用 Tiptap、KaTeX、Mermaid、flowchart.js 和 js-sequence-diagrams；macOS 外壳使用 AppKit / WKWebView，Windows 外壳使用 Electron。

需要 Node.js/npm。Mac 构建还需要 Xcode Command Line Tools 和 ImageMagick；组装 ZIP 需要 Python 3。首次安装构建依赖需要联网，应用本身无需联网运行。

```bash
npm ci --ignore-scripts
./build-web.sh
./build-app.sh
./tests/run-native.sh
./tests/run-draft-recovery.sh
./tests/run-desktop-delivery.sh
node --test tests/windows-document.cjs tests/workspace.cjs tests/workspace-history.cjs tests/linked-markdown.cjs tests/search-engine.cjs tests/attachments.cjs
node package-windows.mjs
node package-windows.mjs --arm64
./assemble-release.sh /path/to/an/existing/output-directory
```

如需在 Mac 上运行 Electron 回归测试，使用常规 `npm ci` 安装测试所需的 Electron 可执行文件。构建结果位于 `build/墨色.app` 与 `build/windows/`。
安装 Pandoc 之后，`./tests/run-desktop-delivery.sh` 会额外验证九种输出、批量导入和断网边界。

## 参考与依赖

写作界面的交互参考 [Typora](https://typora.io/)、[MarkText](https://github.com/marktext/marktext) 和 [Typodown](https://github.com/vemonet/typodown)。墨色是独立实现，各第三方依赖的声明随应用打包。[时序图渲染器来源与许可](web/vendor/js-sequence-diagrams/README.md)。
