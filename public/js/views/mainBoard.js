// ===== メインボード画面 =====
import { state } from '../state.js';
import { Components } from '../components.js';
import { staggerClass } from '../motion.js';
import { getSortedMissions, bindMissionInteractions } from '../modals/mission.js';
import { LABEL_CONFIG, PROPOSAL_CHARACTERS, REFLECT_LABELS, REFLECT_SKIP_MISSION_IDS, OUTCOME_CHOICES, EVENT_TYPES, ATTACH_ACCEPT } from '../constants.js';
import { characterFigureHtml, sleepBubbleHtml } from '../character.js';
import { calculateDaysLeft, formatEventPeriodLines, getArchiveSummary, getArchiveVenue, todayStr, submissionImages, submissionText, submissionSegments, getEventMainVisual, linkifyText, richTextHtml, getPillars, pillarIdsOf, pillarCategoryOf, canPromptPublicBasic, labelClearedStats, reflectShowsStruggle, goalQuestSteps, GOAL_SUMMARY_ID, isInitialTask, isAfterEventDates, taskReflectionCounts, archiveLastUpdated, taskShareState, countPublishableReflections } from '../utils.js';
import { redirectGoalQuest } from '../goalQuest.js';
import { editorFormatButtonsHtml, reflectEditorHtml } from '../clearEditor.js';
import { pillarCharacterFor, pillarCharHtml } from '../pillarChars.js';
import { archiveSocialHtml, archiveSocialCompactHtml, archiveSocialEnabled, refreshArchiveSocial, bindArchiveSocialOnce,
  captureArchiveSocialFocus, restoreArchiveSocialFocus } from '../archiveSocial.js';
import { isRichSubmission } from '../initialTasks.js';
import { bindArchiveInlineEditing, bindArchivePreviewTap, captureInlineEdits, restoreInlineEdits } from '../archiveInlineEdit.js';
import { renderMountainBg, renderMountainScrollWindow, initMountainPathSync,
  syncMountainBackdrop, captureBgLayer, restoreBgLayer } from '../mountainPath.js';
import { isDashboard, isPhoneFrame } from '../layoutMode.js';
import { logEvent } from '../logger.js';
import { lineageOf } from './lineage.js';
import {
  newScheduleCtx, scheduleCssVars, scheduleBodyHtml, scheduleCalendarHtml, bindScheduleBody, scrollScheduleToToday,
} from '../schedulePanel.js';

// ── ダッシュボード表示（タブレット・PC）の右列 ─────────────────────────
// 右列は「やること」と「カレンダー／ガント」を融合した1つの表示（2026-09-27）。
//   上の操作列（私の／みんなの・ラベル・並び替え）がカレンダーにもガントにも効く。
//   カレンダー … 月のカレンダー（実施日にタグ色の点）＋ 下にやることのカード。日付を押すとその日のカードに絞る
//   ガント     … 同じ絞り込み・並びの行で横バー
// ★初期表示は「カレンダー」、以後は最後に選んだものを覚える（ユーザー単位の localStorage）。
//   以前の値 'list'（やること単独の表示）はカレンダーに読み替える
// ★スケジュールの表示の状態（表示中の月・開催日の編集中の作業コピー）と、絞り込んだ日は
//   イベントごとにモジュールで持つ（SSE の再描画で失わない。アーカイブの開閉と同じ考え方）。
const BOARD_PANEL_VIEWS = ['calendar', 'gantt'];
// ★スマホの下部パネル（#mainboard-bottom-panel）の上端の位置。画面の高さに対する割合（0＝画面の上端）。
//   ★パネルの位置を変えるときはこの2つを直す（マークアップの初期位置もここから作る）。
//   ★たたんだときの位置を変えたら、mountainPath.js の BOTTOM_PAD（いちばん下のマスの高さ）も合わせる
//   たたんだとき：大きくすると山（プログレスマップ）が広く見え、小さくするとやることの一覧が広くなる
//   ★展示用のスマホ表示（phone.html の枠の中）だけ少し下げる（2026-11-28。縦型の展示用ディスプレイで、
//     上のお知らせのカードと下部パネルのあいだが詰まって見えたため）。ふつうのスマホは 0.48 のまま
const PANEL_COLLAPSED_RATIO = isPhoneFrame() ? 0.55 : 0.48;
//   上へ引き上げたとき（一覧を読むための位置）
const PANEL_EXPANDED_RATIO  = 0.22;
const _scheduleCtxByEvent = new Map();
const _boardFilterDateByEvent = new Map();   // カレンダーで選んだ日（イベントごと。もう一度押すと解除）
let _boardPanelShownFor = null;   // 右列を最後に描いた「イベント:表示」。変わったら今日へ送る

function _boardPanelKey() {
  return `evecre:boardPanelView:v1:${state.currentUser?.id || ''}`;
}

function _boardPanelView() {
  if (BOARD_PANEL_VIEWS.includes(state.boardPanelView)) return state.boardPanelView;
  let saved = null;
  try { saved = localStorage.getItem(_boardPanelKey()); } catch (_) { /* プライベートブラウズなど */ }
  state.boardPanelView = BOARD_PANEL_VIEWS.includes(saved) ? saved : 'calendar';
  return state.boardPanelView;
}

/** カレンダーで選んだ日を外す（右列の「× 解除」から呼ぶ） */
export function clearBoardFilterDate() {
  _boardFilterDateByEvent.delete(state.selectedEventId);
  state.render();
}

/** 右列の表示を切り替える（右列のセグメント・日付チップ・スマホのシートの入口から呼ぶ） */
export function setBoardPanelView(view) {
  if (!BOARD_PANEL_VIEWS.includes(view)) return;
  if (state.boardPanelView === view) return;
  state.boardPanelView = view;
  try { localStorage.setItem(_boardPanelKey(), view); } catch (_) { /* 覚えられなくても動く */ }
  logEvent('board_panel_switched', { view });
  state.render();
}

// ── 通知スワイプ削除 ─────────────────────────────────────
// モジュールロード時に一度だけ登録。document 全体にデリゲート。
;(() => {
  let _sw = null; // { row, card, id, startX, startY, swiping }

  document.addEventListener('touchstart', e => {
    const row = e.target.closest('.notif-swipe-row');
    if (!row) { _sw = null; return; }
    _sw = {
      row,
      card:   row.querySelector('.p-notification__swipe-card'),
      id:     row.dataset.notifId,
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      swiping: false,
    };
  }, { passive: true });

  document.addEventListener('touchmove', e => {
    if (!_sw) return;
    const dx = e.touches[0].clientX - _sw.startX;
    const dy = Math.abs(e.touches[0].clientY - _sw.startY);

    // 縦スクロールが主体ならスワイプキャンセル
    if (!_sw.swiping && dy > Math.abs(dx)) { _sw = null; return; }

    if (dx < 0) {
      _sw.swiping = true;
      _sw.card.style.transition = 'none';
      _sw.card.style.transform  = `translateX(${dx}px)`;
      e.preventDefault();
    }
  }, { passive: false });

  document.addEventListener('touchend', e => {
    if (!_sw) return;
    const dx = e.changedTouches[0].clientX - _sw.startX;
    const { row, card, id } = _sw;
    _sw = null;

    if (dx < -80) {
      // 閾値を超えたら削除アニメーション → API 呼び出し
      card.style.transition = 'transform 0.22s ease';
      card.style.transform  = 'translateX(-110%)';
      setTimeout(() => {
        row.style.transition  = 'max-height 0.22s ease, opacity 0.22s ease, margin-bottom 0.22s ease';
        row.style.maxHeight   = row.offsetHeight + 'px';
        row.style.overflow    = 'hidden';
        requestAnimationFrame(() => {
          row.style.maxHeight    = '0';
          row.style.opacity      = '0';
          row.style.marginBottom = '0';
        });
        setTimeout(() => window._app?.deleteNotification(id), 240);
      }, 220);
    } else {
      // スナップバック
      card.style.transition = 'transform 0.2s ease';
      card.style.transform  = 'translateX(0)';
    }
  }, { passive: true });
})();

/**
 * メインボード画面をレンダリングする
 * @param {HTMLElement} container
 */
export function renderMainBoard(container) {
  // ★初期クエスト：目的・企画の詳細に一度入ったのに書かずに抜けた人は、ボードを出さず詳細から始める（goalQuest.js）
  if (redirectGoalQuest()) return;
  const p = state.events.find(x => x.id === state.selectedEventId);
  if (!p) {
    // イベントが見つからない場合：データ再取得を試み、それでも無ければ HOME へ
    console.warn('renderMainBoard: event not found in state.events', {
      selectedEventId: state.selectedEventId,
      eventsCount: state.events.length,
      eventIds: state.events.map(x => x.id),
    });
    // 一度だけ再取得を試みる（既に試み済みでなければ）
    if (!state._mainBoardReloadAttempted) {
      state._mainBoardReloadAttempted = true;
      state.silentReloadEvents?.();
      // 再取得後 setTimeout で再レンダリング、それでも見つからなければ HOME
      setTimeout(() => {
        const found = state.events.find(x => x.id === state.selectedEventId);
        if (!found) {
          state._mainBoardReloadAttempted = false;
          state.setView('HOME');
        }
      }, 500);
      // ローディング表示
      container.innerHTML = `
        <div class="p-main-board p-main-board--loading">
          <p class="p-main-board__loading">読み込み中…</p>
        </div>`;
      return;
    }
    state._mainBoardReloadAttempted = false;
    return state.setView('HOME');
  }
  // イベントが見つかったらフラグをクリア
  state._mainBoardReloadAttempted = false;

  // 山登りパスのスクロール位置を再レンダリングをまたいで保持（SSE 再描画で飛ばさない。
  // 初回は null → 最上部＝道の先端のまま）
  const _mountainScrollTop = document.getElementById('mountain-path-scroll')?.scrollTop ?? null;

  // ★イベントが変わったら、パネルとアナウンスの開閉をリセットする。
  //   どちらもモジュール変数で保持しており、イベントを跨いで残ってしまう。
  if (_panelStateEventId !== state.selectedEventId) {
    _panelStateEventId = state.selectedEventId;
    _missionPanelExpanded = false;
    _announceExpanded = false;
    _panelReturnFrom = null;
  }

  // ★タスク完了の演出（1回きり）。submitMissionClear が status:'cleared' の
  //   ときだけ立てる。ここでは読むだけで、消費（フラグ倒し）は配線の最後に行う
  //   （HTML 構築で renderMountainBg に渡す必要があるため）。
  const celebrate = !!state.mountainCelebrate;
  // 演出中はパネルを通常位置へ戻す。70% まで上がったままだと山が見えず、
  // マスが色づくところを見せられない。
  if (celebrate) collapseMissionPanel();

  const isMain = state.mainBoardTab === 'MAIN';
  // ★広い画面（タブレット・PC）では2列のダッシュボード表示（左＝山と提案／右＝やること・カレンダー・ガント）。
  //   スマホの DOM は変えない（分岐はここと _renderDashboardMain だけ）
  const dash = isDashboard();
  // ★右列のスクロール位置を描き直しをまたいで保つ（SSE で一覧の先頭に戻さない）
  const _panelScroll = dash && isMain ? _captureBoardPanelScroll() : null;
  // MAIN タブはページ自体をスクロールさせない（上部＝山スクロール／下部＝提案・タスクパネル）。
  // ARCHIVE / NOTIFICATIONS は従来どおり <main> のページスクロール。
  const mainLayout = isMain ? _renderMainTab(p) : null;

  // ★背景は <img> が 200 個近くある。innerHTML の差し替えで作り直すと毎回すべて
  //   再デコードされ、SSE のたびに一瞬白くなる。中身が同じなら DOM ごと使い回す。
  captureBgLayer();
  // ★アーカイブの編集モードで書いている途中の欄を、描き直しで消さない（archiveInlineEdit.js）
  captureInlineEdits();
  captureArchiveSocialFocus();

  container.innerHTML = `
    <div class="p-main-board ${isMain ? 'p-main-board--fixed' : 'p-main-board--scroll'}${dash ? ' p-main-board--dashboard' : ''}">
      <!-- standalone（ホーム画面から起動）ではステータスバー領域にコンテンツが潜るため、
           safe-area 分の余白を足す。ブラウザ表示では env() が 0 なので見た目は変わらない。 -->
      <!-- ヘッダー＋タブ。★js-mountain-sticky は mountainPath.js が山の上端を
           合わせるための目印（以前は Tailwind の .sticky を掴んでいた）。
           スタイル: public/css/layout/_header.css の .l-header-stack -->
      <div class="l-header-stack js-mountain-sticky">
        ${Components.Header(p, { compact: dash, trailing: isMain ? mainLayout.dateChipHtml : '' })}
      </div>
      <!-- ★広い画面：タブ・フィードバック・設定・通知は左端の列に並べる（layout/_rail.css） -->
      ${dash ? Components.BoardRail(p, state.mainBoardTab) : ''}
      <!-- 山ビジュアルの背景レイヤー（ヘッダー下〜画面全体。コンテンツ(z-10)の裏側）
           ★アーカイブ・通知タブでも山は出したままにする（タブを移っても同じ場所に
             居る感じを保つため）。ただし backdrop モードで、白いベールを重ねて
             マス（道）は出さない。 -->
      ${renderMountainBg(p, { celebrate, backdrop: !isMain })}
      ${Components.VerifyBanner() ? `<div class="p-main-board__layer">${Components.VerifyBanner()}</div>` : ''}
      ${isMain && dash ? _renderDashboardMain(p, mainLayout) : isMain ? `
        <!-- 上部固定：日付チップ・お知らせ・各バナー（スクロールしない） -->
        <div class="p-main-board__layer">${mainLayout.pinnedAux}</div>
        <!-- 山スクロール窓（透明・上部領域を占める）。ここのスクロールで山を遡れる -->
        ${renderMountainScrollWindow(p)}
        <!-- 下部パネル：提案＋やること一覧（独立スクロール・上ドラッグで拡大） -->
        <!-- id は mission-panel と衝突させないこと（modals/mission.js の作成モーダル内部パネルが
             その id を使っており、被せるとモーダルのスライドインが壊れて白画面になる） -->
        <div id="mainboard-bottom-panel" class="l-bottom-panel" style="top:${PANEL_COLLAPSED_RATIO * 100}vh">
          <!-- ★提案キャラクターはスクロール領域の外。上へはみ出して波に重なるため -->
          ${mainLayout.proposalsRow}
          <div data-mpanel-body class="l-bottom-panel__body">
            ${mainLayout.bottomPanelInner}
          </div>
        </div>
      ` : `
        <main class="p-main-board__page u-no-scrollbar${state.mainBoardTab === 'ARCHIVE' && archiveSocialEnabled(p) ? ' p-main-board__page--with-side' : ''}">
          ${state.mainBoardTab === 'ARCHIVE' ? _renderArchiveTab(p) : ''}
          ${state.mainBoardTab === 'NOTIFICATIONS' ? _renderNotificationsTab(p) : ''}
        </main>
      `}
      ${state.mainBoardTab === 'MAIN' && state.canManageCurrentEvent() ? `
        <button type="button" onclick="window._app.openMissionModal()" data-log="mission_add_open" data-coach="fab"
          class="l-fab l-fab--primary${dash ? '' : ' l-fab--above-nav'}" aria-label="タスクを作成">
          <span class="c-icon" style="--icon:url('/images/icon/icon-home-plus.svg');--icon-size:28px" aria-hidden="true"></span>
        </button>` : ''}
      <!-- ★スマホ：ボトムナビ（メインボード／アーカイブ／通知）。中身の上に重ねる（下に余白は足さない） -->
      ${dash ? '' : Components.BottomNav(p, state.mainBoardTab)}
    </div>`;

  // ★配線より先に戻す。実測する対象を入れ替えないため。
  //   タブをまたいでも、他のページから戻ってきても、背景の DOM は使い回す
  //   （署名が同じなら）。これが無いと戻るたびに背景が遅れて現れる。
  restoreBgLayer();
  // ★今 DOM に居る背景を改めて退避しておく。次にこの画面を離れたあとも
  //   参照が生き残り、戻ってきたときに読み込み済みの絵をそのまま出せる。
  captureBgLayer();

  if (state.mainBoardTab !== 'MAIN') {
    // 背景として見せるだけ。スクロール窓もマスも無いので軽い配線で足りる。
    // ★アーカイブだけ、読み進めるのに合わせて山頂から麓へ下りる（2026-11-09。通知タブは動かさない）
    syncMountainBackdrop({ scroll: state.mainBoardTab === 'ARCHIVE' });
    // ★アーカイブ上部（.p-archive__head）を貼り付ける位置＝ヘッダー＋タブの高さ（safe-area 込み）
    const stack = container.querySelector('.js-mountain-sticky');
    if (stack) container.querySelector('.p-main-board')?.style.setProperty('--board-stack-h', `${stack.offsetHeight}px`);
    // ★アーカイブ上部（.p-archive__head）の高さ。記録へ送るとき、その裏に隠れないようにする（scroll-margin-top）
    const ahead = container.querySelector('.p-archive__head');
    if (ahead) container.querySelector('.p-main-board')?.style.setProperty('--archive-head-h', `${ahead.offsetHeight + 8}px`);
  }

  if (state.mainBoardTab === 'ARCHIVE') {
    restoreInlineEdits();
    // いいね・コメントの箱：入力中のフォーカスを戻し、控えが古ければ取り直す（箱の中身だけ差し替える）
    restoreArchiveSocialFocus();
    bindArchiveSocialOnce();
    refreshArchiveSocial(p);
    // ★管理者でないメンバーも、自分が完了した／担当のタスクの欄だけは書ける（state.archiveInlineActive）
    if (state.archiveInlineActive) bindArchiveInlineEditing(container);
    if (!state.archiveEditing) bindArchivePreviewTap(container);
    _focusArchiveMission();
  }
  // ★セグメンテッドコントロールのつまみを滑らせる（私の／みんなのやること・通知タブの絞り込み・アーカイブのプレビュー｜編集）
  Components.segmentedSettle();

  if (state.mainBoardTab === 'MAIN') {
    // ★パネルの配線を先に行う。パネルの top はこの中で確定するので、
    //   逆順にすると山側が「まだ初期値のままのパネル位置」で遠近の基準帯を
    //   測ってしまう（マスの大きさと初期スクロール位置がずれる）。
    // ★ダッシュボード表示には下部パネルが無い（右列）。代わりに右列を配線する
    if (dash) { _syncCalSide(container); _bindDashboardPanel(container, p, _panelScroll); }
    else _initMissionPanelGesture();
    // 背景レイヤーの位置合わせ・スクロール同期を配線。
    // ★演出中は復元位置を捨てて null（＝_initialScrollTop）にする。
    //   いちばん新しいマスを「見えている帯」に入れるロジックが既にあるので、
    //   これだけで「一番上のマスを映す」が満たせる。
    initMountainPathSync(celebrate ? null : _mountainScrollTop);
    // 演出は1回きり。ここで消費する（次の SSE 再描画で再生されないように）
    if (celebrate) state.mountainCelebrate = false;
    // ★キャラクターの一度きりの演出も同じ扱い。HTML を組む時点では立っている
    //   必要があるので、消費するのは描画が終わったこの位置。
    state.charactersIntro = false;
    state.proposalsRevealed = false;
    _checkMissionDeadlineNotifications(p.missions || []);
    // タスクカード：タップ＝完了モーダル（inline onclick）、管理者長押し＝編集/削除メニュー
    bindMissionInteractions(container, p, { useInlineTap: true });
  }
}

/**
 * アーカイブのそのタスクの記録までスクロールして、2秒だけ光らせる。
 * 目次のタップ（jumpToArchiveEntry）と、完了の通知からの遷移（_focusArchiveMission）で共用する。
 * ★見つからないときは何もしない（未完了に戻された／削除された／概要欄のタスクは並ばない）。
 * ★`document.querySelectorAll` から探す。タスクIDは数字で始まるものがあり、
 *   セレクタに直接埋めると escape の扱いが面倒になる（通知のまとめと同じ方式）。
 */
// 光らせている記録。★モジュールで持つ（SSE などで描き直されても、2秒のあいだは光ったまま）
let _archiveFocus = { id: null, until: 0 };
const ARCHIVE_FOCUS_MS = 2000;

function _scrollToArchiveEntry(id) {
  const el = [...document.querySelectorAll('.p-archive__entry')].find(x => x.dataset.missionId === id);
  if (!el) return false;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  // どれの話か分かるように少しだけ光らせる（2秒で戻す）
  _archiveFocus = { id, until: Date.now() + ARCHIVE_FOCUS_MS };
  el.classList.add('is-focused');
  setTimeout(() => {
    if (_archiveFocus.id === id) _archiveFocus = { id: null, until: 0 };
    [...document.querySelectorAll('.p-archive__entry.is-focused')].forEach(x => x.classList.remove('is-focused'));
  }, ARCHIVE_FOCUS_MS);
  return true;
}

function _isArchiveFocused(id) {
  return _archiveFocus.id === id && Date.now() < _archiveFocus.until;
}

/** 目次のタップ */
export function jumpToArchiveEntry(id) {
  _scrollToArchiveEntry(id);
}

/**
 * 完了の通知から来たとき、アーカイブのそのタスクの記録まで送って光らせる。
 * ★一度きり。`state.archiveFocusMissionId` を**ここで消費する**。
 *   消さないと SSE の再描画のたびにスクロールが飛ぶ。
 */
function _focusArchiveMission() {
  const id = state.archiveFocusMissionId;
  if (!id) return;
  state.archiveFocusMissionId = null;
  if (_scrollToArchiveEntry(id)) _playArchiveLanding(id);
}

// 振り返りを保存したあとの着地（2026-11-07。指示書B §7-3）。書いたものが記録として並んだ姿を見せる。
// ★一度だけ。モジュールで持ち、DOM にクラスを足すだけにする（描き直しのテンプレートには入れない＝ SSE で再発火しない。
//   _archiveOpenRows と同じ方式）。動かすのは着地した記録だけ。
// ★動き（位置・scale・opacity）だけで作る。火の粉（完了の2択で「祝う」もの）は使わない＝完了は祝う、着地は収まる
let _archiveLanding = null;   // { id, wasRecorded }

/** missionReflect.js が保存の直後に呼ぶ。wasRecorded＝保存の前から「振り返り」に数えられていたか */
export function setArchiveLanding(id, wasRecorded) {
  _archiveLanding = { id, wasRecorded: !!wasRecorded };
}

function _playArchiveLanding(id) {
  const landing = _archiveLanding;
  if (!landing || landing.id !== id) return;
  _archiveLanding = null;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const el = [...document.querySelectorAll('.p-archive__entry')].find(x => x.dataset.missionId === id);
  if (el) {
    el.classList.add('is-landing');
    el.addEventListener('animationend', () => el.classList.remove('is-landing'), { once: true });
  }
  // 「振り返り」が1つ増えたなら、数字を1つ前から上げる
  const stat = document.querySelector('[data-archive-stat="records"]');
  const num = stat?.firstChild;
  const now = parseInt(num?.nodeValue, 10);
  if (landing.wasRecorded || !num || !(now > 0)) return;
  num.nodeValue = String(now - 1);
  setTimeout(() => {
    if (!document.contains(stat)) return;
    num.nodeValue = String(now);
    stat.classList.add('is-bump');
    stat.addEventListener('animationend', () => stat.classList.remove('is-bump'), { once: true });
  }, 450);
}

// 下部パネル（提案＋やること一覧）の開閉状態。再レンダリングをまたいで保持する。
let _missionPanelExpanded = false;

// ★どのイベントの開閉状態かを覚えておく。
//   _missionPanelExpanded はモジュール変数なので、イベントを跨いでも残る。
//   前のイベントでパネルを上げたまま新しいイベントを作ると、初めて開いた
//   ボードがいきなり展開済みで出てくる（山が見えない）。イベントが変わったら
//   必ず閉じた状態から始める。
let _panelStateEventId = null;

// アナウンスが2件以上あるときの「他N件」を開いているか。
// ★モジュール変数で保つ（_missionPanelExpanded と同じ方式）。ローカル変数や
//   DOM の style だけで持つと、SSE の再描画のたびに勝手に畳まれてしまう。
let _announceExpanded = false;
export function toggleAnnounceList() {
  _announceExpanded = !_announceExpanded;
  state.render();
}

// 下部パネルのスワイプ配線（つまみは廃止。パネル本体が兼ねる）。
//
// ★スワイプとスクロールを1つの領域で両立させるのが肝。指を下ろした時点では
//   どちらの操作か決まらないので、最初の数 px の向きと scrollTop で決める：
//
//   | パネル | 指の向き | scrollTop | 動作                         |
//   |--------|----------|-----------|------------------------------|
//   | 通常   | ↑ 上     | —         | パネルを展開の位置まで上げる |
//   | 展開   | ↑ 上     | —         | 通常スクロール（触らない）   |
//   | 展開   | ↓ 下     | 0         | パネルを通常位置へ戻す       |
//   | 展開   | ↓ 下     | >0        | 通常スクロール（触らない）   |
//
// ★一度 'scroll' と決めたらそのジェスチャの間は二度とパネルを動かさない
//   （途中で奪うと、スクロールしている最中に急にパネルが飛ぶ）。
// ★touchmove は { passive:false }。preventDefault しないと、パネルを
//   動かしながら裏の一覧もスクロールしてしまう。
function _initMissionPanelGesture() {
  const panel = document.getElementById('mainboard-bottom-panel');
  const body  = panel?.querySelector('[data-mpanel-body]');
  // ★スクロールするのはパネルの本体ではなく一覧だけ（2026-10-25。「私の／みんなの」とラベルの行は固定）。
  //   指の受け口はパネルの本体のまま、「上端か」は一覧のスクロール位置で見る
  const list  = body?.querySelector('.p-main-board__mission-list');
  if (!panel || !body || !list) return;

  const vh = window.innerHeight || 640;
  // ★位置はファイル冒頭の PANEL_COLLAPSED_RATIO / PANEL_EXPANDED_RATIO で変える
  const collapsedTop = Math.round(vh * PANEL_COLLAPSED_RATIO);
  const expandedTop  = Math.round(vh * PANEL_EXPANDED_RATIO);
  const setTop = (v) => { panel.style.top = v + 'px'; };
  // ★transition はインラインで付け外しする（CSS に常時置かない）。
  //   常時付けておくと、SSE の再描画のたびにパネルが初期位置から今の位置へ
  //   毎回スライドして見える（innerHTML ごと作り直しているため）。
  const SNAP = 'top .28s cubic-bezier(.22,.61,.36,1)';

  // ★キャラクターの表示状態。「消えている状態」と「消える動き」は別クラス。
  //   状態にアニメーションを持たせると、SSE の再描画のたびに動きが再生されて
  //   上げっぱなしのパネルでチラつく（_character.css のコメント参照）。
  //   ★クラスを付けるのはパネルではなく提案コンテナ。project レイヤの CSS は
  //     .p- で始まるセレクタしか書けない規約のため（scripts/checkFlocss.mjs）。
  //   ★提案は管理者にしか描画されないので、要素が無いことは普通にありうる。
  const CHAR_ANIM_MS = 700;   // stagger + duration より十分長く取る
  let charAnimTimer = null;
  const setCharState = (expanded, animate) => {
    const box = panel.querySelector('.p-main-board__proposals');
    if (!box) return;
    box.classList.toggle('is-expanded', expanded);
    box.classList.remove('is-sinking', 'is-rising');
    clearTimeout(charAnimTimer);
    if (!animate) return;
    box.classList.add(expanded ? 'is-sinking' : 'is-rising');
    charAnimTimer = setTimeout(() => box.classList.remove('is-sinking', 'is-rising'), CHAR_ANIM_MS);
  };
  setCharState(_missionPanelExpanded, false);

  if (_panelReturnFrom !== null) {
    // タスク完了の演出：上がっていた位置から通常位置へ滑らせて戻す。
    // 再描画で DOM は作り直されているので、まず元の位置に置いてから animate する。
    setTop(_panelReturnFrom);
    void panel.offsetHeight;          // ここで一度レイアウトさせないと transition が走らない
    panel.style.transition = SNAP;
    setTop(collapsedTop);
    // タスク完了でパネルが戻る＝キャラも戻ってくる
    setCharState(false, true);
    _panelReturnFrom = null;
  } else {
    panel.style.transition = '';
    setTop(_missionPanelExpanded ? expandedTop : collapsedTop);
  }

  // 指の移動が閾値を超えたら「スワイプだった」とみなし、次の click を1回だけ
  // 握り潰す。★これが無いと、パネルを上げた指の真下にあったタスクカードが
  // そのまま開いてしまう（touchend の後に click が発火するため）。
  const TAP_SLOP = 10;
  let swallowClick = false;
  panel.addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  let startY = 0, startTop = 0, mode = null, moved = 0;

  const down = (y) => {
    startY = y;
    startTop = parseFloat(panel.style.top) || collapsedTop;
    mode = null;
    moved = 0;
    panel.style.transition = 'none';   // 指に貼り付けて動かす（遅れて追従させない）
  };

  const move = (y) => {
    const dy = y - startY;
    moved = Math.max(moved, Math.abs(dy));

    if (mode === null) {
      // 向きが定まるまでは何もしない（1〜2px のブレで誤判定しないため）
      if (Math.abs(dy) < 4) return false;
      const up = dy < 0;
      if (!_missionPanelExpanded && up) mode = 'panel';           // 通常 → 上げる
      else if (_missionPanelExpanded && !up && list.scrollTop <= 0) mode = 'panel'; // 上端で下へ → 戻す
      else mode = 'scroll';
    }
    if (mode !== 'panel') return false;

    setTop(Math.max(expandedTop, Math.min(collapsedTop, startTop + dy)));
    return true;   // 呼び出し側が preventDefault する
  };

  const up = () => {
    if (mode === 'panel') {
      panel.style.transition = SNAP;
      const cur = parseFloat(panel.style.top) || collapsedTop;
      const wasExpanded = _missionPanelExpanded;
      _missionPanelExpanded = cur < (collapsedTop + expandedTop) / 2;
      setTop(_missionPanelExpanded ? expandedTop : collapsedTop);
      // ★状態が変わったときだけ動かす。同じ位置へスナップし直しただけなら
      //   キャラは動かさない（指を離すたびに出入りすると鬱陶しい）。
      setCharState(_missionPanelExpanded, _missionPanelExpanded !== wasExpanded);
      if (moved > TAP_SLOP) swallowClick = true;
    }
    mode = null;
  };

  body.addEventListener('touchstart', e => down(e.touches[0].clientY), { passive: true });
  body.addEventListener('touchmove', e => {
    if (move(e.touches[0].clientY)) e.preventDefault();
  }, { passive: false });
  body.addEventListener('touchend', up);
  body.addEventListener('touchcancel', up);

  // PC の確認用。ホイールは通常スクロールのままで、ドラッグだけ拾う。
  body.addEventListener('mousedown', e => {
    down(e.clientY);
    const mm = ev => { if (move(ev.clientY)) ev.preventDefault(); };
    const mu = () => { up(); document.removeEventListener('mousemove', mm); document.removeEventListener('mouseup', mu); };
    document.addEventListener('mousemove', mm);
    document.addEventListener('mouseup', mu);
  });
}

// 完了の演出で「どの位置から通常位置へ戻すか」。null なら戻す動きは無し。
// ★再描画で DOM ごと作り直されるため、元の位置を数値で持っておかないと
//   アニメーションの開始点が失われる（いきなり通常位置で描かれてしまう）。
let _panelReturnFrom = null;

/**
 * タスク完了の演出：パネルを通常位置へ戻す。
 * ★山側のスクロールとマスのアニメーションは mountainPath.js が持つ。
 *   ここはパネルの位置だけを戻し、山が見える状態を作る役。
 * ★上がっていなければ何もしない（動く必要がない）。
 */
export function collapseMissionPanel() {
  if (!_missionPanelExpanded) return;
  _panelReturnFrom = parseFloat(document.getElementById('mainboard-bottom-panel')?.style.top)
    || Math.round((window.innerHeight || 640) * PANEL_EXPANDED_RATIO);
  _missionPanelExpanded = false;
}

// ===== メインタブ =====
// ===== 提案キャラクター =====
/**
 * 提案ボックス1体ぶんの HTML。提案あり／生成中／更新待ち で共用する。
 *
 * ★見た目の状態は修飾クラス1つで切り替える（p-char--ready / --meeting / --sleeping）。
 *   目の動きも登場も、実体は CSS アニメーション（object/project/_character.css）。
 *   ★JS のタイマーで目を動かさないこと。0.5CPU 環境で3体ぶんの setInterval が
 *     回り続けることになり、山のスクロール（60fps 前提）を確実に削る。
 * ★「たまに瞬きする」「タイミングをずらす」は、3体の周期を互いに素な秒数
 *   （5.7s / 6.9s / 8.3s）にすることで実現している。乱数を使わずに永久にずれ続ける。
 *
 * @param {{id:string, body:string, iris:string}} ch  PROPOSAL_CHARACTERS の1体
 * @param {number} idx  左からの位置（登場アニメの遅延に使う）
 * @param {{state:string, badge:boolean, onClick?:string, inner:string, help?:string}} opt
 */
function _characterBoxHtml(ch, idx, opt) {
  // ★タップはキャラ全体で受ける。文字は体の内側の狭い範囲にしか無いので、
  //   そこだけを当たり判定にすると「キャラを押したのに反応しない」になる。
  //   ヘルプボタンは showProposalHelp が stopPropagation するので競合しない。
  // ★押せる箱は role="button"（中に「?」のボタンがあるので <button> にはできない）。Enter / Space は main.js が拾う
  const tap = opt.onClick ? ` onclick="${opt.onClick}" role="button" tabindex="0"` : '';
  return `
    <div class="p-main-board__proposal p-char p-char--${ch.id} p-char--${opt.state}"
      style="--char-index:${idx}"${tap}>
      <!-- ★体と目のマークアップは character.js が組む（HOME のひとことと共用）。
           体は専用の要素に敷く。箱そのものに背景を置くと、箱が担う
           「パネル操作での出入り」と体の呼吸／弾みが同じ transform を奪い合う。 -->
      ${characterFigureHtml(ch, { closedEyes: opt.state === 'sleeping' })}
      ${opt.state === 'sleeping' ? sleepBubbleHtml() : ''}
      ${opt.badge ? `<img class="p-char__badge" src="/images/icon/icon-suggest.svg" alt="" aria-hidden="true">` : ''}
      <div class="p-main-board__proposal-body">${opt.inner}</div>
      ${opt.help ? `
        <button type="button" onclick="${opt.help}"
          class="p-main-board__proposal-help" aria-label="この提案について">
          <img src="/images/icon/icon-help.svg" class="p-main-board__proposal-help-icon" alt="">
        </button>` : ''}
    </div>`;
}

// ===== ダッシュボード表示（タブレット・PC）のメインタブ =====
// 左列：日付チップ・お知らせ・バナー／山のスクロール窓／提案キャラ（スマホと同じ部品を縦に並べる）
// 右列：やること×カレンダー／ガント（上の操作列は共通。中身だけ独立スクロール）
// ★山の背景（#mountain-bg）は position:fixed のまま、CSS で左列の位置と幅に合わせる
//   （object/project/_board-dashboard.css）。--art-unit は measure() が実測するので景色は同じ。
// ★提案キャラの行は data-mountain-veil を持つ。山の遠近の基準帯はここで終わる
//   （スマホで下部パネルが担っている役目。mountainPath.js の _panelVeilTop）。
// 目的のボックス（2026-09-28。2026-10-02 からスマホにも出す）。
// 置き場所：広い画面＝右列のカレンダーの上／スマホ＝上部固定領域のバナー類の先頭（柱の進み具合の上）。
// ★目的は初期タスク def-1 の提出内容（目的リマインドのモーダルと同じ読み方）。
//   決まっていれば本文を出し、まだなら決めるよう促す。def-1 が消されていて目的も無ければ何も出さない。
// ★押すと def-1 のタスク詳細へ（書く・直す場所はそこ。イベント設定・アーカイブからも書ける）。
// ★柱を立てる入口はこの箱の中（2026-10-02）。目的が決まっていて、柱がまだ無く、管理者のときだけ。
//   目的も柱も未設定なら、目的（決めるよう促す）だけを出す（柱を立てる基準が無いため）。
// ★訴えかけ（「目的を見失っていませんか」など）にしないこと。入口を置くだけ。
// ★外側は div。中に押せるもの（目的・柱を立てる）が2つあるので、button を入れ子にしない。
const PURPOSE_MISSION_ID = 'def-1';
function _purposeBoxHtml(p, { compact = false } = {}) {
  const text = submissionText(p.clearedData?.[PURPOSE_MISSION_ID]);
  const mission = (p.missions || []).find(m => m.id === PURPOSE_MISSION_ID);
  if (!text && !mission) return '';
  const open = mission ? `onclick="window._app.openMissionDetail('${PURPOSE_MISSION_ID}')"` : '';
  const cls = `p-purpose${text ? '' : ' p-purpose--empty'}${compact ? ' p-purpose--compact' : ''}`;
  if (!text) {
    return `
      <div class="${cls}">
        <button type="button" class="p-purpose__main" ${open} data-log="purpose_box_define">
          <span class="p-purpose__body">
            <span class="p-purpose__label">目的がまだ決まっていません</span>
            <span class="p-purpose__text">迷ったときに立ち帰る軸を決めましょう</span>
          </span>
          <span class="p-purpose__cta">目的を決める</span>
        </button>
      </div>`;
  }
  const askPillars = state.canManageCurrentEvent() && getPillars(p).length === 0;
  return `
    <div class="${cls}">
      <button type="button" class="p-purpose__main" ${open} data-log="purpose_box_open"${mission ? '' : ' disabled'}>
        <span class="p-purpose__body">
          <span class="p-purpose__label">このイベントの目的</span>
          <span class="p-purpose__text">${_esc(text)}</span>
        </span>
      </button>
      ${askPillars ? `
        <button type="button" onclick="window._app.openPillarEdit('board_cta')" data-log="pillar_cta" class="p-purpose__pillar-cta">
          <span class="p-purpose__pillar-body">
            <span class="p-purpose__pillar-title">柱を立てる</span>
            <span class="p-purpose__pillar-text">大事にすることを3つ決めましょう</span>
          </span>
          <span class="c-icon c-icon--right p-purpose__pillar-arrow" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:16px" aria-hidden="true"></span>
        </button>` : ''}
    </div>`;
}

// ===== 柱ごとの進み具合（2026-10-02。この機能の本体）=====
// ★目的は1つの文章だと偏りが見えない。柱に分けて「どこが手薄か」を**ただ見せる**。訴えかけ・説教の文言を足さないこと。
// ★柱の名前を省略しない（名前が毎回目に入ることが、目的を見失わせない仕掛けそのもの。長ければ折り返す）。
// ★バーは割合（完了 / 全件）。件数で描くと母数の違いで印象が歪む。
// ★★0件（タスクすら立っていない）は 0%（着手前）と別の見た目にする。文字「0件」を警告色で出す。
//   柱として掲げたのに誰も具体化していない＝迷子が起きている兆候で、0% より深刻。
// ★畳まない（見出しも開閉も持たない。2026-10-13 に3列のキャラ＋細いバーへ詰めた）。振り返り欄は畳まれていて入力0件だった前例がある。
// ★柱は順番のキャラ（1つ目 mizu・2つ目 mori・3つ目 iwa）で見せ、バーもそのキャラの色で塗る（pillarChars.js と同じ対応）。
// ★名前は省略しない（長ければ折り返す）。
// ★行のタップでその柱のタスクに絞り込む（見えるだけで終わらせない）。
// ★集計は p.missions を1周するだけ（柱の数だけ filter を回さない。0.5CPU 環境）。
//   一覧に出ていない完了済みのタスクも数える（一般メンバーには完了済みが一覧に出ないため、表示用の一覧からは数えない）
function _pillarStats(p, pillars) {
  const stats = new Map(pillars.map(x => [x.id, { total: 0, done: 0 }]));
  for (const m of p.missions || []) {
    // ★複数の柱にまたがるタスクは、それぞれの柱に1件ずつ数える（2026-10-02）。存在しない id は数えない
    const ids = Array.isArray(m.pillarIds) ? m.pillarIds : (m.pillarId ? [m.pillarId] : []);
    for (const id of new Set(ids)) {
      const st = stats.get(id);
      if (!st) continue;
      st.total++;
      if (m.status === 'cleared') st.done++;
    }
  }
  return stats;
}

function _pillarBoardHtml(p, extraClass = '') {
  const pillars = getPillars(p);
  if (!pillars.length) return '';
  const stats = _pillarStats(p, pillars);
  const active = state.missionFilterPillar;
  const cols = pillars.map((x, i) => {
    const ch = pillarCharacterFor(x, i);   // ★キャラは柱の区分で決まる（区分の無い古い柱は順番）
    const st = stats.get(x.id);
    const empty = st.total === 0;
    const pct = empty ? 0 : Math.round((st.done / st.total) * 100);
    const on = active === x.id;
    return `
      <button type="button" onclick="window._app.setMissionFilterPillar('${_esc(x.id)}')" data-log="pillar_row_tap"
        aria-pressed="${on}" class="p-pillar-board__col p-pillar-board__col--${ch.id}${on ? ' is-active' : ''}${empty ? ' is-empty' : ''}">
        <img class="p-pillar-board__char" src="/images/character/character-${ch.id}.svg" alt="" aria-hidden="true">
        <span class="p-pillar-board__name">${_esc(x.name)}</span>
        <span class="p-pillar-board__bar" aria-hidden="true"><span class="p-pillar-board__fill" style="--pillar-pct:${pct}%"></span></span>
        <span class="p-pillar-board__count">${empty ? '0件' : `${st.done}/${st.total}`}</span>
      </button>`;
  }).join('');
  const canEdit = state.canManageCurrentEvent();
  return `
    <section class="p-pillar-board${extraClass ? ' ' + extraClass : ''}" aria-label="このイベントの柱">
      <div class="p-pillar-board__cols" style="--pillar-cols:${pillars.length}">${cols}</div>
      ${canEdit ? `<button type="button" onclick="window._app.openPillarEdit('board')" data-log="pillar_board_edit"
        class="p-pillar-board__edit" aria-label="柱を編集"><span class="c-icon p-pillar-board__edit-icon" style="--icon:url('/images/icon/icon-edit.svg')" aria-hidden="true"></span></button>` : ''}
    </section>`;
}

// ===== 初期クエストのカード（概要 → 目的 → 柱。2026-11-09 に並べ替え。以前は 目的 → 柱 → 企画）=====
// ★次の1つだけを促す。訴えかけ・説教の文言にしない（設計思想）。済んだ段階は点にチェック、いまの段階は色で示す。
// ★目的・企画は必ず書いてもらう（オーナーには goalQuest.js が強制のコーチマークでこのカードを指す。data-goal-quest）。
//   柱は任意なので最後（目的を書いた直後に柱のページへ進み、「あとで」なら最後にカードで促す）。
// ★出すのは管理者だけ（書けるのは管理者）。スマホ・広い画面とも出す。
//   スマホで目的の段階のときは、空の目的のボックス（「目的を決める」）を出さない（同じ役目が2つ並ぶため）
// ★見た目の土台はお知らせのカード（p-main-board__announce-card）
const QUEST_STEPS = [
  { key: 'summary', label: '概要' },
  { key: 'purpose', label: '目的' },
  { key: 'pillars', label: '柱' },
];
function _goalQuestCurrent(p) {
  if (!state.canManageCurrentEvent()) return null;
  const steps = goalQuestSteps(p);
  const missions = p.missions || [];
  if (!steps.summary) return { steps, key: 'summary' };
  if (!steps.purpose) return missions.some(m => m.id === PURPOSE_MISSION_ID) ? { steps, key: 'purpose' } : null;
  if (!steps.pillars) return { steps, key: 'pillars' };
  return null;
}
// ★前の代のタスクから追加する（指示書D §4-1）。初期クエスト（概要・目的・柱）が**すべて終わったあと**に1回だけ促す。
//   出すのは：管理者・前の代がある・まだ1件も取り込んでいない・閉じていない。★初期クエストと同時には出さない
function _handoverCardHtml(p) {
  if (!state.canManageCurrentEvent() || !p.parentEventId) return '';
  const steps = goalQuestSteps(p);
  if (!steps.summary || !steps.purpose || !steps.pillars) return '';
  if ((p.missions || []).some(m => m?.inherited)) return '';
  try { if (localStorage.getItem(`evecre:handoverCard:dismissed:v1:${state.currentUser?.id}:${p.id}`) === '1') return ''; } catch (_) { return ''; }
  return `
    <div class="p-main-board__announce-card p-main-board__announce-card--prompt p-main-board__handover-card">
      <button type="button" class="p-main-board__announce-body" onclick="window._app.openHandoverPick('board_card')" data-log="handover_board_card">
        <img src="/images/icon/icon-notification-default.svg" class="p-main-board__announce-icon" width="14" height="14" alt="">
        <span class="p-main-board__announce-main">
          <span class="p-main-board__announce-title">前の代のタスクから追加する</span>
          <span class="p-main-board__quest-reward"><span>前の代の振り返りを見ながら、やることを選べます</span></span>
        </span>
      </button>
      <button type="button" class="p-main-board__handover-dismiss" onclick="window._app.dismissHandoverCard(event)" aria-label="このカードを閉じる">×</button>
    </div>`;
}

function _goalPromptCardHtml(p) {
  const cur = _goalQuestCurrent(p);
  if (!cur) return _handoverCardHtml(p);
  const { steps, key } = cur;
  const card = {
    purpose: { title: '次は、イベントの目的を決めましょう', reward: '書き終えると、山を1マス登れます',
      onclick: `window._app.openMissionDetail('${PURPOSE_MISSION_ID}')`, log: 'prompt_purpose_card', quest: PURPOSE_MISSION_ID },
    summary: { title: 'まずは、概要を書いてみましょう', reward: '書き終えると、山を1マス登れます',
      onclick: `window._app.openMissionDetail('${GOAL_SUMMARY_ID}')`, log: 'prompt_summary_card', quest: GOAL_SUMMARY_ID },
    pillars: { title: 'あとは、イベントの柱を決めましょう', reward: '柱を決めると、どこが手薄か見えるようになります',
      onclick: `window._app.openPillarEdit('prompt_card')`, log: 'prompt_pillars_card', quest: '' },
  }[key];
  const doneCount = QUEST_STEPS.filter(s => steps[s.key]).length;
  const check = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
  const dots = QUEST_STEPS.map((s, i) => {
    const state_ = steps[s.key] ? 'is-done' : (s.key === key ? 'is-current' : '');
    return `${i > 0 ? `<span class="p-main-board__quest-line${steps[s.key] ? ' is-done' : ''}" aria-hidden="true"></span>` : ''}
      <span class="p-main-board__quest-step ${state_}">
        <span class="p-main-board__quest-dot">${steps[s.key] ? check : ''}</span>
        <span class="p-main-board__quest-label">${s.label}</span>
      </span>`;
  }).join('');
  return `
    <button type="button" onclick="${card.onclick}" data-log="${card.log}"${card.quest ? ` data-goal-quest="${card.quest}"` : ''}
      class="p-main-board__announce-card p-main-board__announce-card--prompt">
      <span class="p-main-board__announce-body">
        <img src="/images/icon/icon-notification-default.svg" class="p-main-board__announce-icon" width="14" height="14" alt="">
        <span class="p-main-board__announce-main">
          <span class="p-main-board__announce-title">${card.title}</span>
          <span class="p-main-board__quest" aria-label="初期クエスト ${doneCount}/3">${dots}</span>
          <span class="p-main-board__quest-reward">
            <span>${card.reward}</span>
            <span class="p-main-board__quest-count">${doneCount}/3</span>
          </span>
        </span>
      </span>
    </button>`;
}

// ===== 広い画面：カレンダーの下（2026-11-05）=====
// ラベル別の完了（円グラフ＋件数）と、振り返りのページ（みんなの活躍／メンバー情報）への入口、
// その下に記録の件数（やったこと／振り返り／つまずいた記録。アーカイブのリードと同じ数字）。
// ★目的と柱はここに出さない（左の列の上の1か所だけ。2026-11-05 に大きい版をやめた）。
// ★カレンダーとカードが横に並んでいる（＝カレンダーの下が空いている）ときだけ見せる。積まれているときに出すと
//   カードが下へ押し出される。横に並んでいるかは CSS だけでは分からない（flex-wrap の折り返し）ので、描いた直後に測り、
//   .p-board-dash に is-cal-side を付ける。並び方が変わったらクラスだけ付け替える（描き直さない）。
// ★積まれているとき・ガント表示ではここが見えないので、振り返りのページへはイベント設定からも行ける（eventSettings.js）
function _calInsightsHtml(p) {
  const { cleared, rows } = labelClearedStats(p);
  const sum = rows.reduce((n, r) => n + r.count, 0);
  let acc = 0;
  const stops = rows.map(r => {
    const from = acc / sum * 100;
    acc += r.count;
    return `${r.color} ${from.toFixed(2)}% ${(acc / sum * 100).toFixed(2)}%`;
  }).join(', ');
  const max = rows.reduce((n, r) => Math.max(n, r.count), 0);
  // ★アーカイブのリードの数字と同じ数え方（utils.js の taskReflectionCounts・概要欄の読み替え元は除く。2026-12-09）
  const counts = taskReflectionCounts(p, (p.missions || []).filter(m => m.status === 'cleared' && !_isOverviewMission(m)));
  const link = (onclick, log, title, sub) => `
    <button type="button" onclick="window._app.${onclick}()" data-log="${log}" class="p-board-dash__insight-link">
      <span class="p-board-dash__insight-link-body">
        <span class="p-board-dash__insight-link-title">${title}</span>
        <span class="p-board-dash__insight-link-sub">${sub}</span>
      </span>
      <span class="c-icon c-icon--right p-board-dash__insight-link-arrow" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:16px" aria-hidden="true"></span>
    </button>`;
  return `
    <div class="p-board-dash__insights">
      <section class="p-board-dash__labels" aria-label="ラベル別の完了">
        <h2 class="p-board-dash__insights-title">ラベル別の完了</h2>
        ${cleared === 0 ? `<p class="p-board-dash__labels-empty">まだ完了したタスクがありません</p>` : `
          <div class="p-board-dash__labels-body">
            <div class="p-board-dash__donut" style="--donut: conic-gradient(${stops})" role="img"
              aria-label="${_esc(rows.map(r => `${r.name} ${r.count}件`).join('、'))}">
              <span class="p-board-dash__donut-hole">
                <span class="p-board-dash__donut-value">${cleared}</span>
                <span class="p-board-dash__donut-label">完了</span>
              </span>
            </div>
            <ul class="p-board-dash__labels-list">
              ${rows.map(r => `
                <li class="p-board-dash__labels-row" style="--label-color:${r.color}">
                  <span class="p-board-dash__labels-dot" aria-hidden="true"></span>
                  <span class="p-board-dash__labels-name">${_esc(r.name)}</span>
                  <span class="p-board-dash__labels-bar" aria-hidden="true"><span class="p-board-dash__labels-fill" style="--label-pct:${Math.round(r.count / max * 100)}%"></span></span>
                  <span class="p-board-dash__labels-count">${r.count}件</span>
                </li>`).join('')}
            </ul>
          </div>`}
      </section>
      <div class="p-board-dash__insight-links">
        ${link('openArchiveStats', 'board_stats_open', 'みんなの活躍', '完了者・作者のグラフ')}
        ${link('openArchiveAnswers', 'board_answers_open', 'メンバー情報', '参加するときに答えてもらった内容')}
      </div>
      <dl class="p-board-dash__counts" aria-label="記録の件数">
        ${[['やったこと', counts.done], ['振り返り', counts.records], ['つまずいた記録', counts.struggles]].map(([label, n]) => `
          <div class="p-board-dash__count">
            <dt class="p-board-dash__count-label">${label}</dt>
            <dd class="p-board-dash__count-value">${n}<span class="p-board-dash__count-unit">件</span></dd>
          </div>`).join('')}
      </dl>
    </div>`;
}

let _calSideObserver = null;
function _isCalSide(container) {
  const col = container.querySelector('.p-board-dash__cal-col');
  const list = container.querySelector('.p-board-dash__list');
  if (!col || !list) return false;
  return Math.abs(col.offsetTop - list.offsetTop) < 2;   // 同じ行＝横に並んでいる
}
// ★カレンダーの列（カレンダー＋カレンダーの下）が右列の高さに収まらないとき（背の低い画面）は、固定（sticky）をやめて
//   カードと一緒にスクロールさせる（.is-cal-col-static）。固定のままだと列の下が切れて見えない
function _syncCalColFit(body) {
  const col = body?.querySelector('.p-board-dash__cal-col');
  if (!col) return;
  col.classList.remove('is-cal-col-static');
  col.classList.toggle('is-cal-col-static', col.scrollHeight > body.clientHeight);
}
function _syncCalSide(container) {
  _calSideObserver?.disconnect();
  _calSideObserver = null;
  const dash = container.querySelector('.p-board-dash');
  const body = container.querySelector('.p-board-dash__body--calendar');
  if (!dash || !body) return;
  const sync = () => {
    dash.classList.toggle('is-cal-side', _isCalSide(container));
    _syncCalColFit(body);
  };
  sync();
  if (typeof ResizeObserver === 'undefined') return;
  _calSideObserver = new ResizeObserver(() => {
    if (!body.isConnected) { _calSideObserver?.disconnect(); return; }
    sync();
  });
  _calSideObserver.observe(body);
}

function _renderDashboardMain(p, mainLayout) {
  const view = _boardPanelView();
  const ctx = _scheduleCtxFor(p, view, mainLayout.displayMissions);
  // ★表示の切り替え（カレンダー｜ガント）は、絞り込みの「私の／みんなの」（セグメンテッドコントロール）と
  //   見た目を分ける（2026-09-27 の要望）。同じ形が2つ並ぶと、どちらが表示でどちらが絞り込みか分からない。
  //   こちらはアイコン＋ラベルの小さな枠付きボタンの組にして、操作列の左端（私の／みんなのより前）に置く（2026-09-28）
  //   ★data-log は付けない（setBoardPanelView が board_panel_switched を記録する。二重に数えない）
  // icon … 画像のパス（/images/icon/…）か、線の SVG の中身（素材の無いガントだけ）
  // ★画像は <img> にしない。CSS の mask で型抜きし、ボタンの文字色（ふだん muted／選択中 brand-green）で塗る。
  //   <img> だと素材の色のまま変わらない（素材の濃淡は SVG の不透明度で持たせてある）
  const viewButton = (id, label, icon) => `
    <button type="button" role="tab" aria-selected="${view === id}" onclick="window._app.setBoardPanelView('${id}')"
      class="p-board-dash__view${view === id ? ' is-active' : ''}">
      ${icon.startsWith('/images/')
        ? `<span class="p-board-dash__view-icon p-board-dash__view-icon--mask" style="--view-icon: url('${icon}')" aria-hidden="true"></span>`
        : `<svg class="p-board-dash__view-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`}
      ${label}
    </button>`;
  const viewSwitchHtml = `
    <div class="p-board-dash__views" role="tablist" aria-label="表示の切り替え">
      ${viewButton('calendar', 'カレンダー', '/images/icon/icon-calendar-default.svg')}
      ${viewButton('gantt', 'ガント', '<line x1="4" y1="6" x2="14" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="6" y1="18" x2="16" y2="18"/>')}
    </div>`;

  let body;
  if (view === 'gantt') {
    body = `
      <div class="p-board-dash__body p-board-dash__body--schedule" data-board-panel-body>
        <div class="p-schedule p-schedule--inline p-schedule--full p-schedule--rich" data-board-schedule style="${scheduleCssVars(ctx)}">
          <div class="p-schedule__body">${scheduleBodyHtml(ctx)}</div>
        </div>
      </div>`;
  } else {
    // その日に実施日があるタスクだけに絞る（選んでいなければ全部）
    const day = ctx.filterDate;
    const list = day ? mainLayout.displayMissions.filter(m => (m.dates || []).includes(day)) : mainLayout.displayMissions;
    const cards = day ? mainLayout.cardsFor(list) : mainLayout.cardsFor(mainLayout.displayMissions);
    const [, mo, d] = day ? day.split('-').map(Number) : [];
    body = `
      <div class="p-board-dash__body p-board-dash__body--calendar" data-board-panel-body>
        <!-- ★カレンダーとその下（ラベル別の完了・振り返りのページへの入口）を1つの列にまとめる。
             スクロールしても残る（sticky）のはこの列（2026-11-05）。カレンダーの下は横に並んでいるときだけ見せる
             （_syncCalSide が .p-board-dash に is-cal-side を付ける） -->
        <div class="p-board-dash__cal-col">
          <div class="p-schedule p-schedule--inline p-board-dash__cal" data-board-schedule style="${scheduleCssVars()}">
            ${scheduleCalendarHtml(ctx)}
          </div>
          ${_calInsightsHtml(p)}
        </div>
        <div class="p-board-dash__list">
          ${day ? `
            <div class="p-board-dash__filter">
              <span class="p-board-dash__filter-label">${mo}月${d}日のタスク（${list.length}件）</span>
              <button type="button" onclick="window._app.clearBoardFilterDate()" data-log="board_filter_date_clear"
                class="p-board-dash__filter-clear" aria-label="日付の絞り込みを外す">× 解除</button>
            </div>` : ''}
          <div class="p-main-board__mission-list">${cards || '<p class="p-main-board__empty p-main-board__empty--tight">この日のタスクはありません</p>'}</div>
        </div>
      </div>`;
  }

  return `
    <div class="p-board-dash">
      <aside class="p-board-dash__side">
        <div class="p-main-board__layer">${mainLayout.pinnedAux}</div>
        ${renderMountainScrollWindow(p)}
        <div class="p-board-dash__proposals" data-mountain-veil>${mainLayout.proposalsRow}</div>
      </aside>
      <section class="p-board-dash__main" aria-label="やること・スケジュール" data-coach="mission-list">
        <div class="p-board-dash__bar">
          <div class="p-board-dash__bar-row">
            ${viewSwitchHtml}
            ${mainLayout.viewToggleHtml}
          </div>
          <div class="p-board-dash__bar-row p-board-dash__bar-row--sub">
            ${mainLayout.tagFilterHtml}
            <button type="button" onclick="window._app.copySchedule('schedule')"
              data-log="schedule_copy" class="p-schedule__copy p-board-dash__copy" aria-label="予定をコピー">
              <span class="c-icon p-schedule__copy-icon" style="--icon:url('/images/icon/icon-link.svg')" aria-hidden="true"></span>
              予定をコピー
            </button>
          </div>
        </div>
        ${body}
      </section>
    </div>`;
}

// そのイベントのスケジュールの表示の状態（無ければ作る）。★p は描くたびに最新へ差し替える
// （SSE でイベントのオブジェクトが入れ替わるため。古い p のままだと開催日の保存が古い値に戻る）
// ★missions は「私の／みんなの・ラベル・並び替え」を済ませた一覧（カレンダーの点とガントの行に使う）
function _scheduleCtxFor(p, view, missions) {
  let ctx = _scheduleCtxByEvent.get(p.id);
  if (!ctx) { ctx = newScheduleCtx(p, view); _scheduleCtxByEvent.set(p.id, ctx); }
  ctx.p = p;
  ctx.view = view === 'gantt' ? 'gantt' : 'calendar';
  ctx.missions = missions;
  // ★広い画面の右列のガントは、行にタスク名・締め切り・担当を出し、ピンチで日付の幅を変えられる（schedulePanel.js の rich）
  ctx.rich = true;
  ctx.filterDate = _boardFilterDateByEvent.get(p.id) || null;
  ctx.onPickDate = (day) => {
    // 同じ日をもう一度押すと解除
    if (_boardFilterDateByEvent.get(p.id) === day) _boardFilterDateByEvent.delete(p.id);
    else _boardFilterDateByEvent.set(p.id, day);
    logEvent('board_filter_date', { on: _boardFilterDateByEvent.has(p.id) });
    state.render();
  };
  return ctx;
}

// 右列のスクロール位置（描き直しの前に読む）
function _captureBoardPanelScroll() {
  const body = document.querySelector('[data-board-panel-body]');
  if (!body) return null;
  return {
    key: _boardPanelShownFor,
    body: body.scrollTop,
    list: document.getElementById('mb-cal-list')?.scrollTop ?? null,
    ganttLeft: document.getElementById('gantt-body')?.scrollLeft ?? null,
    ganttTop: document.getElementById('gantt-body')?.scrollTop ?? null,
  };
}

// 右列の配線。★スケジュールの行（タップでタスク詳細）はここで先に配線する。
//   あとで呼ばれる bindMissionInteractions(container, …, useInlineTap:true) は二重に配線しない
function _bindDashboardPanel(container, p, saved) {
  const view = _boardPanelView();
  const key = `${p.id}:${view}`;
  const same = saved && saved.key === key;
  _boardPanelShownFor = key;
  const body = container.querySelector('[data-board-panel-body]');
  const host = container.querySelector('[data-board-schedule]');
  if (host) {
    const ctx = _scheduleCtxByEvent.get(p.id);
    bindScheduleBody(host, ctx);
    bindMissionInteractions(host, p, { useInlineTap: false });
    if (same) {
      const list = document.getElementById('mb-cal-list');
      const gantt = document.getElementById('gantt-body');
      const header = document.getElementById('gantt-header-inner');
      if (list && saved.list != null) list.scrollTop = saved.list;
      if (gantt && saved.ganttLeft != null) {
        gantt.scrollLeft = saved.ganttLeft;
        gantt.scrollTop = saved.ganttTop || 0;
        if (header) header.style.transform = `translateX(-${saved.ganttLeft}px)`;
      }
    } else {
      // 開いた直後・切り替えた直後は今日へ送る
      requestAnimationFrame(() => scrollScheduleToToday(host, ctx));
    }
  }
  if (body && same) body.scrollTop = saved.body;
}

function _renderMainTab(p) {
  const canMgr = state.canManageCurrentEvent();
  const meId   = state.currentUser?.id;
  const dashLayout = isDashboard();

  // ヘルパ：タスクが「自分が担当している」と言えるか
  const _isMyMission = (m) => {
    if (Array.isArray(m.assignees) && m.assignees.length > 0) {
      return m.assignees.includes(meId);
    }
    return m.assignee?.type === 'user' && m.assignee.userId === meId;
  };
  // ヘルパ：このタスクの担当が「確定済み」か
  const _isAssigned = (m) => {
    if (Array.isArray(m.assignees) && m.assignees.length > 0) return true;
    if (!m.selfClaim && m.assignee?.type === 'user') return true;
    if (m.selfClaim && Array.isArray(m.assignees) && m.assignees.length === 0 && m.assignee?.type === 'user') return true;
    return false;
  };

  // ── タスク表示モードの定義 ──────────────────────────────────
  // 'mine' : 自分が担当 / 未割当 /応募受付中のタスクのみ（★既定）
  // 'all'  : cleared 以外を全件表示
  // ★既定値は state.js の missionViewMode と揃えること（片方だけ変えると、
  //   未設定のときだけ別のタブが開くという分かりにくいずれ方をする）
  const viewMode = state.missionViewMode || 'mine';
  // ★閲覧のみのロールは書き込み操作の UI を出さない（担保はサーバー側）
  const viewOnly = state.isViewOnlyCurrentEvent();

  const _isMyOrOpen = (m) => {
    if (m.selfClaim) {
      if (!_isAssigned(m)) return true;  // 応募受付中
      return _isMyMission(m);
    }
    const hasAssignee = (m.assignee?.type === 'user') ||
                        (Array.isArray(m.assignees) && m.assignees.length > 0);
    if (!hasAssignee) return true;       // 未割当
    return _isMyMission(m);
  };

  const ongoingMissions = getSortedMissions(
    p.missions
      .filter(m => m.status !== 'cleared')
      .filter(m => viewMode === 'all' ? true : _isMyOrOpen(m))
  );

  // ── タグフィルター ──────────────────────────────────────────
  const allTags = [...new Set(
    ongoingMissions.flatMap(m =>
      Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : [])
    )
  )];
  let displayMissions = ongoingMissions;
  if (state.missionFilterTag && allTags.includes(state.missionFilterTag)) {
    // タグで絞り込むだけ。並び順は getSortedMissions（ユーザー選択のソート）を維持する。
    // （以前は stale な mission.daysLeft で再ソートし、選択したソートを上書きしていた）
    displayMissions = ongoingMissions.filter(m => {
      const tags = Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : []);
      return tags.includes(state.missionFilterTag);
    });
  }
  // ── 柱での絞り込み（柱ごとの進み具合の行をタップ）──────────────
  // ★存在しない id（消された柱）を指していたら絞り込まない
  const _pillarFilter = state.missionFilterPillar && getPillars(p).some(x => x.id === state.missionFilterPillar)
    ? state.missionFilterPillar : null;
  if (_pillarFilter) displayMissions = displayMissions.filter(m => pillarIdsOf(p, m).includes(_pillarFilter));

  // ★ラベルが2つ以上あるときだけ絞り込みチップを出す。
  //   ラベルが0〜1個なら「絞る意味が無い」のでチップは出さないが、並び替えボタンは残す。
  const tagChipsHtml = allTags.length > 1 ? `
    <div class="p-main-board__tag-filter">
      <button type="button" onclick="window._app.setMissionFilterTag(null)"
        class="p-main-board__tag p-main-board__tag--all${!state.missionFilterTag ? ' is-active' : ''}">
        全て
      </button>
      ${allTags.map(tag => {
        const active = state.missionFilterTag === tag;
        const cfg = LABEL_CONFIG[tag] || { color: '#A7AAAC' };
        // ★タグ色はユーザーが作れるので CSS 変数で渡す（--tag-color-faint は枠線用の薄い方）
        return `<button type="button" onclick="window._app.setMissionFilterTag('${_esc(tag)}')"
          class="p-main-board__tag p-main-board__tag--colored${active ? ' is-active' : ''}"
          style="--tag-color:${_esc(cfg.color)};--tag-color-faint:${_esc(cfg.color)}40">
          ${_esc(tag)}</button>`;
      }).join('')}
    </div>` : '';

  // ★行そのものは常に描画する（ラベルが無くても右端の並び替えは出す）。
  //   並び替えメニュー（toggleSortMenu）はボタンの親要素に absolute で差し込まれるので、
  //   この行に position:relative が要る（_main-board.css の .p-main-board__filter-row）。
  const tagFilterHtml = `
    <div class="p-main-board__filter-row">
      ${tagChipsHtml}
      <button type="button" onclick="window._app.toggleSortMenu(event)" class="p-main-board__sort" aria-label="並び替え">
        <img src="/images/icon/icon-filter.svg" class="p-main-board__sort-icon" alt="">
      </button>
    </div>`;

  // ★提案は**その属性のキャラの枠**に置く（2026-11-29）。枠の位置は固定で、左から
  //   mizu（運営）→ mori（制作。無ければ広報）→ iwa（企画）。
  //   以前は属性の順に並べ替えて左から詰めていたので、1件採用すると残りが左へずれ、
  //   制作の提案が水の枠に出るなど、体の色とタグが食い違っていた。
  //   AI には1件ずつ別の属性で返すよう指示し（lib/aiProposalClient.js）、サーバーも枠に振り分けて
  //   補っている（server.js の _arrangeProposalSlots）。ここは古いデータ・外れたときの受け皿。
  //   ★どの枠の属性にも合わない提案は、空いている枠に入れる（枠は空けない）。同率は元の順を保つ。
  // ★出すのは**キャラクターの数（3体）まで**。4件目以降は描かない。
  //   以前は p.proposals の件数ぶん描いており、溢れたぶんが最後のキャラ（岩・黄）の色で
  //   下の段に並んでいた（本番は3件以内だが、開発DBに6件のイベントが実在した）。
  //   データ側も state.js の _checkProposalCycle が3件に詰め直す。
  const proposalSlots = PROPOSAL_CHARACTERS.map(() => null);
  {
    const rest = [...p.proposals];
    const maxRank = Math.max(...PROPOSAL_CHARACTERS.map(c => c.domains.length));
    for (let rank = 0; rank < maxRank; rank++) {
      PROPOSAL_CHARACTERS.forEach((c, i) => {
        if (proposalSlots[i] || !c.domains[rank]) return;
        const k = rest.findIndex(pr => pr && pr.tag === c.domains[rank]);
        if (k >= 0) proposalSlots[i] = rest.splice(k, 1)[0];
      });
    }
    proposalSlots.forEach((x, i) => { if (!x && rest.length) proposalSlots[i] = rest.shift(); });
  }

  const proposalCardHtml = (pr, i) => _characterBoxHtml(PROPOSAL_CHARACTERS[i], i, {
    state: 'ready',
    badge: true,
    onClick: `window._app.addProposalToMission('${pr.id}')`,
    inner: `<h3 class="p-main-board__proposal-title">${_esc(pr.title)}</h3>`,
    help: `window._app.showProposalHelp(event, '${pr.id}')`,
  });

  const missionCardList = displayMissions.length === 0
    ? (_pillarFilter
        ? `<p class="p-main-board__empty p-main-board__empty--tight">この柱の残りのタスクはありません</p>`
        : state.missionFilterTag
        ? `<p class="p-main-board__empty p-main-board__empty--tight">このタグのタスクがありません</p>`
        : viewMode === 'mine'
          ? `<p class="p-main-board__empty">あなたに割り当てられたタスクはありません</p>`
          : '<p class="p-main-board__empty">全てのタスクが完了されました！</p>')
    : displayMissions.map(m => {
        const tagNames = Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : []);
        const applicants = Array.isArray(m.claimApplicants) ? m.claimApplicants : [];
        const assignees  = Array.isArray(m.assignees) ? m.assignees : [];
        const iApplied   = applicants.includes(meId);
        const assigned   = _isAssigned(m);
        const myMission  = _isMyMission(m);
        const overdue    = m.claimDeadline && Date.now() > m.claimDeadline;

        // 応募期間中／確定後の表示
        let claimLine = '';
        if (m.selfClaim) {
          const modeBadge = `<span class="p-main-board__badge">担当者を応募するタスク</span>`;
          let actionsBlock = '';

          if (!assigned) {
            const deadlineTxt = m.claimDeadline ? `期限 ${_fmtDeadline(m.claimDeadline)}` : '期限なし';
            // ★閲覧のみは応募できない（サーバーも 403 で弾く）。募集中であることは見せる
            if (viewOnly) {
              actionsBlock = `<span class="p-main-board__claim-note">担当を募集中</span>`;
            } else if (iApplied) {
              actionsBlock = `
                <span class="p-main-board__chip p-main-board__chip--applied">応募中</span>
                <button type="button" onclick="event.stopPropagation(); window._app.unclaimMissionAsSelf('${m.id}')"
                  class="p-main-board__claim-link">取り消し</button>`;
            } else if (overdue) {
              actionsBlock = `<span class="p-main-board__claim-note p-main-board__claim-note--closed">応募期限終了</span>`;
            } else {
              actionsBlock = `<button type="button" onclick="event.stopPropagation(); window._app.claimMissionAsSelf('${m.id}')"
                class="p-main-board__claim-button">応募する</button>`;
            }
            actionsBlock += `<span class="p-main-board__claim-note">応募 ${applicants.length}名・${deadlineTxt}</span>`;
            if (canMgr && applicants.length > 0) {
              actionsBlock += `<button type="button" onclick="event.stopPropagation(); window._app.openSelectClaimModal('${m.id}')"
                class="p-main-board__claim-link p-main-board__claim-link--action">選定する</button>`;
            }
          } else {
            const names = _resolveUserChips(p, assignees);
            actionsBlock = `<span class="p-main-board__claim-note p-main-board__claim-note--done">担当：${names}</span>`;
          }

          claimLine = `<div class="p-main-board__claim">${actionsBlock}</div>`;
          m._modeBadge = modeBadge;
        }

        // 通常担当（担当応募型でない）の担当者表示
        let assigneeLine = '';
        if (!m.selfClaim) {
          if (assignees.length > 0) {
            const names = _resolveUserChips(p, assignees);
            assigneeLine = `<p class="p-main-board__mission-assignee">担当：${names}</p>`;
          } else if (m.assignee?.type === 'role') {
            const roleObj = (p.roles || []).find(r => r.id === m.assignee.roleId);
            if (roleObj) assigneeLine = `<p class="p-main-board__mission-assignee">担当：${_esc(roleObj.name)}</p>`;
          }
        }

        const modeBadgeHtml = m._modeBadge || '';

        // 個別完了モード
        const indivClearedBy = Array.isArray(m.individualClearedBy) ? m.individualClearedBy : [];
        const iIndivDone = m.individualClear && indivClearedBy.includes(meId);

        // 全カードタップ可：タスク詳細ページへ遷移（完了入力欄はページ側で出し分け）
        const cardOnClick = `onclick="window._app.openMissionDetail('${m.id}')"`;


        const _indivHasAssignees = (Array.isArray(m.assignees) && m.assignees.length > 0) || m.assignee?.type === 'user';
        const _indivTotal = Array.isArray(m.assignees) && m.assignees.length > 0
          ? m.assignees.length : (m.assignee?.type === 'user' ? 1 : 0);
        const indivProgressBadge = m.individualClear
          ? (iIndivDone
              ? `<span class="p-main-board__chip p-main-board__chip--done">自分済み ✓</span>`
              : (_indivHasAssignees
                  ? `<span class="p-main-board__chip">${indivClearedBy.length}/${_indivTotal}人完了</span>`
                  : ''))
          : '';

        return `
        <div ${cardOnClick} role="button" tabindex="0" data-mission-id="${m.id}"
          class="p-main-board__mission u-animate-fade">
          <div class="p-main-board__mission-meta">
            ${tagNames.map(t => Components.Tag(t)).join('')}
            ${_missionDeadlineText(m)}
            ${modeBadgeHtml}
            ${indivProgressBadge}
          </div>
          <h3 class="p-main-board__mission-title">${_esc(m.title)}</h3>
          ${assigneeLine}
          ${claimLine}
          ${canMgr ? `
            <button type="button" onclick="event.stopPropagation(); window._app.toggleMissionMenu(event, '${m.id}')"
              class="p-main-board__mission-action" aria-label="タスクのメニュー">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>
              </svg>
            </button>` : `
            <button type="button" onclick="event.stopPropagation(); window._app.copyMissionLink('${m.id}')"
              class="p-main-board__mission-action"
              aria-label="リンクをコピー">
              <span class="c-icon" style="--icon:url('/images/icon/icon-link.svg');--icon-size:18px" aria-hidden="true"></span>
            </button>`}
        </div>`;});

  const missionCards = Array.isArray(missionCardList)
    ? _withMonthHeadings(displayMissions, missionCardList)
    : missionCardList;

  // 担当応募待ちタスク（selfClaim=true かつ applicants あり かつ未確定）
  const pendingClaimMissions = canMgr
    ? p.missions.filter(m =>
        m.selfClaim &&
        m.status !== 'cleared' &&
        Array.isArray(m.claimApplicants) && m.claimApplicants.length > 0 &&
        !(Array.isArray(m.assignees) && m.assignees.length > 0)
      )
    : [];

  const pendingMembers    = canMgr ? (p.pendingMembers   || []) : [];

  const hasDates = Array.isArray(p.dates) && p.dates.length > 0;
  const _dateChip = (() => {
    if (!hasDates) return `<span class="p-main-board__date-text p-main-board__date-text--muted">開催日未設定</span>`;
    const today = todayStr();
    const sorted = [...p.dates].sort();
    const firstDate = sorted[0];
    const lastDate  = sorted[sorted.length - 1];
    const todayIdx  = sorted.indexOf(today);
    if (todayIdx !== -1) {
      const dayNum = todayIdx + 1;
      const isFirst = dayNum === 1;
      const isLast  = todayIdx === sorted.length - 1;
      if (isFirst) return `<span class="p-main-board__date-text">Day${dayNum} / いよいよ今日から！</span>`;
      if (isLast)  return `<span class="p-main-board__date-text">Day${dayNum} / ついに最終日！</span>`;
      return `<span class="p-main-board__date-text"><span class="p-main-board__date-count">Day${dayNum}</span></span>`;
    }
    if (today > lastDate) {
      const fmt = s => { const [, m, day] = s.split('-'); return `${parseInt(m)}月${parseInt(day)}日`; };
      const range = (firstDate === lastDate)
        ? `${fmt(firstDate)}開催`
        : `${fmt(firstDate)}〜${fmt(lastDate)}開催`;
      return `<span class="p-main-board__date-text p-main-board__date-text--muted">${range}</span>`;
    }
    // 開催前：保存値 p.daysLeft は stale になるので firstDate から当日基準で再計算する
    return `<span class="p-main-board__date-text">あと <span class="p-main-board__date-count">${calculateDaysLeft(firstDate)}</span> 日</span>`;
  })();
  // 日付チップ（押すとスケジュール）。★スマホも広い画面もヘッダーの右端（スマホは旧フィードバック・設定の場所。
  //   広い画面は 2026-10-17 に左列の上の中央から移した。左列の上を目的と柱に空けるため）
  const dateChipHtml = `
        <button type="button" onclick="window._app.openEventCalendarSheet()" data-log="event_calendar_open" data-coach="days-left"
          class="p-main-board__date-chip p-main-board__date-chip--header">
          <img src="/images/icon/icon-calendar-pressed.svg" class="p-main-board__date-icon${_dateChip.includes('date-text--muted') ? ' is-muted' : ''}" alt="">
          ${_dateChip}
        </button>`;
  // ★スマホ：フィードバック・設定の丸いボタンを右端に縦に並べる（2026-09-28）。
  //   ★通知は 2026-10-25 にボトムナビ（Components.BottomNav）へ移した。ここに戻さないこと（入口を2つにしない）
  const sideActionsHtml = `
      <div class="p-main-board__side-actions">
        <a href="https://forms.gle/qh1nXQxXm3YNQfsk9" target="_blank" rel="noopener noreferrer"
          data-log="header_feedback" class="p-main-board__notif" aria-label="フィードバックを送る">
          <img src="/images/icon/icon-feedback.svg" class="p-main-board__side-icon" alt="">
        </a>
        <button type="button" onclick="window._app.toggleProjectMenu(event)"
          data-log="header_project_menu" class="p-main-board__notif" aria-label="設定">
          <img src="/images/icon/icon-setting.svg" class="p-main-board__side-icon" alt="">
        </button>
      </div>`;
  // 上部固定領域：日付チップ（広い画面のみ）・フィードバック・設定の丸ボタン（スマホのみ）・お知らせ・各バナー（スクロールしない）
  // ★スマホは「バナー類」と「右端の丸ボタンの列」を横に並べる。ボタンの列は縦に長いので、バナーの上に重ねない
  const bannersHtml = `
      <!-- アナウンスカード -->
      ${_renderAnnounceCards(p, meId)}

      <!-- 承認待ちメンバーバナー（管理者のみ・該当がある場合のみ表示）-->
      ${pendingMembers.length > 0 ? _renderPendingMembersBanner(pendingMembers) : ''}

      <!-- 応募待ちアナウンスバナー（管理者のみ・該当がある場合のみ表示）-->
      ${pendingClaimMissions.length > 0 ? _renderClaimAnnouncementBanner(p, pendingClaimMissions) : ''}`;
  // ★広い画面：目的と柱を1つの枠（p-board-dash__goal）にまとめ、左列の上（山の上）に置く（2026-10-17）。
  //   以前は右列のカレンダーの上にあり、iPad の横表示などで右列のやることの一覧が下に押し出されて見えなかった。
  //   日付チップはヘッダーの右端へ移した。ベルは出さない（通知の入口は左端の列 Components.BoardRail の1か所）
  // ★目的が未設定のときは、左の列には目的のボックスを出さない（代わりにアナウンスカードが促す。2026-11-05）
  const purposeSet = !!submissionText(p.clearedData?.[PURPOSE_MISSION_ID]);
  const goalInner = dashLayout ? `${purposeSet ? _purposeBoxHtml(p) : ''}${_pillarBoardHtml(p)}` : '';
  // ★初期クエストのカードは目的（と柱）より上に置く（2026-11-05）
  const questCard = _goalPromptCardHtml(p);
  const pinnedAux = dashLayout ? `
    <div class="p-main-board__pinned">
      ${questCard}
      ${goalInner.trim() ? `<div class="p-board-dash__goal">${goalInner}</div>` : ''}
      ${bannersHtml}
    </div>` : `
    <div class="p-main-board__pinned p-main-board__pinned--side">
      <div class="p-main-board__pinned-main">${questCard}${questCard && !purposeSet ? '' : _purposeBoxHtml(p, { compact: true })}${_pillarBoardHtml(p)}${bannersHtml}</div>
      ${sideActionsHtml}
    </div>`;

  // ★提案キャラクターの行は「スクロールする本文」から出して、パネルの直下に置く。
  //   キャラは波の装飾に重なるようパネルの上端より上へはみ出すので、
  //   overflow-y:auto の中に入れたままだと上側が切り取られる。
  // ★提案しないイベント（開催日を過ぎた・完了・フェーズが振り返り/完了）では、
  //   キャラクターごと出さない。やることを増やす提案は、片付ける段階のチームには邪魔で、
  //   「N時間後に新しい提案が届きます」と待たせるのも嘘になる（判定は state._proposalsAllowed）。
  const proposalsRow = !state._proposalsAllowed(p) ? '' : `
      <!-- 提案カード（管理者権限のあるユーザーのみ表示）-->
      ${canMgr ? `
        <div class="p-main-board__proposals${state.charactersIntro ? ' is-intro' : ''}${state.proposalsRevealed ? ' is-revealing' : ''}" data-coach="proposals">
          ${(() => {
            // ★空きスロットもキャラクターで埋める（枠は常に3つ・位置固定）。
            //   生成中＝会議している見た目、更新待ち＝寝ている見た目。
            const generating = !p.lastProposalGeneratedAt || state._proposalFetching;
            const nextAt = (p.lastProposalGeneratedAt || 0) + 12 * 60 * 60 * 1000;
            const remHr  = Math.ceil(Math.max(0, nextAt - Date.now()) / (1000 * 60 * 60));
            const label  = generating
              ? 'AIが提案を<br>生成中'
              : (remHr <= 0 ? '準備中...' : `${remHr}時間後に<br>新しい提案が<br>届きます`);
            return proposalSlots.map((pr, i) => pr ? proposalCardHtml(pr, i)
              : _characterBoxHtml(PROPOSAL_CHARACTERS[i], i, {
                  state: generating ? 'meeting' : 'sleeping',
                  badge: false,
                  inner: `<p class="p-main-board__proposal-wait-text">${label}</p>`,
                })).join('');
          })()}
        </div>` : ''}`;

  // 表示モード切替（私のやること / みんなのやること）。★広い画面の右列でも同じものを使う
  // ★見た目と動き（白いつまみが左右に滑る）はタスク作成の「基本設定／詳細設定」と同じ共通部品（2026-11-29）。
  //   つまみを滑らせるのは renderMainBoard の最後の Components.segmentedSettle()。
  //   ★id（'mission-view'）は場所ごとに固定。スマホの下部パネルと広い画面の右列は同時に出ないので共用してよい
  const viewToggleHtml = Components.Segmented('mission-view', [
    { id: 'mine', label: '私のやること',     onclick: "window._app.setMissionViewMode('mine')" },
    { id: 'all',  label: 'みんなのやること', onclick: "window._app.setMissionViewMode('all')" },
  ], { active: viewMode, className: 'p-main-board__view-toggle' });

  // 下部パネルの中身：タスク一覧（背景レイヤーの山がカードの隙間から見える）
  const bottomPanelInner = `
      <!-- やること一覧（下部パネル内。山ビジュアルはこのパネルの裏側＝上部スクロール窓側で見える） -->
      <section data-coach="mission-list" class="p-main-board__panel-list">
        <!-- 表示モード切替（私のみ / 全て）。★固定（スクロールするのは下の一覧だけ）-->
        ${viewToggleHtml}
        ${tagFilterHtml}
        <!-- ★一覧を開いたとき・絞り込みや並びを変えたときだけ順に出す（SSE の描き直しでは出さない。motion.js の staggerClass） -->
        <div class="p-main-board__mission-list${staggerClass('board-missions', [p.id, viewMode, state.missionFilterTag || '', state.missionFilterPillar || '', state.missionSortMode || ''].join('|'))}">${missionCards}</div>
      </section>`;

  // ★広い画面の右列（_renderDashboardMain）が、カレンダーで選んだ日のぶんだけカードを出すために使う。
  //   カードの HTML は displayMissions と同じ並びで1回だけ作ってある（missionCardList）
  const cardsFor = (list) => {
    if (!Array.isArray(missionCardList)) return missionCardList;   // 空のときの案内文
    const byId = new Map(displayMissions.map((m, i) => [m.id, missionCardList[i]]));
    const html = list.map(m => byId.get(m.id)).filter(Boolean);
    return html.length ? _withMonthHeadings(list, html) : '';
  };

  return { pinnedAux, dateChipHtml, proposalsRow, bottomPanelInner, viewToggleHtml, tagFilterHtml, displayMissions, cardsFor };
}

// ===== 承認待ちメンバーバナー（管理者向け）=====
function _renderPendingMembersBanner(members) {
  return `
    <div onclick="window._app.openPendingMembersSheet()" role="button" tabindex="0"
      class="p-main-board__banner p-main-board__banner--pending">
      <div class="p-main-board__banner-head">
        <span class="c-icon" style="--icon:url('/images/icon/icon-join.svg');--icon-size:16px" aria-hidden="true"></span>
        <p class="p-main-board__banner-text">参加申請が届いています（${members.length}件）</p>
      </div>
    </div>`;
}

// ===== 応募待ちアナウンスバナー（管理者向け）=====
function _renderClaimAnnouncementBanner(p, missions) {
  const rows = missions.map(m => {
    // ★チップ（アバター＋名前）。HTML なので下で _esc に通さないこと
    const names = _resolveUserChips(p, m.claimApplicants);

    return `
      <div class="p-main-board__claim-row">
        <div class="p-main-board__claim-body">
          <p class="p-main-board__claim-title">${_esc(m.title)}</p>
          <p class="p-main-board__claim-names">${names}</p>
        </div>
        <button type="button" onclick="event.stopPropagation(); window._app.openSelectClaimModal('${m.id}')"
          class="p-main-board__claim-select">
          選定する
        </button>
      </div>`;
  }).join('');

  return `
    <div class="p-main-board__banner p-main-board__banner--pending p-main-board__banner--static">
      <div class="p-main-board__banner-head p-main-board__banner-head--spaced">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
        </svg>
        <p class="p-main-board__banner-text">タスクへの応募があります（${missions.length}件）</p>
      </div>
      <div>${rows}</div>
    </div>`;
}

function _renderAnnounceCards(p, meId) {
  const active = [...(p.missions || [])].filter(m => {
    if (!m.announce || m.status === 'cleared') return false;
    const hasAssignee = m.assignee || (Array.isArray(m.assignees) && m.assignees.length > 0);
    if (!hasAssignee) return true;
    if (m.assignee?.type === 'user' && m.assignee.userId === meId) return true;
    if (Array.isArray(m.assignees) && m.assignees.includes(meId)) return true;
    if (m.assignee?.type === 'role') {
      const mem = (p.members || []).find(x => x.userId === meId);
      if (mem && Array.isArray(mem.roles) && mem.roles.includes(m.assignee.roleId)) return true;
    }
    return false;
  }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); // 新しい順

  if (active.length === 0) return '';

  const _deadlineLabel = (m) => {
    if (!Array.isArray(m.dates) || m.dates.length === 0) return '';
    const end = [...m.dates].sort().at(-1);
    const target = new Date(end); target.setHours(0,0,0,0);
    const now = new Date(); now.setHours(0,0,0,0);
    const diff = Math.ceil((target - now) / 86_400_000);
    // アナウンスカード内の締め切り。タスクカードより1段小さい
    const cls = 'p-main-board__deadline p-main-board__deadline--sm';
    if (diff < 0)   return `<span class="${cls} p-main-board__deadline--urgent">${-diff}日超過</span>`;
    if (diff === 0) return `<span class="${cls} p-main-board__deadline--urgent">今日まで</span>`;
    return `<span class="${cls}">残り${diff}日</span>`;
  };

  // タップでタスク詳細ページを開く（タスクカードと同挙動）
  const _cardClick = (m) => `onclick="window._app.openMissionDetail('${m.id}')"`;

  // ★説明を出すのは1件のときだけ。複数を畳んで並べるときは、どれが何かを
  //   拾えることが優先なのでタイトルだけにする（説明まで出すと一覧が縦に伸び、
  //   ボードが見えなくなる）。
  const cardHtml = (m, withDesc) => `
    <div ${_cardClick(m)} class="p-main-board__announce-card">
      <div class="p-main-board__announce-body">
        <img src="/images/icon/icon-notification-default.svg" class="p-main-board__announce-icon" width="14" height="14" alt="">
        <div class="p-main-board__announce-main">
          <p class="p-main-board__announce-title">${_esc(m.title)}</p>
          ${withDesc && m.description
            ? `<p class="p-main-board__announce-text">${_esc(m.description)}</p>` : ''}
          <div class="p-main-board__announce-meta">
            ${_deadlineLabel(m)}
          </div>
        </div>
      </div>
    </div>`;

  // 1件だけ：説明も出す（2行で打ち切る）
  if (active.length === 1) {
    return cardHtml(active[0], true);
  }

  // ★2件以上：いちばん新しい1件だけを常に見せ、残りはプルダウンの中に隠す。
  //   全部並べるとボードの上半分がアナウンスで埋まり、肝心のタスクが
  //   見えなくなる。並びは新しい順（active は createdAt の降順）。
  const [newest, ...rest] = active;
  return `
    <div class="p-main-board__announce">
      ${cardHtml(newest, false)}
      <button type="button" onclick="window._app.toggleAnnounceList()"
        class="p-main-board__announce-toggle">
        <span class="p-main-board__announce-toggle-label">
          <img src="/images/icon/icon-notification-default.svg" width="14" height="14" alt="">
          ${_announceExpanded ? '他のアナウンスを隠す' : `他のアナウンス${rest.length}件を見る`}
        </span>
        <span class="p-main-board__announce-chevron${_announceExpanded ? ' is-open' : ''}"><span class="c-icon c-icon--down" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:16px" aria-hidden="true"></span></span>
      </button>
      ${_announceExpanded
        ? `<div class="p-main-board__announce-list">${rest.map(m => cardHtml(m, false)).join('')}</div>`
        : ''}
    </div>`;
}

// ── アーカイブ：概要カードスロット識別 ───────────────────────────
// Layer 1（概要カード）が読むスロット。ここに一致するものは Layer 2（記録）から外す。
//
// ★def-3（どんなイベントか、概要を書いてみよう）は**外す**（2026-10-02）。提出内容が概要の実体になり、
//   アーカイブの先頭の「概要」にそのまま出る（同じ文章を2回並べない。「やったのに残らない」にはならない）。
//   ★2026-09-02〜10-02 は外していなかった（当時は概要と def-3 が別物だった）。
// ★def-2（タイトル）は外さない。
// ★p1 / p3 は提案から作られたタスク（会場・メインビジュアル）。旧データでは概要欄の
//   「場所」「ヘッダー画像」の読み替え元なので、記録には並べない。
// ★p2（広報リンク）は外さない（2026-09-26）。URL の欄を廃止したので、隠すとアーカイブの
//   どこにも出なくなる。ふつうのタスクとして記録に並べる。
// ★def-1（目的）は記録の先頭に固定で出す（2026-11-09。並び替え・数字の対象にはしない）。ここで外し、_renderArchiveTab が別に描く
const _OVERVIEW_IDS     = new Set(['def-1', 'def-3']);
const _OVERVIEW_ORIGINS = new Set(['p1', 'p3']);
const _ARCHIVE_TAG_ORDER = ['企画', '運営', '制作', '広報'];

function _isOverviewMission(m) {
  return _OVERVIEW_IDS.has(m.id) || _OVERVIEW_ORIGINS.has(m.originProposalId);
}

// ===== アーカイブタブ =====
//
// ★1本の文書として読ませる（2026-09-26。Phase 3）。並びは
//   ヘッダー画像 → タイトル → 概要 → 期間・場所 → 目次 → タスクごとの内容。
// ★囲みを持たず、余白と見出しで区切る（カードにしない。通読のため）。
// ★管理者は最初から編集中（state.archiveEditing は state.js の導出。2026-11-07。指示書B §4-1）。
//   右上の「プレビュー」で読む姿に切り替える（手元だけ・一時的）。メンバーは常に読むだけ。
//   編集中は未完了のタスクも下にまとめて並べる。見た目の切り替えは .p-archive--editing / --preview だけ。
// ★プレビューは「外に出る姿」ではない（非公開の部分も見える）。外に出る姿は公開の確認ページの役目
// ★目次の並びは 3つ（ラベル別・完了日順・優先度順）。本文も同じ順に並ぶ。
//   「完了者別」「作成者別」「やること一覧」は廃止した（目次と役割が重なる）。
// ★目次のタップはその記録までスクロールする（_scrollToArchiveEntry。通知からの遷移と共用）。

// 目次・本文の並び（state.archiveDisplayMode）。★この3つ以外が残っていたらラベル別に戻す
const _ARCHIVE_MODES = [
  { id: 'label',    label: 'ラベル別' },
  { id: 'date',     label: '完了日順' },
  { id: 'priority', label: '優先度順' },
];

function _archiveTagOf(m) {
  return (Array.isArray(m.tags) && m.tags.length > 0 ? m.tags[0] : null) || m.tag || '企画';
}

// 並べ替えた「節」の配列を返す。label のときは [{ heading, missions }]、ほかは見出し無しの1節
function _archiveSections(p, missions, mode) {
  if (mode === 'date') {
    // ★古い順（2026-11-09）。引き継ぎ書として、はじめにやったことから順に読めるように。以前は新しい順
    const sorted = [...missions].sort((a, b) =>
      (p.clearedData?.[a.id]?.timestamp ?? 0) - (p.clearedData?.[b.id]?.timestamp ?? 0));
    return [{ heading: null, missions: sorted }];
  }
  if (mode === 'priority') {
    return [{ heading: null, missions: [...missions].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)) }];
  }
  const groups = {};
  for (const m of missions) (groups[_archiveTagOf(m)] ||= []).push(m);
  // ビルトインの4つを先に、カスタムタグは後ろに
  const order = [..._ARCHIVE_TAG_ORDER.filter(t => groups[t]), ...Object.keys(groups).filter(t => !_ARCHIVE_TAG_ORDER.includes(t))];
  return order.map(tag => ({ heading: tag, missions: groups[tag] }));
}

// アーカイブの「宣伝用に公開できる」帯（概要・期間・場所の上。2026-10-02）。
// ★ヘッダー画像・タイトル・概要・期間・場所は宣伝用に公開できる欄だと伝える。全員に今の状態を見せる。
// ★2026-11-07：帯からは「公開する」を外し、状態の表示だけにした（公開は右上の「公開する」＝確認ページの1か所）。
//   管理者には、開催後なら「公開できる記録 N件」（countPublishableReflections。公開の可否の判定と同じ数）も出す
function _archivePublicBannerHtml(p, canMgr) {
  const on = p.publicBasicInfo === true;
  // ★2026-11-26：公開中の帯は出さない。その場所には、狭いとき（右の箱が横に並ばないとき）だけ
  //   いいねの数と最新のコメント1件を出す（archiveSocial.js。広いときは右の箱が同じものを出すので CSS で隠す）
  if (on) return archiveSocialCompactHtml(p);
  const ready = canPromptPublicBasic(p);
  const text = ready ? 'ヘッダー画像・タイトル・概要・期間・場所は、上の「公開する」から宣伝用に公開できます'
    : '概要を書くと、ヘッダー画像・タイトル・概要・期間・場所を宣伝用に公開できます';
  const n = canMgr && isAfterEventDates(p) ? countPublishableReflections(p) : null;
  return `
    <div class="p-archive__public">
      <span class="c-icon p-archive__public-icon" style="--icon:url('/images/icon/icon-platform.svg')" aria-hidden="true"></span>
      <span class="p-archive__public-text">${text}${n !== null ? `<br>公開できる記録：${n}件` : ''}</span>
      <span class="p-archive__public-state p-archive__public-state--off">非公開</span>
    </div>`;
}

function _renderArchiveTab(p) {
  // いいね・コメントの箱（宣伝用に公開しているときだけ。中身の条件はサーバーが決める）
  const social = archiveSocialHtml(p);
  const canMgr  = state.canManageCurrentEvent();
  const published = p.publicBasicInfo === true;
  // ★プレビューは公開したアーカイブだけ（2026-11-26）。公開を止めた（ほかの管理者・SSE も）ならプレビューを解いて編集に戻す
  if (state.archivePreview && !published) state.archivePreview = false;
  // ★編集できるのは管理者だけ。管理者はプレビュー中でなければ編集中（state.js の getter）
  const editing = canMgr && state.archiveEditing;
  const preview = canMgr && !editing;
  // ★プレビュー中に本文をタップしたら「上の『編集』で書けます」と知らせる（archiveInlineEdit.js の bindArchivePreviewTap）
  const tap = (target) => (preview ? ` data-archive-tap="${_esc(target)}"` : '');
  // 基礎情報の行のペン（編集中だけ）。★押せる範囲は 44px 四方（CSS）。アイコンは c-icon（色は文字に追従）
  const fieldIcon = (label, icon, onclick, mod = '') => `
    <button type="button" class="p-archive__field-icon${mod ? ` p-archive__field-icon--${mod}` : ''}" aria-label="${_esc(label)}" onclick="${onclick}">
      <span class="c-icon p-archive__field-icon-mark" style="--icon:url('/images/icon/${icon}')" aria-hidden="true"></span>
    </button>`;

  // ── 基礎情報（すべてイベント自身の項目。utils.js の getter が旧データも読み替える）──
  const title      = p.name || '未設定';
  const summary    = getArchiveSummary(p);
  // 概要の実体（def-3）に画像・PDF・書式があるときは、文章・画像・PDF をその位置で描く（ここでは直さない）
  // 目的（def-1 の提出内容）。★リードに出す。編集中は、決まっていてもいなくてもその場で書ける（文字だけ。initialTasks.js）
  const purpose     = submissionText(p.clearedData?.[PURPOSE_MISSION_ID]);
  const summaryCd  = p.clearedData?.['def-3'];
  const summaryRich = isRichSubmission(summaryCd) ? _segmentsHtml(p, summaryCd) : '';
  const mainVisual = getEventMainVisual(p);
  const venue      = getArchiveVenue(p);
  const period     = p.dates?.length > 0
    ? formatEventPeriodLines(p.dates, p.dateTimes).join('<br>')
    : (p.clearedData?.['period-temp']?.content ? _esc(p.clearedData['period-temp'].content) : '');

  // ── 記録（完了したタスク。概要欄の読み替え元 p1 / p3 は除く）──
  const cleared = (p.missions || []).filter(m => m.status === 'cleared' && !_isOverviewMission(m));

  // ── リード（知らない人が最初に読むところ。2026-11-07。指示書B §4-3）──
  // ★数字はタスク単位（utils.js の taskReflectionCounts）。未記入の数は数えない。つまずいた記録を警告の形にしない
  const typeLabel = (EVENT_TYPES.find(t => t.id === p.eventType) || {}).label || '';
  const lastTs    = isAfterEventDates(p) ? archiveLastUpdated(p) : null;
  const pillars   = getPillars(p);
  const counts    = taskReflectionCounts(p, cleared);
  // ★このアーカイブから生まれたイベントの数（系譜。指示書D §4-6）。1件以上のときだけ。★0件では出さない
  const born = lineageOf(p.id)?.descendantCount || 0;
  const leadMetaHtml = typeLabel || lastTs || born ? `
    <div class="p-archive__lead-meta">
      ${typeLabel ? `<span class="p-archive__type">${_esc(typeLabel)}</span>` : ''}
      ${lastTs ? `<span class="p-archive__updated">最終更新 ${_fmtYmd(lastTs)}</span>` : ''}
      ${born ? `<span class="p-archive__born">このアーカイブから ${born}件のイベントが生まれました</span>` : ''}
    </div>` : '';
  const statsHtml = counts.done === 0 ? '' : `
    <dl class="p-archive__stats">
      <div class="p-archive__stat"><dt class="p-archive__stat-label">やったこと</dt>
        <dd class="p-archive__stat-value" data-archive-stat="done">${counts.done}<span class="p-archive__stat-unit">件</span></dd></div>
      <div class="p-archive__stat"><dt class="p-archive__stat-label">振り返り</dt>
        <dd class="p-archive__stat-value" data-archive-stat="records">${counts.records}<span class="p-archive__stat-unit">件</span></dd></div>
      <div class="p-archive__stat"><dt class="p-archive__stat-label">つまずいた記録</dt>
        <dd class="p-archive__stat-value" data-archive-stat="struggles">${counts.struggles}<span class="p-archive__stat-unit">件</span></dd></div>
    </dl>`;
  const pillarsHtml = pillars.length === 0 ? '' : `
    <div>
      <h2 class="p-archive__label">柱</h2>
      <!-- ★柱は柱の設定と同じキャラで描く（区分のキャラ。区分の無い柱は順番のキャラ。2026-11-18） -->
      <div class="p-pillar-chars p-pillar-chars--lead" role="list">${pillars.map((x, i) =>
        pillarCharHtml(i, x.name, { cat: pillarCategoryOf(x), attrs: 'role="listitem"' })).join('')}</div>
    </div>`;
  // 目的（def-1）は記録の先頭（2026-11-09）。★並び替えの対象にしない・リードの数字に数えない。
  //   決まっていれば記録の形（タスクと同じ。外に出るのでチェック・「非公開」の札は出さない）。
  //   まだなら、編集中だけここでその場で書ける（文字だけ。書いて欄を離れると def-1 が完了する。initialTasks.js）
  const purposeMission = (p.missions || []).find(m => m.id === PURPOSE_MISSION_ID);
  const purposeDone    = !!purposeMission && purposeMission.status === 'cleared';
  const purposeHtml = !purposeMission ? '' : purposeDone ? _renderArchiveEntry(p, purposeMission, editing) : editing ? `
    <div class="p-archive__entry p-archive__purpose" data-inline-block>
      <div class="p-archive__label-row">
        <h2 class="p-archive__label">目的</h2>
        <span class="p-archive__save-status" data-save-status></span>
      </div>
      <p class="p-archive__purpose-text p-archive__inline${purpose ? '' : ' is-empty'}" contenteditable="true" role="textbox"
        aria-multiline="true" aria-label="目的" data-inline="purpose" data-inline-key="purpose"
        data-placeholder="誰に、どんな価値を届けたいイベントか">${_esc(purpose)}</p>
    </div>` : '';
  const mode    = _ARCHIVE_MODES.some(x => x.id === state.archiveDisplayMode) ? state.archiveDisplayMode : 'label';
  const sections = _archiveSections(p, cleared, mode);
  // ★未完了は編集モードでだけ出す（閲覧は読み物なので完了したものだけ）
  const pending = editing
    ? (p.missions || []).filter(m => m.status !== 'cleared' && !_isOverviewMission(m))
    : [];

  const tocCount = cleared.length + (purposeDone ? 1 : 0);
  const tocHtml = tocCount === 0 ? '' : `
    <nav class="p-archive__toc" aria-label="目次">
      <div class="p-archive__toc-head">
        <h2 class="p-archive__toc-title">目次</h2>
        <span class="p-archive__toc-count">${tocCount}件</span>
      </div>
      <div class="p-archive__modes" role="tablist">
        ${_ARCHIVE_MODES.map(x => `
          <button type="button" role="tab" aria-selected="${mode === x.id}"
            onclick="window._app.setArchiveDisplayMode('${x.id}')"
            class="p-archive__mode${mode === x.id ? ' is-active' : ''}">${x.label}</button>`).join('')}
      </div>
      ${purposeDone ? `
        <ol class="p-archive__toc-list">
          <li><button type="button" class="p-archive__toc-item" data-log="archive_toc_jump"
            data-toc-mission="${PURPOSE_MISSION_ID}" onclick="window._app.jumpToArchiveEntry('${PURPOSE_MISSION_ID}')">${_esc(purposeMission.title)}</button></li>
        </ol>` : ''}
      ${sections.map((sec, si) => `
        ${sec.heading ? `<p class="p-archive__toc-group">
          <span class="p-archive__category-dot" style="--tag-color:${_esc((LABEL_CONFIG[sec.heading] || {}).color || '#A7AAAC')}"></span>
          ${_esc(sec.heading)}</p>` : ''}
        <ol class="p-archive__toc-list" start="${1 + (purposeDone ? 1 : 0) + sections.slice(0, si).reduce((n, x) => n + x.missions.length, 0)}">
          ${sec.missions.map(m => `
            <li><button type="button" class="p-archive__toc-item" data-log="archive_toc_jump"
              data-toc-mission="${_esc(m.id)}" onclick="window._app.jumpToArchiveEntry('${m.id}')">${_esc(m.title)}</button></li>`).join('')}
        </ol>`).join('')}
    </nav>`;

  const bodyHtml = purposeHtml + (cleared.length === 0
    ? `<p class="p-archive__empty">完了したタスクがここに記録されます</p>`
    : sections.map(sec => `
        <section class="p-archive__section">
          ${sec.heading ? `<h2 class="p-archive__section-title">${_esc(sec.heading)}</h2>` : ''}
          ${sec.missions.map(m => _renderArchiveEntry(p, m, editing)).join('')}
        </section>`).join(''));

  const pendingHtml = !editing || pending.length === 0 ? '' : `
    <details class="p-archive__pending">
      <summary class="p-archive__pending-summary">未完了のタスク（${pending.length}件）</summary>
      <p class="p-archive__pending-note">編集中だけ表示しています。完了すると記録に並びます</p>
      ${pending.map(m => _renderArchivePendingEntry(m, p)).join('')}
    </details>`;

  const hasDatesA = Array.isArray(p.dates) && p.dates.length > 0;
  // ── 上部（2026-11-26）：［残り日数］［公開する or プレビュー｜編集］……［⋯］を1行に並べる ──
  // ★残り日数は開催前だけ（開催後は出さない）。★予定のコピーはアーカイブには置かない（メインボードのスケジュールにある）
  // ★公開は確認ページ（publishConfirmModal.js）の1か所から。まだ公開していない、または開催後でタスクの記録を
  //   まだ公開していないなら「公開する」を優先して出す。公開し終えていれば、その場所が「プレビュー｜編集」になる。
  //   「公開中」の札は出さない（セグメントがあること自体が公開中の印）
  const knowledgeOpen = isAfterEventDates(p) && countPublishableReflections(p) > 0 && p.publicKnowledge !== true;
  const daysHtml = isAfterEventDates(p) ? '' : `
          <button type="button" onclick="window._app.openEventCalendarSheet()" data-log="event_calendar_open"
            class="p-archive__days">
            <img src="/images/icon/icon-calendar-pressed.svg" class="p-archive__days-icon${hasDatesA ? '' : ' is-muted'}" alt="">
            ${hasDatesA
              ? `<span class="p-archive__days-text">あと <span class="p-archive__days-count">${calculateDaysLeft([...p.dates].sort()[0])}</span> 日</span>`
              : `<span class="p-archive__days-text p-archive__days-text--muted">開催日未設定</span>`}
          </button>`;
  const publishHtml = !canMgr ? ''
    : (!published || knowledgeOpen) ? `<button type="button" onclick="window._app.openPublishConfirm()" data-log="archive_publish_open"
        class="p-archive__publish">公開する</button>`
    : Components.Segmented('archive-view', [
        { id: 'preview', label: 'プレビュー', onclick: 'window._app.setArchivePreview(true)', log: 'archive_preview_on' },
        { id: 'edit',    label: '編集',       onclick: 'window._app.setArchivePreview(false)', log: 'archive_preview_off' },
      ], { active: preview ? 'preview' : 'edit', round: true, compact: true, className: 'p-archive__view-seg' });
  return `
    <div class="p-archive${editing ? ' p-archive--editing' : ''}${preview ? ' p-archive--preview' : ''} u-page-transition">
      <div class="p-archive__head">
        <div class="p-archive__head-main">
          ${daysHtml}
          ${publishHtml}
        </div>
        <!-- ★メニュー（⋯）：プレビュー／編集・リンクをコピー・公開されている内容を見る・公開を停止する（main.js の openArchiveMenu）。右に寄せる -->
        <button type="button" onclick="window._app.openArchiveMenu(event)" class="p-archive__menu" aria-label="アーカイブのメニュー"
          data-log="archive_menu_open">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>
          </svg>
        </button>
      </div>
      ${preview ? `
        <!-- ★プレビュー＝公開される姿、と受け取られないように（非公開の部分もここでは見えている） -->
        <p class="p-archive__preview-note" role="status">編集の表示を隠しています。外に出ている内容は ⋯ の「公開されている内容を見る」で確認できます。</p>` : ''}

      <!-- ★本文（画像と白い紙）と、いいね・コメントの箱（宣伝用に公開しているときだけ。archiveSocial.js）。
           広いときは箱を本文の右に固定し、狭いときは本文の下に並べる（公開ページ /explore と同じ形。2026-11-18） -->
      <div class="p-archive__columns"><div class="p-archive__columns-inner${social ? ' has-side' : ''}">
      <div class="p-archive__main-col">
      <!-- ① ヘッダー画像（3:2。ホームのサムネイルと同じ比率）-->
      <div class="p-archive__visual"${tap('image')}>
        ${mainVisual
          ? `<img src="${_esc(mainVisual)}" class="p-archive__visual-image" alt="" data-fallback="archive-visual">`
          : Components.ThumbnailEmptyState()}
        ${editing ? fieldIcon('ヘッダー画像を変更', 'icon-image.svg', "window._app.editArchiveItem('image')", 'visual') : ''}
      </div>

      <article class="p-archive__doc">
        <!-- ② タイトル（＝イベント名）-->
        <div class="p-archive__title-row" data-inline-block>
          ${editing ? `
            <h1 class="p-archive__title p-archive__inline" contenteditable="true" role="textbox" aria-label="タイトル"
              data-inline="title" data-inline-key="title" data-placeholder="タイトル">${_esc(p.name || '')}</h1>
            ${fieldIcon('タイトルを編集', 'icon-edit.svg', "window._app.focusArchiveInline('title')")}
            <span class="p-archive__save-status" data-save-status></span>`
          : `<h1 class="p-archive__title"${tap('title')}>${_esc(title)}</h1>`}
        </div>
        ${leadMetaHtml}

        <!-- ③ 概要と基礎情報 -->
        <section class="p-archive__intro">
          ${_archivePublicBannerHtml(p, canMgr)}
          <div data-inline-block>
            <div class="p-archive__label-row">
              <h2 class="p-archive__label">概要</h2>
              ${editing ? `${fieldIcon('概要を編集', 'icon-edit.svg', summaryRich ? "window._app.openMissionDetail('def-3')" : "window._app.focusArchiveInline('summary')")}
                <span class="p-archive__save-status" data-save-status></span>` : ''}
            </div>
            ${summaryRich ? `
              <!-- ★概要（def-3）に画像・PDF・書式があるときは、ここでは直さずタスクの画面で編集する -->
              <div class="p-archive__summary p-archive__summary--rich">${summaryRich}</div>
              ${editing ? `<button type="button" onclick="window._app.openMissionDetail('def-3')" data-log="archive_summary_open_task"
                class="p-archive__inline-button">タスクの画面で編集する</button>` : ''}`
            : editing ? `
              <p class="p-archive__summary p-archive__inline${summary ? '' : ' is-empty'}" contenteditable="true" role="textbox"
                aria-multiline="true" aria-label="概要" data-inline="summary" data-inline-key="summary"
                data-placeholder="どんなイベントか、数行で">${_esc(summary)}</p>`
              : `<p class="p-archive__summary${summary ? '' : ' is-empty'}"${tap('summary')}>${summary ? linkifyText(summary) : '未設定'}</p>`}
          </div>
          <dl class="p-archive__facts">
            <dt class="p-archive__fact-label">期間</dt>
            <dd class="p-archive__fact-value p-archive__fact-value--with-icon"${tap('period')}>
              <span class="p-archive__fact-text">${period || '未設定'}</span>
              ${editing ? fieldIcon('期間を変更', 'icon-calendar-default.svg', "window._app.editArchiveItem('period')") : ''}</dd>
            <dt class="p-archive__fact-label">場所</dt>
            <dd class="p-archive__fact-value${editing ? ' p-archive__fact-value--with-icon' : ''}" data-inline-block${tap('venue')}>
              ${editing ? `
                <span class="p-archive__inline p-archive__inline--line${venue ? '' : ' is-empty'}" contenteditable="true" role="textbox"
                  aria-label="場所" data-inline="venue" data-inline-key="venue" data-placeholder="例：大学ギャラリー">${_esc(venue)}</span>
                ${fieldIcon('場所を編集', 'icon-edit.svg', "window._app.focusArchiveInline('venue')")}
                <span class="p-archive__save-status" data-save-status></span>`
              : (venue ? _esc(venue) : '未設定')}
            </dd>
          </dl>
          ${pillarsHtml}
          ${statsHtml}
        </section>

        <!-- ④ 目次 -->
        ${tocHtml}

        <!-- ⑤ タスクごとの内容 -->
        <div class="p-archive__body">${bodyHtml}</div>
        ${pendingHtml}
      </article>
      </div>
      ${social}
      </div></div>


    </div>`;
}

// 個別完了の提出者ごとの行：開いている行（`${missionId}:${userId}`）と「他N人」を開いたタスク。
// ★モジュールで持つ（SSE で描き直されても開いたまま。通知のまとめと同じ方式）
const _archiveOpenRows = new Set();
const _archiveShowAll  = new Set();
const ARCHIVE_ROWS_VISIBLE = 3;

export function rememberArchiveRow(rowKey, open) {
  if (open) _archiveOpenRows.add(rowKey); else _archiveOpenRows.delete(rowKey);
}

export function showAllArchiveSubmitters(missionId) {
  _archiveShowAll.add(missionId);
  state.render();
}

// 提出物1つぶんの中身（文章・画像・PDF・振り返り・編集ボタン）。
// userId … 個別完了のときだけ（その人の提出物）
// 提出内容（文章・画像・PDF をその位置に）。アーカイブの記録と、画像・PDF・書式を含む概要で共用
function _segmentsHtml(p, cd) {
  return submissionSegments(cd).map(seg => {
    if (seg.type === 'image') {
      return Components.SubmissionImage(seg.url, p.id, { cls: 'p-archive__content-image', priv: seg.private, index: seg.index });
    }
    if (seg.type === 'imageRow') return Components.SubmissionImageRow(seg.items, p.id, { priv: seg.private });
    if (seg.type === 'file') return `<div class="${seg.private ? 'u-private-text ' : ''}p-archive__content-file">${Components.SubmissionFileCard(seg.file, p.id)}</div>`;
    // ★書式の印（太字・斜体・見出し・箇条書き・非公開）は richTextHtml が HTML にする。文字もそこでエスケープする。
    //   非公開の中の画像・PDF は seg.private（半透明。外へは出さない＝ lib/publicData.js）
    return `<p class="p-archive__content-text">${richTextHtml(seg.text)}</p>`;
  }).join('');
}

// 管理者でないメンバーが、この提出物をアーカイブで直せるか（2026-12-02）。
// ★完了した本人とそのタスクの担当者。個別完了は自分ぶんだけ。閲覧のみ・オブザーバーは不可。
//   サーバーの PATCH …/submission・…/reflection と同じ判定に保つこと。管理者は editing（全部書ける）なのでここは false
function _memberCanEditSub(p, m, cd, userId) {
  if (!cd || !state.archiveInlineActive || state.archiveEditing) return false;
  const me = state.currentUser?.id;
  if (!me) return false;
  if (m.individualClear) return userId === me;
  const assignees = [...(Array.isArray(m.assignees) ? m.assignees : []),
    ...(m.assignee?.type === 'user' && m.assignee.userId ? [m.assignee.userId] : [])];
  return cd.submittedBy === me || assignees.includes(me);
}

function _archiveSubmissionHtml(p, m, cd, editing, userId = null) {
  if (!cd) return '';
  if (editing || _memberCanEditSub(p, m, cd, userId)) return _archiveSubmissionEditHtml(p, m, cd, userId);
  const canMgr = state.canManageCurrentEvent();
  // ★プレビュー中のタップは「上の『編集』で書けます」を出す（bindArchivePreviewTap）。値は「sub|ref:タスク:人」
  const tapKey = `${m.id}:${userId || ''}`;
  const tap = (kind) => (canMgr ? ` data-archive-tap="${kind}:${_esc(tapKey)}"` : '');
  // ★画像・PDF は本文の途中にも入る。読み分けは utils.js の submissionSegments
  const contentHtml = _segmentsHtml(p, cd);

  // ── 振り返り（見出しは成否で変える。missionDetail.js の _reflectionHtml と同じ）──
  // ★初期タスク（目的・企画の整理）には振り返りを出さない（REFLECT_SKIP_MISSION_IDS）
  // ★編集できるのは提出した本人と管理者だけ（サーバーも同じ判定）
  const skipReflect = REFLECT_SKIP_MISSION_IDS.includes(m.id);
  const struggle = String(cd.struggle || '').trim();
  const solution = String(cd.solution || '').trim();
  const labels   = REFLECT_LABELS[cd.outcome] || REFLECT_LABELS.struggle;
  const isMine   = cd.submittedBy === state.currentUser?.id;
  const canEditReflection = !skipReflect && (canMgr || isMine);
  const reflectRow = (label, text) => text
    ? `<div class="p-archive__reflect-row">
         <p class="p-archive__reflect-label">${label}</p>
         <p class="p-archive__reflect-text">${richTextHtml(text)}</p>
       </div>` : '';
  const hasReflect = struggle || solution;
  const uidArg = userId ? `, '${_esc(userId)}'` : '';
  const reflectHtml = skipReflect || (!hasReflect && !(editing && canEditReflection)) ? '' : `
    <div class="p-archive__reflect"${tap('ref')}>
      ${hasReflect ? reflectRow(labels.struggle, struggle) + reflectRow(labels.solution, solution)
        : `<p class="p-archive__reflect-empty">振り返りは未記入です</p>`}
      ${canEditReflection && (editing || isMine) ? `
        <button type="button" onclick="event.stopPropagation(); window._app.openReflectionEdit('${m.id}'${uidArg})"
          class="p-archive__reflect-edit">${hasReflect ? '編集' : '書く'}</button>` : ''}
    </div>`;

  return `<div class="p-archive__content"${tap('sub')}>${contentHtml}</div>` + reflectHtml;
}

// 編集モード：提出内容と振り返りをその場で直す（archiveInlineEdit.js が中身を入れて配線する）
// ★data-inline-key は描き直しをまたいで欄を守る目印（書いている途中なら DOM ごと差し戻す）
function _archiveSubmissionEditHtml(p, m, cd, userId) {
  const key = userId ? `${m.id}_u_${userId}` : m.id;
  const skipReflect = REFLECT_SKIP_MISSION_IDS.includes(m.id);
  const labels = REFLECT_LABELS[cd.outcome] || REFLECT_LABELS.struggle;
  const reflectAttrs = (field) => `data-reflect-mission="${_esc(m.id)}" data-reflect-user="${_esc(userId || '')}" data-reflect-field="${field}"`;
  // ★未記入（成否も本文も無い）の振り返りは、まず「うまくいった／つまずいた」を選んでもらい、選んだら入力欄を出す（2026-10-14）。
  //   見出し（困ったこと／効いたこと など）が成否で変わるので、先に成否が無いと何を書けばいいか決まらない。
  //   選んだ瞬間に archiveInlineEdit.js の _pickOutcome が成否を保存し、見出しを差し替えて欄を出す（描き直さない）
  const needsOutcome = !cd.outcome && !String(cd.struggle || '').trim() && !String(cd.solution || '').trim();
  const outcomeChip = (c) => `
          <button type="button" class="p-archive__outcome-chip" data-reflect-outcome="${c.id}"
            data-reflect-mission="${_esc(m.id)}" data-reflect-user="${_esc(userId || '')}">
            <span class="p-archive__outcome-art">${c.art}</span>
            <span class="p-archive__outcome-label">${_esc(c.label)}</span>
          </button>`;
  return `
    <div class="p-archive__inline-editor" data-inline-block data-inline-key="sub:${_esc(key)}">
      <div class="c-editor-field">
        <!-- ★目的（def-1）は文字だけ（data-text-only。画像・PDF・太字・斜体のボタンを出さない） -->
        <div class="c-editor is-empty" contenteditable="true" role="textbox" aria-multiline="true" aria-label="提出内容"
          data-mission-id="archive:${_esc(key)}" data-sub-mission="${_esc(m.id)}" data-sub-user="${_esc(userId || '')}"
          data-placeholder="提出内容"${m.id === PURPOSE_MISSION_ID ? ' data-text-only' : ''}></div>
        ${m.id === PURPOSE_MISSION_ID ? '' : `
        ${editorFormatButtonsHtml()}
        <label class="c-editor-field__pick" aria-label="画像・ファイルを追加">
          <span class="c-icon" style="--icon:url('/images/icon/icon-image.svg');--icon-size:20px" aria-hidden="true"></span>
          <input type="file" class="u-hidden" accept="${ATTACH_ACCEPT}" multiple onchange="window._app.handleImageSelect(this)">
        </label>`}
      </div>
      <p class="p-archive__save-status" data-save-status></p>
    </div>
    ${skipReflect ? '' : `
      <div class="p-archive__reflect p-archive__reflect--editing" data-inline-block data-inline-key="ref:${_esc(key)}">
        ${needsOutcome ? `
        <div class="p-archive__outcome" data-reflect-outcome-pick>
          <p class="p-archive__outcome-lead">振り返り：このタスクはどうでしたか？</p>
          <div class="p-archive__outcome-choices">${outcomeChip(OUTCOME_CHOICES.success)}${outcomeChip(OUTCOME_CHOICES.struggle)}</div>
        </div>` : ''}
        <div class="p-archive__reflect-fields${needsOutcome ? ' u-hidden' : ''}" data-reflect-fields>
          <!-- ★うまくいった側は1つ目の欄（struggle）を隠す。以前に書いた文字があれば出す（reflectShowsStruggle。2026-11-05） -->
          <!-- ★太字・非公開などの書式が使える欄（2026-11-12。clearEditor.js の reflectEditorHtml）。保存済みの文字は data-initial から入れる -->
          <div class="p-archive__reflect-label${reflectShowsStruggle(cd.outcome, cd.struggle) ? '' : ' u-hidden'}" data-reflect-struggle-wrap><span data-reflect-label="struggle">${labels.struggle}</span>
            ${reflectEditorHtml({ label: labels.struggle, attrs: `${reflectAttrs('struggle')} data-initial="${_esc(cd.struggle || '')}"` })}
          </div>
          <div class="p-archive__reflect-label"><span data-reflect-label="solution">${labels.solution}</span>
            ${reflectEditorHtml({ label: labels.solution, attrs: `${reflectAttrs('solution')} data-initial="${_esc(cd.solution || '')}"` })}
          </div>
          <!-- ★公開の候補にするかは、タスクの左のチェック1つにまとめた（2026-11-07。同じ値を2か所で触らせない） -->
        </div>
        <p class="p-archive__save-status" data-save-status></p>
      </div>`}`;
}

// 個別完了：提出した人ごとに折りたためる行。最初は閉じていて、1行の要約で中身の見当がつく。
// ★3人まで出し、4人目以降は「他N人の提出を表示」で開く（文書を長くしない）
function _archiveIndividualHtml(p, m, editing) {
  const prefix = `${m.id}_u_`;
  const subs = Object.entries(p.clearedData || {})
    .filter(([k, cd]) => k.startsWith(prefix) && cd)
    .map(([k, cd]) => ({ uid: k.slice(prefix.length), cd }))
    .sort((a, b) => (a.cd.timestamp || 0) - (b.cd.timestamp || 0));
  // ★編集モードでは全員を出す（隠れている人の提出を直せなくなるため）
  const showAll = editing || _archiveShowAll.has(m.id);
  const visible = showAll ? subs : subs.slice(0, ARCHIVE_ROWS_VISIBLE);
  const hidden  = subs.length - visible.length;

  const rows = visible.map(({ uid, cd }) => {
    const mem = (p.members || []).find(x => x.userId === uid) || { userId: uid, username: '退会したメンバー' };
    const rowKey = `${m.id}:${uid}`;
    const text = submissionText(cd);
    const nImg = submissionImages(cd).length;
    const nPdf = (cd.files || []).length;
    const preview = [
      text ? _esc(text.length > 40 ? text.slice(0, 40) + '…' : text) : '',
      nImg ? `📷${nImg}` : '', nPdf ? `📄${nPdf}` : '',
    ].filter(Boolean).join(' ');
    return `
      <details class="p-archive__sub" ${_archiveOpenRows.has(rowKey) ? 'open' : ''}
        ontoggle="window._app.rememberArchiveRow('${_esc(rowKey)}', this.open)">
        <summary class="p-archive__sub-summary">
          ${Components.UserAvatar(mem, { size: 28 })}
          <span class="p-archive__sub-head">
            <span class="p-archive__sub-name">${_esc(mem.username || '')}
              ${cd.timestamp ? `<span class="p-archive__sub-date">${_fmtDate(cd.timestamp)} 提出</span>` : ''}
              ${_outcomeTagHtml(cd.outcome)}</span>
            ${preview ? `<span class="p-archive__sub-preview">${preview}</span>` : ''}
          </span>
          <span class="p-archive__sub-arrow"><span class="c-icon c-icon--down" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:16px" aria-hidden="true"></span></span>
        </summary>
        <div class="p-archive__sub-body">${_archiveSubmissionHtml(p, m, cd, editing, uid)}</div>
      </details>`;
  }).join('');

  // 編集モード：まだ提出していない担当者
  const assigneeIds = Array.isArray(m.assignees) && m.assignees.length > 0
    ? m.assignees : (m.assignee?.type === 'user' ? [m.assignee.userId] : []);
  const submitted = new Set(subs.map(x => x.uid));
  const notYet = editing
    ? assigneeIds.filter(id => !submitted.has(id)).map(id => (p.members || []).find(x => x.userId === id)?.username).filter(Boolean)
    : [];

  if (subs.length === 0 && notYet.length === 0) return '';
  return `
    <div class="p-archive__subs">
      ${rows}
      ${hidden > 0 ? `<button type="button" onclick="window._app.showAllArchiveSubmitters('${m.id}')"
        class="p-archive__subs-more">＋ 他${hidden}人の提出を表示</button>` : ''}
    </div>
    ${notYet.length ? `<p class="p-archive__subs-notyet">未提出：${notYet.map(_esc).join('、')}</p>` : ''}`;
}

// 1タスクぶんの記録（文書の1節）。★data-mission-id は目次・通知からのスクロール先の目印
// タスク名。★編集モードではその場で書き換えられる（archiveInlineEdit.js の _saveBasic。
//   空にはできない）。閲覧ではタップでタスク詳細へ（管理者も同じ。ここはタップで編集に入らない）
function _archiveEntryTitleHtml(m, editing) {
  // ★初期タスク（目的・企画）の名前は編集モードでも書き換えさせない（2026-11-05）
  if (!editing || isInitialTask(m)) {
    return `<button type="button" onclick="window._app.openMissionDetail('${m.id}')" class="p-archive__entry-title">${_esc(m.title)}</button>`;
  }
  return `
    <div class="p-archive__entry-title-row" data-inline-block>
      <h3 class="p-archive__entry-title p-archive__inline" contenteditable="true" role="textbox" aria-label="タスク名"
        data-inline="missionTitle" data-inline-mission="${_esc(m.id)}" data-inline-key="mtitle:${_esc(m.id)}"
        data-placeholder="タスク名">${_esc(m.title)}</h3>
      <span class="p-archive__save-status" data-save-status></span>
    </div>`;
}

function _renderArchiveEntry(p, m, editing) {
  const cd          = p.clearedData?.[m.id];
  const tagNames    = Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : []);
  // 個別完了は提出物が人数ぶんある（<mid>_u_<userId>）。完了日はいちばん新しい提出
  const indivSubs   = m.individualClear
    ? Object.entries(p.clearedData || {}).filter(([k]) => k.startsWith(`${m.id}_u_`)).map(([, x]) => x)
    : [];
  const lastTs      = m.individualClear ? Math.max(0, ...indivSubs.map(x => x?.timestamp || 0)) : cd?.timestamp;
  const completedAt = lastTs ? _fmtDate(lastTs) : '';

  const clearedBy = Array.isArray(m.individualClearedBy) ? m.individualClearedBy : [];
  const totalAssignees = Array.isArray(m.assignees) && m.assignees.length > 0
    ? m.assignees.length
    : (m.assignee?.type === 'user' ? 1 : clearedBy.length);
  const indivSummary = m.individualClear
    ? `<span class="p-archive__entry-indiv">${clearedBy.length}/${Math.max(1, totalAssignees)}人完了</span>` : '';
  // 書き手（編集中だけ。2026-11-07）。★プレビュー・メンバーの閲覧・公開には出さない（publicData.js も出さない）。
  //   個別完了は提出者ごとの行にもともとアバターがあるので、ここには出さない
  const writer = editing && !m.individualClear && cd?.submittedBy
    ? ((p.members || []).find(x => x.userId === cd.submittedBy) || { userId: cd.submittedBy, username: '退会したメンバー' }) : null;
  const writerHtml = writer ? `
    <span class="p-archive__writer">${Components.UserAvatar(writer, { size: 20, userId: writer.userId })}
      <span class="p-archive__writer-name">${_esc(writer.username || '')}</span></span>` : '';

  // 右上：管理者はメニュー（リンクをコピー・編集する・未完了に戻す・削除する。閲覧でも編集中でも出す）／
  //        それ以外はリンクのコピー
  const actionBtn = state.canManageCurrentEvent() ? `
    <button type="button" onclick="event.stopPropagation(); window._app.openArchiveMissionMenu(event, '${m.id}')"
      class="p-archive__entry-action" aria-label="メニュー">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>
      </svg>
    </button>` : `
    <button type="button" onclick="event.stopPropagation(); window._app.copyMissionLink('${m.id}')"
      class="p-archive__entry-action" aria-label="リンクをコピー">
      <span class="c-icon" style="--icon:url('/images/icon/icon-link.svg');--icon-size:16px" aria-hidden="true"></span>
    </button>`;

  // 公開（タスク単位。2026-11-07。指示書B §4-5）。★半透明＋「非公開」のタグは全員に出す（プレビューでも残す）。
  //   左のチェックは編集中だけ。人によってバラバラなら非公開の側（taskShareState）。
  //   ★切り替えは archiveInlineEdit.js の setTaskShared（描き直さずに DOM を書き換える）
  // ★目的（def-1）は振り返りを持たないが、タスクの記録と一緒に外に出る（lib/publicData.js の purpose）。チェックも札も出さない
  const isPurpose = m.id === PURPOSE_MISSION_ID;
  const share = isPurpose ? { shared: true, eligible: [] } : taskShareState(p, m.id);
  const shareBox = editing && !isPurpose ? `
        <input type="checkbox" class="p-archive__share-box" data-task-share="${_esc(m.id)}" aria-label="公開する"
          ${share.shared ? 'checked' : ''}${share.eligible.length === 0 ? ' disabled title="このタスクには公開できる記録がありません"' : ''}>` : '';
  return `
    <div data-mission-id="${_esc(m.id)}" class="p-archive__entry${share.shared ? '' : ' is-unshared'}${_isArchiveFocused(m.id) ? ' is-focused' : ''}">
      <div class="p-archive__entry-head">
        ${shareBox}
        ${_archiveEntryTitleHtml(m, editing)}
        <span class="p-archive__unshared-tag${share.shared ? ' u-hidden' : ''}">非公開</span>
        ${actionBtn}
      </div>
      <div class="p-archive__entry-meta">
        ${m.individualClear ? '' : _outcomeTagHtml(cd?.outcome)}
        ${tagNames.map(t => Components.Tag(t)).join('')}
        ${indivSummary}
        ${completedAt ? `<span class="p-archive__entry-date">${completedAt}完了</span>` : ''}
        ${writerHtml}
      </div>
      ${m.individualClear ? _archiveIndividualHtml(p, m, editing) : _archiveSubmissionHtml(p, m, cd, editing)}
    </div>`;
}

// 未完了のタスク（編集モードだけ）。提出内容は無いので、名前とラベルだけ。
// ★個別完了で途中まで提出があるものは、提出した人ごとの行も出す（直せるように）
function _renderArchivePendingEntry(m, p) {
  const tagNames = Array.isArray(m.tags) && m.tags.length > 0 ? m.tags : (m.tag ? [m.tag] : []);
  const status = '未完了';
  return `
    <div data-mission-id="${_esc(m.id)}" class="p-archive__entry p-archive__entry--pending">
      <div class="p-archive__entry-head">
        ${_archiveEntryTitleHtml(m, true)}
      </div>
      <div class="p-archive__entry-meta">
        ${tagNames.map(t => Components.Tag(t)).join('')}
        <span class="p-archive__entry-date">${status}</span>
      </div>
      ${m.individualClear && p ? _archiveIndividualHtml(p, m, true) : ''}
    </div>`;
}

// ===== 通知タブ =====
function _renderNotificationsTab(p) {
  const canMgr = state.canManageCurrentEvent();

  // 応募待ちのタスク（管理者権限のあるユーザーのみ）
  const claimingMissions = canMgr
    ? p.missions.filter(m =>
        m.selfClaim &&
        m.status !== 'cleared' &&
        Array.isArray(m.claimApplicants) && m.claimApplicants.length > 0 &&
        !(Array.isArray(m.assignees) && m.assignees.length > 0)
      )
    : [];

  // 応募待ちセクション
  const claimingHtml = claimingMissions.length === 0 ? '' : `
    <section class="p-notification__section">
      <h2 class="p-notification__title">応募待ち（${claimingMissions.length}件）</h2>
      <div class="p-notification__list">
        ${claimingMissions.map(m => {
          const applicants = m.claimApplicants || [];
          const applicantNames = applicants.map(uid => {
            const mem = (p.members || []).find(x => x.userId === uid);
            return mem ? `@${mem.username}` : '不明なユーザー';
          });
          return `
          <div class="p-notification__card p-notification__card--claim">
            <div class="p-notification__card-meta">
              <span class="p-notification__badge p-notification__badge--claim">応募あり</span>
              <span class="p-notification__card-sub">${applicants.length}名が応募中</span>
            </div>
            <h3 class="p-notification__card-title">${_esc(m.title)}</h3>
            <div class="p-notification__detail">
              <p class="p-notification__detail-label">応募者</p>
              <p class="p-notification__detail-text">${_esc(applicantNames.join('、'))}</p>
            </div>
            <button type="button" onclick="window._app.openSelectClaimModal('${m.id}')"
              class="p-notification__action p-notification__action--full p-notification__action--select">
              担当者を選定する
            </button>
          </div>`;
        }).join('')}
      </div>
    </section>`;

  // 通知一覧（このイベントに紐づく通知のみ。他イベントの通知は表示しない）
  const allNotifs = Array.isArray(state.notifications) ? state.notifications : [];
  const notifs = allNotifs.filter(n => n.eventId === p.id);
  const unreadCount = notifs.filter(n => !n.read).length;

  // 絞り込み。★既定は「未読があれば未読、無ければすべて」。
  //   本番では未読が 83%・9割が1か月より古いので、既定を「すべて」にすると
  //   開いた瞬間に読み終わった古い通知が画面を埋める。
  const filter = state.notifFilter || (unreadCount > 0 ? 'unread' : 'all');
  const shown = filter === 'unread' ? notifs.filter(n => !n.read) : notifs;

  const filterHtml = notifs.length === 0 ? '' : `
    <div class="p-notification__filter">
      ${Components.Segmented('notif-filter', [
        { id: 'unread', label: `未読${unreadCount > 0 ? ` ${Components.badgeText(unreadCount)}` : ''}`,
          onclick: "window._app.setNotifFilter('unread')", log: 'notif_filter_unread' },
        { id: 'all', label: 'すべて',
          onclick: "window._app.setNotifFilter('all')", log: 'notif_filter_all' },
      ], { active: filter, round: true, compact: true })}
    </div>`;

  const notifsHtml = shown.length === 0
    ? (filter === 'unread'
        ? `<p class="p-notification__empty">未読の通知はありません</p>`
        : `<p class="p-notification__empty">通知はありません</p>`)
    : _renderNotifGroups(shown, p);

  return `
    <div class="p-notification u-page-transition">
      ${claimingHtml}
      <section class="p-notification__section p-notification__section--grow">
        <div class="p-notification__head">
          <h2 class="p-notification__title">通知</h2>
          ${unreadCount > 0 ? `
            <button type="button" onclick="window._app.markAllNotificationsRead()"
              class="p-notification__read-all">すべて既読</button>` : ''}
        </div>
        ${filterHtml}
        <!-- ★通知タブを開いたとき・未読／すべてを切り替えたときだけ、日付のまとまりを順に出す（motion.js の staggerClass） -->
        <div class="p-notification__groups${shown.length ? staggerClass('notifications', `${p.id}|${filter}`) : ''}">${notifsHtml}</div>
      </section>
    </div>`;
}

/* ── 通知一覧の組み立て ──────────────────────────────────────────────
   ★本番実測（2026-09-21）：1画面に並ぶのは中央値8件・最大16件。**量は多くない**。
     読みづらさの正体は「全部が同じ見た目の一文」で、未読が 83%・9割が30日より古い、
     つまり**溜めっぱなしで誰も片づけていない**こと。そこで3つ入れてある：
       1. 未読／すべての絞り込み（既定は未読）
       2. 今日・昨日・今週・それ以前の見出し
       3. 同じタスクの通知をまとめる（作成→変更→完了が3行に散らない）
   ★件数が増えたら無限スクロールを、と考えないこと。1ユーザー100件
     （notificationStore の MAX_PER_USER）・TTL 90日で頭打ちになっている。 */

// 「同じタスクのまとめ」を開いている group のキー。
// ★モジュール変数に持つ（SSE の再描画をまたいで開いたままにするため）。
// ★開閉では state.render() を呼ばず、クラスの付け外しだけで済ませる
//   （描き直すとスクロール位置が飛ぶ。イベント設定のアコーディオンと同じ理由）。
const _openNotifGroups = new Set();

/** 通知を「今日 / 昨日 / 今週 / それ以前」に振り分けるときのキーと見出し */
function _notifDateBucket(ts) {
  const d = new Date(ts || 0);
  const today = new Date();
  const dayStart = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((dayStart(today) - dayStart(d)) / 86_400_000);
  if (days <= 0) return { key: 'today',  label: '今日' };
  if (days === 1) return { key: 'yday',   label: '昨日' };
  if (days < 7)   return { key: 'week',   label: '今週' };
  return { key: 'older', label: 'それ以前' };
}

/**
 * 1件ぶんの行（横スワイプで削除できるカード）。
 * ★`data-notif-id` はスワイプ削除が掴む目印。まとめても**行は1通ずつ**のままにして
 *   あるので、削除の単位は今までどおり1件（まとめて消えたりしない）。
 */
function _notifRowHtml(n, p, opts = {}) {
  const actor = n.actorId ? (p.members || []).find(m => m.userId === n.actorId) : null;
  // 本文は「〇〇 さんが…」で始まるものが多い。見出しに名前を出すので重複を削る
  //（role_assigned など名前で始まらない文面もあるため、消せたときだけ見出しを出す）
  let body = n.message || '';
  let head = '';
  if (n.actorName && body.startsWith(`${n.actorName} さんが`)) {
    body = body.slice(`${n.actorName} さんが`.length);
    head = n.actorName;
  }
  // ★アーカイブの公開は、やった人のアバターではなく種類のアイコン（icon-mainboard-pressed.svg）を出す（2026-11-26。名前は見出しに出る）
  const avatar = actor && n.type !== 'archive_published'
    ? Components.UserAvatar(actor, { size: 32 })
    : `<div class="p-notification__icon" style="--notif-color:${_notifIconBg(n.type)}">${_notifIcon(n.type)}</div>`;

  return `
    <div class="notif-swipe-row p-notification__row${opts.hidden ? ' is-collapsed' : ''}" data-notif-id="${n.id}">
      <div class="p-notification__row-delete">
        <span class="c-icon p-notification__row-delete-icon" style="--icon:url('/images/icon/icon-delete.svg');--icon-size:20px" aria-hidden="true"></span>
      </div>
      <!-- ★p-notification__swipe-card は横スワイプの対象として JS が掴む目印 -->
      <div class="p-notification__swipe-card${n.read ? '' : ' is-unread'}" role="button" tabindex="0"
        onclick="window._app.openNotification('${n.id}', '${n.missionId || ''}')">
        ${avatar}
        <div class="p-notification__body">
          <div class="p-notification__meta">
            <span class="p-notification__actor">${_esc(head)}</span>
            <span class="p-notification__time">${_formatNotifTime(n.createdAt)}</span>
          </div>
          <p class="p-notification__message">${_esc(body)}</p>
        </div>
        ${!n.read ? '<span class="p-notification__dot"></span>' : ''}
      </div>
    </div>`;
}

/** 日付の見出し＋同じタスクのまとめ、までを含んだ一覧 */
function _renderNotifGroups(list, p) {
  // 日付ごとに分ける（並びは元のまま＝新しい順）
  const buckets = [];
  for (const n of list) {
    const b = _notifDateBucket(n.createdAt);
    let cur = buckets.at(-1);
    if (!cur || cur.key !== b.key) { cur = { key: b.key, label: b.label, items: [] }; buckets.push(cur); }
    cur.items.push(n);
  }

  return buckets.map(b => {
    // 同じタスクの通知をまとめる。★まとめるのは同じ日付の見出しの中だけ
    //   （見出しをまたいでまとめると、まとめた側がどの日のものか言えなくなる）
    const groups = [];
    const byMission = new Map();
    for (const n of b.items) {
      if (!n.missionId) { groups.push([n]); continue; }
      const g = byMission.get(n.missionId);
      if (g) { g.push(n); continue; }
      const created = [n];
      byMission.set(n.missionId, created);
      groups.push(created);
    }

    const rows = groups.map(g => {
      if (g.length === 1) return _notifRowHtml(g[0], p);
      const key  = `${b.key}:${g[0].missionId}`;
      const open = _openNotifGroups.has(key);
      const unread = g.filter(n => !n.read).length;
      return `
        <div class="p-notification__group" data-notif-group="${key}">
          ${_notifRowHtml(g[0], p)}
          ${g.slice(1).map(n => _notifRowHtml(n, p, { hidden: !open })).join('')}
          <button type="button" onclick="window._app.toggleNotifGroup('${key}')"
            data-log="notif_group_toggled"
            class="p-notification__group-more" aria-expanded="${open}">
            <span>同じタスクの通知 他${g.length - 1}件${unread > 0 && !open ? `（未読${unread}）` : ''}</span>
            <span class="p-notification__group-chevron"><span class="c-icon c-icon--down" style="--icon:url('/images/icon/icon-chevron.svg');--icon-size:14px" aria-hidden="true"></span></span>
          </button>
        </div>`;
    }).join('');

    return `
      <h3 class="p-notification__date">${b.label}</h3>
      ${rows}`;
  }).join('');
}

/**
 * まとめの開閉。★描き直さずにクラスだけ付け外しする。
 * 開いたことは _openNotifGroups が覚えているので、SSE の再描画でも開いたまま。
 */
export function toggleNotifGroup(key) {
  const box = [...document.querySelectorAll('[data-notif-group]')]
    .find(el => el.dataset.notifGroup === key);
  if (!box) return;
  const open = !_openNotifGroups.has(key);
  if (open) _openNotifGroups.add(key); else _openNotifGroups.delete(key);
  box.querySelectorAll('.p-notification__row').forEach((row, i) => {
    if (i === 0) return;                      // 先頭（代表）は常に出す
    row.classList.toggle('is-collapsed', !open);
  });
  box.querySelector('.p-notification__group-more')?.setAttribute('aria-expanded', String(open));
}

// 通知アイコンの背景色。CSS 変数 --notif-color として渡す
// ★背景はアイコンの素材の色にそろえる（緑の素材＝淡い緑・青＝淡い青・黄＝淡い黄。2026-11-18）。
//   素材の色を変えたら _NOTIF_ICONS の bg も直す
function _notifIconBg(type) {
  const icon = _NOTIF_ICONS[type];
  if (icon) return icon.bg;
  if (type === 'motivation_reaction') return 'var(--color-danger-tint2)';
  return 'var(--button-secondary)';
}

// 通知の種類 → アイコンの素材（_notifIcon）と、その色に合わせた背景（_notifIconBg）
const _NOTIF_BG_GREEN  = 'var(--color-success-tint)';
const _NOTIF_BG_BLUE   = 'var(--color-info-tint)';
const _NOTIF_BG_YELLOW = 'var(--color-warning-tint)';
const _NOTIF_ICONS = {
  mission_cleared:    { file: 'icon-mini-completion.svg',        bg: _NOTIF_BG_GREEN },
  assigned_to_me:     { file: 'icon-mini-assignment-myself.svg', bg: _NOTIF_BG_GREEN },
  someone_claimed:    { file: 'icon-mini-apply.svg',             bg: _NOTIF_BG_GREEN },
  self_claimed:       { file: 'icon-mini-apply.svg',             bg: _NOTIF_BG_GREEN },
  assignment_decided: { file: 'icon-mini-assignment.svg',        bg: _NOTIF_BG_GREEN },
  // 参加の申請（2026-12-02）。申請した人はまだメンバーにいないので、アバターではなくこのアイコンが出る
  member_applied:     { file: 'icon-mini-join.svg',              bg: _NOTIF_BG_BLUE },
  member_joined:      { file: 'icon-mini-join.svg',              bg: _NOTIF_BG_BLUE },
  role_assigned:      { file: 'icon-mini-roled.svg',             bg: _NOTIF_BG_BLUE },
  mission_created:    { file: 'icon-mini-create-task.svg',       bg: _NOTIF_BG_GREEN },
  mission_updated:    { file: 'icon-mini-modification-task.svg', bg: _NOTIF_BG_GREEN },
  mission_reverted:   { file: 'icon-mini-cancel.svg',            bg: _NOTIF_BG_GREEN },
  public_comment:     { file: 'icon-mini-comment.svg',           bg: _NOTIF_BG_YELLOW },
  // タスクのチャット（2026-12-02）。ふだんは送った人のアバター。★出るのは送った人がイベントを抜けたあとだけ
  chat_message:       { file: 'icon-mini-comment.svg',           bg: _NOTIF_BG_YELLOW },
  // アーカイブを公開した（2026-11-26）。★アイコンは既存の icon-mainboard-pressed.svg（緑）
  archive_published:  { file: 'icon-mainboard-pressed.svg',      bg: _NOTIF_BG_GREEN },
};

function _notifIcon(type) {
  const cls = 'w-4 h-4';
  // ★種類ごとのアイコンは素材（public/images/icon/icon-mini-*.svg。色も素材が持つ）。2026-11-18
  //   素材を足したら _NOTIF_ICONS に1行足す。意気込み（🔥）と既定（丸）はそのまま
  const icon = _NOTIF_ICONS[type];
  if (icon) return `<img src="/images/icon/${icon.file}" width="16" height="16" alt="">`;
  switch (type) {
    case 'motivation_reaction':
      // 素材の縦横比（160.78:186.79）を保つ。背景の円は .p-notification__icon（--notif-color）のまま
      return `<img src="/images/icon/icon-fire.svg" width="16" height="19" alt="">`;
    default:
      return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="#A7AAAC" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>`;
  }
}

function _formatNotifTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000)    return 'たった今';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}時間前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function _esc(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// タスクの残り日数テキスト（dates をソートし最終日から計算）
/**
 * 締切順のときだけ、タスクの間に月の見出しを差し込む。
 *
 * ★見出しを出すのは締切順のときだけ。優先度順・制作日順では並びが月と無関係なので、
 *   見出しを付けると嘘になる。
 * ★`missions` と `cards` は**同じ並び・同じ長さ**であること（添字で対応づける）。
 * ★超過したタスクも「その月」の見出しの下に置く（先頭に「超過」を作らない）。
 *   並びが日付順のままになり、規則が単純で予測しやすい。カードには赤字で
 *   「N日超過」と出るので、見落とすことはない。
 * ★締切が無いものは**末尾に「期限なし」**でまとめる。getSortedMissions が
 *   Infinity で最後尾に寄せているので、並べ替えはせず見出しだけ足す。
 *
 * @param {Array} missions 並び替え済みのタスク
 * @param {Array<string>} cards 同じ並びのカード HTML
 */
function _withMonthHeadings(missions, cards) {
  if (state.missionSortMode !== 'deadline') return cards.join('');

  const keys = missions.map(_deadlineMonthKey);
  // 年をまたぐときだけ見出しに年を出す（同じ年なら「9月」だけで足りる）
  const years = new Set(keys.filter(Boolean).map(k => k.slice(0, 4)));
  const withYear = years.size > 1;

  let prev;
  const out = [];
  for (let i = 0; i < cards.length; i++) {
    const k = keys[i];
    if (k !== prev) {
      out.push(`<h3 class="p-main-board__month">${_monthHeadingLabel(k, withYear)}</h3>`);
      prev = k;
    }
    out.push(cards[i]);
  }
  return out.join('');
}

/** 締切の月キー 'YYYY-MM'。締切が無ければ null
 *  ★m.dates は未ソートで保存される（落とし穴 12）。必ずソートしてから最終日を取る。 */
function _deadlineMonthKey(m) {
  const dates = Array.isArray(m?.dates) ? m.dates.filter(Boolean) : [];
  if (dates.length === 0) return null;
  return String([...dates].sort().at(-1)).slice(0, 7);
}

/** 見出しの文言。null は「期限なし」 */
function _monthHeadingLabel(key, withYear) {
  if (!key) return '期限なし';
  const [y, mo] = key.split('-');
  return withYear ? `${Number(y)}年 ${Number(mo)}月` : `${Number(mo)}月`;
}

function _missionDeadlineText(m) {
  if (!Array.isArray(m.dates) || m.dates.length === 0) {
    return '<span class="p-main-board__deadline">スケジュール未設定</span>';
  }
  const endDate = [...m.dates].sort().at(-1);
  const target = new Date(endDate);
  const now = new Date();
  target.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);
  const diff = Math.ceil((target.getTime() - now.getTime()) / 86_400_000);
  const cls = 'p-main-board__deadline';
  if (diff < 0)   return `<span class="${cls} ${cls}--urgent">${-diff}日超過</span>`;
  if (diff === 0) return `<span class="${cls} ${cls}--urgent">今日まで</span>`;
  return `<span class="${cls}">残り${diff}日</span>`;
}

// 締め切り系トースト（sessionStorage でセッション内重複抑制）
function _checkMissionDeadlineNotifications(missions) {
  if (!Array.isArray(missions)) return;
  const today = todayStr();
  // ★日数差（diff）の計算に要るので Date も持つ。時刻を 0 に落としてから引く
  //   （時刻が残っていると、同じ日でも切り上げで1日ずれる）。
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const toasts = [];
  for (const m of missions) {
    if (m.status === 'cleared') continue;
    if (!Array.isArray(m.dates) || m.dates.length === 0) continue;
    const sorted    = [...m.dates].sort();
    const startDate = sorted[0];
    const endDate   = sorted[sorted.length - 1];
    const target    = new Date(endDate);
    target.setHours(0, 0, 0, 0);
    const diff = Math.ceil((target.getTime() - now.getTime()) / 86_400_000);
    const title = m.title.length > 15 ? m.title.slice(0, 15) + '…' : m.title;

    if (startDate === endDate && today === startDate) {
      // 1日のみのタスク → 締め切り当日
      const key = `notif:${m.id}:single:${today}`;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, '1'); toasts.push(`「${title}」締め切り当日です`); }
    } else if (today === startDate) {
      // 期間スタート（複数日）
      const key = `notif:${m.id}:start:${today}`;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, '1'); toasts.push(`「${title}」の期間が始まりました・残り${diff}日`); }
    } else if (diff === 1) {
      // 締め切り前日
      const key = `notif:${m.id}:1day:${today}`;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, '1'); toasts.push(`「${title}」の締め切りまで残り1日`); }
    } else if (diff === 0) {
      // 締め切り当日（複数日タスクの最終日）
      const key = `notif:${m.id}:due:${today}`;
      if (!sessionStorage.getItem(key)) { sessionStorage.setItem(key, '1'); toasts.push(`「${title}」の締め切り当日です`); }
    }
  }

  toasts.forEach((msg, i) => {
    setTimeout(() => {
      const t = document.createElement('div');
      t.className = 'c-toast c-toast--wide';
      t.textContent = msg;
      document.body.appendChild(t);
      setTimeout(() => { t.style.transition = 'opacity 0.4s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 3000);
    }, i * 600);
  });
}

// 応募期限の表示
function _fmtDeadline(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 完了日表示（M月D日）
function _fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

// 年月日まで（アーカイブの最終更新。時刻は出さない）
function _fmtYmd(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// 振り返りの判定（うまくいった／つまずいた）。★文言は OUTCOME_CHOICES から（直書きしない）。
// ★判定で行を薄くしない・赤くしない（半透明の意味は「外に出ない」の1つだけ。指示書B §1）
function _outcomeTagHtml(outcome) {
  const c = OUTCOME_CHOICES[outcome];
  return c ? `<span class="p-archive__outcome-tag p-archive__outcome-tag--${c.id}">${_esc(c.label)}</span>` : '';
}

/**
 * userId 配列 → アバター＋名前のチップ列（HTML）。
 *
 * ★アバターには userId を渡す。タップでプロフィールが開く（UserAvatar 側で
 *   stopPropagation しているので、タスクカードのタップとは干渉しない）。
 * ★max（既定3）人まで出し、超過分は「他N人」に集約する。カードの1行に収める
 *   ためで、ここを増やすとタスク一覧が縦に伸びる。
 * ★**戻り値は HTML**。埋め込む側で _esc に通さないこと（二重エスケープになる）。
 *   名前は中で _esc 済み。
 */
function _resolveUserChips(p, userIds, max = 3) {
  if (!Array.isArray(userIds) || userIds.length === 0) return '未確定';
  const shown = userIds.slice(0, max);
  const rest  = userIds.length - shown.length;
  const chips = shown.map(uid => {
    const member = (p.members || []).find(m => m.userId === uid);
    const name = member ? member.username : '不明なユーザー';
    return `<span class="p-main-board__user-chip">${
      Components.UserAvatar(member || { username: name }, { size: 20, userId: uid })
    }<span class="p-main-board__user-chip-name">${_esc(name)}</span></span>`;
  }).join('');
  return chips + (rest > 0 ? `<span class="p-main-board__user-more">他${rest}人</span>` : '');
}
