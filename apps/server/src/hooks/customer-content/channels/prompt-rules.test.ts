import assert from 'node:assert/strict';
import test from 'node:test';
import { getChannelPrompt } from './index.js';
import { buildPublishTaskPrompt } from './prompt.js';

test('shared publishing prompt separates manuscript title from heading hierarchy', () => {
  const channel = getChannelPrompt('搜狐');
  const prompt = buildPublishTaskPrompt({
    task_id: 'task-1',
    account_id: 'account-1',
    account_name: 'sohu',
    title: '【图文内测】真实标题',
    subtitle: null,
    channel: '搜狐',
    brand: '项目',
    content_html: '<h2>正文层级标题</h2><p>正文</p>',
    content_text: '正文',
    tags: null,
    summary: null,
    cover: null,
    submit: true,
    status: 'running',
    url: null,
    error_message: null,
    queued_at: null,
    create_timestamp: '',
    last_update_timestamp: '',
  });
  assert.match(prompt, /AI 依据稿件生成并统一保存为本任务的 onlineTitle/u);
  assert.match(prompt, /Word 正文首段/u);
  assert.match(prompt, /保留上游提供的登记内容/u);
  assert.match(prompt, /发布平台/u);
  assert.match(prompt, /栏目署名/u);
  assert.match(prompt, /不得用小标题替代 onlineTitle/u);
  assert.doesNotMatch(prompt, /查重/u);
  assert.match(prompt, /AI 依据稿件生成/u);
  assert.match(prompt, /当前工作目录的 `result\.json`/u);
  assert.match(prompt, /只读写当前工作目录/u);
  assert.doesNotMatch(prompt, /apps\/server\/results/u);
  assert.match(prompt, /browser\//u);
  assert.match(prompt, /Markdown 加粗标记 \*\*/u);
  assert.match(prompt, /空行\/空段落/u);
  assert.match(channel.publish, /正文含图片时沿用正文自带图片/u);
});

test('Toutiao, Sohu, Douyin image, and WeChat prompts include their requested rules', () => {
  const toutiao = getChannelPrompt('今日头条').publish;
  assert.match(toutiao, /5 个头条基础标签/u);
  assert.match(toutiao, /「无封面」/u);
  assert.match(toutiao, /投放广告赚收益/u);
  assert.match(toutiao, /健康医疗分享，仅供参考/u);

  const sohu = getChannelPrompt('搜狐').publish;
  assert.match(sohu, /在搜狐话题库搜索/u);
  assert.match(sohu, /无需声明/u);
  assert.match(sohu, /公开页 HTTP 200/u);

  const douyin = getChannelPrompt('抖音').publish;
  assert.match(douyin, /发布文章/u);
  assert.match(douyin, /30 个字/u);
  assert.match(douyin, /dy_topic_batch_probe\.mjs/u);
  assert.match(douyin, /AI 配图/u);

  const wechat = getChannelPrompt('微信公众号').publish;
  assert.match(wechat, /不选标签/u);
  assert.match(wechat, /cover_img 和 cover_re/u);
  assert.match(wechat, /value 为 5/u);
  assert.match(wechat, /18px/u);
  assert.match(wechat, /固定为草稿模式/u);
});
