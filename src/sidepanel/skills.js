import { t } from '../lib/i18n.js';
import { MAX_SKILL_BYTES, listSkills, readSkill, saveSkill, enableSkill, deleteSkill } from '../lib/skills.js';

const selected = new Set();
export function selectedSkills() { return [...selected]; }

function element(tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export async function showSkills(container) {
  const root = element('section');
  root.style.cssText = 'min-width:0;overflow-wrap:anywhere;display:grid;gap:8px';
  container.append(root);
  const notice = element('div');
  notice.setAttribute('role', 'status');
  const errors = {
    invalid: t('Check the YAML, name, description and Markdown body.', '請檢查 YAML、名稱、說明及 Markdown 正文。', '请检查 YAML、名称、说明及 Markdown 正文。'),
    duplicate: t('Name in use. Edit the existing skill instead.', '名稱重複，請編輯現有技能。', '名称重复，请编辑现有技能。'),
    size: t('Limit: 128 KiB per skill.', '每個技能上限 128 KiB。', '每个技能上限 128 KiB。'),
    missing: t('Skill not found. Reopen this panel.', '找不到技能，請重開面板。', '找不到技能，请重开面板。')
  };
  function failure(error) {
    notice.textContent = errors[error.message] || t('Operation failed. Check local storage.', '操作失敗，請檢查本機儲存空間。', '操作失败，请检查本地存储空间。');
    notice.style.color = 'var(--error)';
  }
  function button(label, action) {
    const node = element('button', label);
    node.type = 'button';
    node.style.cssText = 'cursor:pointer;padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--bg-3);color:inherit';
    node.onclick = async () => {
      node.disabled = true;
      try { await action(); } catch (error) { failure(error); }
      finally { node.disabled = false; }
    };
    return node;
  }
  function row(...children) {
    const group = element('div');
    group.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center';
    group.append(...children);
    return group;
  }
  function editor(source, id = null) {
    const input = element('textarea');
    input.setAttribute('aria-label', 'SKILL.md');
    input.rows = 10;
    input.style.cssText = 'width:100%;resize:vertical;color:inherit;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px';
    input.value = source;
    notice.textContent = '';
    root.replaceChildren(element('strong', 'SKILL.md'),
      element('small', t('Use a short name without spaces. Only save instructions you trust.', '名稱不可有空格。請只儲存可信任的指示。', '名称不可有空格。请只保存可信任的指示。')),
      input, notice, row(
        button(t('Save', '儲存', '保存'), async () => {
          await saveSkill(input.value, id);
          await render(t('Saved', '已儲存', '已保存'));
        }),
        button(t('Cancel', '取消', '取消'), () => render())
      ));
    input.focus();
  }
  async function render(message = '') {
    const items = await listSkills();
    for (const id of selected) {
      if (!items.some(item => item.id === id && item.enabled)) selected.delete(id);
    }
    const file = element('input');
    file.type = 'file';
    file.accept = '.md,.markdown,text/markdown';
    file.hidden = true;
    file.onchange = async () => {
      const [doc] = file.files;
      file.value = '';
      if (!doc) return;
      try {
        if (doc.size > MAX_SKILL_BYTES) throw new Error('size');
        editor(await doc.text());
      } catch (error) { failure(error); }
    };
    notice.textContent = message;
    notice.style.color = 'var(--ok)';
    root.replaceChildren(
      row(button(t('New skill', '新增技能', '新建技能'), () => editor('---\nname: \ndescription: \nkeywords: []\n---\n\n')),
        button(t('Import SKILL.md', '匯入 SKILL.md', '导入 SKILL.md'), () => file.click()), file),
      element('small', t('Enabled skills match automatically. Check several to include them, or type /skill name.', '已啟用的技能會自動比對。可勾選多個指定使用，或輸入 /skill 名稱。', '已启用的技能会自动匹配。可勾选多个指定使用，或输入 /skill 名称。')),
      notice);
    if (!items.length) root.append(element('span', t('No skills yet', '尚無技能', '暂无技能')));
    for (const item of items) {
      const card = element('article');
      card.style.cssText = 'display:grid;gap:6px;border-top:1px solid var(--border);padding-top:8px';
      const check = element('input');
      check.type = 'checkbox';
      check.checked = selected.has(item.id);
      check.disabled = !item.enabled;
      check.onchange = () => check.checked ? selected.add(item.id) : selected.delete(item.id);
      const label = element('label');
      label.append(check, element('strong', item.name));
      card.append(label, element('span', item.description));
      if (item.keywords.length) card.append(element('small', item.keywords.join(' · ')));
      card.append(row(
        button(item.enabled ? t('Disable', '停用', '停用') : t('Enable', '啟用', '启用'), async () => {
          await enableSkill(item.id, !item.enabled);
          await render();
        }),
        button(t('Edit', '編輯', '编辑'), async () => {
          const source = await readSkill(item.id);
          if (!source) throw new Error('missing');
          editor(source, item.id);
        }),
        button(t('Delete', '刪除', '删除'), async () => {
          if (!confirm(t('Delete skill', '刪除技能', '删除技能') + ' “' + item.name + '”?')) return;
          await deleteSkill(item.id);
          await render();
        })
      ));
      root.append(card);
    }
  }
  await render();
}
