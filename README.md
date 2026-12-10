<p align="center">
  <img src="src/icon.svg" width="88" height="88" alt="墨色图标">
</p>

<h1 align="center">墨色 · Mose</h1>

<p align="center"><strong>打开就是正文的本地 Markdown 编辑器。</strong></p>
<p align="center">一页写作 · 原样保存 .md · 图表和公式离线渲染</p>

<p align="center">
  <a href="https://github.com/Bniya-cn/mose-markdown/releases/latest"><strong>下载墨色</strong></a> ·
  <a href="#快速上手">快速上手</a> ·
  <a href="开始使用.md">完整手册</a> ·
  <a href="#从源码构建">从源码构建</a> ·
  <a href="CHANGELOG.md">更新记录</a>
</p>

<p align="center">
  <img src="docs/media/mose-editor.png" width="100%" alt="墨色的单栏编辑界面：正文中的流程图和时序图由旧 Markdown 语法直接渲染">
</p>

## 给习惯直接在正文里写的人

墨色是一个独立的简体中文桌面编辑器。菜单和排版工具用到时再打开；写作、搜索、版本历史和导出都在本机完成。文档还是普通 UTF-8 Markdown，可以交给其他编辑器继续使用。

**1.4 新增**：截图可以直接粘贴，图片也能拖进正文。附件留在文档旁边，另存到其他目录时跟着走。

## 下载并启动

到 [GitHub Releases](https://github.com/Bniya-cn/mose-markdown/releases/latest) 下载下表对应的 ZIP，先完整解压。启动后会看到一页可直接输入的正文。

| 平台 | 下载哪份 | 解压后打开 |
| --- | --- | --- |
| macOS 13+（Apple 芯片） | `mose-macos-arm64.zip` | 双击「墨色.app」。应用有本机签名，未做 Apple 公证。 |
| Windows x64（常见 Intel / AMD 电脑） | `mose-windows-x64.zip` | 在解压后的目录内运行 `Mose.exe`，保留旁边的运行文件。 |
| Windows ARM64（ARM 设备） | `mose-windows-arm64.zip` | 在解压后的目录内运行 `Mose.exe`，保留旁边的运行文件。 |

macOS 原生读写、导出和恢复有实测覆盖。Windows 两个架构已验证构建与包内文件；Windows 真机验收未执行。详见 [替代范围与验收](替代范围与验收.md)。

## 快速上手

用安装包自带的示例写一份带图笔记，再导出为可离线打开的网页。先准备一张本地 PNG 截图。

1. **打开示例。** 在墨色里选择「文件 → 打开…」，打开解压目录内的 `技术示例.md`。正文里可以直接看到公式和流程图。
2. **保存一份自己的笔记。** 选「文件 → 另存为…」，把副本保存到可写入的目录，命名为 `我的笔记.md`。接下来编辑这份副本。
3. **插入并保存图片。** 把光标放在正文里，选「文件 → 插入本地图片…」，选择刚才准备的 PNG，然后用 `⌘S`（Mac）或 `Ctrl+S`（Windows）保存。正文会显示插图；在 `我的笔记.md` 旁边会看到保存图片的 `assets` 文件夹。手动移动或分享 Markdown 时，把两者一起带走。
4. **导出并检查。** 选「文件 → 导出 → HTML…」，保存为 `我的笔记.html`。用浏览器打开它，确认公式、流程图和刚插入的图片都能显示。这份 HTML 已内嵌图片，可以单独发送。

### 选一个常用操作试试

| 我想做什么 | 从哪里开始 | 完成后会看到什么 |
| --- | --- | --- |
| 放大一张流程图 | 打开包内的 `图表查看示例.md`，点图表下方「放大查看」。拖动或调整缩放，按 `Esc` 返回正文。 | 图表在独立画布里显示，正文及其整体缩放保持原样。 |
| 把 Word 旧稿转成 Markdown | 选「文件 → 导入 Word…」，选择 `.docx` 和输出位置。 | 输出目录下新建 `文件名 - Word 导入` 文件夹，里面有 Markdown，若原稿有可导入的图片则还会有 `assets`。墨色会打开导入的文档。 |
| 把成稿交给 Word 用户 | 打开稿件，选「文件 → 导出 → Word（.docx）…」，设置文件名与保存位置。 | 在所选目录得到 `.docx`，常见文字和表格可继续编辑，图表以图片嵌入。 |
| 导出一张长图 | 选「文件 → 导出 → PNG 图片…」或「JPG 图片…」，选择宽度并设置保存位置。 | 整篇文档生成一张图片，高度超限时可改用 PDF。 |

批量导入、EPUB 等交换格式及本机 Pandoc 的要求见 [批量导入和更多导出格式](开始使用.md#批量导入和更多导出格式)。快捷键、图片格式与其他操作见 [完整手册](开始使用.md)。

## 能做什么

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

## 从源码构建

共享编辑界面使用 Tiptap、KaTeX、Mermaid、flowchart.js 和 js-sequence-diagrams；macOS 外壳使用 AppKit / WKWebView，Windows 外壳使用 Electron。

在仓库根目录运行下列命令。需要 Node.js 和 npm，首次安装依赖需要联网。构建 Mac 应用还要准备 Xcode Command Line Tools 和 ImageMagick。

### 构建并打开 macOS 应用

```bash
npm ci --ignore-scripts
./build-app.sh
open build/墨色.app
```

### 构建 Windows 便携版

在 Mac 上可交叉构建两个架构。先安装依赖并打包共享界面，再选择需要的架构。两个打包命令都执行会产出 `build/windows/Mose-win32-x64/` 和 `build/windows/Mose-win32-arm64/`；在对应的 Windows 设备上打开目录内的 `Mose.exe`。

```bash
npm ci --ignore-scripts
./build-web.sh
node package-windows.mjs
node package-windows.mjs --arm64
```

测试可按需执行：Mac 原生测试用 `./tests/run-native.sh`，草稿恢复用 `./tests/run-draft-recovery.sh`。要在 Mac 上运行 `./tests/run-desktop-delivery.sh`，先执行常规 `npm ci` 安装 Electron 可执行文件；本机装有 Pandoc 时，该测试也会检查批量转换和九种输出。

三个平台的构建都完成后，可用 Python 3 和打包脚本组装发布 ZIP。先创建输出目录，再运行脚本：

```bash
mkdir -p build/release-output
./assemble-release.sh build/release-output
```

## 参考与依赖

写作界面的交互参考 [Typora](https://typora.io/)、[MarkText](https://github.com/marktext/marktext) 和 [Typodown](https://github.com/vemonet/typodown)。墨色是独立实现，各第三方依赖的声明随应用打包。[时序图渲染器来源与许可](web/vendor/js-sequence-diagrams/README.md)。
