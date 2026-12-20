'use strict';
// 职责：Markdown 安全渲染与链接拦截
/* ===================== Markdown 渲染（预览弹窗 / 来源文件 / 引导页预览共用） ===================== */
// 用 marked 解析 + DOMPurify 净化：记忆文件里的原始 HTML、事件属性、脚本都会被过滤，
// 只保留安全的排版标签；依赖未加载时退回纯文本，保证内容始终可读。
const MD_FORBID_TAGS = ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'video', 'audio', 'svg', 'math'];
const MD_FORBID_ATTR = ['style', 'srcset', 'action', 'formaction'];

function mdToHtml(text) {
  const src = String(text == null ? '' : text);
  if (!window.marked || !window.DOMPurify) {
    return '<div class="md-fallback">' + esc(src) + '</div>';
  }
  const raw = window.marked.parse(src, { gfm: true, breaks: false });
  return window.DOMPurify.sanitize(raw, {
    FORBID_TAGS: MD_FORBID_TAGS,
    FORBID_ATTR: MD_FORBID_ATTR,
    ALLOW_DATA_ATTR: false
  });
}

function isMarkdownPath(p) {
  return !p || /\.(md|markdown|mdown|mkd|txt)$/i.test(String(p));
}

// 把内容渲染进容器：Markdown 按排版视图展示，非 Markdown 文件（如 json/ini）按等宽纯文本展示
function renderDocInto(el, text, filePath) {
  if (!el) return;
  const content = String(text == null ? '' : text);
  if (!content.trim()) {
    el.innerHTML = '<p class="md-empty">（空文件）</p>';
    return;
  }
  if (!isMarkdownPath(filePath)) {
    el.innerHTML = '<pre class="md-pre"><code>' + esc(content) + '</code></pre>';
    return;
  }
  el.innerHTML = mdToHtml(content);
  hardenMdLinks(el);
}

// 外链交给系统浏览器（避免 Electron 窗口被导航走）；相对路径 / 锚点在本地只读预览里没有意义，降级为纯文本
function hardenMdLinks(el) {
  el.querySelectorAll('a[href]').forEach((a) => {
    const href = (a.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute('href', href);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      a.setAttribute('title', href);
    } else {
      a.replaceWith(document.createTextNode(a.textContent || ''));
    }
  });
}

// 统一拦截渲染后 Markdown 里的链接：http(s) 用系统浏览器打开，其余不跳转
function bindMdLinkClicks() {
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('.md-body a[href]') : null;
    if (!a) return;
    e.preventDefault();
    const href = (a.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(href)) window.api.openExternal(href);
  });
}

// 按 app:info 返回的 PROVIDERS 动态生成服务商按钮（含国产模型预设）
