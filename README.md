<div align="center">

<img src="resources/icon.png" width="96" alt="Agent Parliaments" />

# Agent Parliaments

### 召集你的 AI Agent 议会

**让你电脑上的每个 Agent 一起干活，互相把关**

背对背写方案、交叉评审、全票表决，交给你一份它们都同意的答案；<br>组成开发组时，一个动手写代码，其他人审查真实改动，全员同意才交付。

[![最新版本](https://img.shields.io/github/v/release/HamsterKun/Agent-Parliaments?style=flat-square&label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=18181b)](https://github.com/HamsterKun/Agent-Parliaments/releases/latest)
![Windows](https://img.shields.io/badge/Windows-x64-18181b?style=flat-square)
[![MIT](https://img.shields.io/badge/license-MIT-18181b?style=flat-square)](LICENSE)

**[下载 Windows 安装包](https://github.com/HamsterKun/Agent-Parliaments/releases/latest)** · [快速上手](#开始使用) · [支持的 Agent](#自由组建你的议会)

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

</div>

<br>

<p align="center">
  <img src="docs/hero.zh.webp" width="100%" alt="Agent Parliaments：多个 Agent 独立提案、交叉评审、全票表决并交付成果；代码模式下规划、实现、运行检查、审查改动后交付" />
</p>

<table>
<tr>
<td width="50%" valign="top">

**一群 Agent，一个答案**<br>
Codex、Claude Code、Antigravity、DeepSeek、Kimi、Qwen、Grok……十余家 Agent 先背对背写方案，再互相挑刺、投票，直到全票通过。你拿到的不再是某一个模型的第一反应。

</td>
<td width="50%" valign="top">

**会自己验收的开发组**<br>
代码模式下，架构师出计划，开发者直接改你的项目，应用自动跑测试，审查者对照真实改动把关。没通过就打回重写，全员同意才交付。

</td>
</tr>
<tr>
<td width="50%" valign="top">

**像在群里一样聊**<br>
群聊模式没有固定流程。给每个 Agent 一个职位，他们看着群成员名单，需要谁就 @ 谁；你随时能插话、点名、拉新人进群，写文档、写代码、聊想法都行。

</td>
<td width="50%" valign="top">

**全部在你的电脑上**<br>
用的是你已经安装、已经登录的 Agent，记录只存在本机，不经过任何中间服务器。还没装的 Agent，在应用里一键安装。

</td>
</tr>
</table>

---

## 一个 Agent 的答案，常常只是它的第一反应

问同一个问题，不同的 Agent 会给出不同的答案，各有长处，也各有盲点。以前你得在几个窗口之间来回复制粘贴，自己当裁判。

Agent Parliaments 让它们直接开会：每位成员先独立写方案，互不偷看；主持人汇总成一份草稿；然后全体投票。有人反对，就带着意见回去重新评审、修改，直到所有人都点头。最后交到你手上的，是一份经过几轮推敲、大家都认可的成果。

## 看它们怎么开会

下面是一次真实的讨论。议题只有一句话：**「给我一个最像人类见到人类的时候打招呼说的一句话」**。Antigravity 担任主持，Codex 和 DeepSeek 作为成员参加。

### ① 各自独立写方案

议题发出后，每位成员先独立给出自己的方案，谁也看不到别人写了什么，免得一开始就跟风。这一次 Codex 写的是「你好啊！」，DeepSeek 写的是「哎，是你啊！」。右侧的议会席位实时显示每位成员是在思考、在输出，还是已经完成。

![讨论现场](docs/screenshots/chamber.png)

### ② 有人反对，就接着改

两份方案经过交叉评审，主持人合成了一份草稿：「哎，你好啊！」，后面还用括号附了一句熟人版。投票时 Codex 投了「要求修改」，阻塞理由写得很清楚：用户只要一句，括号里又给了一句，请删掉。讨论于是带着这条反对意见回到评审环节继续修改，最多来回几轮由你决定。

![要求修改的一票](docs/screenshots/consensus.png)

### ③ 全票通过，交付成果

第二版去掉了括注，只留一句。两位成员都投了同意票，主持人定稿，讨论在第 5 轮自动结束。最终成果放在「交付文档」里，每一轮修订都留有版本（这次是 v1 和 v2），可以随时切回去对比，也可以一键复制或下载。

> 最终交付：**「哎，你好啊！」**
> 理由也写在了讨论里：先用「哎」出声，像刚看见对方时顺口说出来；「你好啊」对熟人和初次见面的人都说得出口；只交付一句，没有括注，也没有第二句。

![交付文档](docs/screenshots/deliverable.png)

## 代码模式：召集你的 Agent 开发组

在首页切到「代码」，选好项目文件夹，描述要做的功能或要修的 Bug，一支开发组就开工了：

1. **规划**：架构师（主持席）读你的代码，给出实现计划
2. **实现**：有写权限的开发者席位直接修改工作区里的文件
3. **运行检查**：应用自动运行项目的测试或构建命令，输出显示在终端窗口里，退出码一目了然
4. **审查改动**：审查者看的是真实的 diff，不是开发者的自述；测试没过或审查不通过，自动打回给开发者
5. **交付**：全员表决同意后交付

所有改动都能在「代码变更」页逐个文件查看，也可以一键撤销。对比基准是会话开始时的工作区，不会碰你的 git 暂存区、分支和提交记录；项目不是 git 仓库也没关系，应用不会往里面加 `.git`。

![代码模式](docs/screenshots/code-home.webp)

## 群聊模式：把你的 Agent 拉进群

不是每件事都需要开会表决。点左上角的名字，从 Parliaments 切到 **GroupChats**，就能像在群里一样和 Agent 们说话：

- **每人一个职位**：产品经理、开发工程师、文案、审核……也可以自己填，再写几句职责。每位成员发言时都会拿到「Agent - 职位」名单，自己判断该 @ 谁
- **谁被 @，谁说话**：你可以点名一位、几位，或者 @所有人；谁都没 @ 时，由负责人先接。没被叫到的成员不说话，也就不花 Token
- **一起开工**：同一条消息 @ 了几位，他们就同时开始，互不等待；能改文件的成员会一个接一个来，避免同时动同一个文件夹。想让几位各做一版再挑，就把权限设成「独立文件夹」：各写各的，同时进行
- **自己接力**：需要别人帮忙时，成员会自己 @ 下一位，一棒一棒往下传。连续接力到上限（默认 20 次）就停下来等你，不会没完没了
- **换头像**：点成员的图标，选内置头像或上传自己的图片，只在当前聊天里生效，上传过的图片会留在候选里；Parliaments 模式的席位同样可以换
- **随时加入和插话**：聊到一半可以拉新成员、改职位、换模型，也可以直接插一句，你点名的人会马上开始，不用等别人说完（能改文件的成员除外）
- **真的干活**：有写权限的成员直接在共享文件夹里写文档、改代码。所有改动都在「文件改动」里，能逐个查看，也能一键撤销
- **不重复读**：成员只会收到自己上次发言之后的新消息，同一个群里每位成员在引擎里只占一条对话

![群聊模式](docs/screenshots/group-chat.webp)

<sub>图为应用自带的模拟群聊：台词是写好的，不启动引擎，也不花 Token。在群聊首页点「玩一场模拟群聊」就能体验。</sub>

## 会议怎么开，由你来定

不同的问题适合不同的开会方式：有的需要反复挑刺，有的只要大家轮流说一句就够了。在**流程编辑器**里，你可以像搭积木一样设计自己的会议流程：

- **议题立项 / 终审定稿**：会议的起点和终点
- **意见盲提**：每人独立提方案
- **轮流发言**：一个接一个，接着上一位的观点往下说
- **交叉评审**：互相审阅方案，提出修改建议
- **红蓝攻防**：红队专门找问题，蓝队负责回应
- **主持综合**：主持人汇总发言，更新草稿
- **方案表决**：可选全票一致、过半通过或至少三分之二，没通过就打回
- **人类拍板**：在关键节点停下来，等你决定放行还是打回
- **编码实现 / 运行检查**：让有写权限的席位改代码，再自动跑测试，搭出你自己的开发流程
- **自定义环节**：用你自己的提示词定义这一步要做什么

![流程编辑器](docs/screenshots/workflow.png)

应用内置了几套现成的流程，可以直接用：

| 流程 | 适合什么 |
|---|---|
| **标准共识议会** | 独立提案，主持整合，全票通过后定稿。适合大多数需要认真打磨的问题 |
| **红蓝攻防 · 人类拍板** | 先攻防再修订，由你决定是否交付。适合方案评审、风险排查 |
| **极速圆桌模式** | 逐席发言，主持汇总后直接交付。适合快速听听大家的意见 |
| **深度直连打磨** | 盲提、交叉挑刺、圆桌补充，层层推进。适合复杂的设计问题 |
| **开发循环** | 规划、编码、运行检查、对照真实改动审查，打回就重写。代码模式默认使用 |

内置流程可以一键复制后修改，改好的流程会自动检查有没有走不通的分支。

## 你始终在场

讨论是 Agent 们在进行，但方向盘一直在你手里：

- **随时插话**：讨论进行中，在输入框里补充要求、纠正方向，或者附上参考资料
- **引用追问**：选中交付文档或代码变更里的一段文字，点「引用追问」就能带着原文提问，一次可以引用多处
- **交付后直接对话**：讨论结束后切到「直接对话」，由主持人直接回答，或者用 @ 点名某位成员单独回答，不用重开一轮会议
- **暂停与继续**：想先看看大家目前的观点？随时暂停
- **提前终审**：觉得已经够好了，直接让主持人收尾交付
- **随时停止**：一键结束，所有 Agent 进程都会被干净地关闭
- **验收标准**：事先写下「怎样才算完成」，所有成员都按这个标准来评判
- **额度看得见，用完就停**：引擎面板和成员卡片上显示剩余额度和恢复时间。议会进行中有成员额度用完，会自动暂停并告诉你是谁；换个引擎或等额度恢复后继续，从断掉的那一步接着来
- **带上材料**：图片、视频、文档都可以直接拖进输入框或粘贴进去
- **指定工作区**：给讨论组指定一个项目文件夹，Agent 们可以读你的代码来讨论；每个席位还可以单独设成只读或可写

## 自由组建你的议会

每个席位都可以单独配置：用哪个 Agent、哪个模型、思考深度开到多高、担任什么角色（架构师、红队审稿、产品体验……）。可以几家混搭，也可以让同一家的不同模型同场讨论。不想一个个配，点「一键配双席」或「一键配开发组」就能马上开工。

| Agent | 说明 |
|---|---|
| **Google Antigravity** | 使用本机的 `agy` 命令行 |
| **OpenAI Codex** | 自动识别 Codex 桌面版或 `codex` 命令行 |
| **Claude Code** | 自动识别 `claude` 命令行或 Claude 桌面版自带的 Claude Code，可选更长的上下文窗口 |
| **DeepSeek Harness** | 自动识别 DSH 桌面版或 `dsh` 命令行 |
| **WorkBuddy** | 使用 `codebuddy` 命令行 |
| **Qoder国际版** | qoder.com 账号，使用 `qoder` 命令行，可在应用内一键安装 |
| **Qoder中国版** | qoder.cn 账号（原通义灵码），使用 `qodercn` 命令行，可在应用内一键安装 |
| **ZCode** | 使用 `zcode` 命令行，登录时可选智谱 BigModel 或 Z.ai |
| **Kimi Code** | 月之暗面的 `kimi` 命令行，登录 Kimi 账号或配置 API Key |
| **Qwen Code** | 通义千问的 `qwen` 命令行，登录 Qwen 账号或配置模型供应商 |
| **Grok Build** | xAI 的 `grok` 命令行，用 SuperGrok / X Premium+ 账号登录，也可以用 xAI API Key |
| **自定义 API** | 任何兼容 OpenAI 接口的模型服务，填上地址和密钥即可 |

除自定义 API 外，以上 Agent 都可以在应用内一键安装，在同一个讨论组或群聊里也会接着上次的对话继续，不用每次从头读起（Kimi Code、Qwen Code、Grok Build 需要命令行支持）。左下角能看到每个 Agent 是否已就绪；打开「引擎」面板，可以查看安装位置、可用模型并直接登录，**还没装的 Agent 可以在应用里一键安装**，不需要自己配环境。

Codex、Claude Code、Antigravity、Grok Build 和 Qoder 能显示剩余额度，自定义 API 能显示 DeepSeek、OpenRouter 和 Moonshot 的余额；其他 Agent 暂不支持，不会显示。

![引擎面板](docs/screenshots/engines.png)

---

## 开始使用

### 安装

目前支持 Windows。从 [Releases](https://github.com/HamsterKun/Agent-Parliaments/releases/latest) 下载 `Agent-Parliaments-x.y.z-Setup.exe`，双击安装即可；也可以从源码运行（见下方）。

安装版会在启动后和运行期间自动检查新版本。有更新时，右上角会出现「新版本」提示，点开后选「下载并重启更新」；如果还有讨论在进行，应用会等任务结束再重启，也可以在退出时安装。

标题栏可以切换浅色、深色或跟随系统的外观。遇到问题或有想法，点标题栏的「反馈」告诉我们，截图可以直接粘贴。

### 第一次使用

1. 点击右上角的「引擎」，确认至少有两个 Agent 显示「已就绪」。没安装的点「安装 CLI」，装好后点「登录」完成授权。
2. 在首页选「讨论」或「代码」，起个名字后进入。
3. 在右侧点「一键配双席」（代码模式是「一键配开发组」），或者逐个添加你想要的成员。
4. 在下方输入框写下议题或开发任务，按回车，会议就开始了。

想直接聊天，就点左上角切到 GroupChats，起个群名进去，点「一键组队」，然后开口说话。有一个 Agent 就绪就能用。第一次用的话，可以先在群聊首页玩一场模拟群聊。

<details>
<summary><b>手动安装各家 Agent</b></summary>

<br>

应用内的一键安装会从各家官方渠道下载程序。DeepSeek、WorkBuddy、Qoder 国际版、Qoder 中国版、Kimi Code 和 Qwen Code 共用应用管理的 Node.js，首次需要时会自动准备。如果你更习惯自己安装：

- **Codex**：安装 Codex 桌面版或 `codex` 命令行并登录，应用会自动识别。
- **Antigravity**：在 PowerShell 中运行下面的命令，装好后在新终端里执行一次 `agy` 完成登录。
  ```powershell
  irm https://antigravity.google/cli/install.ps1 | iex
  ```
- **WorkBuddy**：安装官方命令行，启动后按提示登录（或在会话里输入 `/login`）。
  ```powershell
  npm.cmd install -g @tencent-ai/codebuddy-code
  codebuddy.cmd
  ```
  使用 API Key 时，设置环境变量 `CODEBUDDY_API_KEY`；中国站还需设置 `CODEBUDDY_INTERNET_ENVIRONMENT=internal`。详见 [官方安装指南](https://www.codebuddy.cn/docs/cli/installation) 和 [认证说明](https://www.codebuddy.cn/docs/cli/iam)。

- **Qoder国际版**：在 PowerShell 运行官方安装脚本，然后登录（也可以设置 `QODER_PERSONAL_ACCESS_TOKEN`）。
  ```powershell
  irm https://qoder.com/install.ps1 | iex
  qoder login
  ```
- **Qoder中国版**：中国大陆账号用这个版本。它和国际版是两套独立的账号，令牌变量是 `QODERCN_PERSONAL_ACCESS_TOKEN`（在 qoder.cn/account/integrations 创建）。详见 [官方说明](https://docs.qoder.cn/cli/installation)。
  ```powershell
  irm https://static.qoder.com.cn/qoder-cli-cn/install.ps1 | iex
  qodercn login
  ```
- **ZCode**：官方没有提供 Windows 版命令行。应用内一键安装的是我们用 [ZCode 官方源码](https://github.com/zai-org/ZCode)（Apache-2.0）构建的单文件版本，发布在本项目的 Releases 里，下载时会校验 SHA-256；构建方法见 `scripts/build-zcode-cli.mjs`。也可以自己按 ZCode 仓库的说明构建。装好后运行 `zcode login` 登录，模型在 ZCode 自己的配置里选择。

- **Kimi Code**：用 npm 安装后启动，在会话里输入 `/login` 登录 Kimi 账号或配置 API Key。Windows 上需要先装好 Git for Windows。
  ```powershell
  npm.cmd install -g @moonshot-ai/kimi-code
  kimi
  ```
- **Qwen Code**：用 npm 安装后启动，在会话里输入 `/auth` 登录。
  ```powershell
  npm.cmd install -g @qwen-code/qwen-code
  qwen
  ```
- **Grok Build**：用 npm 安装后运行 `grok login`，按提示在浏览器登录；也可以设置 `XAI_API_KEY` 使用 xAI API Key。
  ```powershell
  npm.cmd install -g @xai-official/grok
  grok login
  ```

装好后回到应用，在「引擎」面板里点「刷新」即可。如果 Agent 装在不常见的位置，可以用 `CODEX_BINARY_PATH`、`CLAUDE_BINARY_PATH`、`AGY_BINARY_PATH`、`DSH_BINARY_PATH`、`CODEBUDDY_BINARY_PATH`、`QODER_BINARY_PATH`、`QODERCN_BINARY_PATH`、`ZCODE_BINARY_PATH` 等环境变量告诉应用去哪里找；Grok 会读取 `GROK_HOME`。

</details>

<details>
<summary><b>从源码运行</b></summary>

<br>

```powershell
npm.cmd install
npm.cmd run dev
```

打包 Windows 安装包：

```powershell
npm.cmd run package:win
```

发布新版本：先改 `package.json` 里的版本号，再设置有仓库写权限的 GitHub Token 并运行发布脚本。它会打包并把安装包、`latest.yml` 和 `.blockmap` 上传到对应版本的 Release 草稿，确认无误后在 GitHub 上点发布即可。已安装的应用靠 `latest.yml` 发现新版本，所以发布时这三个文件缺一不可。

```powershell
$env:GH_TOKEN = "<你的 GitHub Token>"
npm.cmd run release:win
```

> 如果 PowerShell 禁止运行 `.ps1` 脚本，请像上面这样使用 `npm.cmd`，或者在 CMD 里运行 `npm`。

</details>

## 隐私

所有讨论和群聊记录、交付文档、代码改动记录和流程设置都只保存在你自己的电脑上。各个 Agent 使用的是你本机已登录的账号，Agent 请求不经过本项目的统计服务器。剩余额度通过各家 Agent 自己的程序查询，自定义 API 的余额直接向对应的服务商查询，查询时不会读取这些 Agent 保存的登录凭据。

应用默认开启匿名启动统计，可在「存储」中关闭。启动时发送每天更换的随机码，正常退出时单独发送本次运行秒数。统计服务不保存 IP、账号、设备信息或讨论内容，仅用于作者统计使用人数与各版本更新人数。

只有你在「反馈」窗口点了提交，才会发送你填写的文字和截图，以及你勾选时附带的运行日志（已去除密钥和令牌，不含对话内容）。

## 许可证

[MIT](LICENSE) · 内置字体均为 SIL Open Font License 1.1，许可证文本见 [`resources/licenses/fonts`](resources/licenses/fonts)。

<sub>首页动图为功能演示，画面中的讨论与代码改动是示意内容；讨论过程的截图来自一次真实的讨论，群聊截图来自应用自带的模拟群聊。</sub>
