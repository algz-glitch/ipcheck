# 首页广告位

主站单独维护在 `index.html` 中，蓝色版从 `src/page.html` 和配套模块生成。两页共用 `src/home-layout.css`。请在仓库根目录运行 `node build.mjs`，保留主站自动生成区的起止标记。

## 管理员操作

启用在线服务后，打开主站的 `/admin/`，点击「使用邮箱验证码登录」，在 Cloudflare Access 验证管理员邮箱。选择首页主广告或页尾横幅，填写文案和 HTTPS 跳转链接。可选填 6 字以内的按钮文字，图片可用 JPG、PNG 或 WebP 静态图，最大 8 MiB。浏览器在上传前会缩放并转换成 WebP。

「保存草稿」只更新管理员可见内容。「上架」和「更新上线」需要再次确认跳转地址。下架后保留已保存的草稿，访客下次加载页面时收起该位置。其他设备抢先修改过同一份配置时，先复制未保存的文字，再点「刷新状态」。

## 配置和发布

主站从 `src/placements.json` 的 `feed` 指定的公开服务读取已上架广告，启用后 `primary` 和 `footer` 均保持 `null`。不在公开仓库填写任何管理员凭据。访客请求不发送 Cookie、来源地址、查询目标或报告，广告服务仍可看到连接 IP。服务无响应或没有广告时不创建占位容器。

备用静态模式下移除 `feed`，再在 `src/placements.json` 分别设置 `primary` 和 `footer`，未投放的位置保持 `null`，重新构建后发布。

| 位置 | 展示区域 | 纯文本字段及长度限制 |
| --- | --- | --- |
| `primary` | 主站全球延迟右侧，窄屏与蓝色版在摘要之后横排 | `brand` 8 字、`title` 12 字、`description` 18 字 |
| `footer` | 环境报告下方，仅在概览区宽度超过 800 像素时显示 | `brand` 8 字、`title` 30 字 |

每个位置还需要 `url`，只使用不含账号密码的完整 HTTPS 网址。文案缺失、超长或链接不符合要求时，该位置会收起。所有内容随公开仓库发布，请勿填入凭据。

构建后运行 `node build.mjs --check` 和 `node --test tests/*.test.mjs`，并在浅色与深色模式下检查实际文案和手机换行。

## 维护人员部署说明

1. 选用仓库外的空目录，安装 `wrangler@4.177.0`、`jose@6.3.1` 和 `@jsquash/webp@1.5.0`。运行 `node tools/stage-workers.mjs <目录>`，并在该目录中分别执行 `wrangler deploy --dry-run -c console.jsonc` 和 `wrangler deploy --dry-run -c feed.jsonc`。只使用专用目录，不要混入其他静态文件。手机浏览器无法直接导出 WebP 时，后台按需加载同源的本地编码器，原始素材不发给第三方。
2. 在授权的免费账号内确认服务名没有冲突，先部署 console，再部署 feed。只有 console Worker 托管编辑器和存储。未配置身份验证时 console 默认禁止访问。不要把管理服务的 Access 策略套用到公开 feed。
3. 仅给 console 的生产域名启用 Cloudflare Access，限定允许的管理员邮箱，使用 One-time PIN。将 Access 团队的 HTTPS 根地址（无末尾斜杠）、应用 AUD 和获准邮箱分别设置为管理服务的 `ACCESS_ISSUER`、`ACCESS_AUD`、`ADMIN_EMAIL`。禁止把上述值或会话写入仓库。
4. 检查匿名访问管理接口被拒绝、公开服务的 `/v1/placements` 仅返回已上架内容、管理员能通过验证码登录。把 `admin/start.js` 中的 `consoleOrigin` 指向管理服务 HTTPS 根地址，把 `src/placements.json` 的 `feed` 设为公开服务 HTTPS 根地址。重新构建、测试并发布主站。完成后撤销本次临时 Wrangler 登录。
