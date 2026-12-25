import { t } from '../lib/i18n.js';
import { LIMIT, readMemories, saveMemory, removeMemory, enableMemories } from '../lib/memories.js';

function element(tag, text = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  if (['button', 'select', 'input'].includes(tag)) {
    el.style.cssText = 'font:inherit;color:inherit;background:var(--bg-3);border:1px solid var(--border);border-radius:7px;padding:6px;min-width:0';
  }
  if (tag === 'button') {
    el.type = 'button';
    el.style.cursor = 'pointer';
  }
  return el;
}

export async function showMemories(container) {
  const names = {
    preference: t('Preference', '偏好', '偏好'),
    fact: t('Fact', '事實', '事实'),
    decision: t('Decision', '決策', '决策'),
  };
  const root = element('section');
  root.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr);gap:9px;overflow-wrap:anywhere';
  container.replaceChildren(root);
  const title = element('strong', t('Long-term memory', '長期記憶', '长期记忆'));
  const label = element('label');
  const toggle = element('input');
  toggle.type = 'checkbox';
  toggle.disabled = true;
  label.append(toggle, t(' Automatically save and recall', ' 自動擷取與檢索', ' 自动提取与检索'));
  const hint = element('small', t(
    'Stored on this device. Relevant notes go to your model. Turning this off keeps saved notes. Avoid sensitive data.',
    '記憶儲存在本機，相關內容會傳給模型。關閉後保留既有記憶。請勿輸入敏感資料。',
    '记忆保存在本机，相关内容会发送给模型。关闭后保留已有记忆。请勿输入敏感数据。'));
  const form = element('form');
  form.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
  const input = element('input');
  input.required = true;
  input.maxLength = LIMIT;
  input.placeholder = t('New memory', '新增記憶', '新增记忆');
  input.setAttribute('aria-label', t('Memory text', '記憶內容', '记忆内容'));
  input.style.flex = '1 1 100%';
  const kind = element('select');
  kind.setAttribute('aria-label', t('Category', '分類', '分类'));
  for (const [value, text] of Object.entries(names)) kind.add(new Option(text, value));
  const submit = element('button', t('Save', '儲存', '保存'));
  submit.type = 'submit';
  submit.disabled = true;
  const cancel = element('button', t('Cancel', '取消', '取消'));
  cancel.hidden = true;
  form.append(input, kind, submit, cancel);
  const status = element('small');
  status.setAttribute('role', 'status');
  const list = element('div');
  root.append(title, label, hint, form, status, list);
  let editId = null;
  function reset() {
    editId = null;
    form.reset();
    cancel.hidden = true;
  }
  function render(state) {
    toggle.checked = state.enabled;
    toggle.disabled = submit.disabled = false;
    list.replaceChildren();
    if (!state.items.length) list.append(element('small', t('No memories yet.', '尚無記憶。', '暂无记忆。')));
    for (const item of state.items) {
      const row = element('div');
      row.style.cssText = 'border-top:1px solid var(--border);padding:8px 0;display:flex;gap:6px;flex-wrap:wrap;align-items:center';
      const text = element('div', item.text);
      text.style.flex = '1 1 100%';
      const edit = element('button', t('Edit', '編輯', '编辑'));
      edit.onclick = () => {
        editId = item.id;
        input.value = item.text;
        kind.value = item.kind;
        cancel.hidden = false;
        input.focus();
      };
      const remove = element('button', t('Delete', '刪除', '删除'));
      remove.onclick = () => {
        if (confirm(t('Delete this memory?', '刪除此記憶？', '删除这条记忆？'))) {
          run(() => removeMemory(item.id), editId === item.id);
        }
      };
      row.append(text, element('small', names[item.kind]), edit, remove);
      list.append(row);
    }
  }
  async function run(operation, clear = false) {
    root.inert = true;
    status.textContent = '';
    try {
      const state = await operation();
      if (clear) reset();
      render(state);
    } catch (error) {
      const messages = {
        invalid: t('Check for sensitive or invalid text.', '請檢查敏感或無效內容。', '请检查敏感或无效内容。'),
        duplicate: t('That memory already exists.', '這則記憶已存在。', '这条记忆已存在。'),
        full: t('Memory full. Delete a note first.', '記憶已滿，請先刪除一筆。', '记忆已满，请先删除一条。'),
      };
      status.textContent = messages[error.message] || t('Memory unavailable. Reopen and retry.', '請重新開啟記憶再試。', '请重新打开记忆再试。');
      if (operation !== readMemories) {
        try { render(await readMemories()); } catch { toggle.disabled = submit.disabled = true; }
      }
    } finally {
      root.inert = false;
    }
  }
  toggle.onchange = () => run(() => enableMemories(toggle.checked));
  cancel.onclick = reset;
  form.onsubmit = event => {
    event.preventDefault();
    run(() => saveMemory({ kind: kind.value, text: input.value }, editId), true);
  };
  await run(readMemories);
}
