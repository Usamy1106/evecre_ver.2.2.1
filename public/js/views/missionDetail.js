// ===== タスク詳細ページ（MISSION_DETAIL）=====
// タスクカード（メインボード / カレンダー / ガント / アナウンス等）のタップで開く。
// 旧・完了モーダル（helpers.js の openClearMissionModal /
// openIndividualClearListModal）の後継。旧モーダルは 2026-08-18 に削除済み。
//
// 構成（上から順）:
//   - ヘッダー：戻るボタン（遷移元へ復元） / 管理者のみミートボールメニュー（編集・削除）
//   - タイトル・タグ・締切・説明
//   - 完了入力欄（従来の完了モーダルと同じ条件で出し分け。DOM id も同じにして
//     submitMissionClear / handleImageSelect / initClearDraft をそのまま使う）
//   - チャット（Google チャット風。他人は左にアバター、自分は右寄せ。絵文字リアクション付き）
//
// チャットは mission_chats コレクション（サーバー）+ SSE（realtime.js）で同期する。

import { isGoalQuestLocked, markEnteredGoalTask } from '../goalQuest.js';
import { state } from '../state.js';
import { api } from '../api.js';
import { Components } from '../components.js';
import {
  MISSION_DESCRIPTIONS, LABEL_CONFIG,
  SUBMISSION_PLACEHOLDERS, INITIAL_TASK_PLACEHOLDERS, SUBMISSION_TEXT_HINT, REFLECT_LABELS, ATTACH_ACCEPT,
} from '../constants.js';
import { initClearDraft } from '../modals/helpers.js';
import { placeholderFor, submissionSegments, richTextHtml } from '../utils.js';
import { editorFormatButtonsHtml } from '../clearEditor.js';
import { showConfirmDialog } from '../dialog.js';
import { logEvent } from '../logger.js';
import { inheritedRecordsHtml } from './handoverPick.js';
import { prevGeneration, prevGenerationHtml } from '../prevGeneration.js';
import { pressStart, pressCancel, liftUntilClosed } from '../motion.js';

function _esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

// リアクション追加ピッカーのフォールバック用（CDN の emoji-picker-element が読めない場合）
const FALLBACK_EMOJIS = ['👍', '❤️', '😂', '🎉', '😮', '🙏', '👏', '🔥', '✅', '💪', '🤔', '😢'];

// 送信直後に一度だけチャット欄を先頭（最新）へスクロールするためのフラグ
let _scrollChatToTop = false;

// 返信対象（長押しメニューの「返信」で設定。送信 or × で解除）
// { missionId, id, username, text }
let _replyTarget = null;

// ===============================================
// レンダラー本体
// ===============================================
export function renderMissionDetail(appEl) {
  const p = state.events.find(x => x.id === state.selectedEventId);
  const m = p?.missions?.find(x => x.id === state.selectedMissionId);
  if (!p || !m) {
    // 削除された等で見つからない場合は元の画面へ戻す
    state.closeMissionDetail();
    return;
  }

  // チャット未取得なら取得を開始
  if (state.missionChat?.missionId === m.id && state.missionChat.loading && !state.missionChat._fetching) {
    _loadChat(p.id, m.id);
  }

  // 別タスクの返信対象が残っていたらクリア
  if (_replyTarget && _replyTarget.missionId !== m.id) _replyTarget = null;

  // ===== 再レンダリングをまたいで入力値を保持 =====
  const prevChatInput  = document.getElementById('chat-input')?.value ?? null;
  const prevChatFocus  = document.activeElement?.id === 'chat-input';
  // ★完了の編集欄（contenteditable）は値ではなく**ノードごと**持ち越す。
  //   中に画像が挟まっているので value では戻せない。配線（clearEditor.js）も付いたまま戻る。
  const prevEditor     = document.getElementById('clear-input');
  const prevEditorSel  = (() => {
    if (!prevEditor || document.activeElement !== prevEditor) return null;
    const sel = window.getSelection?.();
    return sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
  })();
  const prevChecked    = Array.from(document.querySelectorAll('[data-clear-checklist]')).map(cb => !!cb.checked);
  const prevScrollY    = window.scrollY;
  const prevChatScroll = document.getElementById('chat-messages')?.scrollTop ?? 0;
  const hadPage        = !!document.getElementById('mission-detail-page');

  const canMgr = state.canManageCurrentEvent();
  // ★初期クエスト：目的・企画は書き終えるまで抜けられない。入った印を残す（次にボードへ来たらここから始める）
  const goalLocked = isGoalQuestLocked(p, state.currentUser?.id, m.id);
  if (goalLocked) markEnteredGoalTask(state.currentUser.id, p.id, m.id);

  appEl.innerHTML = `
    <div id="mission-detail-page" class="p-mission-detail">
      <header class="p-mission-detail__header">
        ${goalLocked ? `
        <!-- ★初期クエスト：目的・企画を書き終えるまで戻れない（goalQuest.js）。戻るの代わりに理由を出す -->
        <p class="p-mission-detail__lock-note">書き終えると、ほかの画面へ進めます</p>` : `
        <button type="button" onclick="window._app.closeMissionDetail()" data-log="mission_detail_back"
          class="p-mission-detail__round-button" aria-label="戻る">
          <img src="/images/icon/icon-chevron.svg" width="18" height="18" alt="">
        </button>`}
        ${canMgr ? `
        <button type="button" onclick="window._app.toggleMissionMenu(event, '${m.id}')" data-log="mission_detail_menu"
          class="p-mission-detail__round-button" aria-label="メニュー">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>
          </svg>
        </button>` : `
        <button type="button" onclick="window._app.copyMissionLink('${m.id}')"
          class="p-mission-detail__round-button"
          aria-label="リンクをコピー">
          <span class="c-icon" style="--icon:url('/images/icon/icon-link.svg');--icon-size:18px" aria-hidden="true"></span>
        </button>`}
      </header>

      <div class="p-mission-detail__body">
        ${_renderMissionInfo(p, m)}
        ${_renderClearSection(p, m, canMgr)}
        ${_renderChatSection(p, m, canMgr)}
      </div>

      <!-- チャット入力バー（下部固定）。★閲覧のみのロールでは出さない -->
      ${state.isViewOnlyCurrentEvent() ? '' : `
      <div class="p-mission-detail__composer">
        ${_replyTarget ? `
        <div class="p-mission-detail__reply">
          <div class="p-mission-detail__reply-body">
            <p class="p-mission-detail__reply-name">${_esc(_replyTarget.username)} に返信</p>
            <p class="p-mission-detail__reply-text">${_esc(_replyTarget.text)}</p>
          </div>
          <button type="button" onclick="window._app.cancelChatReply()" class="p-mission-detail__reply-cancel" aria-label="返信をやめる">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>` : ''}
        <div class="p-mission-detail__composer-row">
          <textarea id="chat-input" rows="1" placeholder="メッセージを入力"
            class="p-mission-detail__composer-input"
            oninput="this.style.height='auto';this.style.height=Math.min(this.scrollHeight,112)+'px'"></textarea>
          <button type="button" onclick="window._app.sendChatMessage()" data-cmd-enter
            class="p-mission-detail__send" aria-label="送信">
            <span class="c-icon" style="--icon:url('/images/icon/icon-send.svg');--icon-size:18px" aria-hidden="true"></span>
          </button>
        </div>
      </div>`}
    </div>`;

  // ===== 入力値の復元 =====
  const chatInput = document.getElementById('chat-input');
  if (chatInput && prevChatInput) {
    chatInput.value = prevChatInput;
    chatInput.style.height = 'auto';
    chatInput.style.height = Math.min(chatInput.scrollHeight, 112) + 'px';
  }
  if (prevChatFocus) chatInput?.focus();

  const clearInput = document.getElementById('clear-input');
  if (clearInput && prevEditor && prevEditor !== clearInput && prevEditor.dataset.missionId === m.id) {
    clearInput.replaceWith(prevEditor);
    if (prevEditorSel) {
      prevEditor.focus({ preventScroll: true });
      const sel = window.getSelection?.();
      if (sel) { sel.removeAllRanges(); sel.addRange(prevEditorSel); }
    }
  }
  document.querySelectorAll('[data-clear-checklist]').forEach(cb => {
    const idx = parseInt(cb.dataset.clearChecklist, 10);
    if (prevChecked[idx]) cb.checked = true;
  });

  // ローカルドラフト（完了入力欄がある場合のみ。復元は入力値保持より先に走らないよう最後に）
  const clearContainer = document.getElementById('clear-mission-modal');
  if (clearContainer) initClearDraft(m.id, clearContainer);

  // チャットの長押しメニュー（コピー / 返信 / 削除）を配線
  const chatBox = document.getElementById('chat-messages');
  if (chatBox) _bindChatMsgMenus(chatBox);

  // ===== スクロール位置 =====
  // チャット欄は独立スクロール。時系列（古い→新しい）で並べ、開いた時＆送信直後は
  // 最新メッセージをチャット欄の上端にピン留めする（それより古いものは上＝画面外にスクロールで遡る）。
  if (chatBox) {
    if (_scrollChatToTop || !hadPage) {
      _scrollChatToTop = false;
      _pinNewestToTop(chatBox);
    } else {
      chatBox.scrollTop = prevChatScroll;
    }
  }
  if (hadPage) window.scrollTo(0, prevScrollY);
  // 初回表示のスクロール先頭は openMissionDetail 側の window.scrollTo(0,0) が担う
}

// ===============================================
// タスク情報（タイトル・タグ・締切・説明）
// ===============================================
function _renderMissionInfo(p, m) {
  const tags = Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : []);
  const tagsHtml = tags.map(t => Components.Tag(t)).join('');

  const deadline = (() => {
    if (!Array.isArray(m.dates) || m.dates.length === 0) return '';
    const end = [...m.dates].sort().at(-1);
    const target = new Date(end); target.setHours(0, 0, 0, 0);
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const diff = Math.ceil((target - now) / 86_400_000);
    const cls = 'p-mission-detail__deadline';
    if (diff < 0)   return `<span class="${cls} ${cls}--urgent">${-diff}日超過</span>`;
    if (diff === 0) return `<span class="${cls} ${cls}--urgent">今日まで</span>`;
    return `<span class="${cls}">残り${diff}日</span>`;
  })();

  const desc = MISSION_DESCRIPTIONS[m.id]
            || (m.originProposalId ? MISSION_DESCRIPTIONS[m.originProposalId] : null)
            || m.description || '';

  return `
    <h1 class="p-mission-detail__title">${_esc(m.title)}</h1>
    ${(tagsHtml || deadline) ? `
      <div class="p-mission-detail__meta">${tagsHtml}${deadline}</div>` : ''}
    ${desc ? `<p class="p-mission-detail__description">${_esc(desc)}</p>` : '<div class="p-mission-detail__spacer"></div>'}
    ${_prevGenHtml(m)}
    ${inheritedRecordsHtml(m)}`;
}

// 引き継いだイベントの概要（def-3）・目的（def-1）では、前の代の同じものを読むだけで出す（柱の設定ページと同じ。2026-12-16）
function _prevGenHtml(m) {
  const kind = m.id === 'def-1' ? 'purpose' : m.id === 'def-3' ? 'summary' : null;
  if (!kind) return '';
  const p = state.events.find(x => x.id === state.selectedEventId);
  if (!p?.parentEventId) return '';
  const c = prevGeneration(p.parentEventId, () => {
    // ★描き直しは編集欄のノードを差し戻すので、書きかけは消えない（下の renderMissionDetail を参照）
    if (state.currentView === 'MISSION_DETAIL') state.render();
  });
  return prevGenerationHtml(c, kind);
}

// ===============================================
// 完了入力セクション（従来の完了モーダルと同じ出し分け）
// ===============================================
function _renderClearSection(p, m, canMgr) {
  const meId = state.currentUser?.id;

  // 個別完了は専用表示（完了状況リスト + 自分の入力欄）
  if (m.individualClear) return _renderIndividualSection(p, m, canMgr, meId);

  // ★閲覧のみのロールは完了できない。完了済みの内容は読めるので、
  //   未完了のときだけ入力欄の代わりに理由を出す（担保はサーバー側）。
  if (state.isViewOnlyCurrentEvent() && m.status !== 'cleared') {
    return `
      <div class="p-mission-detail__status">
        <p class="p-mission-detail__status-label">閲覧のみのロールです</p>
        <p class="p-mission-detail__status-note">このタスクを完了する操作はできません</p>
      </div>`;
  }

  if (m.status === 'cleared') {
    const cd = p.clearedData?.[m.id];
    return `
      <div class="p-mission-detail__status">
        <p class="p-mission-detail__status-label">✓ 完了済み</p>
        ${_fmtClearedContent(cd)}
        ${_reflectionHtml(cd)}
      </div>`;
  }

  // 応募型で自分の担当でない → 入力欄は出さない（応募はメインボードのカードから）
  const assignees = Array.isArray(m.assignees) ? m.assignees : [];
  const myMission = (m.assignee?.type === 'user' && m.assignee.userId === meId) || assignees.includes(meId);
  if (m.selfClaim && !myMission) {
    return `
      <div class="p-mission-detail__status">
        <p class="p-mission-detail__status-label p-mission-detail__status-label--muted">応募型タスクです（担当ではありません）</p>
      </div>`;
  }

  // 入力なしで完了
  if (m.noInput) {
    return `
      <div class="p-mission-detail__clear">
        <button type="button" onclick="window._app.submitMissionClear('${m.id}')" data-clear-submit
          class="c-button c-button--primary p-mission-detail__submit">完了する</button>
      </div>`;
  }

  return _renderClearInput(m) ;
}

// 完了入力欄（テキスト + 画像 + チェックリスト + 完了ボタン）。
// DOM id は旧完了モーダルと同一（submitMissionClear / handleImageSelect / initClearDraft が参照）。

function _renderClearInput(m) {
  const checklist = Array.isArray(m.checklist) ? m.checklist : [];
  const checklistHtml = checklist.length === 0 ? '' : `
    <div class="p-mission-detail__checklist">
      <p class="p-mission-detail__checklist-title">チェック項目</p>
      <div class="p-mission-detail__checklist-box">
        ${checklist.map((item, i) => `
          <label class="p-mission-detail__check">
            <span class="p-mission-detail__check-mark">
              <input type="checkbox" data-clear-checklist="${i}" class="p-mission-detail__check-input">
              <span class="p-mission-detail__check-box"></span>
              <svg class="p-mission-detail__check-icon" viewBox="0 0 20 20" fill="none">
                <polyline points="4.5 10.5 8 14 15.5 6.5" stroke="white" stroke-width="2.2"
                  stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </span>
            <span class="p-mission-detail__check-label">${_esc(item)}</span>
          </label>`).join('')}
      </div>
      <!-- ★hidden は JS が付け外しする（Phase 5 で u-hidden へ）-->
      <p id="clear-checklist-error" class="p-mission-detail__checklist-error u-hidden">
        チェック項目にチェックしてください。
      </p>
    </div>`;

  // ★目的（def-1）は文字だけ（2026-10-02）。画像・PDF・太字・斜体のボタンを出さず、編集欄も data-text-only
  //   （貼り付け・ドロップのファイルと ⌘B / ⌘I を止める。clearEditor.js）。file-input は id を共用しているので残す
  const textOnly = m.id === 'def-1';
  return `
    <div id="clear-mission-modal" class="p-mission-detail__clear" data-mission-id="${_esc(m.id)}">
      <!-- 編集欄（文章の途中に画像を置ける）＋ 画像ボタン。
           ★配線と読み書きは clearEditor.js。HTML は保存せず、文字と画像の印だけを取り出す -->
      <div class="c-editor-field">
        <div id="clear-input" class="c-editor is-empty" contenteditable="true"
          role="textbox" aria-multiline="true" data-mission-id="${_esc(m.id)}"
          aria-label="提出内容" data-placeholder="${_esc((INITIAL_TASK_PLACEHOLDERS[m.id] || placeholderFor(SUBMISSION_PLACEHOLDERS, m)) + (textOnly ? '' : `（${SUBMISSION_TEXT_HINT}）`))}"${textOnly ? ' data-text-only' : ''}></div>
        ${textOnly ? '' : `
        ${editorFormatButtonsHtml()}
        <label for="file-input" class="c-editor-field__pick" aria-label="画像・ファイルを追加">
          <span class="c-icon" style="--icon:url('/images/icon/icon-image.svg');--icon-size:20px" aria-hidden="true"></span>
        </label>`}
        <!-- ★hidden は「見た目を消す」ためではなく、ファイル選択を自前のボタンで代替するため -->
        <input type="file" id="file-input" class="u-hidden" accept="${ATTACH_ACCEPT}" multiple
          onchange="window._app.handleImageSelect(this)">
      </div>

      ${checklistHtml}
      <button type="button" onclick="window._app.submitMissionClear('${m.id}')" data-clear-submit
        class="c-button c-button--primary p-mission-detail__submit p-mission-detail__submit--spaced">完了する</button>
    </div>`;
}


/** 保存済みの振り返りを読み取り表示する（空なら何も出さない）。
 *  ★見出しは成否（outcome）で変える。保存先は struggle / solution のまま
 *    （書いたときと違う見出しで表示されると、意味が食い違う）。 */
function _reflectionHtml(cd) {
  const struggle = (cd?.struggle || '').trim();
  const solution = (cd?.solution || '').trim();
  if (!struggle && !solution) return '';
  const labels = REFLECT_LABELS[cd?.outcome] || REFLECT_LABELS.struggle;
  const row = (label, text) => text
    ? `<div class="p-mission-detail__reflect-row">
         <p class="p-mission-detail__reflect-row-label">${label}</p>
         <p class="p-mission-detail__reflect-row-text">${richTextHtml(text)}</p>
       </div>`
    : '';
  return `
    <div class="p-mission-detail__reflect-view">
      ${row(labels.struggle, struggle)}
      ${row(labels.solution, solution)}
    </div>`;
}

// 個別完了タスク：完了状況リスト + 自分の入力欄 + 管理者の公開終了
function _renderIndividualSection(p, m, canMgr, meId) {
  const assigneeIds = Array.isArray(m.assignees) && m.assignees.length > 0
    ? m.assignees
    : (m.assignee?.type === 'user' ? [m.assignee.userId] : []);
  const hasAssignees = assigneeIds.length > 0;
  const clearedBy = Array.isArray(m.individualClearedBy) ? m.individualClearedBy : [];

  const listIds = hasAssignees ? assigneeIds : clearedBy;
  const rows = listIds.map(uid => {
    const mem = (p.members || []).find(x => x.userId === uid);
    const name = mem?.username || '不明なユーザー';
    const done = clearedBy.includes(uid);
    const cd = p.clearedData?.[m.id + '_u_' + uid];
    return `
      <div class="p-mission-detail__member">
        <div class="p-mission-detail__member-row">
          <span class="p-mission-detail__member-mark${done ? ' is-done' : ''}">${done ? '✓' : '–'}</span>
          <!-- ★アバターは userId を渡す（タップでプロフィールが開く）。
               UserAvatar 側で stopPropagation しているので、行の他の処理とは干渉しない。 -->
          ${Components.UserAvatar(mem || { username: name }, { size: 24, userId: uid })}
          <span class="p-mission-detail__member-name">${_esc(name)}</span>
          <span class="p-mission-detail__member-state${done ? ' is-done' : ''}">${done ? '完了済み' : '未完了'}</span>
        </div>
        ${(done && !m.noInput) ? _fmtClearedContent(cd) : ''}
        ${done ? _reflectionHtml(cd) : ''}
      </div>`;
  }).join('');

  const countLine = hasAssignees
    ? `<p class="p-mission-detail__count">完了状況：<span class="p-mission-detail__count-done">${clearedBy.length}</span> / ${assigneeIds.length} 人</p>`
    : '';

  const isMeAssigned = !hasAssignees || assigneeIds.includes(meId);
  const meNotDone = isMeAssigned && !clearedBy.includes(meId) && m.status !== 'cleared';
  const myInput = meNotDone
    ? (m.noInput
        ? `<button type="button" onclick="window._app.submitMissionClear('${m.id}')" data-clear-submit
             class="c-button c-button--primary p-mission-detail__submit p-mission-detail__submit--below">完了する</button>`
        : _renderClearInput(m))
    : '';

  const adminBtn = canMgr && m.status !== 'cleared' ? `
    <button type="button" onclick="window._app.forceCloseMission('${m.id}')"
      class="p-mission-detail__force-close">
      公開終了する
    </button>` : '';

  return `
    <div class="p-mission-detail__clear">
      ${myInput}
      ${countLine}
      <div class="p-mission-detail__member-list">
        ${rows || '<p class="p-mission-detail__member-empty">まだ完了者はいません</p>'}
      </div>
      ${adminBtn}
    </div>`;
}

// 提出物（本文＋画像）。★画像は本文の途中にも入る。読み分けは utils.js の
//   submissionSegments に任せる（旧形式 format:'image' の後方互換もそちら）。
function _fmtClearedContent(cd) {
  // ★src / href もエスケープする（提出物はユーザーが入力した文字列で、
  //   属性を閉じられると任意の HTML を差し込める）
  return submissionSegments(cd).map(seg => {
    if (seg.type === 'image') {
      return Components.SubmissionImage(seg.url, state.selectedEventId, { cls: 'p-mission-detail__cleared-image', priv: seg.private, index: seg.index });
    }
    if (seg.type === 'imageRow') return Components.SubmissionImageRow(seg.items, state.selectedEventId, { priv: seg.private });
    if (seg.type === 'file') return `<div class="${seg.private ? 'u-private-text ' : ''}p-mission-detail__cleared-file">${Components.SubmissionFileCard(seg.file, state.selectedEventId)}</div>`;
    // ★リンクにするのは http(s) の URL だけ（javascript: などを href にしない。サーバーも同じ規則で text に落とす）
    if ((cd.format === 'link' || cd.format === 'url') && /^https?:\/\/\S+$/i.test(String(seg.text || '').trim())) {
      return `<a href="${_esc(seg.text.trim())}" target="_blank" rel="noopener noreferrer" class="p-mission-detail__cleared-link">${_esc(seg.text)}</a>`;
    }
    // ★書式の印（太字・斜体・見出し・箇条書き・非公開）は richTextHtml が HTML にする。文字もそこでエスケープする。
    //   非公開の中の画像・PDF は seg.private（半透明。外へは出さない＝ lib/publicData.js）
    return `<p class="p-mission-detail__cleared-text">${richTextHtml(seg.text)}</p>`;
  }).join('');
}

// ===============================================
// チャットセクション
// ===============================================
function _renderChatSection(p, m, canMgr) {
  const chat = state.missionChat;
  const meId = state.currentUser?.id;

  let body = '';
  if (!chat || chat.missionId !== m.id || chat.loading) {
    body = `
      <div class="p-mission-detail__chat-loading">
        <div class="c-spinner c-spinner--sm"></div>
      </div>`;
  } else if (chat.messages.length === 0) {
    body = `<p class="p-mission-detail__chat-empty">まだメッセージはありません。<br>最初のメッセージを送ってみましょう</p>`;
  } else {
    // 時系列（古い→新しい）。最新は末尾。開いた時に最新を上端へピン留めする（_pinNewestToTop）。
    const sorted = [...chat.messages].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    let lastDay = '';
    body = sorted.map((msg, i) => {
      const d = new Date(msg.createdAt);
      const day = `${d.getMonth() + 1}月${d.getDate()}日`;
      const sep = day !== lastDay
        ? `<div class="p-mission-detail__day"><span class="p-mission-detail__day-label">${day}</span></div>`
        : '';
      lastDay = day;
      // 最新メッセージの直前にアンカーを置き、上端ピン留めの基準にする
      const anchor = i === sorted.length - 1 ? '<div id="chat-newest"></div>' : '';
      return sep + anchor + _renderChatMessage(msg, meId, canMgr);
    }).join('');
    // 最新を上端まで引き上げられるよう、下に可変スペーサーを置く（高さは _pinNewestToTop で調整）
    body += '<div id="chat-spacer" style="height:0"></div>';
  }

  // チャット欄のみ独立スクロール（長くなっても上部の完了入力欄が押し出されない）
  return `
    <div class="p-mission-detail__chat">
      <p class="p-mission-detail__chat-title">チャット</p>
      <div id="chat-messages" class="p-mission-detail__chat-messages">${body}</div>
    </div>`;
}

// 最新メッセージ（#chat-newest アンカー）をチャット欄の上端にピン留めする。
// 末尾スペーサーの高さを「欄の高さ − 最新メッセージの高さ」に広げ、上端まで引き上げ可能にする。
function _pinNewestToTop(chatBox) {
  requestAnimationFrame(() => {
    const box = document.getElementById('chat-messages') || chatBox;
    const anchor = document.getElementById('chat-newest');
    const spacer = document.getElementById('chat-spacer');
    if (!box || !anchor) { if (box) box.scrollTop = box.scrollHeight; return; }
    // 先にスペーサーを広げ、最新を上端まで引き上げられる余地を作る
    if (spacer) {
      const msgEl = anchor.nextElementSibling;
      const msgH = msgEl ? msgEl.offsetHeight : 0;
      spacer.style.height = Math.max(0, box.clientHeight - msgH - 8) + 'px';
    }
    // アンカーの上端を欄の上端に合わせる（offsetParent 非依存）
    const delta = anchor.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += delta;
  });
}

function _renderChatMessage(msg, meId, canMgr) {
  const mine = msg.userId === meId;
  const time = (() => {
    const d = new Date(msg.createdAt);
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  })();

  // リアクションチップ
  const reactions = msg.reactions || {};
  const chips = Object.entries(reactions).map(([emoji, users]) => {
    const reacted = users.includes(meId);
    return `<button type="button" onclick="window._app.toggleChatReaction('${msg.id}', '${_esc(emoji)}')"
      class="p-mission-detail__reaction${reacted ? ' is-reacted' : ''}">
      <span>${_esc(emoji)}</span><span class="p-mission-detail__reaction-count">${users.length}</span>
    </button>`;
  }).join('');

  // アクション（リアクション追加。削除・返信・コピーはブロック長押しメニューから）
  const addBtn = `
    <button type="button" onclick="window._app.openChatEmojiPicker('${msg.id}')"
      class="p-mission-detail__reaction-add"
      aria-label="リアクションを追加">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/>
        <line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>
      </svg>
    </button>`;
  const actionsRow = `<div class="p-mission-detail__reactions${mine ? ' p-mission-detail__reactions--mine' : ''}">${chips}${addBtn}</div>`;

  // 返信の引用ブロック（送信時にサーバーが確定したスナップショット）
  const quote = msg.replyTo ? `
    <div class="p-mission-detail__quote">
      <p class="p-mission-detail__quote-name">${_esc(msg.replyTo.username)}</p>
      <p class="p-mission-detail__quote-text">${_esc(msg.replyTo.text)}</p>
    </div>` : '';

  const bubbleText = `${quote}<span class="p-mission-detail__bubble-text">${_esc(msg.text)}</span>`;
  // 長押しメニューの対象。OS の選択 UI を抑止する指定は .p-mission-detail__bubble が持つ
  const pressAttrs = `data-chat-msg="${msg.id}"`;

  if (mine) {
    // 自分：右寄せ・アバターなし（Google チャット同様）
    return `
      <div class="p-mission-detail__msg p-mission-detail__msg--mine">
        <div class="p-mission-detail__msg-line">
          <span class="p-mission-detail__msg-time">${time}</span>
          <div ${pressAttrs} class="p-mission-detail__bubble p-mission-detail__bubble--mine">${bubbleText}</div>
        </div>
        ${actionsRow}
      </div>`;
  }

  // 他人：左にアバター + 名前
  return `
    <div class="p-mission-detail__msg p-mission-detail__msg--theirs">
      <div class="p-mission-detail__msg-avatar">
        ${Components.UserAvatar({ username: msg.username, avatarUrl: msg.avatarUrl }, { size: 28, userId: msg.userId })}
      </div>
      <div class="p-mission-detail__msg-main">
        <div class="p-mission-detail__msg-head">
          <span class="p-mission-detail__msg-name">${_esc(msg.username)}</span>
          <span class="p-mission-detail__msg-time">${time}</span>
        </div>
        <div ${pressAttrs} class="p-mission-detail__bubble p-mission-detail__bubble--theirs">${bubbleText}</div>
        ${actionsRow}
      </div>
    </div>`;
}

// ===============================================
// チャットの長押しメニュー（コピー / 返信 / 削除）
// ===============================================
const _LP_MS = 500, _LP_MOVE_TOL = 10;

function _bindChatMsgMenus(container) {
  container.querySelectorAll('[data-chat-msg]').forEach(el => {
    if (el.dataset.cmBound === '1') return; // 二重バインド防止
    el.dataset.cmBound = '1';
    const msgId = el.dataset.chatMsg;
    let timer = null, sx = 0, sy = 0;

    // ★押している間に少しずつ縮み、成立したら浮いて、メニューを閉じたら戻る（2026-11-30。motion.js）
    const start = (x, y) => {
      sx = x; sy = y;
      clearTimeout(timer);
      pressStart(el);
      timer = setTimeout(() => { timer = null; _openChatMsgMenu(msgId, x, y, el); }, _LP_MS);
    };
    const cancel = () => { clearTimeout(timer); timer = null; pressCancel(el); };

    el.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      if (t) start(t.clientX, t.clientY);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (t && Math.hypot(t.clientX - sx, t.clientY - sy) > _LP_MOVE_TOL) cancel();
    }, { passive: true });
    el.addEventListener('touchend', cancel);
    el.addEventListener('touchcancel', cancel);
    // PC は右クリック（コンテキストメニュー）で開く
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      _openChatMsgMenu(msgId, e.clientX, e.clientY, el);
    });
  });
}

function _openChatMsgMenu(msgId, x, y, anchorEl = null) {
  document.getElementById('chat-msg-menu')?.remove();
  const chat = state.missionChat;
  const msg = chat?.messages.find(m => m.id === msgId);
  if (!msg) return;
  const mine = msg.userId === state.currentUser?.id;
  const canDelete = mine || state.canManageCurrentEvent();

  const menu = document.createElement('div');
  menu.id = 'chat-msg-menu';
  // スタイル: public/css/object/component/_context-menu.css
  // ★長押しで開くときは指の近くから少し弾んで開く（c-context-menu--pop。起点は下で --menu-origin に入れる）
  menu.className = 'c-context-menu c-context-menu--pop';
  menu.style.visibility = 'hidden';
  menu.innerHTML = `
    <button type="button" data-act="copy" class="c-context-menu__item">コピー</button>
    <button type="button" data-act="reply" class="c-context-menu__item">返信</button>
    ${canDelete ? `<button type="button" data-act="delete"
      class="c-context-menu__item c-context-menu__item--danger">削除</button>` : ''}`;
  document.body.appendChild(menu);

  // 画面内にクランプして配置（openMissionMenuAt と同じ方式）
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  const left = Math.max(8, Math.min(x, window.innerWidth  - mw - 8));
  const top  = Math.max(8, Math.min(y, window.innerHeight - mh - 8));
  menu.style.left = `${left}px`;
  menu.style.top  = `${top}px`;
  // 開く起点＝指の位置（メニューの中での位置）
  menu.style.setProperty('--menu-origin', `${Math.round(x - left)}px ${Math.round(y - top)}px`);
  menu.style.visibility = 'visible';
  liftUntilClosed(anchorEl, menu);

  menu.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    ev.stopPropagation();
    menu.remove();
    if (btn.dataset.act === 'copy') {
      navigator.clipboard?.writeText(msg.text)
        .then(() => window._app?.showToast('コピーしました'))
        .catch(() => window._app?.showToast('コピーに失敗しました', 'error'));
    } else if (btn.dataset.act === 'reply') {
      _replyTarget = {
        missionId: state.selectedMissionId,
        id: msg.id,
        username: msg.username || '不明なユーザー',
        text: msg.text,
      };
      state.render();
      document.getElementById('chat-input')?.focus();
    } else if (btn.dataset.act === 'delete') {
      deleteChatMessage(msgId);
    }
  });

  // 外側タップで閉じる（長押し直後のクリックを拾わないよう遅延）
  const close = () => { menu.remove(); document.removeEventListener('click', close); };
  setTimeout(() => document.addEventListener('click', close), 10);
}

// 返信をやめる（入力バーの × から呼ばれる）
export function cancelChatReply() {
  _replyTarget = null;
  state.render();
}

// ===============================================
// チャット操作（main.js の window._app に登録）
// ===============================================

async function _loadChat(eventId, missionId) {
  const chat = state.missionChat;
  if (!chat || chat.missionId !== missionId) return;
  chat._fetching = true;
  try {
    const r = await api.listMissionChat(eventId, missionId);
    // 取得中にページ遷移した場合は破棄
    if (state.missionChat?.missionId !== missionId) return;
    state.missionChat.messages = r.ok ? (r.messages || []) : [];
    state.missionChat.loading = false;
    state.render();
  } catch (_) {
    if (state.missionChat?.missionId === missionId) {
      state.missionChat.loading = false;
      state.render();
    }
  } finally {
    if (state.missionChat?.missionId === missionId) state.missionChat._fetching = false;
  }
}

export async function sendChatMessage() {
  const input = document.getElementById('chat-input');
  const text = (input?.value || '').trim();
  if (!text) return;
  const eventId = state.selectedEventId;
  const missionId = state.selectedMissionId;
  if (!eventId || !missionId) return;

  const replyToId = (_replyTarget && _replyTarget.missionId === missionId) ? _replyTarget.id : null;
  input.value = '';
  input.style.height = 'auto';
  const r = await api.postMissionChat(eventId, missionId, text, replyToId);
  if (!r.ok) {
    if (input) input.value = text; // 失敗したら入力を戻す
    window._app?.showToast(r.error || 'メッセージの送信に失敗しました', 'error');
    return;
  }
  logEvent('chat_message_sent', { missionId });
  _replyTarget = null;
  if (state.missionChat?.missionId === missionId) {
    state.missionChat.messages.push(r.message);
  }
  _scrollChatToTop = true; // 最新が上なので先頭へ
  state.render();
}

export async function deleteChatMessage(messageId) {
  const ok = await showConfirmDialog({
    message: 'このメッセージを削除しますか？',
    confirmLabel: '削除',
    cancelLabel: 'キャンセル',
    destructive: true,
  });
  if (!ok) return;
  const eventId = state.selectedEventId;
  const missionId = state.selectedMissionId;
  const r = await api.deleteMissionChat(eventId, missionId, messageId);
  if (!r.ok) {
    window._app?.showToast(r.error || '削除に失敗しました', 'error');
    return;
  }
  if (state.missionChat?.missionId === missionId) {
    state.missionChat.messages = state.missionChat.messages.filter(x => x.id !== messageId);
  }
  state.render();
}

export async function toggleChatReaction(messageId, emoji) {
  const eventId = state.selectedEventId;
  const missionId = state.selectedMissionId;
  const r = await api.toggleChatReaction(eventId, missionId, messageId, emoji);
  if (!r.ok) {
    window._app?.showToast(r.error || 'リアクションに失敗しました', 'error');
    return;
  }
  if (state.missionChat?.missionId === missionId) {
    const msg = state.missionChat.messages.find(x => x.id === messageId);
    if (msg) msg.reactions = r.reactions || {};
  }
  state.render();
}

// ===== 絵文字ピッカー（emoji-picker-element）=====
// ★index.html の <script type="module"> から「開くときに読む」形へ移した（2026-09-20）。
//   ページを開くたびに jsDelivr へ往復していたが、使うのはこの関数だけで、
//   リアクションを一度も開かないユーザーにも読ませていた。
// ★URL は index.html にあったものと同一にすること（バージョン指定を含む）。
const EMOJI_PICKER_URL = 'https://cdn.jsdelivr.net/npm/emoji-picker-element@1/index.js';

// 読み込みは1回だけ。成功しても失敗しても同じ Promise を使い回す
// （連続で開いたときに何度も取りに行かせない）。
let _emojiPickerLoad = null;
function _loadEmojiPicker() {
  if (_emojiPickerLoad) return _emojiPickerLoad;
  // すでに定義済みなら何もしない（将来 index.html に戻した場合の保険）
  if (customElements.get('emoji-picker')) {
    _emojiPickerLoad = Promise.resolve(true);
    return _emojiPickerLoad;
  }
  // ★import() は CDN が落ちている・ブロックされていると reject する。
  //   必ず catch して false を返すこと。投げっぱなしにするとピッカーが開かないままになる
  //   （固定グリッドのフォールバックにも落ちない）。
  _emojiPickerLoad = import(EMOJI_PICKER_URL)
    .then(() => !!customElements.get('emoji-picker'))
    .catch(() => false);
  return _emojiPickerLoad;
}

// 絵文字ピッカーを開く（CDN が読めない場合は固定セットにフォールバック）。
// ★async だが呼び出し側は await しなくてよい（オーバーレイは即座に出る）。
export async function openChatEmojiPicker(messageId) {
  document.getElementById('chat-emoji-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'chat-emoji-overlay';
  overlay.className = 'c-overlay c-overlay--bottom c-overlay--emoji';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  const wrap = document.createElement('div');
  // スタイル: public/css/object/component/_emoji-picker.css
  wrap.className = 'c-emoji-picker';

  // ★オーバーレイは先に出す。CDN の到着を待ってから出すと、タップしても
  //   何も起きない時間ができて「壊れている」ように見える。
  overlay.appendChild(wrap);
  document.body.appendChild(overlay);

  const ok = await _loadEmojiPicker();

  // ★待っている間にユーザーが閉じている可能性がある。DOM から外れていたら何もしない
  if (!overlay.isConnected) return;

  if (ok) {
    const picker = document.createElement('emoji-picker');
    picker.style.width = '100%';
    picker.style.setProperty('--num-columns', '8');
    picker.addEventListener('emoji-click', (ev) => {
      overlay.remove();
      const unicode = ev.detail?.unicode;
      if (unicode) toggleChatReaction(messageId, unicode);
    });
    wrap.appendChild(picker);
  } else {
    // フォールバック：よく使う絵文字グリッド（従来と同一）
    const grid = document.createElement('div');
    grid.className = 'c-emoji-picker__grid';
    grid.innerHTML = FALLBACK_EMOJIS.map(e =>
      `<button type="button" data-emoji="${e}" class="c-emoji-picker__item">${e}</button>`).join('');
    grid.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-emoji]');
      if (!btn) return;
      overlay.remove();
      toggleChatReaction(messageId, btn.dataset.emoji);
    });
    wrap.appendChild(grid);
  }
}
