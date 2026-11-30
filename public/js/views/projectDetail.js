// ===== プロジェクト詳細画面 =====
// フォルダに所属するイベント一覧と設定を表示する。
import { state } from '../state.js';
import { Components } from '../components.js';
import { bindEventLongPress } from '../modals/eventActions.js';

export function renderProjectDetail(container) {
  const folder = (state.folders || []).find(f => f.id === state.selectedFolderId);
  if (!folder) { state.setView('HOME'); return; }

  const folderEvents = (state.events || [])
    .filter(e => e.folderId === folder.id)
    .sort((a, b) => b.createdAt - a.createdAt);

  // スタイル: public/css/object/project/_project-detail.css
  container.innerHTML = `
    <div class="p-project-detail">
      <header class="p-project-detail__header">
        <div class="p-project-detail__header-inner">
          <button type="button" onclick="window._app.setView('HOME')"
            class="p-project-detail__round-button" aria-label="ホームへ戻る">
            <img src="/images/icon/icon-chevron.svg" width="20" height="20" alt="">
          </button>
          <div class="p-project-detail__titles">
            <h1 class="p-project-detail__name">${_esc(folder.name)}</h1>
            ${folder.description ? `<p class="p-project-detail__description">${_esc(folder.description)}</p>` : ''}
          </div>
          <!-- ★ここで作るとそのままこのプロジェクトに格納される（state の selectedFolderId 経由）-->
          ${!!state.currentUser?.isVerified ? `
            <button type="button" onclick="window._app.createEventInFolder('${folder.id}')"
              class="p-project-detail__add">
              <span class="c-icon" style="--icon:url('/images/icon/icon-home-plus.svg');--icon-size:14px" aria-hidden="true"></span>
              イベント
            </button>` : ''}
          <button type="button" onclick="window._app.openProjectMenu('${folder.id}')"
            class="p-project-detail__round-button" aria-label="プロジェクトのメニュー">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>
            </svg>
          </button>
        </div>
      </header>
      ${Components.VerifyBanner()}
      <main class="p-project-detail__main u-page-transition">
        ${folderEvents.length === 0 ? `
          <div class="p-project-detail__empty">
            <div class="p-project-detail__empty-icon">
              <span class="c-icon" style="--icon:url('/images/icon/icon-calendar-default.svg');--icon-size:32px" aria-hidden="true"></span>
            </div>
            <p class="p-project-detail__empty-title">このプロジェクトにイベントがありません</p>
            <p class="p-project-detail__empty-hint">ここで作るか、イベント一覧から長押しで追加できます</p>
            ${!!state.currentUser?.isVerified ? `
              <button type="button" onclick="window._app.createEventInFolder('${folder.id}')"
                class="p-project-detail__empty-action">イベントを作成</button>` : ''}
          </div>
        ` : `
          <section>
            <h2 class="p-project-detail__heading">イベント</h2>
            ${_renderEventList(folderEvents)}
          </section>
        `}
      </main>
    </div>`;

  // イベントカードの長押しメニュー（プロジェクトから外す / 名前を変更 / 削除）。
  // inFolder: true で1項目目が「プロジェクトに追加」→「プロジェクトから外す」に変わる。
  bindEventLongPress({ inFolder: true });
}

function _renderEventList(list) {
  return `<div class="p-project-detail__events">` + list.map(p => `
      <div data-event-card data-event-id="${p.id}" role="button" tabindex="0"
        onclick="window._app.setView('MAIN_BOARD', '${p.id}')"
        class="p-project-detail__event">
        <div class="p-project-detail__event-thumb">
          ${Components.EventThumbnail(p, { rounded: 'c-thumbnail--sm', unread: true })}
        </div>
        <div class="p-project-detail__event-body">
          <p class="p-project-detail__event-name">${_esc(p.name)}</p>
          ${p.dates?.length ? `<p class="p-project-detail__event-dates">${p.dates[0]}${p.dates.length > 1 ? ` 〜 ${p.dates[p.dates.length - 1]}` : ''}</p>` : ''}
        </div>
        <span class="c-icon c-icon--right p-project-detail__event-chevron" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:16px" aria-hidden="true"></span>
      </div>`).join('') + `</div>`;
}

function _esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
