import { join } from 'node:path';
import { resultsDir } from '@/configs/dirs.js';
import { getChannelPrompt } from './index.js';

import type { PublishTaskInfo } from '@repo/types';
import type { ChannelPrompt } from './type.js';

export function publishMode(task: PublishTaskInfo, channel: ChannelPrompt) {
  if (channel.publishMode === 'disabled') return 'disabled' as const;
  if (channel.publishMode === 'draft-only') return 'draft' as const;
  return task.submit ? ('publish' as const) : ('draft' as const);
}

export function buildPublishTaskPrompt(
  task: PublishTaskInfo,
  expectedIdentity?: string | null,
) {
  const channel = getChannelPrompt(task.channel);
  const mode = publishMode(task, channel);
  if (task.review_only) {
    return `# 发布后状态复核

这是低复杂度只读核对，请直接检查页面事实并返回结果，不做长篇分析或推演。

只读复核已提交的稿件，不得新建、保存草稿或再次提交。

1. 使用当前账号已登录后台并核对身份：${expectedIdentity || '未提供时根据账号绑定身份确认'}。
2. 进入内容管理列表，按完整任务标题精确查询：${task.title}。如平台标题规范有改写，可用任务标题完整文字或后台文章 ID 核对，不使用前缀猜测。
3. 读取后台记录的文章 ID 和真实状态。审核中继续返回 reviewing；已发布返回 success；明确失败/退回返回 failed 并说明后台状态。
4. 链接只从后台记录的 ID 规范化生成，禁止打开公开链接。搜狐链接格式为 https://www.sohu.com/a/<文章数字ID>_<搜狐账号数字ID>；账号 ID 必须来自后台或账号身份信息，不能用 publisher 内部 UUID。抖音必须取后台已核对的 /note/ 加 19 位数字链接。头条必须取后台已核对的 19 位数字 ID 并规范为 https://www.toutiao.com/article/<ID>。其他平台使用后台记录的正式链接。
5. 若后台暂时没有记录、页面仍审核中或核验不确定，返回 reviewing，保留已知链接，不尝试发布。页面要求重新登录也返回 reviewing 并写明需重新登录，避免丢失本次提交记录。

只把一个合法 JSON 对象写到 ${join(resultsDir, `${task.task_id}.json`)}：
{"url":"","status":"reviewing","error_message":null,"remaining_quota":null}
字段必须严格为 url/status/error_message/remaining_quota。复核阶段不探测或变更额度。`;
  }
  const modeInstruction =
    mode === 'disabled'
      ? '停用：禁止进入编辑器、保存草稿或公开发布。'
      : mode === 'draft'
        ? '草稿：只允许保存草稿，不得公开发布。'
        : '发布：用户明确授权公开发布；符合平台规则并核实结果后才可提交。';
  const extras: string[] = [];
  if (task.subtitle) extras.push(`- 指定副标题：${task.subtitle}`);
  if (task.tags?.length) extras.push(`- 指定话题：${task.tags.join('、')}`);
  if (task.summary) extras.push(`- 指定摘要：${task.summary}`);
  if (task.cover) extras.push(`- 指定封面：${task.cover}`);
  const resultPath = join(resultsDir, `${task.task_id}.json`);
  const source = task.content_html.trim()
    ? `已整理的 HTML 正文（保留原稿结构）：\n\n${task.content_html}\n\n纯文本正文：\n\n${task.content_text || '未提供；从 HTML 提取。'}`
    : task.file_path
      ? `读取原始稿件文件：${task.file_path}\n先加载 office 技能。PDF 用 office_render 阅读页面文字和排版。无法由上传转换器处理的 Word/DOC 先用 office_convert 转成 txt 读取正文，再用 office_render 核对版式。不要在浏览器里打开本地文件。`
      : `HTML 正文：\n\n${task.content_html}\n\n纯文本正文：\n\n${task.content_text || '未提供；按渠道要求从 HTML 提取。'}`;

  return `# 渠道内容任务

## 固定上下文

- 任务 ID：${task.task_id}
- 渠道：${channel.channel}
- 账号 ID：${task.account_id ?? '未分配'}
- 账号名称：${task.account_name ?? ''}
- 已绑定平台身份：${expectedIdentity || '未提供，无法核对时停止'}
- 品牌：${task.brand || '未指定'}
- 标题：${task.title}
${extras.join('\n')}
- 有效操作模式：${modeInstruction}

模式优先级：渠道停用 > 渠道只存草稿 > 用户提交权限。渠道规则只能进一步收紧模式，不能放宽它。若规则与模式文字冲突，不猜；停止并按统一错误格式报告冲突。

## 全渠道固定执行步骤

1. 确认当前是指定渠道后台，并用页面实际身份与上方“已绑定平台身份”核对；账号名称是内部备注，不是平台身份。身份不一致或无法核对就停止，按统一协议返回“需要重新登录”。绝不切换账号或登录其他账号。
2. 登录页、验证码、扫码、手机确认、选择账号、注册/绑定/入驻页：停止，不继续编辑，不输入凭证，不发验证码、不授权、不发布。按统一协议返回“需要重新登录”。
3. 按下方渠道专属步骤检查材料并填写。凡页面事实与规则不符、账号/标题/素材不确定，先停，不猜测、不编造。
4. 最终提交最多一次。草稿保存后可以按精确标题只读核对；公开发布得到受理回执后立即返回回执里的链接，不访问公开 URL。本次发布结束后系统会在闲时另起只读后台复核任务，不要为拖慢当前发布而留在后台等状态落定。
5. 草稿只有在明确保存成功后返回 success。公开发布得到平台受理回执后，立即返回 reviewing 和回执直接提供的链接；搜狐回执若含文章 ID，可按规则规范成正式文章链接。不得猜测 ID 或访问公开链接。
6. 报错或停止时保留当前账号浏览器和页面现场，不要关闭浏览器、关闭后台标签页或离开错误页面。按结果协议写回后结束本次执行，等待人工处理。
7. 提交前遇到页面加载慢、元素引用失效、遮罩或工具超时，先重新观察当前页面，再按实际可见入口恢复；同一步最多恢复两次。可以等待加载、刷新页面快照、重新定位或滚动到可见区域，不要反复使用失效引用。已填写正文时不要刷新整页或离开编辑器导致内容丢失。身份、稿件内容或素材仍不确定时停止。最终提交后的异常只允许只读核对，不重新点击提交，不重新创建文章。
8. 新建文章前先在内容管理和草稿列表按本稿精确标题检查；渠道要求短标题时同时检查任务标题及本次采用的线上标题。已有同标题记录时停止并报告“同标题已存在，需人工核对”，不要再新建或再次提交，也不要仅凭同名记录把本任务判成功。

## 渠道专属操作步骤

${channel.publish}

## 稿件

${source}

## 全渠道统一结果协议

只写一个合法 JSON 对象到 \`${resultPath}\`，不加 Markdown、不加其他字段：

\`{"url":null,"status":"failed","error_message":"具体原因","remaining_quota":null}\`

- Harness 结果状态只能是 \`success | reviewing | failed\`。草稿保存成功使用 success；平台已受理公开发布但审核/上线结果尚未确认时使用 reviewing。
- JSON 必须严格只有 url、status、error_message、remaining_quota 四个键，不得缺字段或增加字段。url/error_message 是字符串或 null；remaining_quota 是非负整数或 null。
- 草稿成功：status=success、url 空字符串、error_message=null。
- 平台受理公开发布：status=reviewing、url 填平台提交回执直接提供的文章 URL；若回执没有 URL 则用空字符串；error_message=null。不要为取链接而访问公开文章 URL 或继续导航内容管理页。
- 未登录：status=failed、url=null、error_message 必须精确为“需要重新登录”，以便系统暂停账号并将任务回队。
- 其他失败：status=failed、url=null、error_message 写具体步骤和原因；若提交可能已发生但未能确认，明确写“提交状态不确定，需人工核对；不要重试”。
- remaining_quota 只写页面明确显示的非负整数；未显示写 null，不估算。以点提交前页面显示的实时剩余额度为准。
- 发布前必须查看编辑器显示的实时剩余额度；看不到明确数值时不得根据本地账本推算，说明额度未能确认并停止提交。显示 0 时不要点发布。
- 正式标题只保留真实文章标题，删除前缀/后缀里的内测、日期、批次、客户交付等内部标记；摘要按渠道字数限制整理成完整、通顺的摘要，不得直接截断句子或硬切字符。
- 封面能跳过时优先跳过。平台强制封面时先选页面已有素材；没有合适素材时才制作简单 SVG 图形封面并按页面要求上传。
- 不写 Cookie、密码、验证码、手机号或二维码认证内容。
- 截图、页面快照和控制台日志只写当前工作目录，不要在服务根目录新建文件。
`;
}
