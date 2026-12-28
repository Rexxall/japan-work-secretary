<p align="right"><a href="README.md">English</a> · <a href="README.ja.md">日本語</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-zh-dark.png">
  <img src="assets/readme/hero-zh-light.png" width="100%" alt="Japan Work Secretary：任意连续 7 天都不超 28 小时，算出的工资和工资条对得上。一张 11/23–11/29 的工时卡：28 小时里已排 27，这 7 天的柱状图，盖着“1 h left”的章。">
</picture>

<p align="center"><a href="https://community.obsidian.md/plugins/japan-work-secretary"><b>在 Obsidian 里安装</b></a> · <a href="https://rexxall.github.io/#japan-work-secretary">看它怎么用</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/demo-zh-dark.svg">
  <img src="assets/readme/demo-zh-light.svg" width="100%" alt="Japan Work Secretary 三步：最忙的连续 7 天已排 27 小时，上限 28；加一班 2 小时，保存前就提示会到 29 小时；改成 1 小时，正好 28 小时。">
</picture>

## 三步上手

1. 在 *设置 → 第三方插件 → 浏览* 里安装并启用 **Japan Work Secretary** 后，用命令 **Japan Work Secretary: 打开面板** 打开面板。
2. 在 **设置 → Japan Work Secretary** 最上面的 **店铺和时薪** 里填好店铺和时薪。
3. 双击某一天记一班。

想先看看？在空面板里点 **载入示例一周** 查看示例。

**需要** Obsidian <!-- DOCS-SYNC:START min -->1.13<!-- DOCS-SYNC:END --> 或更高，只支持电脑；日历同步用 macOS 日历。**花费** 插件免费；AI 读班表是可选的，用你自己的密钥，由服务商按用量收费。

## 其余内容

<details>
<summary><b>让你的 AI agent 调用</b></summary>

[`skills/japan-work-secretary/`](skills/japan-work-secretary/) 是给 agent 使用本插件的说明。
把整个文件夹复制到 Claude Code 的 `~/.claude/skills/` 或 Codex 的 `~/.codex/skills/`。
在 Obsidian 桌面版的「设置 → 常规」中启用「命令行界面」。

</details>

<details>
<summary><b>遇到问题？</b></summary>

遇到问题？[复制一段排查提示词](docs/troubleshooting.zh-CN.md) 给你的 AI 助手。

</details>

<details>
<summary><b>全部功能</b></summary>

**记录在日本的打工排班：按时段算出工资，在一周快超过留学生 28 小时上限之前提醒你。**

<img src="docs/screenshots/hero-zh.jpg" width="900" alt="十二月打工面板：工时和预计工资、最忙 7 天已排 27 小时（上限 28）、和上期同期比的收入，以及排班日历">

- **按日本工资条的算法算工资：** 各店的早、日、晚、深夜时薪，加班、节假日津贴，以及你实际休息了多少。
- **记班次时检查每一个连续 7 天，** 保存前就告诉你这一班会不会让某一周超过 28 小时（学校长假期间为每天 8 小时）。
- **排班放在你的库里，** 可同步到 macOS 日历或导出 .ics，也能从消息或照片里读出排班。

**记一班**

<img src="docs/screenshots/quick-add.jpg" width="900" alt="记一班窗口：上方四个常用班次、日期栏，保存前显示预计工资、休息是否确认和最忙 7 天的合计">

*双击某一天，或点 **记一班**。常用的班次排在表单上方，点一下就填好店、时间和休息；表单一打开就是你这个星期几常上的那一班。日期栏可以改成任何一天。保存前会显示工资、休息有没有确认，以及加上这班后最忙的 7 天共多少小时。*

**工时卡总览**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/timecard-dark.jpg">
  <img src="assets/readme/timecard-light.jpg" width="600" alt="12/3–12/9 的工时卡：28 小时里已排 27:00，盖着“还剩 1:00”的章，今天还能接 1 小时，下面是这几天的五个班次，本月 ¥64,890 分成已上和还排着两部分">
</picture>

*设置 → Japan Work Secretary → 总览样式 → 工时卡。* 最忙的 7 天按 h:mm 记在 28 小时里，章上盖着还剩多少，写明所选那天还能接多久，下面列出这几天的每一班，最后是本月工资，分成已经上完的和还排着的。在日历上点哪天，卡片就按哪天回答。默认仍是原来的卡片。

**排班、工资和上限**

- **月视图和周视图，** 每家店一个颜色；固定班次和每周模板。侧栏窄到 380 px 以下时，班次改用店铺颜色显示开始的钟点，星期也缩成一个字。
- **时薪按生效日期分段：** 涨时薪时从那天起加一段，之前的班次仍按旧时薪。
- **按实际休息扣除。** 每个班次的休息分“未确认”和“已确认”。确认前不扣：28 小时按排班时长算，旁边同时显示扣掉休息后的工时和工资（按你填的计划休息，没填就按法定最低）。法律规定超过 6 小时应给 45 分钟、超过 8 小时应给 60 分钟（[劳动基准法第 34 条](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_34)），但这不代表你真的休了。
- **深夜是 22:00–05:00** （[第 37 条](https://laws.e-gov.go.jp/law/322AC0000000049#Mp-Ch_4-At_37-Pr_4)），按分钟算，21:00–06:00 的班会拆成晚间、深夜、早间三种时薪。
- **加班** （每天超 8 小时或每周超 40 小时）、店铺周日和节假日津贴（按每小时所在日期算）、法定休日割增（指定那一天后才生效）、交通费（同一家店一天只算一次）、从任意一天开始的工资月。跨两个月的那一周照样算加班，超过 40 小时的部分算进实际上班的那个月。带薪假按当天排的工时乘基本时薪算，不计加班；你的店可能用别的算法。
- **任意连续 7 天 28 小时，** 最忙的那段会在日历上标出。 **学校长假** 按每天 8 小时检查；学期和长假混在一起的一周标“需核实”，因为官方页面没写这种周怎么算，先把全部工时算进 28 小时。
- **收入提醒线，** 按月或按年。新装会带三条 2026 年的线，默认都关着，适用于“19–22 岁、由父母扶养”的学生：社保扶养（年收入不满 150 万日元）、父母税扶养（159 万）和本人所得税（178 万）。设置里附了国税厅和日本年金机构的页面。你存过的提醒不会被改；没动过的 2026 年以前默认值，设置里会给一个“改成现行值”按钮。插件不替你判断税额。
- **收入和上期比：** 一期还没过完时，只和上一期的同样天数比，不拿整期来比。

<img src="docs/screenshots/settings-limits.jpg" width="900" alt="设置里 2026 年的三条收入提醒和官方页面链接，以及长假日期">

**日历和工资笔记**

- 在 ⋯ 菜单里选 **同步新增和改动的班次** 或 **同步当前显示的这段** ，同步到 macOS 日历：只写有变化的班次，事件带隐藏标记原地更新，删掉的班次对应的事件也会移除。想让每个班次一保存就写进日历，打开 **设置 → macOS 日历 → 把班次写进 macOS 日历**；新装默认关，以前用过的保持开着。
- **导出 .ics** 后，可给 Google 日历、Outlook 或手机用。每期一个文件（`Shifts <开始> to <结束>.ics`），后导出的不会覆盖前一期。
- **Bases 截止日视图。** 在放申请笔记（ES、面试、在留卡更新）的 base 里，把视图换成“截止日”：按已过期、今天、本周、下周、之后分组，每条显示还剩几个工作日，跳过周末和日本节假日。再选一个勾选框属性（比如 `submitted`），已完成的就会隐藏。没开 Bases 时一切照旧。
- **存工资笔记：** 把每个班次、按店合计和加班写成一篇 Markdown，方便对照工资条（給与明細）。再次保存时只重写表格，`## Notes` 下面你自己写的内容会留着。
- **给一家店的其他打工地点工时申报：** 运行“为一家店生成其他打工地点的工时申报”，选店和一周或一个月。生成一篇日文申报单（他の勤務先での勤務時間）：这家店的班次、其他各打工地点每天的工时、最忙的连续 7 天对照 28 小时、长假里超过 8 小时的日子，不写工资。打印正好一页 A4。再存一次会保留你填的名字和补充；如果你改过插件写的行，这次就另存成带编号的一份。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/bases-dark.png">
  <img src="assets/readme/bases-light.png" width="100%" alt="base 里的截止日视图：实习报告过了 1 天，网测今晚截止，周日截止的 ES 只剩休息日，之后的各项显示还剩几个工作日。">
</picture>

**从这里开始（详细）**

1. 安装并启用 **Japan Work Secretary** 后，用命令 **Japan Work Secretary: 打开面板** 打开面板。
2. 面板是空的时候，点 **载入示例一周** 查看示例。会出现五个“示例店”的虚构班次，能看到工时、预计工资和 28 小时检查。示例不会同步到日历，也不会导出；点 **删除示例** 一键删掉。
3. 在 **设置 → Japan Work Secretary** 里填好店铺和时薪，然后双击某一天加上真实的班次。
4. 可选：想从文字或照片读排班，打开 **AI 读班表 → AI 服务**，选服务商和密钥，点 **检查**。

</details>

<details>
<summary><b>用 AI 读排班</b></summary>

<img src="docs/screenshots/read-shifts.jpg" width="900" alt="从选中文字读出的三个班次的核对清单：每行有工时和工资，其中一行标出扣掉休息后的工时，另有两行会让 7 天超过 28 小时">

*AI 读出的班次先进核对清单：可以改日期时间、取消某一行，也能看到哪些行会超过 28 小时（固定班次一起算）。和同一家店已有的班时间重叠的行默认不勾选，由你决定，不会删掉任何班次。点保存之前什么都不会写入。*

- **进度、取消、重试。** 读取时会显示进行到哪一步；“取消”会丢掉回复。失败时会说明原因（没填密钥、密钥被拒、余额不足、模型不存在、没有回复），并给“重试”；密钥没填或被拒时给“打开设置”。
- 一次读多张图片时，读成功的照样进核对清单，提示里会写出哪几张没读出来。

**AI 读班表的设置**

<img src="docs/screenshots/ai-settings.jpg" width="900" alt="AI 服务设置：服务商选的是 OpenAI，API 密钥一行有“Link…”和“Check”按钮，模型选的是 gpt-6-luna，推荐的模型排在前面">

- **服务商：** OpenAI（默认 `gpt-6-luna`）、Anthropic、Gemini、DeepSeek、OpenRouter、通义千问、Kimi、智谱、硅基流动、Ollama、LM Studio、任何 OpenAI 兼容服务，以及本机的 Claude Code、Codex 或 Antigravity（agy，Gemini）。这三个只能读文字；读排班照片要选 API 服务商和能识图的模型。
- **一把密钥各插件共用：** 密钥从 *设置 → 钥匙串* 里按统一的名字选，存一次，用同一服务商的插件都能用。
- **检查** 向服务商查询这把密钥能用哪些模型（免费）；服务商提供余额的，也会显示余额。模型菜单把推荐的排在前面。

</details>

<details>
<summary><b>需要什么、数据去哪里、插件会碰什么</b></summary>

| | |
|---|---|
| Obsidian | 1.13 或更高，只支持电脑 |
| 日历同步 | macOS 日历。导出 .ics 哪里都能用。 |
| 插件本身 | 免费，MIT 许可。不用注册，没有我们自己的服务器。 |
| AI 读班表 | 可不用。用你自己的密钥，按用量付给 AI 服务商。一张排班照片可能用到几千个 token，具体取决于模型和图片大小。其余功能都不需要 AI。 |

| 什么 | 发给谁 | 什么时候 |
|---|---|---|
| 选中的文字，或当前笔记里的图片 | 你选的 AI 服务 | 只在运行“从选中的文字读取班次”或“从当前笔记的图片读取班次”时 |
| “我在班表上的名字”里填的名字（填了才有） | 你选的 AI 服务，和文字或图片一起 | 每次读班表时。整店班表的照片里本来就有同事的名字，填不填都一样 |
| 查询模型列表，服务商支持时也查余额 | AI 服务 | 只在点 **检查** 或刷新模型列表时 |
| 班次事件 | 本机 macOS 日历（通过 AppleScript） | 同步时 |
| 下载日本节假日 | `holidays-jp.github.io` | 启动后，周缓存到期时更新 |
| 请求日元兑人民币汇率 | `frankfurter.dev`；实时汇率失败时改用 `exchangerate-api.com` | 打开面板时，每个视图每小时最多一次；到发薪日后，会获取并缓存那天的汇率 |

- **API 密钥** 存在本机 Obsidian 的钥匙串里，插件设置里只记名字，所以不会随库同步：换设备后要重新选一次。
- **班次、店铺、时薪和设置** 都在库里插件的 `data.json` 里。

#### 插件会碰什么

- **会运行的程序** （目录里的“Shell Execution”提示）：macOS 上的 `osascript`，只用来在“日历”里新增、更新、删除班次对应的事件：打开了 **把班次写进 macOS 日历** 时新增、修改、删除班次，以及从 ⋯ 菜单同步时。AppleScript 写死在插件里，班次信息作为参数传进去，不会拼成命令。AI 服务选了 Claude Code、Codex 或 Antigravity 时，读排班会运行本机的 `claude`、`codex` 或 `agy`；**检查** 只确认程序在不在。agy 会把每次对话存进 `~/.gemini/antigravity-cli`，插件拿到回答后就按 id 删掉这次排班建的那一条，别的不动；agy 的工作目录是系统临时文件夹里的空文件夹 `rex-ai-kit-agy`。除了这些不启动其他程序。
- **剪贴板：只写不读。** 导出窗口里的 **复制文字** 会复制排班文字。
- **网络：只有三类请求。** 读排班、点 **检查** 或刷新模型列表时，发给你在设置里填的 AI 服务地址；从 `holidays-jp.github.io` 下载日本节假日；从 `frankfurter.dev` 下载汇率，失败时改用 `exchangerate-api.com`。没有统计上报，也没有我们自己的服务器。设置最下面的“报告问题”和“功能建议”会在浏览器里打开 GitHub 的问题表单，只预填插件版本、Obsidian 版本和系统。

</details>

<details>
<summary><b>手动安装和升级</b></summary>

**在 Obsidian 里：** 设置 → 第三方插件 → 浏览，搜索 **Japan Work Secretary** 并启用。[PKMer](https://pkmer.cn/Pkmer-Docs/00-%E5%85%B3%E4%BA%8E/pkmer%E7%A4%BE%E5%8C%BAfaq/) 会自动同步官方目录中已收录的插件。

**手动：** 从 [最新版本](https://github.com/Rexxall/japan-work-secretary/releases/latest) 下载 `main.js`、`manifest.json`、`styles.css`，放进 `<库>/.obsidian/plugins/japan-work-secretary/`，重新加载后启用。

**核验下载：** 从 1.7.1 起，Release 附件由 GitHub Actions 构建并附构建来源认证，可以用 `gh attestation verify main.js --repo Rexxall/japan-work-secretary` 核验。

**从 1.4.x 升级：** Gemini 密钥和设置都会保留，Gemini 变成“AI 读班表”里的一个服务。1.4.0 之前存在 macOS 钥匙串里的密钥不再读取：请在“AI 读班表的设置”里重新选择或填入，然后在“钥匙串访问”里删掉服务名为 `obsidian-japan-work-secretary` 的条目。

</details>

<details>
<summary><b>计算和同步方式</b></summary>

- **28 小时检查：** 出入国在留管理厅的留学生工作许可页面写的是“１週について２８時間以内（教育機関の長期休業期間にあっては、１日について８時間以内）”（[来源](https://www.moj.go.jp/isa/applications/procedures/nyuukokukanri07_00003.html)，原记录核对日期为 2026 年 11 月 2 日）。页面没有指定一周从哪天开始，所以插件检查包含所选日期的全部七个连续 7 天窗口，显示其中最大值。带薪休假不计入。
- **时薪表：** 每家店的时薪表带有 `effectiveFrom` 生效日期；班次使用在当天或之前生效的最新一张表。
- **日历同步：** 班次指纹只包含事件里显示的信息，改时薪不会重写日历。AppleScript 通过参数接收数据，店名里的引号也能正常处理。
- **AI 请求** 发给 API 服务商时通过 Obsidian 的 `requestUrl`，密钥放在请求头里，不放进网址。Claude Code、Codex 和 Antigravity 在本机运行，用你自己的登录，不需要密钥。

</details>

<details>
<summary><b>已知限制</b></summary>

- Obsidian 设为中文时界面为中文，其他语言设置下为英文。
- 工时和收入相关的规则仅供参考，请以学校和面板里（ⓘ）链接的官方页面为准。
- 日历同步只支持 macOS 自带的日历；在 Windows 和 Linux 上只保存班次，不会去同步。

</details>

<details>
<summary><b>开发和更新记录</b></summary>

```bash
npm install
npm run build
npm test      # 连续 7 天、长假、工资、日历同步计划、工资笔记、.ics、AI 回复、迁移
```

`styles.css` 由脚本生成：修改 `src/styles/plugin.css` 后运行 `npm run styles`。

**1.9.1–1.9.2：** 设置最下面加了“报告问题”和“功能建议”；深色主题下弹窗文字保持清楚；1.9.1 丢掉的界面样式已经恢复。

**1.9.0：** 内置 12 家 AI 服务商，密钥从 Obsidian 钥匙串选，各插件共用；点“检查”列出这把密钥能用的模型。

**1.8.0：** Bases“截止日”视图，显示还剩几个工作日，跳过周末和日本节假日；节假日在 Obsidian 启动完成后再更新。

**1.7.0：** 每个班次的休息分“未确认／已确认”，确认前同时显示扣与不扣休息的工时和工资；学期与长假混合的一周标“需核实”。

**1.6.0：** 社区目录的自动审查不再有提示：moment 和外部程序调用都有类型，样式里不再用 `!important`、`all` 和 `:has()`，外观不变。

**1.5.0：** AI 读班表支持国内等多家服务商预设、模型列表和能说清原因的测试；读取有进度、可取消、可重试；空面板可载入示例一周；任何宽度下工资数字都不会超出卡片。完整记录见 [CHANGELOG.md](CHANGELOG.md)。

</details>

问题：[提交问题](https://github.com/Rexxall/japan-work-secretary/issues/new/choose)。构建和维护：[CONTRIBUTING.md](.github/CONTRIBUTING.md)。MIT 许可。
