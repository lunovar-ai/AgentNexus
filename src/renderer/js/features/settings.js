'use strict';
// 职责：设置弹窗（服务商 / Key / 定时整理 / 自动整理 / 更换位置）与脱敏报告弹窗
async function openSettings() {
  const provider = S.cfg.provider || 'deepseek';
  // 安全起见每次打开都清空 Key 输入框，不回显已保存的 Key；留空保存则保持原 Key 不变
  $('#setApiKey').value = '';
  if (S.keyDecryptError) {
    $('#setApiKey').placeholder = '已保存的 API Key 无法解密，请重新输入';
  } else {
    $('#setApiKey').placeholder = S.cfg.hasApiKey ? ('已保存 Key' + (S.cfg.apiKeyMasked ? ' ' + S.cfg.apiKeyMasked : '') + '（留空保持不变，输入新 Key 可替换）') : 'sk-...';
  }
  const kh = $('#setKeyHint');
  if (kh) {
    kh.textContent = S.keyDecryptError
      ? '无法解密已保存的 API Key（本地密钥文件可能丢失，或旧版钥匙串密文已停用）。请重新输入一次 API Key 并保存；新版改为本机加密文件存储，完全不再访问系统钥匙串，之后更新软件也不会再出现钥匙串提示。'
      : '';
    kh.classList.toggle('hidden', !S.keyDecryptError);
  }
  $('#setBaseUrl').value = S.cfg.baseUrl || '';
  fillModelControl('#setModel', '#setModelCustom', provider, S.cfg.model || '');
  $$('#setProviderSeg button').forEach((b) => b.classList.toggle('active', b.dataset.provider === provider));
  $('#setDirPath').textContent = S.cfg.memoryDir || S.masterPath;
  // 定时整理 / 自动整理（全部功能免费，FR-63）
  try {
    S.schedule = await window.api.scheduleGet();
  } catch (e) { /* ignore */ }
  const sg = S.schedule || {};
  const sch = sg.schedule || S.cfg.schedule || { enabled: false, time: null, freq: 'daily' };
  $('#setSchedTime').value = sch.time || sg.defaultTime || '05:00';
  setSchedFreq(sch.freq === 'weekly' ? 'weekly' : 'daily');
  $('#setSchedEnabled').checked = !!sch.enabled;
  $('#setAutoEnabled').checked = !!(sg.autoConsolidate && sg.autoConsolidate.enabled);
  updateSchedUi();
  $('#modalSettings').classList.remove('hidden');
}

function schedFreqOf() {
  const b = $('#setSchedFreqSeg button.active');
  return b && b.dataset.freq === 'weekly' ? 'weekly' : 'daily';
}

function setSchedFreq(freq) {
  $$('#setSchedFreqSeg button').forEach((b) => b.classList.toggle('active', b.dataset.freq === (freq === 'weekly' ? 'weekly' : 'daily')));
}

// 定时整理控件状态（时间合法即可直接勾选启用；默认 05:00 即有效，FR-17 / FR-37）
function updateSchedUi() {
  const time = $('#setSchedTime').value || '';
  const valid = /^\d{2}:\d{2}$/.test(time);
  const cb = $('#setSchedEnabled');
  cb.disabled = !valid;
  if (!valid) cb.checked = false;
  const freqLabel = schedFreqOf() === 'weekly' ? '每周' : '每天';
  $('#schedHint').textContent = valid
    ? (cb.checked ? `已启用：${freqLabel} ${time} 自动整理（应用需保持后台常驻）。` : '默认每天早上 05:00，可直接勾选启用，也可修改时间与频率。')
    : '请先选择时间，再启用定时整理。';
}
/* ===================== v2：脱敏报告 / 许可与定时辅助 ===================== */
function showRedactReport(title, lead, redactions, preview) {
  $('#redactTitle').textContent = title || '脱敏报告';
  const counts = (redactions && redactions.counts) || {};
  const total = (redactions && redactions.total) || 0;
  $('#redactLead').textContent = total
    ? (lead || `已脱敏 ${total} 处敏感信息，原文未发往模型、也未写入通用版。`)
    : '本次未检测到需要脱敏的敏感信息。';
  const typeRows = Object.keys(counts).map((k) => `<tr><td style="width:160px"><b>${esc(k)}</b></td><td>${counts[k]}</td></tr>`).join('');
  const items = (preview || []).map((f) => `<li>第 ${f.line} 行 · ${esc(f.type)} · ${esc(f.masked)} → ${esc(f.placeholder)}</li>`).join('');
  $('#redactBody').innerHTML = (typeRows ? `<table class="diff-table" style="table-layout:auto"><tbody>${typeRows}</tbody></table>` : '')
    + (items ? `<div class="redact-box"><div class="rt-head">明细（打码预览，不含原文）</div><ul>${items}</ul></div>` : '');
  $('#modalRedact').classList.remove('hidden');
}
