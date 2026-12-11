<div align="center">

<img src="resources/icon.png" width="88" alt="Agent Parliaments" />

# Agent Parliaments

**把你电脑上的 AI Agent 请到同一张圆桌上，让它们讨论、互评、表决，再交给你一份它们都同意的答案。**

Antigravity · Codex · Claude Code · DeepSeek · WorkBuddy · Qoder国际版 · Qoder中国版 · ZCode · 任意 OpenAI 兼容 API

**简体中文** · [English](README.en.md) · [日本語](README.ja.md)

</div>

![主界面](docs/screenshots/home.png)

---

## 一个 Agent 的答案，常常只是它的第一反应

问同一个问题，不同的 Agent 会给出不同的答案。各有各的长处，也各有各的盲点。以前你得在几个窗口之间来回复制粘贴，自己当裁判。

Agent Parliaments 让它们直接开会：每位成员先各自独立写方案，互不偷看；再由主持人汇总成一份草稿；然后全体投票。有人反对，就带着意见回去重新评审、修改，直到所有人都点头。最后交到你手上的，是一份经过几轮推敲、大家都认可的成果。

整个过程在你自己的电脑上运行，用的是你已经安装、已经登录的那些 Agent。

## 看它们怎么开会

下面是一次真实的讨论。议题只有一句话：**「给出一个最有人类感的一句问候」**。Antigravity 担任主持，Codex 和 DeepSeek 作为成员参加。

### 各自独立写方案

议题发出后，每位成员先独立给出自己的方案，谁也看不到别人写了什么，避免一开始就跟风。右侧的议会席位会实时显示每位成员是在思考、在输出，还是已经完成。

![讨论现场](docs/screenshots/chamber.png)

### 投票，直到所有人都同意

主持人把大家的观点整理成一份草稿，再请全体投票。每一票都写明理由。如果有人反对，讨论会回到评审环节，带着反对意见继续修改，最多来回几轮由你决定。这一次，两位成员都投了同意票，主持人定稿，讨论自动结束。

![达成共识](docs/screenshots/consensus.png)

### 拿到最终的交付文档

最终成果放在「交付文档」里，每一轮修订都会留下一个版本，可以随时切回去看它是怎么一步步变好的，也可以一键复制。

> 这次大家选定的问候是：**「没啥事，就问问你最近过得怎么样。」**
> 文档里也写明了理由：先用「没啥事」打消对方「是不是有事相求」的戒备，再把重点放在对方身上，自然又不给人压力。还附上了适用场合、要避开的情况，以及怎么验证它真的有人情味。

![交付文档](docs/screenshots/deliverable.png)

## 会议怎么开，由你来定

不同的问题适合不同的开会方式：有的需要反复挑刺，有的只要大家轮流说一句就够了。在**流程编辑器**里，你可以像搭积木一样设计自己的会议流程：

- **议题立项 / 终审定稿**：会议的起点和终点
- **意见盲提**：每人独立提方案
- **轮流发言**：一个接一个，接着上一位的观点往下说
- **交叉评审**：互相审阅方案，提出修改建议
- **红蓝攻防**：红队专门找问题，蓝队负责回应
- **主持综合**：主持人汇总发言，更新草稿
- **方案表决**：可选全票一致、过半通过或至少三分之二，没通过就打回
- **人类拍板**：在关键节点停下来，等你来决定放行还是打回
- **自定义环节**：用你自己的提示词定义这一步要做什么

![流程编辑器](docs/screenshots/workflow.png)

应用内置了几套现成的流程，可以直接用：

| 流程 | 适合什么 |
|---|---|
| **标准共识议会** | 独立提案，主持整合，全票通过后定稿。适合大多数需要认真打磨的问题 |
| **红蓝攻防 · 人类拍板** | 先攻防再修订，由你决定是否交付。适合方案评审、风险排查 |
| **极速圆桌模式** | 逐席发言，主持汇总后直接交付。适合快速听听大家的意见 |
| **深度直连打磨** | 盲提、交叉挑刺、圆桌补充，层层推进。适合复杂的设计问题 |

内置流程可以一键复制后修改，改好的流程会自动检查有没有走不通的分支。

## 你始终在场

讨论是 Agent 们在进行，但方向盘一直在你手里：

- **随时插话**：讨论进行中，在输入框里补充要求、纠正方向，或者附上参考资料
- **暂停与继续**：想先看看大家目前的观点？随时暂停
- **提前终审**：觉得已经够好了，直接让主持人收尾交付
- **随时停止**：不想继续了，一键结束，所有 Agent 进程都会被干净地关闭
- **验收标准**：事先写下「怎样才算完成」，所有成员都会按这个标准来评判
- **带上材料**：图片、视频、文档都可以直接拖进输入框或粘贴进去
- **指定工作区**：给讨论组指定一个项目文件夹，Agent 们可以读你的代码来讨论；每个席位还可以单独设成只读或可写

## 自由组建你的议会

每个席位都可以单独配置：用哪个 Agent、哪个模型、思考深度开到多高、担任什么角色（架构师、红队审稿、产品体验……）。可以几家混搭，也可以让同一家的不同模型同场讨论。不想一个个配，点「一键配双席」就能马上开会。

支持的 Agent：

| Agent | 说明 |
|---|---|
| **Google Antigravity** | 使用本机的 `agy` 命令行 |
| **OpenAI Codex** | 自动识别 Codex 桌面版或 `codex` 命令行 |
| **Claude Code** | 使用本机的 `claude` 命令行 |
| **DeepSeek Harness** | 自动识别 DSH 桌面版或 `dsh` 命令行 |
| **WorkBuddy** | 使用 `codebuddy` 命令行 |
| **Qoder国际版** | qoder.com 账号，使用 `qoder` 命令行，可在应用内一键安装 |
| **Qoder中国版** | qoder.cn 账号（原通义灵码），使用 `qodercn` 命令行，可在应用内一键安装 |
| **ZCode** | 使用 `zcode` 命令行，可在应用内一键安装，模型沿用 ZCode 自己的配置 |
| **自定义 API** | 任何兼容 OpenAI 接口的模型服务，填上地址和密钥即可 |

左下角能看到每个 Agent 是否已就绪。打开「引擎」面板，可以查看安装位置、可用模型，并直接登录；**还没装的 Agent 可以在应用里一键安装**，不需要自己配环境。

![引擎面板](docs/screenshots/engines.png)

---

## 开始使用

### 安装

目前支持 Windows。从 [Releases](https://github.com/HamsterKun/Agent-Parliaments/releases/latest) 下载安装包，双击安装即可；也可以从源码运行（见下方）。

安装版会在启动后和运行期间自动检查新版本。有更新时，右上角会出现「新版本」提示，点开后选「下载并重启更新」，下载完成后应用会自动重启并完成安装。

### 第一次使用

1. 点击右上角的「引擎」，确认至少有两个 Agent 显示「已就绪」。没安装的点「安装 CLI」，装好后点「登录」完成授权。
2. 在首页给讨论组起个名字，点「进入讨论组」。
3. 在右侧点「一键配双席」，或者逐个添加你想要的成员。
4. 在下方输入框写下议题，按回车发布，会议就开始了。

<details>
<summary><b>手动安装各家 Agent</b></summary>

<br>

应用内的一键安装会从各家官方渠道下载程序，DeepSeek、WorkBuddy、Qoder国际版和 Qoder中国版需要的 Node.js 也会自动准备好，不会改动你的系统环境。如果你更习惯自己安装：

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

装好后回到应用，在「引擎」面板里点「刷新」即可。如果 Agent 装在不常见的位置，可以用 `CODEX_BINARY_PATH`、`AGY_BINARY_PATH`、`CODEBUDDY_BINARY_PATH`、`QODER_BINARY_PATH`、`QODERCN_BINARY_PATH`、`ZCODE_BINARY_PATH` 等环境变量告诉应用去哪里找。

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

所有讨论记录、交付文档和流程设置都只保存在你自己的电脑上。各个 Agent 使用的是你本机已登录的账号，Agent Parliaments 本身不经过任何中间服务器。

## 许可证

[MIT](LICENSE)
