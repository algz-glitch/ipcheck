# IPCheck · IP 成色鉴定 v5

[打开在线版](https://algz-glitch.github.io/ipcheck/) · [评分规则](#如何看纯度和住宅判断) · [本机自检](#本机网络自检)

**IP 鉴定**查看指定公网地址的公开记录。**本机自检**只测当前浏览器的出口、环境和连接质量，结果不参与 IP 评分。

## 快速使用

- 输入一个公网 IPv4 或 IPv6，按 Enter 开始。「检测我的 IP」先通过 ipify 或 IPQuery 获取本次请求的出口，再查询该地址。「查看示例报告」使用离线数据。
- 批量模式支持空格、换行、中英文逗号或分号。地址规范化去重后最多 10 个，按 Ctrl / ⌘ + Enter 提交。遇到私网、保留或非法地址，整批停在本地等待修正。
- 点批量列表中的一行查看详情。中途停止会保留已完成的报告，「重新检测」可重跑原批次。复制和导出 TXT 包含当前结果集及评分依据。
- 下载 `index.html` 即可使用单文件版。真实查询需要联网，建议通过 HTTPS 打开以获得完整的浏览器功能。

## 如何看纯度和住宅判断

**纯度**是与固定住宅接入特征的相似分，从 100 分起扣，最低 0 分。**IPQuery 风险分**来自第三方，数值越高代表其提示的风险越高。两项分数方向不同，均不能证明住址、线路独享性、安全性或账号可用性。

| 可核实的证据 | 扣分 |
| --- | --- |
| 登记名称带托管、机构或租赁特征，且未命中接入运营商名称 | 20 |
| 地址段登记未满两年 | 10 |
| 反向 DNS 明确返回无 PTR 记录 | 10 |
| 国家或地区有分歧 | 25 |
| 国家或地区无分歧，但一级行政区名称不同 | 10 |
| ASN 有冲突、属于已知云网络或公共设施，或非接入运营商的机构名称带托管特征 | 合计最多 15 |
| 公告前缀比包含它的最具体同族登记前缀长至少 6 位 | 5 |
| 代理、VPN、数据中心、Tor 任一标记为真 | 合计最多 20 |
| 移动网络标记为真 | 15 |
| IPQuery 风险分大于 25 | 15 |

评分需要至少两个有效来源和可用 ASN。还须有定位国家或登记名称，并能核对至少一项代理类标记、登记名称或已知基础设施归属。达不到条件时只列参考项。缺失项不扣分，**暂计分只表示当前上限**。超时不等于没有 PTR，缺失的风险字段保留为未知。

- **是**　纯度至少 75 分，识别到接入运营商和宽带 PTR，登记名称已知且无上述机构特征，国家或地区与 ASN 各有至少两个一致来源，五项标记全部明确为否，风险分不超过 25。
- **否**　满足评分条件、ASN 无冲突，且归属已知云网络或公共基础设施，或有数据中心、移动网络标记。
- **待确认**　其余情况。即使 100 分，也可能缺少住宅判断所需的证据。

## 本机网络自检

点「开始自检」会查询出口、定位参考出口、检查六个平台的匿名网页响应，再测五个区域的 HTTPS 延迟。

**出口和环境**　浏览器请求 [ipify](https://www.ipify.org/) 的 IPv4、IPv6 和双栈接口，以及 [IPQuery](https://ipquery.io/tools/my-ip) 的双栈接口。仅比较同一 IP 版本，判为一致需要两家服务商相互印证。不同地址可能来自分流或多个上游。优先用双栈结果作为参考出口，在本机对照浏览器语言中的地区标签和时区。季度时差相同也可能对应不同地区。

**平台可用性**　参考出口至少两个定位源返回一致国家或地区，才比对本版内置的地区清单。清单可能过期，Netflix 采用受限地区清单。最新规则请查 [ChatGPT](https://help.openai.com/en/articles/7947663-chatgpt-supported-countries)、[Claude](https://www.anthropic.com/legal/supported-regions)、[Gemini](https://support.google.com/gemini/answer/13575153?hl=en)、[Netflix](https://help.netflix.com/en/node/14164)、[YouTube Premium](https://support.google.com/youtube/answer/6307365?hl=en) 和 [Spotify](https://support.spotify.com/us/article/where-spotify-is-available/) 官方说明。

匿名网页检查发送不带登录凭据的 HEAD 请求，限时 6 秒。浏览器对[不透明响应](https://developer.mozilla.org/en-US/docs/Web/API/Response/type)隐藏状态码，「收到响应」可能包括错误页。地区清单和网页响应都无法验证登录、订阅或播放权限。分流时，平台看到的出口也可能与参考出口不同。

**测速**　也可直接点「单独测速」。浏览器并行访问东京、悉尼、法兰克福、卡尔加里、圣保罗五个 [AWS 区域端点](https://docs.aws.amazon.com/general/latest/gr/ddb.html) 的 `/ping`。每个区域先预热一次，再依次请求三次，单次限时 3 秒，遇限流提前停止。显示成功样本的中位数，两次成功取平均，仅一次成功则显示该次。耗时包含浏览器调度、网络和服务响应，受 DNS、TLS、代理和连接复用影响。此项不测下载带宽或 ICMP 延迟。

**另行点按的两项检查**

- 「检测 STUN」通过 [Cloudflare STUN](https://developers.cloudflare.com/realtime/turn/) 获取 WebRTC 公网映射候选，与同协议网页出口对比。不同可能源于泄漏或分流，未取得候选也无法排除泄漏。
- 「本机计算」读取浏览器公开的 WebGL 厂商和渲染器信息，对 Canvas、WebGL 固定图形的像素计算 SHA-256 摘要。浏览器、驱动和隐私设置会影响结果，不能据此唯一识别设备。摘要仅在当前页面显示。

## 数据来源与隐私

首页和示例报告不调用检测接口。启动鉴定后，浏览器会把待查公网地址直接提交给下列服务。本机自检也会用这些服务查询参考出口。

- [IPQuery](https://ipquery.io/developers/api)、[IPWHO](https://ipwhois.io/documentation) 和 [IPinfo](https://ipinfo.io/developers) 提供定位与网络资料。IPWHO 出错时尝试 [GeoJS](https://www.geojs.io/docs/v1/endpoints/geo/)。标记和风险分仅取自 IPQuery。
- [RIPEstat](https://stat.ripe.net/docs/data-api/api-endpoints/network-info) 提供 ASN 和路由公告，[RDAP](https://www.arin.net/resources/registry/whois/rdap/) 提供地址段登记。登记地不参加定位投票。
- [Google DNS](https://developers.google.com/speed/public-dns/docs/doh/json) 查询该地址的反向域名，出错时尝试 [Cloudflare DNS](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/)。主备共享每项 8 秒的预算，排队时间另计，结果只算一个来源。

托管站和第三方服务可见请求来源地址，可能保留访问日志。页面没有自建查询后台、内置密钥或统计脚本。最多 30 份查询历史只保存在页面内存，可删除，刷新后清除。主题偏好单独保存在浏览器。「清空本机结果」可取消自检并清除自检数据。自检明细不会附加到 IP 报告中。分享导出文件或截图前，请检查其中的公网地址和设备信息。

## 构建和测试

使用 Node.js 22 或更新版本，无需安装依赖。

```sh
node --test tests/*.test.mjs
node build.mjs
node build.mjs --check
```

修改 `src/` 后重新生成并提交 `index.html`。单元测试使用模拟响应。首页装饰地图来自 [Natural Earth 陆地轮廓](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/)，可用 `node tools/map.mjs path/to/ne_110m_land.geojson` 重新生成。
