# Agent Parliaments 启动统计

直接访问 [公网看板](https://8.134.72.216/)，输入独立的管理密码。登录有效期为 12 小时，服务重启后需要重新登录。退出按钮立即使本次登录失效。管理密码和服务器 SSH 凭据相互独立。

如需更换管理密码，在服务器上用 `openssl rand -hex 24` 生成高强度密码，保存到密码管理器。随后运行以下命令，按提示输入密码。服务器只保存 SHA-256 摘要。

```bash
read -rsp 'New password: ' pw
(umask 077; printf %s "$pw" | sha256sum | cut -d' ' -f1 > /etc/ap-analytics/dashboard.sha256)
unset pw
systemctl restart ap-analytics
```

SSH 隧道可用于本地维护，连接后访问 [本机看板](http://127.0.0.1:8788/)。本机维护入口仅绑定回环地址，不能将它反向代理到公网。

```sh
ssh -N -L 127.0.0.1:8788:127.0.0.1:8788 root@8.134.72.216
```

## 数据口径

- 统计按北京时间（UTC+8）切日。主进程取得单实例锁并启动后发送一次 `POST /api/start`。托盘恢复、唤起已运行实例均不重复上报。当天首次启动生成 128 位随机码，保存在本机应用数据目录的 `startup-statistics.json`。次日启动时替换，不读取硬件标识。
- DAU 为当天成功上报的去重安装实例数。同一人使用多台设备、清除数据或重置开关可能重复计数。跨日不重启的实例次日不会自动计入。启动时段按服务器收到请求的小时统计。日均值包含所选范围内没有数据的日期。
- 正常退出时向 `POST /api/exit` 单独发送运行秒数，不带随机码。退出上报按收到的日期汇总。时间含托盘驻留，最长按 365 天封顶。宕机、强制结束、网络异常或关闭统计都会造成缺失。没有心跳或实时在线人数。
- 统计服务仅在当日保存随机码的加盐摘要用于去重，日期切换后一分钟内清除，聚合计数保留 90 天。应用不上传讨论、文件、用户名、账号或设备信息。网络连接会暴露源 IP 给服务器，服务进程不记录 IP 或请求日志。公网启动与退出上报接口没有用户鉴权，无法排除伪造的上报。
- 用户反馈：用户在应用里点「反馈」或更新后关闭「本次更新」窗口时会看到反馈窗口，只有点「提交反馈」才发送 `POST /api/feedback`。内容为用户写的文字（最多 5000 字）、最多 4 张截图（每张 4 MB 内，服务端校验图片格式）、应用版本和系统平台；勾选「上传运行日志」时附带 `main.log` 末尾约 300 KB（写入日志时已去掉密钥和令牌）。反馈保存在同一个数据库，保留 180 天，只能在登录后的看板「用户反馈」里查看。接口没有鉴权，全站每小时最多接收 120 条有效反馈。反馈与「匿名启动统计」开关无关。
- 应用内「存储 → 匿名启动统计」可关闭上报。编译前设置 `AP_ANALYTICS_URL` 为自有 HTTPS 源可切换后端，设为 `off` 可完全停用。客户端使用系统默认的 HTTPS 信任链。

## 服务

使用 Node 24.22 或更新版本，自带 SQLite。仓库根目录下运行 `npm run analytics` 可在本地用 HTTP 测试两个服务，采集端口 8787，看板端口 8788。默认数据库位于 `analytics/data/activity.sqlite`。测试命令为 `npm run test:analytics`。客户端默认连接线上服务，本地后端测试不影响线上数据。

Ubuntu 生产环境通过 [ap-analytics.service](ap-analytics.service) 启动单个独立进程。程序目录为 `/opt/ap-analytics`，包含独立的 Node 可执行文件、`server.mjs`、`access.mjs` 和 `public/`。数据库位于 `/var/lib/ap-analytics/activity.sqlite`。443 同时提供上报接口和受保护的看板。更新程序文件后运行 `systemctl restart ap-analytics`，通过 `systemctl status ap-analytics` 检查状态。

生产环境使用 Certbot standalone 模式签发 Let's Encrypt IP 证书。保留 80 端口供临时 HTTP 验证使用。证书由 systemd 的 `LoadCredential` 加载。[续期定时器](ap-cert-renew.timer) 每天运行两次[续期检查](ap-cert-renew.service)，实际更新后重启统计服务。用 `systemctl list-timers ap-cert-renew.timer` 和 `journalctl -u ap-cert-renew.service` 查看执行情况。
