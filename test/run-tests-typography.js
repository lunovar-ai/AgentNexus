'use strict';
// AC-86 文字排版规范基线（《前端字体排版设计》· 2026-12-26）
// 纯静态源码检查：字体资源 / 字号体系 / 行高倍数 / 字距 / 版心 / 断行 / 数字等宽 / 去分隔线
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const stylesDir = path.join(root, 'src', 'renderer', 'styles');
const css = fs.readdirSync(stylesDir)
  .filter((f) => f.endsWith('.css'))
  .sort()
  .map((f) => fs.readFileSync(path.join(stylesDir, f), 'utf8'))
  .join('\n');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

let passed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('FAIL:', name, extra || ''); process.exitCode = 1; }
  else { passed++; console.log('  ok  ' + name); }
}
// 取某个选择器规则块（第一个匹配）的声明体
function rule(sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const m = css.match(new RegExp('(?:^|\\n|\\})\\s*' + esc + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
}
const has = (sel, re) => re.test(rule(sel));

console.log('== AC-86 文字排版规范基线（字体与字重） ==');
{
  const fontFile = path.join(root, 'src', 'renderer', 'fonts', 'inter-latin-wght-normal.woff2');
  const license = path.join(root, 'src', 'renderer', 'fonts', 'Inter-LICENSE.txt');
  ok('AC-86 内置 Inter 可变字体（woff2，拉丁子集）与 OFL 许可证随包发布',
    fs.existsSync(fontFile) && fs.statSync(fontFile).size > 20 * 1024
    && fs.existsSync(license) && /SIL Open Font License/.test(fs.readFileSync(license, 'utf8')));
  ok('AC-86 @font-face 声明 Inter 可变字重 100–900 + font-display: swap',
    /@font-face\s*\{[^}]*font-family:\s*"Inter"[^}]*font-weight:\s*100 900[^}]*font-display:\s*swap[^}]*\.\.\/fonts\/inter-latin-wght-normal\.woff2/.test(css));
  ok('AC-86 --font-sans 以 Inter 开头并含 PingFang SC 中文回退；--font-display / --font-body 统一指向它',
    /--font-sans:\s*"Inter"[^;]*"PingFang SC"/.test(css)
    && /--font-display:\s*var\(--font-sans\)/.test(css)
    && /--font-body:\s*var\(--font-sans\)/.test(css));
  ok('AC-86 body 使用 --font-sans，正文 14px / 行高 1.6 / 字重 450 / 字距 -0.011em / 灰度 antialiased',
    has('body', /font-family:\s*var\(--font-sans\)/)
    && has('body', /font-size:\s*var\(--fs-base\)/)
    && has('body', /line-height:\s*1\.6/)
    && has('body', /font-weight:\s*450/)
    && has('body', /letter-spacing:\s*-0\.011em/)
    && has('body', /-webkit-font-smoothing:\s*antialiased/));
  ok('AC-86 开启中西文自动间距（text-autospace: normal）',
    has('body', /text-autospace:\s*normal/));
}

console.log('== AC-86 字号体系（Type scale） ==');
{
  const scale = [['2xs', '11px'], ['xs', '12px'], ['sm', '13px'], ['base', '14px'], ['md', '15px'], ['lg', '17px'], ['xl', '20px'], ['2xl', '24px'], ['3xl', '30px']];
  ok('AC-86 字号 token 齐全：11 / 12 / 13 / 14 / 15 / 17 / 20 / 24 / 30px',
    scale.every(([k, v]) => new RegExp('--fs-' + k + ':\\s*' + v.replace('px', 'px')).test(css)));
  ok('AC-86 全部样式不再出现半像素字号（统一到整档）',
    !/font-size:\s*\d+\.5px/.test(css), (css.match(/font-size:\s*\d+\.5px/g) || []).slice(0, 6).join(', '));
  ok('AC-86 全部样式行高使用字号倍数（无写死 px 的行高）',
    !/line-height:\s*\d+(?:\.\d+)?px/.test(css));
  ok('AC-86 行高 token 按层级分档（标题紧、正文 1.6、长文 1.68）',
    /--lh-tight:\s*1\.2/.test(css) && /--lh-body:\s*1\.6/.test(css) && /--lh-prose:\s*1\.68/.test(css));
  ok('AC-86 长文正文 .md-body 15px / 行高 1.68 / 字距 -0.011em / 字重 450',
    has('.md-body', /font-size:\s*var\(--fs-md\)/) && has('.md-body', /line-height:\s*var\(--lh-prose\)/)
    && has('.md-body', /letter-spacing:\s*-0\.011em/) && has('.md-body', /font-weight:\s*450/));
  ok('AC-86 卡片与页面说明（.card .lead / .view-head .lead / .modal .lead）统一 14px 左右行高 1.65',
    has('.card .lead', /font-size:\s*var\(--fs-base\)/) && has('.card .lead', /line-height:\s*var\(--lh-prose\)/)
    && has('.view-head .lead', /font-size:\s*var\(--fs-base\)/) && has('.view-head .lead', /line-height:\s*var\(--lh-prose\)/)
    && has('.modal .lead', /font-size:\s*var\(--fs-sm\)/));
}

console.log('== AC-86 字距、断行与版心 ==');
{
  ok('AC-86 大标题 .wiz-hero h1：30px / 行高 1.15 / 字距 -0.03em / text-wrap: balance',
    has('.wiz-hero h1', /font-size:\s*var\(--fs-3xl\)/) && has('.wiz-hero h1', /line-height:\s*1\.15/)
    && has('.wiz-hero h1', /letter-spacing:\s*-0\.03em/) && has('.wiz-hero h1', /text-wrap:\s*balance/));
  ok('AC-86 页面标题 .page-title h1 与 .view-head h2：24px / 行高 1.2 / 字距 -0.025em / text-wrap: balance',
    has('.page-title h1', /font-size:\s*var\(--fs-2xl\)/) && has('.page-title h1', /letter-spacing:\s*-0\.025em/) && has('.page-title h1', /text-wrap:\s*balance/)
    && has('.view-head h2', /font-size:\s*var\(--fs-2xl\)/) && has('.view-head h2', /letter-spacing:\s*-0\.025em/) && has('.view-head h2', /text-wrap:\s*balance/));
  ok('AC-86 Markdown 标题三级层级（h1 24 / h2 19 / h3 16）均 text-wrap: balance',
    has('.md-body h1', /font-size:\s*var\(--fs-2xl\)/)
    && has('.md-body h2', /font-size:\s*19px/)
    && has('.md-body h3', /font-size:\s*16px/)
    && /\.md-body h1, \.md-body h2, \.md-body h3, \.md-body h4, \.md-body h5, \.md-body h6\s*\{[^}]*text-wrap:\s*balance/.test(css));
  ok('AC-86 全大写小标签 11px + 字距 +0.09em（.wiz-hero .eyebrow / .card .step-tag / .mem-card .label / .sess-role）',
    has('.wiz-hero .eyebrow', /font-size:\s*var\(--fs-2xs\)/) && has('.wiz-hero .eyebrow', /letter-spacing:\s*\.09em/)
    && has('.card .step-tag', /letter-spacing:\s*\.09em/)
    && has('.mem-card .label', /letter-spacing:\s*\.09em/)
    && has('.sess-msg .sess-role', /letter-spacing:\s*\.09em/));
  ok('AC-86 版心：--measure: 40ic；说明段落与 Markdown 段落限制行宽',
    /--measure:\s*40ic/.test(css)
    && has('.card .lead', /max-width:\s*var\(--measure\)/)
    && has('.view-head .lead', /max-width:\s*var\(--measure\)/)
    && has('.md-body p', /max-width:\s*var\(--measure\)/));
  ok('AC-86 正文 text-wrap: pretty（减少孤字）',
    has('.md-body', /text-wrap:\s*pretty/) && has('.card .lead', /text-wrap:\s*pretty/));
  ok('AC-86 不使用 text-align: justify（默认左对齐）',
    !/text-align:\s*justify/.test(css));
  ok('AC-86 中文断行保护：数字与单位用 &nbsp; 留在同一行（60&nbsp;秒）',
    /60&nbsp;秒/.test(html));
}

console.log('== AC-86 等宽数字与行内代码 ==');
{
  ok('AC-86 .mono 等宽数字（tabular-nums）且不套用正文负字距',
    has('.mono', /font-variant-numeric:\s*tabular-nums/) && has('.mono', /letter-spacing:\s*0/));
  ok('AC-86 行内代码 .md-body code 比正文小一号（0.875em）+ 等宽数字',
    has('.md-body code', /font-size:\s*0\.875em/) && has('.md-body code', /font-variant-numeric:\s*tabular-nums/));
  ok('AC-86 统计大数字 .big-stat .n 使用 tabular-nums + 字距 -0.03em',
    has('.big-stat .n', /font-variant-numeric:\s*tabular-nums/) && has('.big-stat .n', /letter-spacing:\s*-0\.03em/));
  ok('AC-86 时间 / 版本号 / 表格数字使用 tabular-nums',
    has('.side-ver', /font-variant-numeric:\s*tabular-nums/)
    && has('.tl-item .tl-time', /font-variant-numeric:\s*tabular-nums/)
    && has('.diff-table', /font-variant-numeric:\s*tabular-nums/)
    && has('.md-body table', /font-variant-numeric:\s*tabular-nums/));
}

console.log('== AC-86 间距分层与去分隔线 ==');
{
  ok('AC-86 .actions 去掉顶部分隔线，改用留白分组',
    !has('.actions', /border-top/) && has('.actions', /margin-top:\s*var\(--sp-6\)/));
  ok('AC-86 .divider 只留空白不画线',
    !/border-(top|bottom|left|right)/.test(rule('.divider')) && !/border:\s*[1-9]/.test(rule('.divider'))
    && has('.divider', /margin:\s*var\(--sp-6\) 0/));
  ok('AC-86 Markdown 标题去掉下划线分隔线（h1 / h2 无 border-bottom）',
    !has('.md-body h1', /border-bottom/) && !has('.md-body h2', /border-bottom/));
  ok('AC-86 侧栏品牌区 / 底部区去掉分隔线，改用留白',
    !has('.side-brand', /border-bottom/) && !has('.side-foot', /border-top/));
  ok('AC-86 版本历史侧栏标题 / diff 工具栏去掉分隔线',
    !has('#viewHistory .history-side-title', /border-bottom/) && !has('#viewHistory .diff-bar', /border-bottom/));
  ok('AC-86 标题上宽下窄：Markdown h2 上 ≥ 24px、下 ≤ 8px；h3 上 ≥ 18px、下 ≤ 6px',
    (() => {
      const h2 = rule('.md-body h2').match(/margin:\s*(\d+)px\s+0\s+(\d+)px/);
      const h3 = rule('.md-body h3').match(/margin:\s*(\d+)px\s+0\s+(\d+)px/);
      return !!h2 && Number(h2[1]) >= 24 && Number(h2[2]) <= 8 && !!h3 && Number(h3[1]) >= 18 && Number(h3[2]) <= 6;
    })());
  ok('AC-86 字段标签与控件靠近（.field label 下 6px），字段组之间留 20px',
    has('.field label', /margin-bottom:\s*6px/) && has('.field', /margin-bottom:\s*var\(--sp-5\)/));
  ok('AC-86 列表行之间用间距而非虚线分隔（.src-agent / .si-row 无 border-bottom）',
    !has('.src-agent', /border-bottom/) && !has('.skill-installs .si-row', /border-bottom/));
}

console.log(`\n全部通过：${passed} 项`);
