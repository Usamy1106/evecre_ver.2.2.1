// ===== エントリーポイント =====
// 全モジュールをインポートし、グローバルバインディングを設定する

import { state, registerRenderer } from './state.js';
import { api } from './api.js';
import { logEvent, initLogger, setProjectIdGetter, setObserverCheck } from './logger.js';

// ビュー
import { renderHome }               from './views/home.js';
import {
  renderCreateEventInfo, renderCreateEventType, renderCreateEventScale,
  renderCreateEventDates, renderCreateEventMotivation,
  renderCreateEventIntegration, renderCreateEventHandover, renderCreateEventInvite,
} from './views/createEvent.js';
import { renderEventSettings } from './views/eventSettings.js';
import { renderProjectDetail } from './views/projectDetail.js';
import { renderMainBoard, toggleAnnounceList, toggleNotifGroup, jumpToArchiveEntry, showAllArchiveSubmitters, rememberArchiveRow, setBoardPanelView, clearBoardFilterDate } from './views/mainBoard.js';
import { renderWelcome } from './views/welcome.js';
import { renderLogin, motivationBlockHtml, inviteMembersHtml } from './views/auth.js';
import { renderSignup, resumeOnboardingIfNeeded } from './views/signup.js';
import { renderAccount } from './views/account.js';
import { renderPasswordResetRequest, renderPasswordResetConfirm } from './views/passwordReset.js';
import { renderLegal } from './views/legal.js';
import { renderConnectionError } from './views/connectionError.js';
import { refreshPushSubscribed, checkPushPromptOnLaunch } from './modals/pushSetupModal.js';
import { renderMissionReflect, saveMissionReflect, skipMissionReflect, backMissionReflect } from './views/missionReflect.js';
import { renderPillarEdit } from './views/pillarEdit.js';
import { renderPillarAssign } from './views/pillarAssign.js';
import { checkMissionBeforeCreate } from './modals/missionCheckModal.js';
import {
  renderMissionDetail,
  sendChatMessage, deleteChatMessage, toggleChatReaction, openChatEmojiPicker,
  cancelChatReply,
} from './views/missionDetail.js';
import { renderArchiveAnswers } from './views/archiveAnswers.js';
import { renderArchiveStats } from './views/archiveStats.js';

// モーダル
import { openCalendarModal, moveCalendarMonth, setMissionDateView } from './modals/calendar.js';
import {
  openMissionModal, closeMissionModal, deleteMission,
  renderMissionModalContent,
  addProposalToMission, showProposalHelp,
  toggleMissionMenu, toggleSortMenu,
  changeMissionSort,
  openAssigneeSheet,
  openTagCreator, closeTagCreator,
  openSelectClaimModal,
} from './modals/mission.js';
import {
  editArchiveItem, openEditModal,
  submitMissionClear, handleImageSelect,
  updateDraftInfo,
  copyMissionLink,
} from './modals/helpers.js';
import { openVerifyEmailModal } from './modals/verifyEmailModal.js';
import { openJoinByCodeModal } from './modals/joinByCodeModal.js';
import { openEventCalendarSheet } from './modals/eventCalendarSheet.js';
import { checkPurposeReminderModal } from './modals/purposeReminderModal.js';
import { checkLeaderMotivationModal, openLeaderMotivationModal } from './modals/leaderMotivationModal.js';
import { checkJoinWelcomeModal } from './modals/joinWelcomeModal.js';
import { openJoinFormModal } from './modals/joinFormModal.js';
import { SKILL_TAGS, detectWebhookKind } from './constants.js';
import { Components, initImageFallback, initImageRowRatio } from './components.js';
import { checkOnboarding, isJoinStepsPending } from './onboarding.js';
import { checkIntro, abortIntroVisuals } from './onboardingIntro.js';
import { checkGoalQuest } from './goalQuest.js';
import { checkArchiveTour } from './archiveTour.js';
import { isInitialTask, taskShareState, isKnowledgePublished } from './utils.js';
import { openUserProfileModal } from './modals/userProfileModal.js';
import { copySchedule } from './scheduleCopy.js';
import { openReflectionEditModal } from './modals/reflectionEditModal.js';
import { flushArchiveInlineEdits, focusArchiveInline, setTaskShared } from './archiveInlineEdit.js';
import { openPublishConfirm } from './modals/publishConfirmModal.js';
import { checkEventDateReminderModal } from './modals/eventDateReminderModal.js';
import { checkPublicBasicInfoModal, openPublicBasicInfoModal } from './modals/publicBasicInfoModal.js';
import { checkPublicKnowledgeModal } from './modals/publicKnowledgeModal.js';
import { checkDeveloperAnnouncementModal } from './modals/devAnnouncementModal.js';
import { checkWelcomeTour, isWelcomeTourPending, markWelcomeTourPending } from './modals/welcomeTourModal.js';
// ★暫定：既存メンバーのスキル回収。回収が済んだらこの import ごと削除する
import { checkSkillCollectModal } from './modals/skillCollectModal.js';
import { showConfirmDialog } from './dialog.js';
import { initSheetDragClose } from './sheet.js';
import { initBrowserBack } from './browserBack.js';
import { renderExplore } from './views/explore.js';
import { renderHandoverPick, openHandoverPick, closeHandoverPick } from './views/handoverPick.js';
import { renderLineage, openLineage, closeLineage, openParentRegister } from './views/lineage.js';
import { checkPillarNext } from './modals/pillarNextModal.js';
import { watchLayoutMode } from './layoutMode.js';
import {
  registerServiceWorker, initPushNavigation,
  enablePush, disablePush, getPushState, hasSubscription,
} from './push.js';
import { shake } from './motion.js';

// ★アーカイブの書きかけを片づける：欄を離れさせ、保存待ちを全部保存する。
//   プレビューへの切り替え・別のタブ・別の画面の3つの出口で共用する（描き直しは呼び出し側）。
//   ★state.archiveEditing は導出（state.js の getter）なので、ここでは代入しない
async function finishArchiveEditing() {
  document.activeElement?.blur?.();
  // ★保存に失敗しても先へ進む（失敗した欄はその場に「保存できませんでした」が出ている）
  try { await flushArchiveInlineEdits(); } catch (_) { /* 抜けるのを止めない */ }
}
let _leavingArchiveTab = false;
// 外部サイト（公開ページ）の URL。GET /api/config から1回だけ読む（無ければ null）
// ★2026-11-18 から HOME のヘッダーの「プラットフォーム」ボタン（components.js の Header）が使う。
//   起動時に1回読んで state.publicSiteUrl に載せる（null ならボタンを出さない）。
//   GET /api/config の publicSiteUrl は公開ページの「イベクリについて」（views/explore.js）も使っている
let _publicSiteUrlPromise = null;
function _publicSiteUrl() {
  _publicSiteUrlPromise ||= api.getConfig().then(r => (typeof r?.publicSiteUrl === 'string' ? r.publicSiteUrl : null)).catch(() => null);
  return _publicSiteUrlPromise;
}
let _togglingPreview = false;

// ===== ビューレンダラーの登録 =====
// アカウント作成は STEP 0〜3 の段階フロー（views/signup.js）。
// 旧1画面版 renderCreateAccountInfo は auth.js に残っているが未使用。
// ★未ログイン時の入口は WELCOME（新規登録 / ログインの2択）。
//   ここを CREATE_ACCOUNT_INFO に戻すと、既存ユーザーが毎回いきなり
//   アカウント作成画面から始まることになる。
registerRenderer('WELCOME',               renderWelcome);
registerRenderer('CREATE_ACCOUNT_INFO',   renderSignup);
registerRenderer('EXPLORE',               renderExplore);   // 公開ページ「みんなの記録」（/explore）
registerRenderer('HANDOVER_PICK',         renderHandoverPick);   // 前の代のタスクから追加する（指示書D）
registerRenderer('LINEAGE',               renderLineage);        // 系譜（前の代を見る。指示書D）
registerRenderer('LOGIN',                 renderLogin);
registerRenderer('PASSWORD_RESET_REQUEST', renderPasswordResetRequest);
registerRenderer('PASSWORD_RESET_CONFIRM', renderPasswordResetConfirm);
registerRenderer('LEGAL',                 renderLegal);
// ★ビューを足したらこの登録も同じコミットで足すこと。未登録のビュー名は例外を出さず
//   #app が前の内容のまま残る＝原因の分からない白画面になる。
registerRenderer('CONNECTION_ERROR',      renderConnectionError);

// オンボーディング再開のフックを state に渡す（state.js から views を import すると
// 循環依存になるため、registerRenderer と同じ方式で注入する）。
state._resumeOnboarding = resumeOnboardingIfNeeded;
registerRenderer('ACCOUNT',               renderAccount);
registerRenderer('HOME',                  renderHome);
// イベント作成フロー（STEP 1〜7）
registerRenderer('CREATE_EVENT_INFO',        renderCreateEventInfo);
registerRenderer('CREATE_EVENT_TYPE',        renderCreateEventType);
registerRenderer('CREATE_EVENT_SCALE',       renderCreateEventScale);
registerRenderer('CREATE_EVENT_DATES',       renderCreateEventDates);
registerRenderer('CREATE_EVENT_MOTIVATION',  renderCreateEventMotivation);
registerRenderer('CREATE_EVENT_INTEGRATION', renderCreateEventIntegration);
registerRenderer('CREATE_EVENT_HANDOVER',    renderCreateEventHandover);
registerRenderer('CREATE_EVENT_INVITE',      renderCreateEventInvite);
registerRenderer('MAIN_BOARD',            renderMainBoard);
registerRenderer('EVENT_SETTINGS',      renderEventSettings);
registerRenderer('PROJECT_DETAIL',      renderProjectDetail);
registerRenderer('MISSION_DETAIL',      renderMissionDetail);
registerRenderer('MISSION_REFLECT',     renderMissionReflect);
registerRenderer('PILLAR_EDIT',         renderPillarEdit);
registerRenderer('PILLAR_ASSIGN',       renderPillarAssign);
registerRenderer('ARCHIVE_ANSWERS',     renderArchiveAnswers);
registerRenderer('ARCHIVE_STATS',       renderArchiveStats);

// ===== 参加承認ロール設定モーダル（共通ヘルパー）=====
// uid: 承認対象userId, username: 表示名, roles: イベントのロール配列（破壊的に追加される）
// onSuccess(uid): 承認成功時コールバック
function _openApproveModal(uid, username, roles, onSuccess) {
  const mutableRoles = roles.slice();

  function _roleCheckItem(r, checked = false) {
    const el = document.createElement('label');
    el.className = 'p-member-manage__role-item';
    el.innerHTML = `
      <input type="checkbox" data-role-check value="${_escH(r.id)}"
        ${checked || r.id === 'member' ? 'checked' : ''}
        class="p-member-manage__check">
      <div>
        <span class="p-member-manage__role-name">${_escH(r.name || r.id)}</span>
        ${r.canManage
          ? '<span class="p-member-manage__role-badge p-member-manage__role-badge--manage">管理者権限</span>'
          : '<span class="p-member-manage__role-badge">一般ユーザー</span>'}
      </div>`;
    return el;
  }

  const roleOverlay = document.createElement('div');
  roleOverlay.className = 'c-overlay c-overlay--approve c-overlay--blur';
  roleOverlay.onclick = (e2) => { if (e2.target === roleOverlay) roleOverlay.remove(); };
  roleOverlay.innerHTML = `
    <div class="c-modal c-modal--left u-animate-fade">
      <h3 class="c-modal__title c-modal__title--tight">ロールを設定する</h3>
      <p class="text-rs p-member-manage__lead">@${_escH(username)} さんのロールを選択してください（複数可）</p>
      <div id="role-check-list" class="p-member-manage__role-list"></div>
      <button id="role-add-toggle" class="p-member-manage__role-add">
        ＋ 新しいロールを追加
      </button>
      <div id="role-add-form" class="p-member-manage__role-form u-hidden">
        <input id="role-add-name" placeholder="例: サブリーダー、デザイナーなど" maxlength="20"
          class="c-input p-member-manage__role-input">
        <label class="p-member-manage__role-check-row">
          <input id="role-add-canmanage" type="checkbox" class="p-member-manage__check">
          <span class="p-member-manage__role-check-label">管理者権限</span>
          <span class="p-member-manage__role-check-note">イベント管理・タスク編集</span>
        </label>
        <div class="p-member-manage__role-form-actions">
          <button id="role-add-cancel" class="c-button c-button--muted">キャンセル</button>
          <button id="role-add-save" class="c-button c-button--primary">追加</button>
        </div>
      </div>
      <div class="c-modal__actions">
        <button data-action="cancel" class="c-button c-button--secondary c-modal__button">キャンセル</button>
        <button data-action="confirm" class="c-button c-button--primary c-modal__button c-modal__button--shadow">承認する</button>
      </div>
    </div>`;
  document.body.appendChild(roleOverlay);

  const checkList = roleOverlay.querySelector('#role-check-list');
  mutableRoles.forEach(r => checkList.appendChild(_roleCheckItem(r, false)));

  const addToggle = roleOverlay.querySelector('#role-add-toggle');
  const addForm   = roleOverlay.querySelector('#role-add-form');
  addToggle.onclick = () => {
    addForm.classList.remove('u-hidden');
    addToggle.classList.add('u-hidden');
    roleOverlay.querySelector('#role-add-name').focus();
  };
  roleOverlay.querySelector('#role-add-cancel').onclick = () => {
    addForm.classList.add('u-hidden');
    addToggle.classList.remove('u-hidden');
    roleOverlay.querySelector('#role-add-name').value = '';
    roleOverlay.querySelector('#role-add-canmanage').checked = false;
  };
  roleOverlay.querySelector('#role-add-save').onclick = async () => {
    const name = roleOverlay.querySelector('#role-add-name').value.trim();
    if (!name) { roleOverlay.querySelector('#role-add-name').focus(); return; }
    const canManage = roleOverlay.querySelector('#role-add-canmanage').checked;
    const r = await api.createRole(state.selectedEventId, name, canManage);
    if (r.ok && r.role) {
      checkList.appendChild(_roleCheckItem(r.role, true));
      mutableRoles.push(r.role);
      roles.push(r.role);
      const proj = state.events.find(x => x.id === state.selectedEventId);
      if (proj) proj.roles = (proj.roles || []).concat([r.role]);
      addForm.classList.add('u-hidden');
      addToggle.classList.remove('u-hidden');
      roleOverlay.querySelector('#role-add-name').value = '';
      roleOverlay.querySelector('#role-add-canmanage').checked = false;
    } else {
      window._app?.showToast(r.error || 'ロールの追加に失敗しました', 'error');
    }
  };
  roleOverlay.querySelector('[data-action="cancel"]').onclick = () => roleOverlay.remove();
  roleOverlay.querySelector('[data-action="confirm"]').onclick = async (evConf) => {
    const confirmBtn = evConf.currentTarget;
    if (confirmBtn.disabled) return;
    confirmBtn.disabled = true;
    confirmBtn.textContent = '承認中…';

    const addFormEl = roleOverlay.querySelector('#role-add-form');
    if (addFormEl && !addFormEl.classList.contains('u-hidden')) {
      const newName = (roleOverlay.querySelector('#role-add-name')?.value || '').trim();
      if (newName) {
        const canManage = roleOverlay.querySelector('#role-add-canmanage')?.checked || false;
        const rr = await api.createRole(state.selectedEventId, newName, canManage);
        if (rr.ok && rr.role) {
          checkList.appendChild(_roleCheckItem(rr.role, true));
          mutableRoles.push(rr.role);
          roles.push(rr.role);
          const proj = state.events.find(x => x.id === state.selectedEventId);
          if (proj) proj.roles = (proj.roles || []).concat([rr.role]);
        }
      }
    }

    const roleIds = [...roleOverlay.querySelectorAll('[data-role-check]:checked')]
      .map(cb => cb.value).filter(Boolean);
    const finalRoles = roleIds.length > 0 ? roleIds : ['member'];
    const r = await api.approvePendingMember(state.selectedEventId, uid, finalRoles);
    roleOverlay.remove();
    if (r.ok) {
      _showToast(`@${username} を承認しました`);
      onSuccess(uid);
    } else {
      confirmBtn.disabled = false;
      confirmBtn.textContent = '承認する';
      window._app?.showToast(r.error || '承認に失敗しました', 'error');
    }
  };
}

// タップでアーカイブへ送る通知の種類（openNotification で使う）。
// ★どちらも「そのタスクが完了した」報せ。完了したタスクは詳細ページでは
//   「完了しました」の一文しか出せないので、記録の並び（アーカイブ）で見せる。
// ★未完了に戻した（mission_reverted）は入れないこと。タスクは未完了に戻っており、アーカイブには並ばない。
const _NOTIF_TO_ARCHIVE = new Set(['mission_cleared']);

// タップしてもタスク詳細へ送らない通知の種類（openNotification で使う）。
// ★詳細ページには選定のボタンが無い。通知タブのカードとインフォメーションモーダルにしかないので、
//   送ると行き止まりになる。
// ★ここに並べるのは「タスクの話だが、やることが詳細ページに無い」ものだけ。
//   新しい通知タイプは既定で詳細ページへ行く（そのほうが正しいことが多い）。
const _NOTIF_STAY_ON_BOARD = new Set(['someone_claimed']);

// ===== window._app : インラインイベントハンドラーから呼び出されるAPI =====
// HTMLテンプレート内の onclick="window._app.xxx()" から参照される
// 振り返りのページ（メンバー情報／みんなの活躍）を開いた画面。戻るボタンがここへ戻す
let _subPageReturn = null;
function _rememberSubPageReturn() {
  // ★ページの中で行き来（片方から片方）しても、最初に開いた画面を覚えたままにする
  if (state.currentView === 'ARCHIVE_ANSWERS' || state.currentView === 'ARCHIVE_STATS') return;
  _subPageReturn = state.currentView === 'EVENT_SETTINGS'
    ? { view: 'EVENT_SETTINGS' }
    : { view: 'MAIN_BOARD', tab: state.mainBoardTab || 'MAIN' };
}

window._app = {
  // --- state 委譲 ---
  setView: (view, id) => state.setView(view, id),
  // 通知セットアップ（ホーム画面追加 → 通知許可）。HOME のバナー・お知らせのボタンから呼ぶ
  // 通知の許可を次に開いたときに聞く（state.js。false＝ほかのモーダルが出ていて出せなかった）
  checkPushPromptOnLaunch: () => checkPushPromptOnLaunch(),
  setTab: async (tab) => {
    // ★アーカイブから別のタブへ移るときは、保存待ちを保存し終えてから移る
    if (state.archiveInlineActive && tab !== 'ARCHIVE') {
      if (_leavingArchiveTab) return;
      _leavingArchiveTab = true;
      try { await finishArchiveEditing(); } finally { _leavingArchiveTab = false; }
    }
    // ★プレビューは一時的。タブを移ったら、次にアーカイブを開いたときは編集から
    if (tab !== 'ARCHIVE') state.archivePreview = false;
    state.mainBoardTab = tab;
    logEvent('board_tab_switched', { tab });
    if (tab === 'ARCHIVE')       logEvent('archive_viewed');
    if (tab === 'NOTIFICATIONS') state.loadNotifications().then(() => { state.render(); window.scrollTo(0, 0); });
    state.render();
    window.scrollTo(0, 0);
  },

  // ヘッダーの戻るボタン。★タブ（メインボード／アーカイブ／通知）は同じ階層の兄弟なので、
  //   どれだけ行き来しても履歴を積まない。戻るはいつも、メインボードへ入ってきた画面（ホーム／プロジェクト詳細）へ
  //   （2026-10-25。以前は見てきたタブを1つずつさかのぼる履歴型で、出てきたタブに引き戻されていた）
  //   ★アーカイブの編集中は setView が保存し終えてから移る
  boardBack: () => {
    const entry = state.boardEntry;
    logEvent('header_back', { to: entry?.view || 'HOME' });
    if (entry?.view === 'PROJECT_DETAIL' && entry.folderId) state.setView('PROJECT_DETAIL', entry.folderId);
    else state.setView('HOME');
  },

  // 広い画面のメインボードのヘッダー左端のホーム（2026-10-25）。★「前の画面」ではなく常にホームへ。
  //   アーカイブの編集中は setView が保存し終えてから移る
  goHome: () => state.setView('HOME'),

  // --- 招待コード入力・メンバー管理 ---
  openJoinByCodeModal: () => openJoinByCodeModal(),

  // --- メインボードのカレンダーボトムシート（開催まで残り○日 タップで開く）---
  openEventCalendarSheet: () => openEventCalendarSheet(),

  // --- タスクモーダル：担当者選択 ---
  openAssigneeSheet:  () => openAssigneeSheet(),
  // 確認モーダルの「期間を設定する」から呼ぶ（呼び先を1つに固定しておく）
  openMissionCalendar: () => openCalendarModal('mission'),
  // --- イベント設定ページへの遷移（歯車アイコン）---
  toggleProjectMenu: (e) => {
    e.stopPropagation();
    // 旧ドロップオーバーは廃止。設定ページに直接遷移
    state.setView('EVENT_SETTINGS', state.selectedEventId);
  },

  // --- イベント作成: ステップ間遷移（クリック時に検証）---
  // STEP 1 → 2 → 3 → 4 → 5 → 6 → 7(招待)。STEP 4〜6 はスキップ可。
  // 戻るボタンは state.draftEvent をリセットしないので、回答は保持されたまま戻れる。
  tryProceedFromInfo: () => {
    const d = state.draftEvent || {};
    if (!d.name?.trim()) {
      window._app?.showToast('イベント名を入力してください', 'error');
      return;
    }
    // project_info_completed は旧フローからの継続イベント（既存の集計との互換のため残す）
    logEvent('project_info_completed', { hasDates: (d.dates?.length > 0) });
    logEvent('event_create_step_completed', { step: 'name' });
    state.setView('CREATE_EVENT_TYPE');
  },

  // STEP 2・3 は選んだ瞬間に次へ進む（戻れることが前提）。
  // 選択を見せてから遷移したいので、描画を1フレーム挟んでから移動する。
  selectEventType: (id) => {
    state.draftEvent.eventType = id;
    logEvent('event_create_step_completed', { step: 'type', value: id });
    state.render();
    setTimeout(() => state.setView('CREATE_EVENT_SCALE'), 180);
  },
  selectExpectedScale: (id) => {
    state.draftEvent.expectedScale = id;
    logEvent('event_create_step_completed', { step: 'scale', value: id });
    state.render();
    setTimeout(() => state.setView('CREATE_EVENT_DATES'), 180);
  },

  tryProceedFromDates: () => {
    // 開催日は任意。何も選択していなくても進める。
    // ★スキップのボタンは廃止（2026-12-05）。何も入れずに「次へ」はスキップとして記録する（ファネルの stepsSkipped を保つ）
    const n = state.draftEvent.dates?.length || 0;
    if (n === 0) logEvent('event_create_step_skipped', { step: 'dates', via: 'next' });
    else logEvent('event_create_step_completed', { step: 'dates', count: n });
    state.setView('CREATE_EVENT_MOTIVATION');
  },

  // STEP 5: 意気込み。カード0件・一言なしでも進める。
  toggleMotivationTag: (id) => {
    const d = state.draftEvent;
    const cur = Array.isArray(d.motivationTags) ? d.motivationTags : [];
    d.motivationTags = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    state.render();
  },
  updateDraftMotivationText: (v) => {
    state.draftEvent.motivationText = v;
  },
  proceedFromMotivation: () => {
    state.draftEvent.motivationText = (state.draftEvent.motivationText || '').trim();
    const tagCount = state.draftEvent.motivationTags?.length || 0;
    const hasText  = !!state.draftEvent.motivationText;
    // ★何も選ばず書かずに「次へ」はスキップとして記録する（スキップのボタンは 2026-12-05 に廃止）
    if (!tagCount && !hasText) logEvent('event_create_step_skipped', { step: 'motivation', via: 'next' });
    else logEvent('event_create_step_completed', { step: 'motivation', tagCount, hasText });
    state.setView('CREATE_EVENT_INTEGRATION');
  },
  // STEP 6：まず「はい／いいえ」。「いいえ」は選んだ瞬間に次へ（STEP 2・3 と同じく描画を1フレーム挟む）。
  //   ★「いいえ」は従来のスキップと同じログ（event_create_step_skipped・step:'integration'）に answer:'no' を足す
  answerIntegration: (yes) => {
    const d = state.draftEvent;
    if (yes) {
      d.webhookWanted = true;
      state.render();
      return;
    }
    d.webhookWanted = false;
    d.webhookUrl = ''; d.webhookKind = null;
    logEvent('event_create_step_skipped', { step: 'integration', answer: 'no' });
    state.render();
    setTimeout(() => state.setView('CREATE_EVENT_HANDOVER'), 180);
  },
  // STEP 6：Discord / Slack と連携する。★URL が形に合わなければ進めない（ボタンも disabled）
  proceedFromIntegration: () => {
    const d = state.draftEvent;
    d.webhookUrl = String(d.webhookUrl || '').trim();
    const kind = detectWebhookKind(d.webhookUrl);
    if (!kind) return;
    d.webhookKind = kind;
    logEvent('event_create_step_completed', { step: 'integration', kind });
    state.setView('CREATE_EVENT_HANDOVER');
  },

  // STEP 7：前のイベントの引き継ぎ？（2026-11-11。指示書C）。まず「はい／いいえ」。
  //   「いいえ」は選んだ瞬間に次へ。★保存するのは parentEventId だけ（タスクは取り込まない。指示書D）
  answerHandover: (yes) => {
    const d = state.draftEvent;
    if (yes) {
      d.handoverWanted = true;
      state.render();
      document.getElementById('cp-ho-url')?.focus();
      return;
    }
    d.handoverWanted = false;
    d.handoverLink = ''; d.handoverInfo = null; d.parentEventId = '';
    logEvent('event_create_step_skipped', { step: 'handover', answer: 'no' });
    state.render();
    setTimeout(() => state.setView('CREATE_EVENT_INVITE'), 180);
  },
  // ★確かめたイベント（handoverInfo）があるときだけ進める（ボタンも disabled）
  proceedFromHandover: () => {
    const d = state.draftEvent;
    if (!d.parentEventId || !d.handoverInfo) return;
    logEvent('event_create_step_completed', { step: 'handover' });
    state.setView('CREATE_EVENT_INVITE');
  },

  // --- カレンダー ---
  openCalendarModal: (target) => openCalendarModal(target),
  moveCalendarMonth: (offset, target) => moveCalendarMonth(offset, target),
  setMissionDateView: (view) => setMissionDateView(view),
  // メンバー情報の「ユーザー別／質問別」（views/archiveAnswers.js。共通のセグメンテッドコントロール）
  setAnswersMode: (mode) => {
    state.answersMode = mode === 'question' ? 'question' : 'user';
    state.render();
  },

  // --- タスクモーダル ---
  openMissionModal: (id = null) => openMissionModal(id),
  closeMissionModal: () => closeMissionModal(),
  deleteMission: (e) => deleteMission(e),

  revertMissionToIncomplete: async (missionId) => {
    // ★初期タスク（目的・企画）は未完了に戻させない・削除させない（書いた内容が消えるため。2026-11-05）
    if (isInitialTask(state.events.find(p => p.id === state.selectedEventId)?.missions?.find(m => m.id === missionId))) {
      window._app.showToast('このタスクは変更できません', 'error');
      return;
    }
    const ok = await showConfirmDialog({
      message: 'このタスクを未完了に戻しますか？\n提出内容（画像・PDF を含む）と振り返りも削除され、元に戻せません。',
      confirmLabel: '未完了に戻す',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    const event = state.events.find(p => p.id === state.selectedEventId);
    if (!event) return;
    const m = event.missions.find(x => x.id === missionId);
    if (!m) return;
    m.status = 'yet';
    m.individualClearedBy = [];
    delete event.clearedData[missionId];
    Object.keys(event.clearedData).forEach(k => {
      if (k.startsWith(missionId + '_u_')) delete event.clearedData[k];
    });
    state.save();
    state.render();
    window._app.showToast('未完了に戻しました');
  },

  deleteMissionFromArchive: async (missionId) => {
    // ★初期タスク（目的・企画）は未完了に戻させない・削除させない（書いた内容が消えるため。2026-11-05）
    if (isInitialTask(state.events.find(p => p.id === state.selectedEventId)?.missions?.find(m => m.id === missionId))) {
      window._app.showToast('このタスクは変更できません', 'error');
      return;
    }
    const ok = await showConfirmDialog({
      message: 'このタスクを完全に削除しますか？\n提出内容（画像・PDF を含む）と振り返りも削除され、元に戻せません。',
      confirmLabel: '削除する',
      cancelLabel: 'キャンセル',
      destructive: true,
    });
    if (!ok) return;
    const event = state.events.find(p => p.id === state.selectedEventId);
    if (!event) return;
    event.missions = event.missions.filter(m => m.id !== missionId);
    delete event.clearedData[missionId];
    Object.keys(event.clearedData).forEach(k => {
      if (k.startsWith(missionId + '_u_')) delete event.clearedData[k];
    });
    state.save();
    state.render();
    window._app.showToast('タスクを削除しました');
  },

  openArchiveMissionMenu: (e, missionId) => {
    e.stopPropagation();
    const existing = document.getElementById('archive-mission-menu');
    if (existing) {
      const same = existing.dataset.mid === missionId;
      existing.remove();
      if (same) return;
    }
    const triggerEl = e.currentTarget ?? e.target;
    const rect = triggerEl.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.id = 'archive-mission-menu';
    menu.dataset.mid = missionId;
    menu.className = 'c-context-menu c-context-menu--archive u-animate-fade';
    menu.style.top   = `${rect.bottom + 4}px`;
    menu.style.right = `${window.innerWidth - rect.right}px`;
    // ★「編集する」は外した（2026-11-07。管理者は最初から書けるので要らない）
    // ★初期タスク（目的・企画）は「未完了に戻す」「削除する」を出さない（2026-11-05）。書いた内容はその場で直せる
    const ev = state.events.find(p => p.id === state.selectedEventId);
    const initial = isInitialTask(ev?.missions?.find(m => m.id === missionId));
    // ★公開の切り替え（タスクの左のチェックと同じ状態。2026-11-07）。提出物の無いタスクは出さない
    const share = ev ? taskShareState(ev, missionId) : { eligible: [] };
    menu.innerHTML = `
      <button id="amm-copy-link" class="c-context-menu__item">リンクをコピー</button>
      ${share.eligible.length ? `<button id="amm-share" class="c-context-menu__item">${share.shared ? '公開しない' : '公開する'}</button>` : ''}
      ${initial ? '' : `<button id="amm-revert" class="c-context-menu__item">未完了に戻す</button>
      <button id="amm-delete" class="c-context-menu__item c-context-menu__item--danger">削除する</button>`}`;
    document.body.appendChild(menu);
    document.getElementById('amm-copy-link').onclick = (ev) => {
      ev.stopPropagation(); menu.remove();
      window._app.copyMissionLink(missionId);
    };
    document.getElementById('amm-share')?.addEventListener('click', (e2) => {
      e2.stopPropagation(); menu.remove();
      setTaskShared(missionId, !share.shared);
    });
    if (!initial) document.getElementById('amm-revert').onclick = (ev) => {
      ev.stopPropagation(); menu.remove();
      window._app.revertMissionToIncomplete(missionId);
    };
    if (!initial) document.getElementById('amm-delete').onclick = (ev) => {
      ev.stopPropagation(); menu.remove();
      window._app.deleteMissionFromArchive(missionId);
    };
    const close = () => { menu.remove(); document.removeEventListener('click', close); };
    setTimeout(() => document.addEventListener('click', close), 10);
  },

  forceCloseMission: async (missionId) => {
    const ok = await showConfirmDialog({
      message: 'このタスクを公開終了しますか？\n全員が完了していなくてもアーカイブされます。',
      confirmLabel: '公開終了する',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    const event = state.events.find(p => p.id === state.selectedEventId);
    if (!event) return;
    const m = event.missions.find(x => x.id === missionId);
    if (!m) return;
    m.status = 'cleared';
    if (!event.clearedData[missionId]) {
      event.clearedData[missionId] = { content: '', format: 'text', title: m.title, timestamp: Date.now(), submittedBy: null };
    }
    state.save();
    state.render();
    window._app.showToast('公開終了しました');
  },
  renderMissionModalContent: () => renderMissionModalContent(),
  setMissionTab: (tab) => { state.missionModalTab = tab; renderMissionModalContent(); },
  toggleMissionLabel: (l) => {
    const arr = state.draftMission.labels || [];
    const idx = arr.indexOf(l);
    if (idx >= 0) {
      // 最後の1つは外せない（必ず1つはラベルを持つ）
      if (arr.length > 1) arr.splice(idx, 1);
    } else {
      arr.push(l);
    }
    state.draftMission.labels = arr;
    renderMissionModalContent();
  },

  // --- カスタムタグ追加ボトムシート ---
  openTagCreator:  () => openTagCreator(),
  closeTagCreator: () => closeTagCreator(),
  setMissionPriority: (v) => { state.draftMission.priority = v; renderMissionModalContent(); },

  // --- チェック項目 ---
  addChecklistItem: () => {
    if (!Array.isArray(state.draftMission.checklist)) state.draftMission.checklist = [];
    state.draftMission.checklist.push('');
    renderMissionModalContent();
    // 追加した行の input にフォーカス
    setTimeout(() => {
      const inputs = document.querySelectorAll('[data-cl-input]');
      inputs[inputs.length - 1]?.focus();
    }, 30);
  },
  updateChecklistItem: (i, value) => {
    if (!Array.isArray(state.draftMission.checklist)) return;
    state.draftMission.checklist[i] = value;
    // 再描画しない（input フォーカスを保持するため）
  },
  removeChecklistItem: (i) => {
    if (!Array.isArray(state.draftMission.checklist)) return;
    state.draftMission.checklist.splice(i, 1);
    renderMissionModalContent();
  },

  // --- 担当の申告制 ---
  toggleMissionSelfClaim: () => {
    state.draftMission.selfClaim = !state.draftMission.selfClaim;
    if (state.draftMission.selfClaim) {
      state.draftMission.assignee = null;
      // 常に「選定あり」モードに固定
      state.draftMission.claimMode = 'selection';
    }
    renderMissionModalContent();
  },
  setMissionClaimDeadline: (value) => {
    // datetime-local の文字列 → タイムスタンプ
    if (!value) {
      state.draftMission.claimDeadline = null;
    } else {
      const t = new Date(value).getTime();
      state.draftMission.claimDeadline = isNaN(t) ? null : t;
    }
    renderMissionModalContent();
  },
  toggleMissionAnnounce: () => {
    state.draftMission.announce = !state.draftMission.announce;
    renderMissionModalContent();
  },
  toggleMissionNoInput: () => {
    state.draftMission.noInput = !state.draftMission.noInput;
    renderMissionModalContent();
  },
  toggleMissionIndividualClear: () => {
    state.draftMission.individualClear = !state.draftMission.individualClear;
    renderMissionModalContent();
  },
  // --- タスク自己申告（メインボードの「やる」ボタンから）---
  claimMissionAsSelf: async (missionId) => {
    const eventId = state.selectedEventId;
    if (!eventId) return;
    const r = await api.claimMission(eventId, missionId);
    if (r.ok) {
      // ローカル更新
      const p = state.events.find(x => x.id === eventId);
      const m = p?.missions.find(x => x.id === missionId);
      if (m) m.assignee = { type: 'user', userId: state.currentUser.id };
      state.render();
    } else {
      window._app?.showToast(r.error || '申告に失敗しました', 'error');
    }
  },
  unclaimMissionAsSelf: async (missionId) => {
    const eventId = state.selectedEventId;
    if (!eventId) return;
    const ok = await showConfirmDialog({
      message: '応募を取り消しますか？',
      confirmLabel: '取り消す',
      cancelLabel: 'キャンセル',
    });
    if (!ok) return;
    const r = await api.unclaimMission(eventId, missionId);
    if (r.ok) {
      await state.silentReloadEvents();
      state.render();
    } else {
      window._app.showToast(r.error || '取り消しに失敗しました');
    }
  },

  // --- 申告制（選定あり）：選定モーダルを開く ---
  openSelectClaimModal: (missionId) => {
    openSelectClaimModal(missionId);
  },
  submitSelectClaims: async (missionId) => {
    const eventId = state.selectedEventId;
    if (!eventId) return;
    const selected = Array.from(document.querySelectorAll('[data-select-claim]:checked')).map(el => el.value);
    if (selected.length === 0) {
      window._app?.showToast('1名以上選んでください', 'error');
      return;
    }
    const r = await api.selectMissionClaims(eventId, missionId, selected);
    if (r.ok) {
      document.getElementById('select-claim-overlay')?.remove();
      await state.silentReloadEvents();
      state.render();
    } else {
      window._app?.showToast(r.error || '選定に失敗しました', 'error');
    }
  },

  // --- 通知 ---
  openNotification: async (notifId, missionId) => {
    // 既読化
    api.markNotificationRead(notifId);
    const n = state.notifications.find(x => x.id === notifId);
    if (n) n.read = true;

    // ★公開ページへのコメントは、そのイベントの公開ページ（/explore/<id>）を開く（2026-11-12。指示書05 §4）。
    //   公開ページはアプリの外の画面なので、ページを読み込み直して開く
    if (n?.type === 'public_comment' && n.eventId) {
      location.assign(`/explore/${encodeURIComponent(n.eventId)}`);
      return;
    }

    // ★アーカイブを公開した報せは、そのイベントのアーカイブを開く（2026-11-26）
    if (n?.type === 'archive_published') {
      state.mainBoardTab = 'ARCHIVE';
      state.render();
      return;
    }

    // ★完了の報せはアーカイブへ（2026-09-23）。完了したタスクは「これから
    //   やること」ではなく**記録**なので、詳細ページより記録の並びで見せる。
    //   該当の記録まで自動で送る（mainBoard.js の _focusArchiveMission）。
    if (missionId && _NOTIF_TO_ARCHIVE.has(n?.type)) {
      state.mainBoardTab = 'ARCHIVE';
      state.archiveFocusMissionId = missionId;
      state.render();
      return;
    }

    // ★タスクに紐づく通知は、そのタスクの詳細ページへ直行する（2026-09-23）。
    //   以前はチャットだけが詳細へ飛び、ほかは MAIN タブに戻すだけだったので、
    //   「作成されました」を押しても一覧のどれの話か自分で探す必要があった。
    //   戻るボタンは通知タブへ帰る（openMissionDetail が今のタブを覚える）。
    // ★_NOTIF_STAY_ON_BOARD は**詳細ページでは何もできない**通知（選定のボタンは
    //   通知タブのカードとインフォメーションモーダルにしかない）。送ると行き止まりになるので、
    //   従来どおりボードへ戻す。
    if (missionId && !_NOTIF_STAY_ON_BOARD.has(n?.type)) {
      const p = state.events.find(x => x.id === state.selectedEventId);
      // 削除済みのタスクは開けない（レンダラーが弾く前にここで落とす）
      if (p?.missions?.some(m => m.id === missionId)) {
        state.openMissionDetail(missionId);
        return;
      }
    }
    // タスクがあるならメインタブへ
    if (missionId) state.mainBoardTab = 'MAIN';
    state.render();
  },
  // 通知タブの絞り込み（未読／すべて）。★state に持たせて描き直す
  //   （チップの見た目だけ差し替えると、一覧との食い違いが出る）
  setNotifFilter: (v) => { state.notifFilter = v; state.render(); },
  // 同じタスクのまとめの開閉。★描き直さない（mainBoard.js 側でクラスだけ付け外し）
  toggleNotifGroup: (key) => toggleNotifGroup(key),
  markAllNotificationsRead: async () => {
    // 表示中のイベントの通知だけ既読にする（一覧の表示と整合）
    const evId = state.selectedEventId;
    await api.markAllNotificationsRead(evId);
    state.notifications.forEach(n => { if (n.eventId === evId) n.read = true; });
    state.render();
  },
  deleteNotification: async (notifId) => {
    await api.deleteNotification(notifId);
    state.notifications = (state.notifications || []).filter(n => n.id !== notifId);
    state.render();
  },
  // タスク作成・編集の柱（複数選択。何も選ばなければ未分類）
  toggleMissionPillar: (id) => {
    if (!state.draftMission) return;
    const cur = new Set(state.draftMission.pillarIds || []);
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    state.draftMission.pillarIds = [...cur];
    state.draftMission._pillarTouched = true;
    renderMissionModalContent();
  },
  // 1画面目 →「次へ」→ 2画面目（柱）。★タスク名が空なら進ませない（作成と同じ確認）
  missionNext: () => {
    if (!state.draftMission?.title) {
      const titleInput = document.getElementById('mission-title-input');
      if (titleInput) titleInput.style.borderColor = '#e8383d';
      document.getElementById('error-title')?.classList.remove('u-hidden');
      shake(titleInput);   // ★入力の不足は横に震えて知らせる（2026-11-30。motion.js）
      return;
    }
    state.missionModalStep = 'pillars';
    renderMissionModalContent();
    document.getElementById('mission-modal-content')?.scrollTo?.(0, 0);
  },
  missionBack: () => { state.missionModalStep = 'form'; renderMissionModalContent(); },
  createOrUpdateMission: (opts = {}) => {
    const titleInput = document.getElementById('mission-title-input');
    const errorText  = document.getElementById('error-title');

    if (!state.draftMission.title) {
      if (titleInput) titleInput.style.borderColor = '#e8383d';
      if (errorText)  errorText.classList.remove('u-hidden');
      shake(titleInput);   // ★入力の不足は横に震えて知らせる（2026-11-30。motion.js）
      return;
    }

    // ★担当者・実施期間・優先度・ラベルが空なら、作る前に一度だけ知らせる。
    //   ★新規作成のときだけ（編集で毎回言われるのは邪魔なだけ）。
    //   ★止めるのではなく気づかせるだけ。モーダルの「このまま作成する」は
    //     skipCheck: true で同じ処理へ戻ってくる。
    if (!state.editingMissionId && !opts.skipCheck &&
        checkMissionBeforeCreate(() => window._app.createOrUpdateMission({ skipCheck: true }))) {
      return;
    }

    const event = state.events.find(p => p.id === state.selectedEventId);
    if (state.editingMissionId) {
      const idx = event.missions.findIndex(m => m.id === state.editingMissionId);
      if (idx > -1) {
        event.missions[idx] = {
          ...event.missions[idx],
          title: state.draftMission.title,
          tag: state.draftMission.labels[0],
          tags: [...(state.draftMission.labels || [])],
          dates: [...state.draftMission.dates],
          priority: state.draftMission.priority,
          // 申告制 ON の場合、作成画面で指定した担当は無視（メンバーの申告で再設定）
          assignee:  state.draftMission.selfClaim ? null : (state.draftMission.assignee || null),
          assignees: state.draftMission.selfClaim ? [] : (state.draftMission.assignees || []),
          checklist: _cleanChecklist(state.draftMission.checklist),
          description: String(state.draftMission.description || ''),
          selfClaim: !!state.draftMission.selfClaim,
          claimMode: 'selection',
          claimDeadline: (state.draftMission.selfClaim && state.draftMission.claimDeadline) ? state.draftMission.claimDeadline : null,
          announce: !!state.draftMission.announce,
          announceText: state.draftMission.announce ? (state.draftMission.announceText || '') : '',
          noInput: !!state.draftMission.noInput,
          individualClear: !!state.draftMission.individualClear,
          // 柱。★選び直したときだけ書く（消された柱を指したままのタスクを、開いて保存しただけで書き換えない）
          ...(state.draftMission._pillarTouched ? { pillarIds: [...(state.draftMission.pillarIds || [])] } : {}),
        };
      }
    } else {
      // 提案から開いた場合は採用元の id / 完了フォーマットを引き継ぐ（説明は draft.description 経由で反映済み）
      const fromPid = state.draftMission._fromProposalId || null;
      const newMission = {
        id: Date.now().toString(),
        title: state.draftMission.title,
        tag: state.draftMission.labels[0],
        tags: [...(state.draftMission.labels || [])],
        daysLeft: 7,
        dates: [...state.draftMission.dates],
        status: 'yet',
        isDeletable: true,
        createdAt: Date.now(),
        createdBy: state.currentUser?.id ?? null,
        priority: state.draftMission.priority,
        assignee:  state.draftMission.selfClaim ? null : (state.draftMission.assignee || null),
        assignees: state.draftMission.selfClaim ? [] : (state.draftMission.assignees || []),
        checklist: _cleanChecklist(state.draftMission.checklist),
        description: String(state.draftMission.description || ''),
        selfClaim: !!state.draftMission.selfClaim,
        claimMode: 'selection',
        claimDeadline: (state.draftMission.selfClaim && state.draftMission.claimDeadline) ? state.draftMission.claimDeadline : null,
        claimApplicants: [],
        claimClosed: false,
        announce: !!state.draftMission.announce,
        announceText: state.draftMission.announce ? (state.draftMission.announceText || '') : '',
        noInput: !!state.draftMission.noInput,
        individualClear: !!state.draftMission.individualClear,
        // 柱（選んだときだけ持たせる。柱の無いイベントのタスクに空のセルを増やさない）
        ...((state.draftMission.pillarIds || []).length ? { pillarIds: [...state.draftMission.pillarIds] } : {}),
        individualClearedBy: [],
      };
      if (fromPid) {
        newMission.originProposalId = fromPid;
        newMission.clearFormat = state.draftMission._fromProposalFmt || 'text';
      }
      event.missions.push(newMission);
      // 採用元の提案を消す（作成が確定したときのみ。キャンセル時は残る）
      if (fromPid) {
        event.proposals = (event.proposals || []).filter(x => x.id !== fromPid);
        if (event.proposals.length === 0) event.lastProposalClearedTime = Date.now();
        logEvent('proposal_accepted', { proposalId: fromPid, tag: state.draftMission.labels?.[0] });
      }
    }
    if (state.editingMissionId) {
      logEvent('mission_edited', { tag: state.draftMission.labels?.[0] });
    } else {
      logEvent('mission_created', {
        tag:         state.draftMission.labels?.[0],
        priority:    state.draftMission.priority,
        hasDeadline: (state.draftMission.dates?.length > 0),
      });
    }
    const isNew = !state.editingMissionId;
    state.save();
    closeMissionModal();
    state.render();
    _showToast(isNew ? 'タスク作成' : 'タスク更新');
  },

  // --- 提案 ---
  addProposalToMission: (pid) => addProposalToMission(pid),
  showProposalHelp: (e, pid) => showProposalHelp(e, pid),

  // --- タスクリスト操作 ---
  toggleMissionMenu: (e, mid) => toggleMissionMenu(e, mid),
  toggleSortMenu: (e) => toggleSortMenu(e),
  // アナウンスが2件以上のときの「他N件を見る」。開閉状態は mainBoard.js の
  // モジュール変数が持つので、SSE の再描画では畳まれない
  toggleAnnounceList: () => toggleAnnounceList(),
  changeMissionSort: (mode) => changeMissionSort(mode),

  // --- タスク詳細ページ ---
  openMissionDetail:  (mid) => state.openMissionDetail(mid),
  closeMissionDetail: ()    => state.closeMissionDetail(),
  // 完了直後の振り返りページ（views/missionReflect.js）
  // ★振り返りのページの「戻る」。完了を確定していなければ完了前の入力画面へ戻す（views/missionReflect.js）
  closeMissionReflect: ()   => backMissionReflect(),
  openPillarEdit:      (from) => state.openPillarEdit({ from }),
  saveMissionReflect: ()    => saveMissionReflect(),
  skipMissionReflect: ()    => skipMissionReflect(),
  copyMissionLink:    (mid) => copyMissionLink(mid),
  sendChatMessage:    ()    => sendChatMessage(),
  deleteChatMessage:  (msgId) => deleteChatMessage(msgId),
  toggleChatReaction: (msgId, emoji) => toggleChatReaction(msgId, emoji),
  openChatEmojiPicker: (msgId) => openChatEmojiPicker(msgId),
  cancelChatReply: () => cancelChatReply(),

  // --- タスク完了 ---
  submitMissionClear: (mid) => submitMissionClear(mid),
  handleImageSelect:  (input) => handleImageSelect(input),

  // --- アーカイブ編集 ---
  editArchiveItem: (type) => editArchiveItem(type),

  // --- 承認待ちメンバー：ロール割り当て承認シート（管理者）---
  openPendingMembersSheet: () => {
    const p = state.events.find(x => x.id === state.selectedEventId);
    if (!p) return;
    const pending = p.pendingMembers || [];
    // オーナー除外・デフォルトは admin + member を含む
    const roles = (p.roles || [
      { id: 'admin',  name: '管理者',   canManage: true  },
      { id: 'member', name: 'メンバー', canManage: false },
    ]).filter(r => r.id !== 'owner');

    // ── シートが既に開いている場合はリアルタイム追加のみ ──
    const existingOverlay = document.getElementById('pending-members-sheet');
    if (existingOverlay) {
      const shownUIDs = new Set(
        [...existingOverlay.querySelectorAll('[data-pending-uid]')].map(el => el.dataset.pendingUid)
      );
      const list     = existingOverlay.querySelector('#pending-members-list');
      const countEl  = existingOverlay.querySelector('#pending-members-count');
      const newItems = pending.filter(m => !shownUIDs.has(m.userId));
      if (newItems.length === 0) return;
      // 空メッセージを消す
      list?.querySelector('p')?.remove();
      newItems.forEach(m => {
        const card = document.createElement('div');
        card.dataset.pendingUid = m.userId;
        card.className = 'c-list-sheet__card u-animate-fade';
        card.innerHTML = `
          <div class="p-member-manage__card-head">
            <div class="p-member-manage__card-user">
              ${_pendingAvatarHtml(m)}
              <p class="p-member-manage__username">@${_escH(m.username)}</p>
            </div>
            <div class="p-member-manage__card-actions">
              <button data-reject-pending="${_escH(m.userId)}"
                class="c-button c-button--muted">拒否</button>
              <button data-approve-pending="${_escH(m.userId)}" data-username="${_escH(m.username)}"
                class="c-button c-button--primary">承認</button>
            </div>
          </div>
          ${_pendingAnswersHtml(m)}`;
        list?.prepend(card);
        // 拒否ハンドラ（既存の _removeCard を呼ぶため、ここでは直接処理）
        card.querySelector('[data-reject-pending]').addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const r = await api.rejectPendingMember(state.selectedEventId, m.userId);
          if (r.ok) {
            card.remove();
            const proj = state.events.find(x => x.id === state.selectedEventId);
            if (proj) proj.pendingMembers = (proj.pendingMembers || []).filter(x => x.userId !== m.userId);
            const remaining = existingOverlay.querySelectorAll('[data-pending-uid]').length;
            if (remaining === 0) { existingOverlay.remove(); state.render(); }
            else if (countEl) countEl.textContent = `参加申請（${remaining}件）`;
          } else { window._app?.showToast(r.error || '失敗しました', 'error'); }
        });
        // 承認ハンドラは後段の共通関数で後付け（既存ロジックと同じなので再呼出し）
        card.querySelector('[data-approve-pending]').addEventListener('click', (ev) => {
          ev.stopPropagation();
          _openApproveModal(m.userId, m.username, roles, (uid) => {
            card.remove();
            const proj = state.events.find(x => x.id === state.selectedEventId);
            if (proj) proj.pendingMembers = (proj.pendingMembers || []).filter(x => x.userId !== uid);
            const remaining = existingOverlay.querySelectorAll('[data-pending-uid]').length;
            if (remaining === 0) { existingOverlay.remove(); state.render(); }
            else if (countEl) countEl.textContent = `参加申請（${remaining}件）`;
          });
        });
      });
      const total = existingOverlay.querySelectorAll('[data-pending-uid]').length;
      if (countEl) countEl.textContent = `参加申請（${total}件）`;
      return;
    }

    // ── 新規シート作成 ──
    const overlay = document.createElement('div');
    overlay.id = 'pending-members-sheet';
    overlay.className = 'c-overlay c-overlay--pending c-overlay--blur';
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

    const rows = pending.map(m => `
      <div data-pending-uid="${_escH(m.userId)}" class="c-list-sheet__card">
          <div class="p-member-manage__card-head">
            <div class="p-member-manage__card-user">
              ${_pendingAvatarHtml(m)}
              <p class="p-member-manage__username">@${_escH(m.username)}</p>
            </div>
            <div class="p-member-manage__card-actions">
              <button data-reject-pending="${_escH(m.userId)}"
                class="c-button c-button--muted">拒否</button>
              <button data-approve-pending="${_escH(m.userId)}" data-username="${_escH(m.username)}"
                class="c-button c-button--primary">承認</button>
            </div>
          </div>
        ${_pendingAnswersHtml(m)}
      </div>`).join('');

    overlay.innerHTML = `
      <div data-sheet class="c-list-sheet c-list-sheet--capped u-animate-fade">
        <div id="pending-sheet-header" data-sheet-handle class="c-list-sheet__head">
          <div class="c-list-sheet__grip"></div>
          <h3 id="pending-members-count" class="c-list-sheet__title">参加申請（${pending.length}件）</h3>
        </div>
        <div id="pending-members-list" class="c-list-sheet__body">
          ${rows || '<p class="c-list-sheet__empty text-rs">申請はありません</p>'}
        </div>
      </div>`;
    document.body.appendChild(overlay);

    // 下スワイプで閉じる → sheet.js（data-sheet / data-sheet-handle）が処理

    // カードを1枚削除してカウントを更新。残りゼロならシートを閉じる
    function _removeCard(uid) {
      const card = overlay.querySelector(`[data-pending-uid="${uid}"]`);
      if (card) card.remove();
      const proj = state.events.find(x => x.id === state.selectedEventId);
      if (proj) proj.pendingMembers = (proj.pendingMembers || []).filter(x => x.userId !== uid);
      const remaining = overlay.querySelectorAll('[data-pending-uid]').length;
      const countEl   = overlay.querySelector('#pending-members-count');
      if (remaining === 0) {
        overlay.remove();
        state.render();
      } else {
        if (countEl) countEl.textContent = `参加申請（${remaining}件）`;
      }
    }

    // 拒否
    overlay.querySelectorAll('[data-reject-pending]').forEach(btn => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const uid = btn.dataset.rejectPending;
        const r = await api.rejectPendingMember(state.selectedEventId, uid);
        if (r.ok) { _removeCard(uid); }
        else { window._app?.showToast(r.error || '失敗しました', 'error'); }
      });
    });

    // 承認 → ロール設定モーダル（共通ヘルパーに委譲）
    overlay.querySelectorAll('[data-approve-pending]').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        _openApproveModal(
          btn.dataset.approvePending,
          btn.dataset.username || '?',
          roles,
          (uid) => _removeCard(uid)
        );
      });
    });
  },

  // --- インフォメーションモーダル（管理者向け・イベント入室時に1回表示）---
  checkAndShowInfoModal: () => {
    const p = state.events.find(x => x.id === state.selectedEventId);
    if (!p || !state.canManageCurrentEvent()) return;
    // 既にこのイベントで表示済みなら何もしない
    if (state._infoModalShownForEvent === p.id) return;
    // モーダルが既に開いていたら何もしない
    if (document.getElementById('info-modal-overlay')) return;
    // ★タスクを作成・編集している最中には割り込まない。
    //   入力途中に全画面モーダルの上から別のモーダルが出ると、書きかけが
    //   見えなくなるうえ「表示済み」の印が付いて二度と出なくなる。
    //   フラグを立てずに帰るので、モーダルを閉じた次の render() で再判定される。
    if (document.getElementById('mission-overlay')) return;

    // 優先度順に確認
    const pendingMembers = p.pendingMembers || [];
    const claimMissions  = (p.missions || []).filter(m =>
      m.selfClaim && m.status !== 'cleared' &&
      Array.isArray(m.claimApplicants) && m.claimApplicants.length > 0 &&
      !(Array.isArray(m.assignees) && m.assignees.length > 0)
    );
    // ★承認待ち・担当申請は開催日を過ぎても出し続けること。
    //   処理しないと相手が待たされたままになる。

    let config = null;
    if (pendingMembers.length > 0) {
      config = {
        iconUrl: '/images/icon/icon-join.svg',
        color: '#f9b900', bgColor: '#FFF8E1',
        title: '参加申請が届いています',
        desc:  `${pendingMembers.length}件の参加申請があります。承認または拒否してください。`,
        action: '承認リストを開く',
        onAction: () => window._app.openPendingMembersSheet(),
      };
    } else if (claimMissions.length > 0) {
      config = {
        iconImg: '/images/icon/icon-assignment-request.svg',
        color: '#009fe5', bgColor: 'var(--color-primary-pale)',
        title: '担当申請があります',
        desc:  `${claimMissions.length}件のタスクに担当申請が届いています。`,
        action: '通知タブで確認する',
        onAction: () => window._app.setTab('NOTIFICATIONS'),
      };
    }

    if (!config) return;

    // 表示済みとしてマーク
    state._infoModalShownForEvent = p.id;

    const overlay = document.createElement('div');
    overlay.id = 'info-modal-overlay';
    overlay.className = 'c-overlay c-overlay--auto c-overlay--center c-overlay--blur';
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML = `
      <div class="c-modal u-animate-fade">
        <div class="c-modal__icon" style="--icon-bg:${_escH(config.bgColor)}">
          ${config.iconImg
            ? `<img src="${_escH(config.iconImg)}" width="28" height="28" alt="" aria-hidden="true">`
            : `<span class="c-icon" style="--icon:url('${_escH(config.iconUrl)}');--icon-size:24px;color:${_escH(config.color)}" aria-hidden="true"></span>`}
        </div>
        <h3 class="c-modal__title">${_escH(config.title)}</h3>
        <p class="c-modal__text">${_escH(config.desc)}</p>
        <div class="c-modal__actions">
          <button data-action="skip" class="c-button c-button--secondary c-modal__button">スキップ</button>
          <button data-action="go" class="c-modal__button c-modal__button--accent c-modal__button--shadow"
            style="--accent:${_escH(config.color)}">${_escH(config.action)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    overlay.querySelector('[data-action="skip"]').onclick = () => overlay.remove();
    overlay.querySelector('[data-action="go"]').onclick = () => {
      overlay.remove();
      config.onAction();
    };
  },

  // --- 目的リマインドモーダル（全メンバー向け）---
  checkPurposeReminderModal: () => checkPurposeReminderModal(),
  // 参加直後にリーダーの意気込みを見せて🔥を送れるようにする（表示可否はモーダル側が判定）
  checkJoinWelcomeModal: () => checkJoinWelcomeModal(),
  checkLeaderMotivationModal: () => checkLeaderMotivationModal(),
  // オンボーディング（表示可否・優先度は onboarding.js が判定する）
  checkOnboarding: () => checkOnboarding(),
  // ★参加した人の進め方（M1／L1）がこれから出るか。state.js が案内を待たせずに続けて出すために見る
  joinStepsPending: () => {
    const p = state.events.find(x => x.id === state.selectedEventId);
    return !!(p && state.currentUser && isJoinStepsPending(p, state.currentUser.id));
  },
  // 初期オンボーディング（イベント作成直後のチュートリアル）
  checkIntro: () => checkIntro(),
  checkGoalQuest: () => checkGoalQuest(),
  checkArchiveTour: () => checkArchiveTour(),
  openUserProfileModal: (userId) => openUserProfileModal(userId),
  copySchedule: (source) => copySchedule(source),
  openReflectionEdit: (missionId, userId) => openReflectionEditModal(missionId, userId || null),
  // アーカイブ：個別完了の「他N人の提出を表示」
  showAllArchiveSubmitters: (missionId) => showAllArchiveSubmitters(missionId),
  // アーカイブ：個別完了の行の開閉を覚える（描き直しで閉じないように）
  rememberArchiveRow: (rowKey, open) => rememberArchiveRow(rowKey, open),
  // 広い画面（タブレット・PC）のメインボード右列：カレンダー｜ガント（やることと融合）／選んだ日の解除
  setBoardPanelView: (view) => setBoardPanelView(view),
  clearBoardFilterDate: () => clearBoardFilterDate(),
  // 振り返りのページ（メンバー情報／みんなの活躍）。2026-11-05 に入口をアーカイブの下から
  // 広い画面のカレンダーの下とイベント設定へ移した。
  // ★戻るボタンは開いた画面へ戻す（_subPageReturn）。メインボードへ戻るときのタブは setView の opts.tab で渡すこと
  //   （先に state.mainBoardTab を書いても setView が 'MAIN' で上書きする）。
  openArchiveAnswers: () => { _rememberSubPageReturn(); state.setView('ARCHIVE_ANSWERS', state.selectedEventId); },
  openArchiveStats:   () => { _rememberSubPageReturn(); state.setView('ARCHIVE_STATS',   state.selectedEventId); },
  backFromSubPage: () => {
    const ret = _subPageReturn;
    _subPageReturn = null;
    if (ret?.view === 'EVENT_SETTINGS') state.setView('EVENT_SETTINGS', state.selectedEventId, { keepSettings: true });
    else state.setView('MAIN_BOARD', state.selectedEventId, { tab: ret?.tab || 'MAIN' });
  },
  // ★イベントページを離れるとき state.setView から呼ばれる。表示だけ畳み、
  //   進行状態は残すので、戻ってきたら同じ段階から再開する。
  abortIntroVisuals: () => abortIntroVisuals(),
  openLeaderMotivationModal:  () => openLeaderMotivationModal(),

  // --- 開催日リマインドモーダル（全メンバー向け・初日/最終日翌日）---
  checkEventDateReminderModal: () => checkEventDateReminderModal(),
  checkPublicBasicInfoModal:   () => checkPublicBasicInfoModal(),
  openPublicBasicInfoModal:    () => openPublicBasicInfoModal(),
  checkPublicKnowledgeModal:   () => checkPublicKnowledgeModal(),

  // --- 開発者からのお知らせモーダル（全ユーザー向け）---
  checkDeveloperAnnouncementModal: () => checkDeveloperAnnouncementModal(),
  // アカウント作成後のオンボーディング（modals/welcomeTourModal.js）
  checkWelcomeTour: () => checkWelcomeTour(),
  isWelcomeTourPending: (uid) => isWelcomeTourPending(uid),
  markWelcomeTourPending: (uid) => markWelcomeTourPending(uid),
  // ★暫定：既存メンバーのスキル回収。回収が済んだらこの行ごと削除する
  checkSkillCollectModal: () => checkSkillCollectModal(),

  // --- トースト公開（helpers.js など他モジュールから呼べるよう）---
  showToast: (msg) => _showToast(msg),

  // --- タスク表示モード切替（全て / 私のみ）---
  setMissionViewMode: (mode) => {
    state.missionViewMode = mode;
    state.missionFilterTag = null; // タグフィルタはリセット
    state.missionFilterPillar = null;
    state.render();
  },

  // --- 柱での絞り込み（柱ごとの進み具合の行をタップ）。もう一度押すと解除 ---
  // ★絞り込むときは「みんなのやること」に切り替える。柱の残りのタスクを全部見せるため
  //   （「私のやること」のままだと、自分の担当でないタスクが隠れて「残り5件」が見えない）
  setMissionFilterPillar: (id) => {
    const next = state.missionFilterPillar === id ? null : (id || null);
    state.missionFilterPillar = next;
    if (next) state.missionViewMode = 'all';
    logEvent('pillar_filtered', { on: !!next });
    state.render();
  },

  // --- タスク絞り込みタグ変更 ---
  setMissionFilterTag: (tag) => {
    state.missionFilterTag = tag || null;
    state.render();
  },

  // --- アーカイブ表示モード変更 ---
  setArchiveDisplayMode: (mode) => {
    state.archiveDisplayMode = mode || 'label';
    state.render();
  },

  // --- アーカイブ：目次から記録へ飛ぶ／編集とプレビューの切り替え（管理者のみ）---
  jumpToArchiveEntry: (missionId) => jumpToArchiveEntry(missionId),
  // 編集 ⇄ プレビュー（2026-11-07。指示書B §4-1）。★プレビューは手元だけ・保存しない。
  //   プレビューへ切り替えるときは、保存待ちの欄を全部保存してから（保存は欄ごとに自動。archiveInlineEdit.js）
  toggleArchivePreview: async () => {
    if (!state.canManageCurrentEvent() || _togglingPreview) return;
    // ★プレビューは公開したアーカイブだけ（2026-11-26）
    if (!state.archivePreview && state.events.find(x => x.id === state.selectedEventId)?.publicBasicInfo !== true) return;
    if (!state.archivePreview) {
      _togglingPreview = true;
      try { await finishArchiveEditing(); } finally { _togglingPreview = false; }
      state.archivePreview = true;
      // ★編集中に目的を書いた（完了させた）なら、ここで柱のページへ進める（「あとで」で抜けられる）
      if (state._askPillarsAfterEdit) {
        state._askPillarsAfterEdit = false;
        state.render();
        state.openPillarEdit({ from: 'purpose_archive', afterPurpose: true });
        return;
      }
    } else state.archivePreview = false;
    state.render();
  },
  // アーカイブ上部の「プレビュー｜編集」のセグメント（公開したアーカイブだけ。2026-11-26）。同じ側を押したら何もしない
  setArchivePreview: (on) => {
    if (!!on === !!state.archivePreview) return;
    window._app.toggleArchivePreview();
  },
  // 基礎情報の行のペン（タイトル・概要・場所）：その場の欄にカーソルを置く。
  // ★focus はタップのハンドラから同期で当てる（iOS は操作の外の focus を無視してキーボードが出ない）
  focusArchiveInline: (kind) => focusArchiveInline(kind),
  // 公開の確認ページ（アーカイブ右上の「公開する」・メニュー。modals/publishConfirmModal.js）
  openPublishConfirm: (opts) => openPublishConfirm(opts),
  // ── 引き継ぎ（指示書D）──
  // 前の代のタスクから追加する（タスク作成のシート・メインボードのカード・アーカイブのメニュー）。シートが開いていれば閉じてから
  openHandoverPick: (from) => {
    if (document.getElementById('mission-overlay')) closeMissionModal();
    openHandoverPick(from);
  },
  closeHandoverPick: () => closeHandoverPick(),
  openLineage: () => openLineage(),
  closeLineage: () => closeLineage(),
  openParentRegister: () => openParentRegister(),
  checkPillarNext: () => checkPillarNext(),
  // メインボードの「前の代のタスクから追加する」のカードを閉じる（このイベントでは出さない）
  dismissHandoverCard: (e) => {
    e?.stopPropagation?.();
    try { localStorage.setItem(`evecre:handoverCard:dismissed:v1:${state.currentUser?.id}:${state.selectedEventId}`, '1'); } catch (_) {}
    state.render();
  },
  // アーカイブ右上のメニュー（⋯。2026-11-07。指示書B §4-6）。★「プレビュー／編集」は公開したアーカイブだけ（2026-11-26）。
  // ★入れないもの：タスクの並び順（目次にある）・複製・イベントの削除（イベント設定にある。ここから消せると事故る）・PDF
  openArchiveMenu: async (e) => {
    e.stopPropagation();
    const existing = document.getElementById('archive-menu');
    if (existing) { existing.remove(); return; }
    const p = state.events.find(x => x.id === state.selectedEventId);
    if (!p) return;
    const triggerEl = e.currentTarget ?? e.target;
    const canMgr = state.canManageCurrentEvent();
    const published = p.publicBasicInfo === true;
    const rect = triggerEl.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.id = 'archive-menu';
    menu.className = 'c-context-menu c-context-menu--archive u-animate-fade';
    menu.style.top   = `${rect.bottom + 4}px`;
    menu.style.right = `${window.innerWidth - rect.right}px`;
    // ★リンクは本体の公開ページ「みんなの記録」（2026-11-12。指示書05 §7）。タスクも含めて公開していれば
    //   ナレッジページ /explore/<id>、基礎情報だけなら告知モーダル /explore?event=<id>。
    //   未公開だとリンク先が「見つかりませんでした」なので押せなくする
    menu.innerHTML = `
      ${canMgr && published ? `<button id="am-view" class="c-context-menu__item">${state.archivePreview ? '編集' : 'プレビュー'}</button>` : ''}
      <button id="am-link" class="c-context-menu__item${published ? '' : ' is-disabled'}"${published ? '' : ' aria-disabled="true"'}>
        リンクをコピー${published ? '' : '<span class="c-context-menu__note">公開するとコピーできます</span>'}</button>
      ${p.parentEventId ? '<button id="am-lineage" class="c-context-menu__item">前の代を見る</button>'
        : canMgr ? '<button id="am-register" class="c-context-menu__item">前の代を登録する</button>' : ''}
      ${canMgr ? `<button id="am-handover" class="c-context-menu__item">前の代のタスクから追加</button>` : ''}
      ${canMgr && published ? `<button id="am-public-view" class="c-context-menu__item">公開されている内容を見る</button>
      <button id="am-unpublish" class="c-context-menu__item c-context-menu__item--danger">公開を停止する</button>` : ''}`;
    if (!menu.children.length) return;
    document.body.appendChild(menu);
    const on = (id, fn) => document.getElementById(id)?.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
    on('am-view', () => { menu.remove(); window._app.toggleArchivePreview(); });
    on('am-link', () => {
      if (!published) return;   // ★押せない（メニューは閉じずに注記を読ませる）
      menu.remove();
      const url = isKnowledgePublished(p)
        ? `${location.origin}/explore/${encodeURIComponent(p.id)}`
        : `${location.origin}/explore?event=${encodeURIComponent(p.id)}`;
      logEvent('archive_public_link_copied', { eventId: p.id });
      navigator.clipboard.writeText(url)
        .then(() => _showToast('公開ページのリンクをコピーしました'))
        .catch(() => _showToast('コピーに失敗しました: ' + url));
    });
    on('am-public-view', () => { menu.remove(); openPublishConfirm({ mode: 'view' }); });
    on('am-lineage', () => { menu.remove(); openLineage(); });
    on('am-register', () => { menu.remove(); openParentRegister(); });
    on('am-handover', () => { menu.remove(); openHandoverPick('archive_menu'); });
    on('am-unpublish', async () => {
      menu.remove();
      const ok = await showConfirmDialog({
        message: '公開を停止しますか？\n公開ページ「みんなの記録」からはすぐに見えなくなります。',
        confirmLabel: '停止する',
        cancelLabel: 'キャンセル',
      });
      if (!ok) return;
      p.publicBasicInfo = false;
      p.publicKnowledge = false;
      state.archivePreview = false;   // ★プレビューは公開したアーカイブだけ
      logEvent('archive_unpublished', { eventId: p.id });
      try { await state.saveNow(p.id); _showToast('公開を停止しました'); }
      catch (_) { _showToast('保存できませんでした'); }
      state.render();
    });
    const close = () => { menu.remove(); document.removeEventListener('click', close); };
    setTimeout(() => document.addEventListener('click', close), 10);
  },
  // 画面・タブを離れるときに state.setView / setTab から呼ぶ（描き直しはしない）
  finishArchiveEditing: () => finishArchiveEditing(),

  // --- イベント作成フォーム ---
  updateDraftInfo: (field, value) => updateDraftInfo(field, value),

  // --- イベント操作（長押しメニューから呼ばれる）---
  leaveEvent:  (id) => state.leaveEvent(id),

  // --- ホームタブ切替 ---
  setHomeTab: (tab) => {
    state.homeTab = tab;
    state.render();
  },

  // --- Web Push（アカウント画面の通知設定から呼ぶ）---
  // enablePush は必ずユーザーのタップ起点で呼ぶこと（iOS で無反応になる）
  enablePush:     () => enablePush(),
  disablePush:    () => disablePush(),
  getPushState:   () => getPushState(),
  hasSubscription: () => hasSubscription(),

  // --- プロジェクト（フォルダ）操作 ---
  openNewProjectModal: (pendingEventId = null) => _openNewProjectModal(pendingEventId),
  openNewProjectModalForEvent: (eventId) => _openNewProjectModal(eventId),
  openProjectMenu: (folderId) => _openProjectMenu(folderId),
  openEventLogSheet: () => _openEventLogSheet(),

  // プロジェクト詳細から「+ 新規イベント作成」
  createEventInFolder: (folderId) => {
    state.selectedFolderId = folderId;
    state.resetDraftEvent();
    state.setView('CREATE_EVENT_INFO');
  },

  // --- 招待参加確認モーダル ---
  openJoinEventModal: (eventName, inviteToken) => {
    document.getElementById('join-event-confirm-modal')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'join-event-confirm-modal';
    overlay.className = 'c-overlay c-overlay--join c-overlay--blur';
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML = `
      <div class="c-modal u-animate-fade">
        <p class="p-app-shell__join-icon"><img src="/images/icon/icon-join.svg" width="36" height="36" alt=""></p>
        <h3 class="c-modal__title">イベントに参加する</h3>
        <p id="jec-catch" class="p-app-shell__join-catch u-hidden"></p>
        <p class="p-app-shell__join-name">「${_escH(eventName || 'イベント')}」</p>
        <p class="p-app-shell__join-note">への参加を申請しますか？<br>管理者の承認後に参加できます。</p>
        <!-- 参加中メンバー＋リーダーの意気込み（招待プレビューを取得できたときだけ差し込む） -->
        <div id="jec-motivation" class="p-app-shell__join-motivation"></div>
        <div class="c-modal__actions">
          <button id="jec-cancel" class="c-button c-button--secondary c-modal__button">キャンセル</button>
          <button id="jec-confirm" class="c-button c-button--primary c-modal__button c-modal__button--shadow">次へ</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    // メンバー・意気込み・一言説明は招待プレビューから後追いで差し込む。
    // 取得に失敗しても参加フロー自体は従来どおり動く（表示が増えないだけ）。
    // ここで得た invite は参加申請フォームにも渡す（再取得しない）。
    let previewCtx = null;
    _hydrateJoinModalMotivation(inviteToken).then(ctx => { previewCtx = ctx; });

    document.getElementById('jec-cancel').onclick = () => overlay.remove();
    // ★ここでは accept を呼ばない。参加申請フォーム（入口A・B共通）へ渡し、
    //   フォームの送信ボタンが accept を呼ぶ。
    document.getElementById('jec-confirm').onclick = () => {
      overlay.remove();
      openJoinFormModal({
        invite: previewCtx || { eventName },
        token:  inviteToken,
        entry:  'invite_link',
        // 招待プレビューを渡して、承認待ちカード（M0）で見せる
        onDone: (r) => _afterJoinAccepted(r, eventName, previewCtx),
      });
    };
  },

  // --- 認証 ---
  requireVerification: () => {
    // 「+作成」ボタンを押した時など → 認証モーダルを直接開く
    openVerifyEmailModal();
  },
  openVerifyModal: () => openVerifyEmailModal(),

  // --- ユーザーメニュー（ヘッダーのユーザー名タップ）---
  toggleUserMenu: (e) => {
    e.stopPropagation();
    let menu = document.getElementById('user-menu-popover');
    if (menu) { menu.remove(); return; }
    const btn  = document.getElementById('user-menu-btn');
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    menu = document.createElement('div');
    menu.id = 'user-menu-popover';
    menu.className = 'p-app-shell__user-menu u-animate-fade';
    menu.style.top  = `${rect.bottom + 4}px`;
    menu.style.left = `${rect.left}px`;
    menu.style.minWidth = '160px';
    menu.innerHTML = `
      <div class="p-app-shell__user-head">
        <p class="p-app-shell__user-caption">ログイン中</p>
        <p class="p-app-shell__user-name">${_escH((state.currentUser?.username) || '')}</p>
      </div>
      <button id="user-menu-join" class="p-app-shell__user-item">
        イベントに参加する
      </button>
      <button id="user-menu-account" class="p-app-shell__user-item p-app-shell__user-item--divided">
        アカウント設定
      </button>
      <!-- ★ヘルプは外部サイトのページ（新しいタブで開く。2026-11-18） -->
      <a id="user-menu-help" href="https://evecre.pages.dev/pages/help/" target="_blank" rel="noopener"
        data-log="user_menu_help" class="p-app-shell__user-item p-app-shell__user-item--divided p-app-shell__user-item--link">
        ヘルプ
      </a>
      <button id="user-menu-logout" class="p-app-shell__user-item p-app-shell__user-item--divided p-app-shell__user-item--danger">
        ログアウト
      </button>`;
    document.body.appendChild(menu);
    document.getElementById('user-menu-join').onclick = () => {
      menu.remove();
      openJoinByCodeModal();
    };
    document.getElementById('user-menu-account').onclick = () => {
      menu.remove();
      state.setView('ACCOUNT');
    };
    document.getElementById('user-menu-help').onclick = () => { menu.remove(); };
    document.getElementById('user-menu-logout').onclick = () => {
      menu.remove();
      state.logout();
    };
    setTimeout(() => {
      const close = (ev) => {
        if (!menu.contains(ev.target)) {
          menu.remove();
          document.removeEventListener('click', close);
        }
      };
      document.addEventListener('click', close);
    }, 0);
  },
};

// 後方互換性のため state も公開
window.state = state;


// ===== トーストヘルパー =====
function _showToast(msg, durationMs = 2500) {
  const t = document.createElement('div');
  // スタイル: public/css/object/component/_toast.css
  t.className = 'c-toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), durationMs);
}

// ===== ロガー初期化 =====
setProjectIdGetter(() => state.selectedEventId);
// ★ゴースト閲覧のイベント（サーバーが _observer を立てたもの）では projectId を送らない
setObserverCheck(() => !!state.events.find(x => x.id === state.selectedEventId)?._observer);
initLogger();

// ===== ボタンタップの宣言的ログ（委譲） =====
// data-log="<name>" を持つ要素のタップを一括で記録する。
// 個別に logEvent を散らさず、HTML 側に data-log を付けるだけで網羅できる。
// 既存の専用ログ（board_tab_switched 等）と二重にならないよう、それらの要素には付けない。
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-log]');
  if (!el) return;
  logEvent('button_tapped', { name: el.dataset.log });
}, true);

// ===== 保留中の保存を離脱時に確定させる =====
// state.save() はデバウンスされるため、タブを閉じる・バックグラウンドに回すと
// 待機中の変更が失われる。logger.js の _onVisibilityChange / _onBeforeUnload と同じ方式。
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') state.flushPendingSave();
});
window.addEventListener('beforeunload', () => state.flushPendingSave());

// ===== Web Push =====
// SW を登録し、通知タップ（アプリが開いている場合）の遷移を配線する。
// 購読そのものはユーザーのタップから enablePush() を呼ぶ（iOS の必須条件）。
registerServiceWorker();
// バナーの表示判定を同期で行えるよう、購読状態を先に state に載せておく
refreshPushSubscribed().then(() => state.render());
initPushNavigation((url) => state.handlePushNavigation(url));

// ===== アプリ起動 =====
initSheetDragClose(); // ボトムシートの下スワイプで閉じる（data-sheet / data-sheet-handle）
// 画面の広さがスマホ⇔タブレット・PC の境目をまたいだら描き直す（layoutMode.js）。
// ★開いているスケジュールのシートは閉じる（ダッシュボード表示では右列に同じものを出すため、id が重なる）
watchLayoutMode(() => {
  document.getElementById('event-cal-sheet')?.remove();
  state.render();
});
// HOME の「プラットフォーム」ボタンの行き先（外部サイト）。届いたら HOME だけ描き直す
_publicSiteUrl().then(url => {
  state.publicSiteUrl = url;
  if (url && state.currentView === 'HOME') state.render();
});
initImageFallback();  // data-fallback を付けた画像の読み込み失敗を代替表示に差し替える
initImageRowRatio();  // 横並びの画像の縦横比（高さをそろえる）
initBrowserBack(state, window._app); // ブラウザ・端末の「戻る」をアプリの中の「戻る」につなぐ（browserBack.js）

// ===== role="button" の要素を Enter / Space でも押せるようにする（2026-11-30）=====
// ★カードのように中に別のボタンや構造を持つ要素は <button> にできないので <div role="button" tabindex="0" onclick=…> にしている。
//   role だけではキーボードで発火しないので、ここで1か所で拾う（ics.media 221208 の 1）。
// ★onclick 属性を持つものだけ（担当者の行などは自前で拾っている＝二重に押さない）。要素そのものにフォーカスがあるときだけ
document.addEventListener('keydown', (e) => {
  if ((e.key !== 'Enter' && e.key !== ' ') || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (!(t instanceof HTMLElement) || !t.matches('[role="button"][onclick]')) return;
  e.preventDefault();
  t.click();
});

// ===== ⌘Enter / Ctrl+Enter で入力を完了する（2026-11-05）=====
// ★入力欄（input / textarea / 編集欄）で押すと、いちばん近い「完了」のボタンを押す。
//   ボタンには data-cmd-enter を付ける（タスクの完了は既存の data-clear-submit をそのまま使う）。
//   入力欄から親へたどり、最初にボタンを含んだ要素の中のボタンを押す（チャット欄なら送信、完了欄なら完了）。
// ★アーカイブの編集モードの欄にはボタンが無い（欄から離れると保存）ので、欄から離して保存する。
// ★変換中（IME）の Enter では動かさない
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.isComposing) return;
  const t = e.target;
  if (!(t instanceof HTMLElement)) return;
  const editable = t.matches('input, textarea') || t.isContentEditable;
  if (!editable) return;
  const SEL = '[data-cmd-enter], [data-clear-submit]';
  for (let el = t.parentElement; el && el !== document.body; el = el.parentElement) {
    const btn = [...el.querySelectorAll(SEL)].find(b => !b.disabled && b.offsetParent !== null);
    if (btn) { e.preventDefault(); btn.click(); return; }
  }
  if (t.closest('.p-archive--editing')) { e.preventDefault(); t.blur(); }
}, true);
state.init().catch(e => {
  console.error('init() で例外:', e);
  // ★ここで loading.remove() だけして終わらせないこと。#app が空のまま
  //   ローディングだけ消えると**真っ白な画面**になる（原因が分からなくなる）。
  state.showConnectionError();
});

// 5秒：まだ読み込み中なら**文言だけ**差し替える。画面は消さない
setTimeout(() => {
  const loading = document.getElementById('loading-screen');
  if (!loading || loading.classList.contains('is-hidden')) return;
  const t = loading.querySelector('.l-loading__text');   // index.html の #loading-screen
  if (t) t.textContent = '接続を確認しています…';
}, 5000);

// 20秒：一度も描画されていなければ接続エラーを出す（起動の最終保険）。
// ★20秒は api.js の予算（GET 8秒 × 最大2回 ＋ 待ち ≒ 17秒）が直列で走る
//   最悪ケースを覆う数字。api.js の TIMEOUT_MS を変えたらここも見直すこと。
setTimeout(() => {
  if (document.getElementById('app')?.innerHTML === '') {
    console.warn('起動がタイムアウト → 接続エラー画面');
    state.showConnectionError();
  }
}, 20000);

// 圏外から戻ったら、接続エラーを出している場合だけ自動で再試行する
// （realtime.js の online ハンドラと同じ作法）
window.addEventListener('online', () => {
  if (state.currentView === 'CONNECTION_ERROR') state.retryStartup();
});

// ===== ヘルパ =====
/** チェック項目の空白除去・空文字除外 */
function _cleanChecklist(list) {
  if (!Array.isArray(list)) return [];
  return list.map(s => String(s ?? '').trim()).filter(s => s.length > 0);
}

/**
 * 承認待ちメンバーの申請内容（得意／やってみたい／意気込み）。
 * 「知らない人が申請してきた」ではなく「デザインができる人が来た」と判断できるようにする。
 * ★申請者カードは openPendingMembersSheet 内の2箇所（SSEでの追加時／シート新規作成時）で
 *   組み立てられるので、必ず両方でこの関数を使うこと。片方だけだと
 *   「シートを開いたまま新しい申請が来たとき」だけタグが出ない不整合になる。
 * 回答なしで申請した人（旧経路含む）は何も出さない。
 */
/**
 * 承認待ちメンバーのアバター。
 *
 * ★以前はここで頭文字の丸を自前で描いていたため、**Google アカウントの写真が
 *   設定されていても出ず**、他の画面と見た目も揃っていなかった。
 * ★userId を渡してタップでプロフィールを開けるようにしてある。
 *   まだメンバーではないが、承認の判断材料として profile は見られてよい。
 * ★このカードの HTML は**2箇所**（SSE での追加時とシート新規作成時）で
 *   組み立てられる。片方だけ直さないよう、アバターもここに集約している。
 */
function _pendingAvatarHtml(m) {
  return Components.UserAvatar(
    { username: m.username, avatarUrl: m.avatarUrl },
    { size: 36, userId: m.userId },
  );
}

function _pendingAnswersHtml(m) {
  const label = (id) => SKILL_TAGS.find(t => t.id === id)?.label;
  const good = (m.skillsGood || []).map(label).filter(Boolean);
  const want = (m.skillsWant || []).map(label).filter(Boolean);
  const msg  = (m.joinMessage || '').trim();
  if (!good.length && !want.length && !msg) return '';

  const chips = (labels, kind) => labels.map(l =>
    `<span class="p-member-manage__chip p-member-manage__chip--${kind}">${_escH(l)}</span>`).join('');

  return `
    <div class="p-member-manage__answers">
      ${good.length ? `
        <div class="p-member-manage__answer-row">
          <span class="p-member-manage__answer-label">得意</span>
          ${chips(good, 'good')}
        </div>` : ''}
      ${want.length ? `
        <div class="p-member-manage__answer-row">
          <span class="p-member-manage__answer-label">やってみたい</span>
          ${chips(want, 'want')}
        </div>` : ''}
      ${msg ? `<p class="p-member-manage__message">「${_escH(msg)}」</p>` : ''}
    </div>`;
}

/** HTML 属性・テキストのエスケープ */
function _escH(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

/**
 * 参加確認モーダルに、招待側の意気込み・一言説明・🔥ボタンを差し込む。
 *
 * ★🔥を出すのはここ（ログイン済みの参加確認モーダル）だけ。認証前の招待バナー
 *   （auth.js の _inviteContextBanner）では押せないためボタンを置かない。
 *   サーバーはメンバーでなくても有効な招待トークンがあれば受け付ける。
 */
async function _hydrateJoinModalMotivation(inviteToken) {
  if (!inviteToken) return null;
  let ctx = null;
  try {
    const r = await api.previewInvite(inviteToken);
    if (r?.ok) ctx = r.invite;
  } catch (_) { return null; }      // 取得できなければ何も足さない（従来の見た目）
  if (!ctx) return null;

  const catchEl = document.getElementById('jec-catch');
  if (catchEl && ctx.catchphrase) {
    catchEl.textContent = ctx.catchphrase;
    catchEl.classList.remove('u-hidden');
  }

  const box = document.getElementById('jec-motivation');
  // ★🔥はここには置かない。参加が承認されてイベントページに入った直後に
  //   modals/leaderMotivationModal.js が出す（申請時点ではまだ仲間ではないため）。
  if (box) box.innerHTML = inviteMembersHtml(ctx) + motivationBlockHtml(ctx);
  return ctx;
}

/**
 * 参加申請 accept 成功後の遷移。入口A・B で同じ扱いにするためここに集約する。
 * @param {object} r        accept のレスポンス
 * @param {string} eventName 表示用のイベント名（レスポンスに無い場合のフォールバック）
 */
async function _afterJoinAccepted(r, eventName, invite = null) {
  const name = r.eventName || eventName || 'イベント';
  if (r.alreadyMember) {
    // 既に参加済み → そのままイベント画面へ（承認待ちの文言は出さない）
    await state.silentReloadEvents?.();
    state.setView('MAIN_BOARD', r.eventId);
    return;
  }
  state.pendingApprovalMessage =
    `「${name}」への参加申請を送りました。管理者の承認後に参加できます。`;
  // ★承認待ちの時間を空白にしない（M0）。取れていなければ従来どおり一文だけ出る
  state.pendingApprovalInvite = invite || null;
  state.setView('HOME');
  state.render();
}

// ===== プロジェクト（フォルダ）ヘルパ =====

/** 新規プロジェクト作成モーダル。pendingEventId が指定された場合、作成後そのイベントを追加する */
function _openNewProjectModal(pendingEventId = null) {
  document.getElementById('new-project-modal')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'new-project-modal';
  overlay.className = 'c-overlay c-overlay--action-dialog c-overlay--blur u-page-transition';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `
    <div class="c-modal c-modal--left u-animate-fade">
      <h3 class="c-modal__title c-modal__title--loose">新しいプロジェクト</h3>
      <input id="np-name" type="text" maxlength="40" placeholder="プロジェクト名"
        class="c-input c-input--block p-app-shell__field">
      <input id="np-desc" type="text" maxlength="100" placeholder="説明（任意）"
        class="c-input c-input--block c-modal__field">
      <div class="c-modal__actions">
        <button id="np-cancel" class="c-button c-button--secondary c-modal__button">キャンセル</button>
        <button id="np-save"   class="c-button c-button--primary c-modal__button">作成</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const nameInput = document.getElementById('np-name');
  nameInput.focus();

  document.getElementById('np-cancel').onclick = () => overlay.remove();
  document.getElementById('np-save').onclick   = async () => {
    const name = nameInput.value.trim();
    if (!name) { nameInput.style.outline = '2px solid #EE3E12'; return; }
    overlay.remove();
    await state.addFolder(name, document.getElementById('np-desc')?.value.trim() || '');
    // イベントを追加するケース
    if (pendingEventId && state.selectedFolderId) {
      await state.setEventFolder(pendingEventId, state.selectedFolderId);
    }
    // フォルダ数を更新してHOMEのタブを再描画
    await state.loadFolders();
    state.render();
  };
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('np-save').click();
    if (e.key === 'Escape') overlay.remove();
  });
}

/** プロジェクト詳細の「︙」メニュー */
function _openProjectMenu(folderId) {
  const folder = (state.folders || []).find(f => f.id === folderId);
  if (!folder) return;

  document.getElementById('project-menu-sheet')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'project-menu-sheet';
  overlay.className = 'c-overlay c-overlay--bottom c-overlay--action u-page-transition';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `
    <div data-sheet class="c-action-sheet u-animate-fade">
      <div data-sheet-handle class="c-sheet__handle"><div class="c-sheet__grip"></div></div>
      <p class="c-action-sheet__caption">${_escH(folder.name)}</p>
      <button id="pm-rename"
        class="c-action-sheet__item">
        <span class="c-icon" style="--icon:url('/images/icon/icon-rename.svg');--icon-size:20px" aria-hidden="true"></span>
        名前を変更
      </button>
      <button id="pm-delete"
        class="c-action-sheet__item c-action-sheet__item--danger">
        <span class="c-icon" style="--icon:url('/images/icon/icon-delete.svg');--icon-size:20px" aria-hidden="true"></span>
        削除
      </button>
      <button id="pm-cancel" class="c-action-sheet__cancel">キャンセル</button>
    </div>`;
  document.body.appendChild(overlay);

  document.getElementById('pm-rename').onclick = () => { overlay.remove(); _openProjectRenameDialog(folderId); };
  document.getElementById('pm-delete').onclick = async () => {
    overlay.remove();
    const ok = await showConfirmDialog({
      message: `「${folder.name}」を削除しますか？\n所属イベントはそのまま残ります。`,
      confirmLabel: '削除する',
      cancelLabel: 'キャンセル',
      destructive: true,
    });
    if (ok) state.deleteFolder(folderId);
  };
  document.getElementById('pm-cancel').onclick = () => overlay.remove();
}

/** プロジェクト名変更ダイアログ */
function _openProjectRenameDialog(folderId) {
  const folder = (state.folders || []).find(f => f.id === folderId);
  if (!folder) return;

  document.getElementById('project-rename-dialog')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'project-rename-dialog';
  overlay.className = 'c-overlay c-overlay--action-dialog c-overlay--blur u-page-transition';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `
    <div class="c-modal c-modal--left u-animate-fade">
      <h3 class="c-modal__title c-modal__title--loose">プロジェクト名を変更</h3>
      <input id="pr-name" type="text" maxlength="40"
        class="c-input c-input--block c-modal__field"
        value="${_escH(folder.name)}">
      <div class="c-modal__actions">
        <button id="pr-cancel" class="c-button c-button--secondary c-modal__button">キャンセル</button>
        <button id="pr-save"   class="c-button c-button--primary c-modal__button">保存</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const input = document.getElementById('pr-name');
  input.focus(); input.select();

  document.getElementById('pr-cancel').onclick = () => overlay.remove();
  document.getElementById('pr-save').onclick   = async () => {
    const name = input.value.trim();
    if (!name) { input.style.outline = '2px solid #EE3E12'; return; }
    overlay.remove();
    const r = await api.updateProject(folderId, { name });
    if (r.ok) {
      const f = state.folders.find(x => x.id === folderId);
      if (f) f.name = name;
      state.render();
    } else {
      window._app?.showToast(r.error || '更新に失敗しました', 'error');
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('pr-save').click();
    if (e.key === 'Escape') overlay.remove();
  });
}

// ===== 操作履歴シート（管理者のみ）=====
// イベントの event_logs を「誰が・いつ・何を」の時系列で表示する。
const _LOG_LABELS = {
  schedule_copied:  '予定をコピー',
  session_started:        'アプリを開いた',
  session_ended:          'アプリを閉じた',
  login_completed:        'ログインした',
  signup_completed:       '新規登録した',
  // ★signup_completed は register 直後のまま据え置き（既存の集計との互換のため）。
  //   オンボーディングの完走はこちらで測る。両方あると「登録したが完走しなかった人」も分かる。
  onboarding_completed:   'アカウント作成を完了した',

  // アカウント作成フロー（views/signup.js）。どのステップで落ちるかを追うため、
  // 画面表示・完了・スキップを別イベントにしている。
  // props の step は 'step1'〜'step9' / 'complete'（サーバーの ONBOARDING_STEPS と同じ値域）。
  welcome_signup_tapped:  '入口で「新規登録」をタップ',
  welcome_login_tapped:   '入口で「ログイン」をタップ',
  signup_started:         'アカウント作成を開始',
  signup_step_viewed:     'アカウント作成の画面を表示',
  signup_step_completed:  'アカウント作成の項目を入力',
  signup_step_skipped:    'アカウント作成の項目をスキップ',
  signup_email_changed:   'アカウント作成中にメールを変更',
  // ★診断用。「完了済みなのにアカウント作成へ戻された」事象の原因が未特定なので、
  //   どの経路でプロフィール作成に入ったかを記録している（signup.js の _enterProfilePhase）。
  //   原因が確定して直ったら、この2つとログ送出ごと消してよい。
  signup_profile_phase_entered: 'プロフィール作成に入った',
  signup_resume_blocked:        '★完了済みなのでアカウント作成へ戻さなかった',
  otp_sent:               '確認コードを送信',
  otp_verified:           '確認コードを認証',
  otp_failed:             '確認コードの入力に失敗',
  otp_deferred:           'メール認証をあとまわしにした',
  logout:                 'ログアウトした',
  // イベント作成フロー（views/createEvent.js、STEP 1〜7）。
  // signup_step_* と同じ考え方で、どのステップで落ちるか・何をスキップするかを追う。
  // props の step は 'name' / 'type' / 'scale' / 'dates' / 'motivation' / 'integration' / 'handover'
  //   （'catchphrase' は 2026-11-11 に質問ごと廃止。過去のログには残っている）。
  event_create_started:        'イベント作成を開始',
  project_info_completed:      'イベント情報を入力',
  event_create_step_completed: 'イベント作成の項目を入力',
  event_create_step_skipped:   'イベント作成の項目をスキップ',
  event_create_completed:      'イベント作成を完了した',
  catchphrase_suggestion_used: '一言説明の例文を使った',
  motivation_reaction_added:   '意気込みに応援を送った',

  // 参加申請フォーム（modals/joinFormModal.js）。入口A/Bの両方から同じイベントが出る。
  // ★join_form_skipped_all が多ければフォーム自体が機能していないということなので必ず見る。
  // オンボーディング（onboarding.js）。「出したが誰も押さないステップ」を特定するため
  // shown / action / dismissed の3つを必ず揃えて記録する。
  // 初期オンボーディング（onboardingIntro.js）。イベント作成直後の4段階。
  // ★最重要の指標は「①は見たが③（目的）をタップしていない」人の数。
  //   ここで落ちているなら、目的を書いてもらう導線が機能していない。
  intro_usage_shown:         '進め方モーダルを表示',
  intro_usage_ack:           '進め方モーダルで「わかった」',
  intro_feature_tour_shown:  '主要機能の案内を表示',
  intro_feature_tour_step:   '主要機能の案内を進めた',
  intro_feature_tour_done:   '主要機能の案内を完了',
  intro_purpose_shown:       '目的の促しを表示（廃止。goal_quest_* へ）',
  intro_purpose_tapped:      '目的の促しから目的タスクを開いた（廃止）',
  intro_purpose_dismissed:   '目的の促しを閉じた（廃止）',
  goal_quest_coach_shown:    '初期クエスト：目的／企画のコーチマークを表示',
  goal_quest_coach_tapped:   '初期クエスト：コーチマークからタスクを開いた',
  archive_tour_shown:        'アーカイブのコーチマークを表示',
  archive_tour_done:         'アーカイブのコーチマークを最後まで見た',
  goal_quest_redirected:     '初期クエスト：書かずに抜けたのでタスク詳細から再開',
  prompt_pillars_card:       '初期クエスト：カードから柱のページを開いた',
  intro_completed:           '初期オンボーディングを完了',
  // タスク作成フォームのツアー（初期オンボーディングとは独立・ユーザー単位で1回）
  intro_form_tour_shown:     '作成フォームの案内を表示',
  intro_form_tour_step:      '作成フォームの案内を進めた',
  intro_form_tour_skipped:   '作成フォームの案内をスキップ',
  // ★暫定：既存メンバーのスキル回収（回収後に削除）
  member_approved_modal_shown:  '参加承認モーダルを表示',
  member_approved_modal_opened: '参加承認モーダルからイベントを開いた',
  member_approved_modal_closed: '参加承認モーダルを閉じた',
  skill_collect_shown:     'スキル回収モーダルを表示',
  skill_collect_submitted: 'スキルを回答した',
  skill_collect_skipped:   'スキル回収を「あとで」',
  skills_collected:        'スキルを保存した（サーバー記録）',
  join_answers_updated:    '参加時の回答を変更した（プロフィール設定・サーバー記録）',

  onboarding_shown:       'オンボーディングを表示',
  onboarding_action:      'オンボーディングのボタンを押した',
  onboarding_page:        'オンボーディングの次のページへ進んだ',
  push_setup_shown:       '通知のセットアップを開いた',
  push_setup_page:        '通知のセットアップで次へ進んだ',
  push_setup_closed:      '通知のセットアップを閉じた',
  onboarding_dismissed:   'オンボーディングを閉じた',

  join_form_shown:        '参加申請フォームを表示',
  join_form_submitted:    '参加を申請した',
  join_form_skipped_all:  '参加申請フォームを未回答で送信',
  event_created:          'イベントを作成した',
  mission_created:        'タスクを作成した',
  mission_edited:         'タスクを編集した',
  mission_completed:      'タスクを完了した',
  mission_deleted:        'タスクを削除した',
  proposal_accepted:      'AI提案を採用した',
  proposal_help_viewed:   'AI提案の詳細を見た',
  invite_issued:          '招待リンクを発行した',
  invite_code_copied:     '招待コードをコピー',
  invite_shared:          '招待を共有した',
  board_tab_switched:     'タブを切替',
  archive_viewed:         'アーカイブを表示',
  view_changed:           '画面を移動',
  chat_message_sent:      'チャットを送信した',
  mission_link_copied:    'タスクリンクをコピー',
  connection_error_shown: '接続エラー画面が出た',
  connection_retry_tapped:'接続エラーで再試行した',
  submission_image_failed:'完了時の画像の送信に失敗した',
  submission_file_failed: '完了時の PDF の送信に失敗した',
  public_basic_prompt_shown: '基礎情報の公開の確認が出た',
  public_basic_answered:     '基礎情報の公開を選んだ',
  public_basic_toggled:      '基礎情報の公開を切り替えた',
  public_knowledge_toggled:  'ナレッジの公開を切り替えた',
  public_knowledge_to_confirm: 'ナレッジの公開から確認ページへ移った',
  public_confirm_shown:      '公開の確認ページを開いた',
  public_confirm_published:  '公開の確認ページから公開した',
  public_confirm_canceled:   '公開の確認ページを閉じた',
  public_published:          '公開した（確認済み）',
  archive_task_share_toggled: 'タスクの公開を切り替えた',
  archive_public_link_copied: '公開ページのリンクをコピーした',
  // 公開ページ「みんなの記録」（/explore。views/explore.js）
  explore_opened:          'みんなの記録を開いた',
  explore_card_opened:     'みんなの記録でイベントを開いた',
  explore_link_copied:     'みんなの記録のリンクをコピーした',
  explore_liked:           'みんなの記録でいいねした',
  explore_unliked:         'みんなの記録のいいねを取り消した',
  explore_comment_posted:  'みんなの記録にコメントした',
  explore_comment_deleted: 'みんなの記録のコメントを消した',
  archive_comment_posted: 'アーカイブで公開ページへのコメントを書いた',
  archive_comment_deleted: 'アーカイブで公開ページへのコメントを消した',
  explore_login_tapped:    'みんなの記録から「ログインしてコメントする」',
  explore_signup_tapped:   'みんなの記録から「イベクリをはじめる」',
  public_comment_notify_toggled: '公開ページへのコメントの通知を切り替えた',
  // 引き継ぎ（指示書D）
  handover_pick_opened:     '前の代から追加する画面を開いた',
  handover_imported_client: '前の代のタスクを追加した',
  handover_imported:        '前の代のタスクを取り込んだ',
  lineage_opened:           '前の代（系譜）を開いた',
  parent_event_registered:  '前の代のイベントを登録した',
  pillar_compare_shown:     '前回と今回の柱を並べて見た',
  pillar_prev_shown:        '柱を立てるページで前の代の柱を見た',
  pillar_next_handover:     '柱を決めたあと、前の代のタスクから追加を開いた',
  pillar_next_shown:        '柱のあとに「やることを作ってみよう」を見た',
  pillar_next_create:       '柱のあとに「やることを作る」を押した',
  pillar_next_later:        '柱のあとに「あとで」を押した',
  reflect_back_to_clear:    '振り返りのページから完了の入力に戻った',
  archive_unpublished:       '公開を停止した',
  board_panel_switched:      'メインボードの右列を切り替えた（広い画面）',
  gantt_zoomed:              'ガントをピンチで拡大・縮小した（広い画面）',
  board_filter_date:         'メインボードのカレンダーで日付を選んだ（広い画面）',
  public_knowledge_prompt_shown: 'タスクも含めた公開の確認が出た（振り返りの終了後）',
  public_knowledge_answered:     'タスクも含めた公開の確認に答えた',
  archive_preview_tap:       'アーカイブのプレビュー中に本文をタップした',
  share_confirm_shown:       '「この活動記録を共有する」の初回確認が出た',
  share_confirm_answered:    '「この活動記録を共有する」の初回確認に答えた',
  reflection_edited:       '振り返りを編集した',
  submission_edited:       '提出内容を直した（アーカイブ）',
  leader_motivation_skipped: '★意気込みモーダルを出さなかった（理由つき）',
  leader_motivation_failed:  '★意気込みモーダルの表示に失敗した',
  reflect_outcome_picked:  '振り返りで成否を選んだ',
  reflect_saved:           '振り返りを書いた（完了直後）',
  reflect_skipped:         '振り返りを「あとで」で閉じた',
  pillar_edit_opened:      '柱の編集ページを開いた',
  pillars_saved:           '柱を保存した',
  pillar_filtered:         '柱でタスクを絞り込んだ',
  pillars_assigned:        'タスクを柱に振り分けた',
  pillars_assign_skipped:  '柱への振り分けを「あとで」にした',
  mission_check_shown:     'タスク作成の確認モーダルが出た',
  mission_check_set:       '確認モーダルから設定へ進んだ',
  mission_check_skipped:   '確認モーダルからそのまま作成した',
  notif_open:              '通知を開いた（日付チップの行のベル）',
  notif_filter_unread:     '通知を未読だけに絞った',
  notif_filter_all:        '通知をすべて表示した',
  notif_group_toggled:     '同じタスクの通知のまとめを開閉した',
  archive_answers_open:    'アーカイブから参加時の回答を開いた（2026-11-05 に入口を廃止）',
  archive_stats_open:      'アーカイブからみんなの活躍を開いた（2026-11-05 に入口を廃止）',
  board_stats_open:        'カレンダーの下からみんなの活躍を開いた（広い画面）',
  board_answers_open:      'カレンダーの下からメンバー情報を開いた（広い画面）',
  settings_stats_open:     'イベント設定からみんなの活躍を開いた',
  settings_answers_open:   'イベント設定からメンバー情報を開いた',
  // Web Push（iOS はホーム画面追加が必須なので、どこで脱落するかを追う）
  push_prompt_shown:      '通知の案内を表示',
  push_ios_guide_shown:   'iOSのホーム画面追加案内を表示',
  // ホーム画面への追加（PWA インストール）。iOS は追加しないと通知が届かないため、
  // ここの通過率が通知到達率をそのまま決める。
  pwa_prompt_shown:       'ホーム画面追加の案内を表示',
  pwa_prompt_dismissed:   'ホーム画面追加の案内を閉じた',
  pwa_install_accepted:   'ホーム画面に追加した',
  welcome_tour_shown:     'アカウント作成後のオンボーディングを表示',
  welcome_tour_page:      'アカウント作成後のオンボーディングを進めた',
  welcome_tour_finished:  'アカウント作成後のオンボーディングを終えた',
  home_add_prompt_shown:  '「ホームに置いておこう」を表示',
  home_add_tapped:        '「ホームに置いておこう」のボタンを押した',
  home_add_later:         '「ホームに置いておこう」をあとでにした',
  pwa_install_dismissed:  'ホーム画面への追加を断った',
  pwa_installed:          'ホーム画面に追加された',
  push_setup_started:     '通知の設定を開いた',
  push_banner_tapped:     '通知バナーをタップ',
  push_banner_dismissed:  '通知バナーを閉じた',
  header_back:            'ヘッダーの戻るボタンで戻った',
  home_banner_dismissed:  '「ホームに置こう」バナーを閉じた',
  push_enable_tap:        '通知をオンにするを押した',
  push_disable_tap:       '通知をオフにするを押した',
  push_enabled:           '通知をオンにした',
  push_denied:            '通知を拒否した',
  push_disabled:          '通知をオフにした',
  // サーバー側監査ログ（後述の拡充分）
  role_changed:           'ロールを変更した',
  member_joined:          'メンバーが参加した',
  member_approved:        'メンバーを承認した',
  member_removed:         'メンバーを除名した',
  member_left:            'イベントを脱退した',
  owner_transferred:      'オーナー権限を引き継いだ',
  claim_applied:          '担当に応募した',
  claim_unapplied:        '応募を取り消した',
  claim_selected:         '担当を選定した',
  join_welcome_shown:     '参加した人に「ようこそ」を出した',
  join_welcome_next:      '「ようこそ」を読んで次へ進んだ',
  // 外部連携（Discord / Slack。サーバー記録）
  webhook_connected:      'Discord・Slack と連携した',
  webhook_disconnected:   'Discord・Slack との連携を解除した',
  webhook_notify_changed: 'Discord・Slack に投稿する内容を変更した',
  webhook_test_sent:      'Discord・Slack にテスト送信した',
};

function _logLabel(ev) { return _LOG_LABELS[ev] || ev; }

function _fmtLogTime(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  const yearPrefix = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${yearPrefix}${d.getMonth() + 1}/${d.getDate()} ${hh}:${mi}`;
}

async function _openEventLogSheet() {
  const eventId = state.selectedEventId;
  if (!eventId) return;

  document.getElementById('event-log-sheet')?.remove();
  const overlay = document.createElement('div');
  overlay.id = 'event-log-sheet';
  overlay.className = 'c-overlay c-overlay--bottom c-overlay--action u-page-transition';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.innerHTML = `
    <div data-sheet class="p-app-shell__log-sheet u-animate-fade">
      <div data-sheet-handle class="c-sheet__handle c-sheet__handle--mid"><div class="c-sheet__grip"></div></div>
      <p class="p-app-shell__log-title">操作履歴</p>
      <div id="event-log-body" class="p-app-shell__log-body">
        <p class="p-app-shell__log-status">読み込み中...</p>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  const body = overlay.querySelector('#event-log-body');
  try {
    const r = await api.getEventLogs(eventId, 300);
    if (!r.ok) {
      body.innerHTML = `<p class="p-app-shell__log-status p-app-shell__log-status--error">${_escH(r.error || '取得に失敗しました')}</p>`;
      return;
    }
    const logs = Array.isArray(r.logs) ? r.logs : [];
    if (logs.length === 0) {
      body.innerHTML = `<p class="p-app-shell__log-status">まだ履歴がありません</p>`;
      return;
    }
    body.innerHTML = logs.map(l => `
      <div class="p-app-shell__log-row">
        <div class="p-app-shell__log-main">
          <p class="p-app-shell__log-action">${_escH(_logLabel(l.event))}</p>
          <p class="p-app-shell__log-user">${_escH(l.username || 'ゲスト')}</p>
        </div>
        <span class="p-app-shell__log-time">${_fmtLogTime(l.ts)}</span>
      </div>`).join('');
  } catch (_) {
    body.innerHTML = `<p class="p-app-shell__log-status p-app-shell__log-status--error">通信エラー</p>`;
  }
}
