// Shared 2-column (left-right) cloud song grid with "…" menu (Rename + 2-step Delete confirmation) and long-press drag-to-reorder.
import {renameSong, removeSong, reorderSongs, attachLongPressReorder, getSongTrim, formatSongTime} from './song-library.js?v=9';

export function mountSongListUI(container, callbacks = {}) {
  let songs = [];
  let selectedId = '';
  let openMenuId = '';
  let mode = ''; // '' | 'menu' | 'rename' | 'confirm-delete'
  let busy = false;

  container.classList.add('sl-grid');

  function formatTag(item) {
    if (callbacks.formatTimeTag) return callbacks.formatTimeTag(item);
    const trim = getSongTrim(item);
    return trim.trimmed ? `${formatSongTime(trim.start)}–${formatSongTime(trim.end)}` : formatSongTime(item.duration);
  }

  function closeMenu() {
    if (!openMenuId) return;
    openMenuId = '';
    mode = '';
    render();
  }

  function render() {
    container.replaceChildren();
    for (const item of songs) {
      const card = document.createElement('div');
      card.className = 'sl-item';
      const isOpen = openMenuId === item.id;
      if (isOpen) card.classList.add('is-open');

      const row = document.createElement('div');
      row.className = 'sl-row';

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'sl-pick';
      pick.dataset.pick = item.id;
      pick.setAttribute('aria-pressed', String(selectedId === item.id));
      pick.title = item.name;
      const tag = formatTag(item);
      pick.textContent = (item.cloud ? '☁ ' : '♪ ') + item.name + (tag ? ` (${tag})` : '');

      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'sl-more';
      more.dataset.more = item.id;
      more.setAttribute('aria-expanded', String(isOpen));
      more.setAttribute('aria-label', `更多操作 ${item.name}`);
      more.textContent = '…';

      row.append(pick, more);
      card.append(row);

      if (isOpen) {
        const drawer = document.createElement('div');
        drawer.className = 'sl-drawer';
        if (mode === 'menu') {
          const renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'sl-act sl-act-rename';
          renameBtn.dataset.action = 'rename';
          renameBtn.dataset.id = item.id;
          renameBtn.textContent = '更名';

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'sl-act sl-act-del';
          delBtn.dataset.action = 'ask-delete';
          delBtn.dataset.id = item.id;
          delBtn.textContent = '删除';

          drawer.append(renameBtn, delBtn);
        } else if (mode === 'rename') {
          const form = document.createElement('div');
          form.className = 'sl-rename-form';
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'sl-rename-input';
          input.value = item.name;
          input.maxLength = 140;
          input.setAttribute('aria-label', '新歌曲名称');

          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'sl-act sl-act-save';
          saveBtn.dataset.action = 'save-rename';
          saveBtn.dataset.id = item.id;
          saveBtn.disabled = busy;
          saveBtn.textContent = busy ? '保存中…' : '保存';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'sl-act sl-act-cancel';
          cancelBtn.dataset.action = 'cancel';
          cancelBtn.textContent = '取消';

          form.append(input, saveBtn, cancelBtn);
          drawer.append(form);
          requestAnimationFrame(() => { input.focus(); input.select(); });
        } else if (mode === 'confirm-delete') {
          const warn = document.createElement('span');
          warn.className = 'sl-confirm-msg';
          warn.textContent = '确定删除这首歌？';

          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'sl-act sl-act-danger';
          confirmBtn.dataset.action = 'confirm-delete';
          confirmBtn.dataset.id = item.id;
          confirmBtn.dataset.path = item.storagePath || '';
          confirmBtn.disabled = busy;
          confirmBtn.textContent = busy ? '删除中…' : '确定删除';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'sl-act sl-act-cancel';
          cancelBtn.dataset.action = 'cancel';
          cancelBtn.textContent = '取消';

          drawer.append(warn, confirmBtn, cancelBtn);
        }
        card.append(drawer);
      }

      container.append(card);
    }
  }

  async function commitRename(id) {
    if (busy) return;
    const input = container.querySelector('.sl-rename-input');
    const nextName = (input?.value || '').trim();
    if (!nextName) {
      callbacks.onNotify?.('请输入歌曲名称。');
      return;
    }
    busy = true;
    render();
    try {
      const res = await renameSong(id, nextName);
      openMenuId = '';
      mode = '';
      busy = false;
      if (res.ok) {
        callbacks.onRenamed?.(id, res.name);
        callbacks.onNotify?.(res.cloud ? `已将歌曲更名为「${res.name}」（云端已同步）。` : `已将歌曲更名为「${res.name}」。`);
      } else {
        callbacks.onNotify?.('更名失败，请重试。');
      }
    } catch {
      busy = false;
      callbacks.onNotify?.('更名失败，请检查网络。');
    }
    render();
  }

  async function commitDelete(id, path) {
    if (busy) return;
    busy = true;
    render();
    try {
      await removeSong(id, path);
      openMenuId = '';
      mode = '';
      busy = false;
      callbacks.onDeleted?.(id);
      callbacks.onNotify?.('已从云端歌单中删除该歌曲。');
    } catch {
      busy = false;
      callbacks.onNotify?.('删除失败，请重试。');
    }
    render();
  }

  function onClick(e) {
    const pickBtn = e.target.closest('[data-pick]');
    if (pickBtn) {
      const item = songs.find(s => s.id === pickBtn.dataset.pick);
      if (item) {
        openMenuId = '';
        mode = '';
        callbacks.onSelect?.(item);
      }
      return;
    }
    const moreBtn = e.target.closest('[data-more]');
    if (moreBtn) {
      const id = moreBtn.dataset.more;
      if (openMenuId === id) {
        openMenuId = '';
        mode = '';
      } else {
        openMenuId = id;
        mode = 'menu';
      }
      render();
      return;
    }
    const actBtn = e.target.closest('[data-action]');
    if (!actBtn) return;
    const act = actBtn.dataset.action;
    const id = actBtn.dataset.id || openMenuId;
    if (act === 'rename') {
      mode = 'rename';
      render();
    } else if (act === 'ask-delete') {
      mode = 'confirm-delete';
      render();
    } else if (act === 'save-rename') {
      commitRename(id);
    } else if (act === 'confirm-delete') {
      commitDelete(id, actBtn.dataset.path || '');
    } else if (act === 'cancel') {
      openMenuId = '';
      mode = '';
      render();
    }
  }

  function onKeydown(e) {
    if (!e.target.classList?.contains('sl-rename-input')) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename(openMenuId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu();
    }
  }

  container.addEventListener('click', onClick);
  container.addEventListener('keydown', onKeydown);
  const detachReorder = attachLongPressReorder(container, {
    itemSelector: '.sl-item',
    getId: el => el.querySelector('.sl-pick')?.dataset.pick || '',
    ignoreSelector: '.sl-more, .sl-drawer',
    onStart() {
      if (openMenuId) {
        openMenuId = '';
        mode = '';
        container.querySelectorAll('.sl-drawer').forEach(d => d.remove());
        container.querySelectorAll('.sl-item.is-open').forEach(el => el.classList.remove('is-open'));
      }
    },
    async onReorder(ids) {
      const byId = new Map(songs.map(s => [s.id, s]));
      songs = ids.map(id => byId.get(id)).filter(Boolean);
      callbacks.onNotify?.('☁ 已保存新的歌单排序！');
      await reorderSongs(ids);
      callbacks.onReordered?.(ids);
    }
  });

  return {
    update(nextSongs, nextSelectedId) {
      songs = Array.isArray(nextSongs) ? nextSongs : [];
      selectedId = nextSelectedId || '';
      if (openMenuId && !songs.some(s => s.id === openMenuId)) {
        openMenuId = '';
        mode = '';
      }
      render();
    },
    closeMenu,
    unmount() {
      detachReorder();
      container.removeEventListener('click', onClick);
      container.removeEventListener('keydown', onKeydown);
      container.replaceChildren();
    }
  };
}
