import { initI18n, t } from '../lib/i18n.js';
import {
  defaults, listProviders, removeProvider, setLlmConfig, discoverModels,
  draftConfig, testModel, ProviderError
} from '../lib/providers.js';

const $ = id => document.getElementById(id);
const value = id => $(id).value.trim();
const fields = {
  'provider-name': 'name', 'base-url': 'baseUrl', model: 'model',
  'ctx-window': 'contextWindowTokens', 'max-ctx': 'maxContextChars',
  'max-steps': 'maxSteps', 'compact-percent': 'compactPercent',
  'input-price': 'inputPrice', 'output-price': 'outputPrice'
};
let profiles = [], current = defaults, discovery, testing, dirty = false;
const manual = () => t('Enter model ID manually', '手動輸入模型 ID', '手动输入模型 ID');

function status(id, message = '', kind = '') {
  $(id).textContent = message;
  $(id).className = ('status ' + kind).trim();
}
function errorText(error) {
  return error instanceof ProviderError ? error.message :
    t('Could not access settings. Reload and retry.', '無法存取設定，請重新載入後再試。', '无法访问设置，请重新加载后重试。');
}
function syncPreset() {
  const size = value('ctx-window');
  $('ctx-preset').value = [...$('ctx-preset').options].some(o => o.value === size) ? size : 'custom';
}
function syncModel() {
  $('model-list').value = value('model');
  if ($('model-list').selectedIndex < 0) $('model-list').value = '';
}
function resetModels() {
  discovery?.abort();
  $('model-list').replaceChildren(new Option(manual(), ''));
  status('discovery');
}
function resetTest() {
  testing?.abort();
  status('test-status');
  $('test').disabled = false;
}
function edit(id) {
  resetModels();
  resetTest();
  status('status');
  current = profiles.find(p => p.providerId === id) || defaults;
  $('provider').value = current.providerId;
  $('delete-provider').disabled = !current.providerId;
  for (const [input, field] of Object.entries(fields)) $(input).value = current[field] ?? '';
  $('vision').checked = current.supportsVision;
  $('api-key').value = '';
  $('api-key').placeholder = current.hasKey
    ? t('Saved •••••• · blank keeps existing key', '已儲存 ••••••，留空保留原金鑰', '已保存 ••••••，留空保留原密钥') : '';
  $('clear-row').hidden = !current.hasKey;
  $('clear-key').checked = false;
  syncPreset();
  dirty = false;
  if (current.baseUrl) refresh();
}
async function load() {
  const { providers, activeId } = await listProviders();
  profiles = providers;
  $('provider').replaceChildren(new Option(t('New provider', '新供應商', '新供应商'), ''));
  for (const p of providers) {
    const active = p.providerId === activeId ? t('Active · ', '使用中 · ', '使用中 · ') : '';
    $('provider').add(new Option(active + p.name + ' / ' + p.model, p.providerId));
  }
  edit(activeId);
}
function form() {
  const patch = {
    providerId: current.providerId, supportsVision: $('vision').checked,
    apiKey: value('api-key') || ($('clear-key').checked ? '' : undefined)
  };
  for (const [id, field] of Object.entries(fields)) {
    if ($(id).type !== 'number') patch[field] = value(id);
    else patch[field] = value(id) ? Number(value(id)) : id.endsWith('-price') ? null : 0;
  }
  return patch;
}
async function refresh() {
  resetModels();
  const { signal } = discovery = new AbortController();
  status('discovery', t('Loading models…', '正在讀取模型…', '正在读取模型…'));
  try {
    const ids = await discoverModels(draftConfig(current, form()), signal);
    if (signal.aborted) return;
    for (const id of ids) $('model-list').add(new Option(id, id));
    syncModel();
    status('discovery', ids.length
      ? t(ids.length + ' models found', '找到 ' + ids.length + ' 個模型', '找到 ' + ids.length + ' 个模型')
      : manual(), ids.length ? 'ok' : '');
  } catch (error) {
    if (!signal.aborted) status('discovery', errorText(error) + ' ' + manual(), 'err');
  }
}

async function testConnection() {
  resetTest();
  const { signal } = testing = new AbortController();
  $('test').disabled = true;
  status('test-status', t('Testing…', '測試中…', '测试中…'));
  let image = false;
  try {
    const cfg = draftConfig(current, form());
    await testModel(cfg, 'Reply only: pong', signal);
    if (cfg.supportsVision) {
      image = true;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'red';
      ctx.fillRect(0, 0, 64, 64);
      await testModel(cfg, [
        { type: 'text', text: 'Name the color in one word.' },
        { type: 'image_url', image_url: { url: canvas.toDataURL() } }
      ], signal);
    }
    if (!signal.aborted) status('test-status', image
      ? t('Text and image accepted.', '文字及圖片測試通過。', '文字及图片测试通过。')
      : t('Connection OK.', '連線成功。', '连接成功。'), 'ok');
  } catch (error) {
    const prefix = image ? t('Text OK. Image failed: ', '文字成功，圖片失敗：', '文字成功，图片失败：') : '';
    if (!signal.aborted) status('test-status', prefix + errorText(error), 'err');
  } finally {
    if (!signal.aborted) $('test').disabled = false;
  }
}

async function change(action, message) {
  const main = document.querySelector('main');
  main.inert = true;
  try {
    await action();
    await load();
    status('status', message, 'ok');
  } catch (error) {
    status('status', errorText(error), 'err');
    $('status').scrollIntoView({ block: 'nearest' });
  } finally {
    main.inert = false;
  }
}
function select(id) {
  if (dirty && !confirm(t('Discard unsaved changes?', '要放棄未儲存的變更嗎？', '要放弃未保存的更改吗？'))) {
    $('provider').value = current.providerId;
    return;
  }
  edit(id);
}
$('language').value = await initI18n();
for (const el of document.querySelectorAll('[data-t]')) el.textContent = t(...el.dataset.t.split('|'));
document.title = document.querySelector('h1').textContent;
$('language').onchange = () => chrome.storage.local.set({ language: value('language') });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.language) location.reload();
});

$('provider').onchange = () => select(value('provider'));
$('add-provider').onclick = () => select('');
$('delete-provider').onclick = () => {
  if (confirm(t('Delete provider and key?', '刪除此供應商與金鑰？', '删除此供应商与密钥？'))) {
    change(() => removeProvider(current.providerId), t('Deleted.', '已刪除。', '已删除。'));
  }
};
document.addEventListener('input', ({ target }) => {
  if (['provider', 'language','page-orb'].includes(target.id)) return;
  dirty = true;
  status('status');
  resetTest();
  if (['api-key', 'base-url', 'clear-key'].includes(target.id)) resetModels();
  if (target.id === 'api-key') $('clear-key').checked = false;
  if (target.id === 'clear-key') $('api-key').value = '';
});
$('ctx-preset').onchange = () => {
  if (value('ctx-preset') === 'custom') $('ctx-window').focus();
  else $('ctx-window').value = value('ctx-preset');
};
$('ctx-window').oninput = syncPreset;
$('model').oninput = syncModel;
$('model-list').onchange = () => {
  $('model').value = value('model-list');
  if (!value('model')) $('model').focus();
};
$('api-key').onchange = () => { if (value('base-url')) refresh(); };
$('base-url').onchange = () => {
  if (value('base-url') && !value('api-key') && !current.hasKey) {
    try {
      const host = new URL(value('base-url')).hostname;
      if (['localhost', '127.0.0.1', '[::1]'].includes(host)) refresh();
    } catch { /* validate on refresh or save */ }
  }
};
$('refresh').onclick = refresh;
$('test').onclick = testConnection;
$('save').onclick = () => {
  for (const input of document.querySelectorAll('input[type=number]')) if (!input.reportValidity()) return;
  change(async () => {
    await setLlmConfig(form());
    $('api-key').value = '';
    await chrome.storage.local.set({ showBadge: $('show-badge').checked });
  }, t('Saved and activated.', '已儲存並啟用。', '已保存并启用。'));
};
try {
  const prefs=await chrome.storage.local.get(['showBadge','pageOrb']);
  $('show-badge').checked=!!prefs.showBadge;
  $('page-orb').checked=prefs.pageOrb!==false;
  $('page-orb').onchange=async()=>{
    try {await chrome.storage.local.set({pageOrb:$('page-orb').checked});}
    catch(error){$('page-orb').checked=!$('page-orb').checked;status('status',errorText(error),'err');}
  };
  await load();
} catch (error) { status('discovery', errorText(error), 'err'); }
