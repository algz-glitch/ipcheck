# 首页广告位

主站单独维护在 `index.html` 中，蓝色版从 `src/page.html` 和配套模块生成。两页共用 `src/home-layout.css`。请在仓库根目录运行 `node build.mjs`，保留主站自动生成区的起止标记。

在 `src/placements.json` 分别设置 `primary` 和 `footer`。未投放的位置保持 `null`，撤下时改回 `null` 并重新构建发布。两处都为空时，页面仅包含共用排版样式。广告不会从网址参数或外部接口读取。

| 位置 | 展示区域 | 纯文本字段及长度限制 |
| --- | --- | --- |
| `primary` | 主站全球延迟右侧，窄屏与蓝色版在摘要之后横排 | `brand` 8 字、`title` 12 字、`description` 18 字 |
| `footer` | 环境报告下方，仅在概览区宽度超过 800 像素时显示 | `brand` 8 字、`title` 30 字 |

每个位置还需要 `url`，只使用不含账号密码的完整 HTTPS 网址。文案缺失、超长或链接不符合要求时，该位置会收起。所有内容随公开仓库发布，请勿填入凭据。

构建后运行 `node build.mjs --check` 和 `node --test tests/*.test.mjs`，并在浅色与深色模式下检查实际文案和手机换行。
