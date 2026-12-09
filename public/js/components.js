// ===== UIコンポーネント =====
import { state } from './state.js';
import { LABEL_CONFIG } from './constants.js';
import { formatFileSize, getEventMainVisual, fileKindLabel, fileOpensInBrowser } from './utils.js';
import { api } from './api.js';

function _initial(name) {
  return String(name || '?').trim().charAt(0).toUpperCase() || '?';
}
function _escAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function _escText(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ヘッダー画像の読み出しは utils.js の getEventMainVisual に移した（アーカイブと共用するため）

// サムネイルのエンプティーステート。avif → webp → png の順に並べ、
// ブラウザが対応する最も軽い形式を選ぶ（avif 2.7KB / webp 7KB / png 26KB）。
const THUMB_EMPTY_BASE = '/images/emptystate/thumbnail-image-emptystate';

// セグメンテッドコントロールのつまみが「前回どこにいたか」。
// ★描き直しをまたいで滑らせるために要る（Components.Segmented の説明を参照）。
const _segAt = new Map();

export const Components = {
  /**
   * メール認証バナー（未認証ユーザーのみ表示。HOMEとイベント画面の両方で使う）
   */
  VerifyBanner() {
    const u = state.currentUser;
    if (!u || u.isVerified) return '';
    // スタイル: public/css/object/component/_banner.css
    return `
      <div class="c-banner">
        <span class="c-banner__icon" aria-hidden="true">⚠</span>
        <div class="c-banner__body">
          <p class="c-banner__title">メールアドレス未認証</p>
          <p class="c-banner__text">新規イベントの作成など、一部の機能はメール認証完了まで使えません。</p>
          <button type="button" onclick="window._app.openVerifyModal()" class="c-banner__action">
            認証コードを入力する
          </button>
        </div>
      </div>`;
  },

  /**
   * ヘッダー
   * @param {object|null} project - イベントオブジェクト（nullでホーム用ヘッダー）
   */
  // opts.compact … 広い画面のメインボード。イベント名だけにする（ホーム・フィードバック・設定は左端の列 BoardRail へ移す）
  // opts.trailing … 右端をこの HTML に差し替える（スマホのメインタブの日付チップ。2026-09-28）。
  //   ★フィードバックと設定はそのとき日付の行（通知の下）に移る（mainBoard.js の pinnedAux）
  Header(project, opts = {}) {
    if (!project) {
      const username = state.currentUser?.username || '';
      const verified = !!state.currentUser?.isVerified;
      return `
        <header class="l-header l-header--home">
          <div class="l-header__lead">
            ${username ? `
              <button type="button" id="user-menu-btn" onclick="window._app.toggleUserMenu(event)"
                class="l-header__user">
                ${this.UserAvatar(state.currentUser, { size: 28 })}
                <span class="l-header__username">${_escText(username)}</span>
                ${!verified ? '<span class="l-header__badge-unverified" title="メール未認証"></span>' : ''}
              </button>` : ''}
          </div>
          <!-- ★HOME の入口は2つ並べる。以前は「作成」しか無く、招待コードで参加する
               導線がユーザーメニューの奥にしか無かった。
               ★どちらも「丸い背景＋アイコンだけ」。ラベルを出していた時期があるが、
                 2つ並べると約240px を占めてユーザー名の居場所が無くなった。
               ★並びは「作成 → 参加」。作った人が繰り返し使うのは作成側なので左に置く。
               ★ラベルが無いので aria-label は必須。外すと読み上げで用が分からない。
               ★広い画面（タブレット・PC）では幅に余裕があるので、ラベル付きの角丸四角に広げる
                 （l-header__action-label。表示の切り替えは layout/_header.css の :root.is-wide）。 -->
          <div class="l-header__actions">
            <button type="button" onclick="${verified ? `window._app.setView('CREATE_EVENT_INFO')` : `window._app.requireVerification()`}"
              data-log="home_create_event"
              class="l-header__action l-header__action--create${verified ? '' : ' l-header__action--locked'}"
              aria-label="イベントを作成">
              <img src="/images/icon/icon-home-plus.svg" alt="" class="l-header__action-icon">
              <span class="l-header__action-label">イベントを作成</span>
            </button>
            <button type="button" onclick="window._app.openJoinByCodeModal()"
              data-log="home_join_by_code" class="l-header__action l-header__action--join"
              aria-label="イベントに参加">
              <img src="/images/icon/icon-join.svg" alt="" class="l-header__action-icon">
              <span class="l-header__action-label">イベントに参加</span>
            </button>
            <!-- ★プラットフォーム（公開ページ「みんなの記録」/explore。2026-11-18）への入口。作成・参加より目立たせない
                 （白地・影の無い控えめなボタン。枠は灰色。layout/_header.css の --platform）。
                 ★参加との間はボタン1つぶん空ける（別の種類の入口だと分かるように）。
                 ★新しいタブで開く。同じサーバーの /explore（本番は https://evecre-ver-2-2-1.onrender.com/explore） -->
            <a href="/explore" target="_blank" rel="noopener"
              data-log="home_platform" class="l-header__action l-header__action--platform"
              aria-label="プラットフォームを開く">
              <img src="/images/icon/icon-platform.svg" alt="" class="l-header__action-icon">
              <span class="l-header__action-label">プラットフォーム</span>
            </a>
          </div>
        </header>`;
    }

    return `
      <header class="l-header l-header--event">
        <div class="l-header__group">
          ${opts.compact ? '' : `
          <!-- ★戻る。どのタブからでもメインボードへ入ってきた画面（ホーム／プロジェクト詳細）へ（main.js の boardBack）。
               ★広い画面のメインボード（compact）では出さない。ホームは左端の列の一番上（BoardRail。2026-11-04） -->
          <button type="button" onclick="window._app.boardBack()" aria-label="前の画面へ戻る"
            class="l-header__back">
            <img src="/images/icon/icon-chevron.svg" class="l-header__back-icon" alt="">
          </button>`}
          <!-- ★タイトル横の山イラストは削除した（簡易山ビジュアル MountainMini は 2026-11-18 に廃止）-->
          <span class="l-header__title">${_escText(project.name)}</span>
        </div>
        ${opts.compact ? (opts.trailing ? `<div class="l-header__actions">${opts.trailing}</div>` : '') : opts.trailing ? `<div class="l-header__actions">${opts.trailing}</div>` : `<div class="l-header__actions">
          <a href="https://forms.gle/qh1nXQxXm3YNQfsk9" target="_blank" rel="noopener noreferrer"
            data-log="header_feedback" class="l-header__action" aria-label="フィードバックを送る">
            <img src="/images/icon/icon-feedback.svg" class="l-header__action-image" alt="">
          </a>
          <button type="button" onclick="window._app.toggleProjectMenu(event)" id="project-menu-btn"
            data-log="header_project_menu" class="l-header__action">
            <img src="/images/icon/icon-setting.svg" class="l-header__action-image" alt="">
          </button>
        </div>`}
      </header>`;
  },

  /**
   * 広い画面（タブレット・PC）のメインボードの左端の列。上から ホーム／メインボード／アーカイブ／通知／フィードバック／設定。
   * ★ホームは 2026-11-04 にヘッダーの左端から一番上へ移した。行き先は常にホーム（goHome。フォルダから入ってもフォルダへは戻らない）。
   * ★各ボタンの下に名前の札（l-rail__label）。丸の下端に重ねてはみ出させる（2026-11-04）。
   * スタイル: public/css/layout/_rail.css（丸い白地にアイコン。いま開いているタブは塗り）
   * ★スマホでは使わない（スマホはボトムナビ Components.BottomNav。通知もそちら）。
   * ★通知のバッジは [data-notif-entry] で refreshNotifBadge が差し替える（ダッシュボード表示では、ここが唯一の入口）。
   * ★フィードバック・設定はヘッダーから移したもの。ヘッダー（compact）には出さない（同じボタンを2つ置かない）。
   * @param {object} project
   * @param {'MAIN'|'ARCHIVE'|'NOTIFICATIONS'} active
   */
  BoardRail(project, active) {
    const on = (id) => active === id ? ' is-active' : '';
    const unread = this.unreadCountFor(project?.id);
    return `
      <nav class="l-rail" aria-label="イベントのメニュー">
        <button type="button" onclick="window._app.goHome()" data-log="rail_home"
          class="l-rail__item l-rail__item--home" aria-label="ホーム">
          <img src="/images/icon/icon-home-default.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">ホーム</span>
        </button>
        <button type="button" onclick="window._app.setTab('MAIN')" data-log="rail_main"
          class="l-rail__item${on('MAIN')}" aria-label="メインボード">
          <img src="/images/icon/icon-mainboard-${active === 'MAIN' ? 'pressed' : 'default'}.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">メインボード</span>
        </button>
        <button type="button" onclick="window._app.setTab('ARCHIVE')" data-log="rail_archive"
          class="l-rail__item${on('ARCHIVE')}" aria-label="アーカイブ">
          <img src="/images/icon/icon-archive-${active === 'ARCHIVE' ? 'pressed' : 'default'}.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">アーカイブ</span>
        </button>
        <button type="button" onclick="window._app.setTab('NOTIFICATIONS')" data-notif-entry data-log="notif_open"
          class="l-rail__item${on('NOTIFICATIONS')}" aria-label="通知">
          <img src="/images/icon/icon-notification-${active === 'NOTIFICATIONS' ? 'pressed' : 'default'}.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">通知</span>
          ${unread > 0 ? `<span class="p-main-board__notif-badge">${this.badgeText(unread)}</span>` : ''}
        </button>
        <a href="https://forms.gle/qh1nXQxXm3YNQfsk9" target="_blank" rel="noopener noreferrer"
          data-log="header_feedback" class="l-rail__item l-rail__item--tools" aria-label="フィードバックを送る">
          <img src="/images/icon/icon-feedback.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">フィードバック</span>
        </a>
        <button type="button" onclick="window._app.toggleProjectMenu(event)" data-log="header_project_menu"
          class="l-rail__item" aria-label="イベント設定">
          <img src="/images/icon/icon-setting.svg" class="l-rail__icon" alt="">
          <span class="l-rail__label" aria-hidden="true">設定</span>
        </button>
      </nav>`;
  },

  /**
   * スマホのメインボードのボトムナビ（メインボード／アーカイブ／通知）。2026-10-25。
   * ★旧 Components.Tabs（ヘッダーの下のタブ .l-tabs）の後継。タブはここへ移して無くした。
   * ★3つは同じ階層の兄弟タブ。切り替えても戻るの履歴は積まない（戻るはいつもホーム。main.js の boardBack）。
   *   ホームはここに入れない（階層が1つ上。ヘッダー左上の戻るで行く）。
   * ★通知の入口はスマホではここ1か所（[data-notif-entry]。未読バッジは refreshNotifBadge が差し替える）。
   * ★中身の上に重ねて浮かせる（一覧やページの下に、このぶんの余白は足さない。2026-10-25 の決定）。
   * ★広い画面では出さない（左端の列 Components.BoardRail）。イベント設定などメインボードの外でも出さない。
   *   スタイル: public/css/layout/_bottom-nav.css
   * @param {object} project
   * @param {'MAIN'|'NOTIFICATIONS'|'ARCHIVE'} active
   */
  BottomNav(project, active) {
    const unread = this.unreadCountFor(project?.id);
    const item = (id, key, icon, label, extra = '', badge = '') => `
        <button type="button" onclick="window._app.setTab('${id}')" ${extra}
          class="l-bottom-nav__item l-bottom-nav__item--${key}${active === id ? ' is-active' : ''}">
          <span class="l-bottom-nav__icon-wrap">
            <img src="/images/icon/icon-${icon}-${active === id ? 'pressed' : 'default'}.svg" class="l-bottom-nav__icon" alt="">
            ${badge}
          </span>
          <span class="l-bottom-nav__label">${label}</span>
        </button>`;
    return `
      <nav class="l-bottom-nav" aria-label="メニュー">
        ${item('MAIN', 'main', 'mainboard', 'メインボード', 'data-log="nav_main"')}
        ${item('ARCHIVE', 'archive', 'archive', 'アーカイブ', 'data-log="nav_archive"')}
        ${item('NOTIFICATIONS', 'notifications', 'notification', '通知', 'data-notif-entry data-log="notif_open"',
          unread > 0 ? `<span class="p-main-board__notif-badge">${this.badgeText(unread)}</span>` : '')}
      </nav>`;
  },

  /**
   * 通知バッジの数字だけを、いまある DOM に当てて更新する。
   *
   * ★全画面 render() の代わり。SSE でチャットが届くたびに画面を丸ごと作り直していたのを
   *   やめるために足した（realtime.js の chatMessage）。
   * ★当てる先は通知の入口（[data-notif-entry]。スマホはボトムナビ、広い画面は左端の列）。
   *   2026-09-23 に通知をタブバーから外した（タブ自体も 2026-10-25 にボトムナビへ移して無くした）。
   * ★数え方は unreadCountFor に集約（表示中のイベントの未読だけ）。
   * ★バッジ要素は unread > 0 のときしか存在しない。無ければ作り、0 になったら消す。
   * ★ベルが画面に無い（ホーム・設定など）ときは何もしない。
   */
  refreshNotifBadge() {
    const item = document.querySelector('[data-notif-entry]');
    if (!item) return;

    const unread = Components.unreadCountFor(window.state?.selectedEventId);

    let badge = item.querySelector('.p-main-board__notif-badge');
    if (unread <= 0) { badge?.remove(); return; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'p-main-board__notif-badge';
      item.appendChild(badge);
    }
    badge.textContent = Components.badgeText(unread);
  },

  /**
   * セグメンテッドコントロール（基本設定 / 詳細設定、未読 / すべて）。
   * スタイル: public/css/object/component/_segmented.css
   *
   * ★つまみを**滑らせる**ために、描き直しても「直前の位置」から始める。
   *   この画面は選択のたびに innerHTML を丸ごと作り直すので、素直に新しい位置で
   *   描くと transition が走らず、つまみが瞬間移動する。
   *   描くときは前回の位置を入れておき、`segmentedSettle()` が次のフレームで
   *   目的の位置へ動かす（そこで初めて transition が効く）。
   * ★`id` は場所ごとに固定の文字列（位置を覚えるキー）。
   *
   * @param {string} id       位置を覚えるキー（'mission-tab' など）
   * @param {Array}  items    [{ id, label, onclick, log }]
   * @param {object} opts     active … 選択中の id / round / compact / className
   */
  Segmented(id, items, opts = {}) {
    const to = Math.max(0, items.findIndex(x => x.id === opts.active));
    const from = _segAt.has(id) ? _segAt.get(id) : to;
    const cls = ['c-segmented',
      opts.round ? 'c-segmented--round' : '',
      opts.compact ? 'c-segmented--compact' : '',
      opts.className || ''].filter(Boolean).join(' ');
    return `
      <div class="${cls}" role="tablist" data-seg="${id}" data-seg-to="${to}"
        style="--seg-count:${items.length};--seg-index:${from}">
        <span class="c-segmented__thumb" aria-hidden="true"></span>
        ${items.map(it => `
          <button type="button" role="tab" aria-selected="${it.id === opts.active}"
            onclick="${it.onclick}"${it.log ? ` data-log="${it.log}"` : ''}
            class="c-segmented__item${it.id === opts.active ? ' is-active' : ''}">${it.label}</button>`).join('')}
      </div>`;
  },

  /**
   * 描き終わったセグメンテッドコントロールを目的の位置へ滑らせる。
   * ★描画した直後に呼ぶこと（呼ばないとつまみが前回の位置に取り残される）。
   * ★次のフレームで書く。同じフレームで書くと「前回の位置」が一度も
   *   反映されないまま上書きされ、transition が走らない。
   */
  segmentedSettle() {
    document.querySelectorAll('[data-seg-to]').forEach(el => {
      const to = +el.dataset.segTo || 0;
      _segAt.set(el.dataset.seg, to);
      requestAnimationFrame(() => el.style.setProperty('--seg-index', String(to)));
    });
  },

  /**
   * そのイベントの未読通知の数。
   *
   * ★数え方はここ1本にする。以前は Tabs / refreshNotifBadge が同じ式を持っており、
   *   「ずらさないこと」と注意書きで担保していた。ホームのサムネイルにも
   *   バッジを出すことになり、3箇所目を書き写す前に関数へまとめた（2026-09-21）。
   * ★通知は全イベント分が手元にあるので、**必ず eventId で絞る**こと。
   */
  unreadCountFor(eventId) {
    if (!eventId) return 0;
    const list = window.state?.notifications;
    return Array.isArray(list) ? list.filter(n => !n.read && n.eventId === eventId).length : 0;
  },

  /**
   * バッジに出す文字。★上限は 99+（3文字）。
   * 100件以上を数字のまま出すとバッジが横に伸びてサムネイルを覆う。
   * ★実際には notificationStore の MAX_PER_USER=100 で頭打ちなので滅多に出ないが、
   *   上限を外すと「1人100件 × 全イベント」の合計を出す実装に変えたときに破綻する。
   */
  badgeText(n) {
    return n > 99 ? '99+' : String(n);
  },

  /**
   * イベントのサムネイルに重ねる未読バッジ（ホーム／フォルダ詳細で共用）。
   * 未読が無ければ空文字を返すので、呼び出し側で分岐しなくてよい。
   * ★親に position: relative が要る（`.c-thumbnail-wrap`）。
   */
  UnreadBadge(eventId) {
    const n = Components.unreadCountFor(eventId);
    if (n <= 0) return '';
    return `<span class="c-thumbnail__badge" aria-label="未読の通知 ${n}件">${Components.badgeText(n)}</span>`;
  },

  /**
   * ラベルタグ
   * @param {string} text
   */
  /**
   * ラベルタグ（builtIn + イベントのカスタムタグ対応）
   * @param {string} text
   */
  Tag(text) {
    // スタイル: public/css/object/component/_tag.css
    // ★色はユーザーが選べるので、ビルトインもカスタムも同じ --tag-color で渡す
    //   （クラスで塗り分けると2系統になり、カスタムタグ側が表現できない）。
    // ★タグ名はユーザーが作れる（customTags）ので必ずエスケープする。
    //   色は customTags の値だが、こちらもユーザー由来なので属性を閉じられないよう escape する。
    // ★属性の中なので _escAttr（" も ' もエスケープする）。_escText は " を通すので使わない
    const tag = (color) => `<span class="c-tag" style="--tag-color:${_escAttr(color)}">${_escText(text)}</span>`;

    const builtIn = LABEL_CONFIG[text];
    if (builtIn) return tag(builtIn.color);

    const p = state.events.find(x => x.id === state.selectedEventId);
    const custom = (p?.customTags || []).find(t => t.name === text);
    if (custom) return tag(custom.color);

    return tag('var(--color-text)');
  },

  /**
   * 編集ペンアイコン
   * @param {string} type
   */
  PenIcon(type) {
    // スタイル: public/css/object/component/_icon-button.css
    return `<button type="button" onclick="window._app.editArchiveItem('${type}')" class="c-icon-button" aria-label="編集">
      <img src="/images/icon/icon-edit.svg" class="c-icon-button__image" alt="">
    </button>`;
  },

  /**
   * ステップインジケーター（イベント作成フロー）
   * @param {1|2|3} step
   */
  /**
   * お祝いの火の粉（M4・参加承認。2026-10-31）。イラストを包んだ c-modal__celebrate の中に置く。
   * ★🔥の意気込み（leaderMotivationModal.js の p-invite__spark）と同じ fireSpark の動き。
   *   あちらはボタンを押したとき、こちらは開いたときに1回だけ飛ぶ。
   */
  CelebrateSparks() {
    return `<span class="c-modal__sparks" aria-hidden="true">${'<span class="c-modal__spark"></span>'.repeat(8)}</span>`;
  },

  /**
   * ステップ進捗インジケータ。
   *
   * ★total を省略すると従来どおり3ステップ。イベント作成（createEvent.js）は
   *   StepIndicator(1..3) のまま動くので、呼び出しを変えなくてよい。
   *
   * @param {number} step   現在のステップ（1始まり）
   * @param {number} [total=3] 全ステップ数
   * @param {{label?:string, compact?:boolean}} [opts]
   *   label   … 上に出す見出し（例「プロフィール作成（2/5）」）。フェーズの
   *             切り替わりを伝えたいときに使う
   *   compact … 現在位置だけ横長にする細いバー表示にする（ステップ数が多いとき向け）
   */
  StepIndicator(step, total = 3, opts = {}) {
    const { label = '', compact = false } = opts;
    // スタイル: public/css/object/component/_step-indicator.css
    // ★compact は「通過済み」も色が付く（残りが見える）。既定は現在地だけ色が付く。
    const dots = Array.from({ length: total }, (_, i) => i + 1).map(s => {
      if (!compact) {
        return `<div class="c-step-indicator__dot${s === step ? ' is-active' : ''}"></div>`;
      }
      const state_ = s === step ? ' is-active' : s < step ? ' is-done' : '';
      return `<div class="c-step-indicator__bar${state_}"></div>`;
    }).join('');
    return `
      <div class="c-step-indicator${compact ? ' c-step-indicator--compact' : ''}">
        ${label ? `<p class="c-step-indicator__label">${
          String(label).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : ''}
        <div class="c-step-indicator__dots">${dots}</div>
      </div>`;
  },

  /**
   * サムネイルのエンプティーステート画像。avif → webp → png の順に並べ、
   * ブラウザが対応する最も軽い形式を選ぶ。親要素の大きさに合わせて object-cover で埋める。
   * ★画像パスをここ1箇所に集約している（ホーム・プロジェクト詳細・アーカイブで共用）。
   */
  ThumbnailEmptyState() {
    // スタイル: public/css/object/component/_thumbnail.css
    return `
      <picture class="c-thumbnail__picture">
        <source srcset="${THUMB_EMPTY_BASE}.avif" type="image/avif">
        <source srcset="${THUMB_EMPTY_BASE}.webp" type="image/webp">
        <img src="${THUMB_EMPTY_BASE}.png" alt="" class="c-thumbnail__image" loading="lazy" data-fallback="thumb">
      </picture>`;
  },

  /**
   * イベントのサムネイル（aspect-ratio 3/2）。
   * メインビジュアルが設定されていればそれを、無ければエンプティーステート画像を表示する。
   * @param {object} project
   * @param {{className?: string, rounded?: string}} opts
   */
  EventThumbnail(project, opts = {}) {
    const extra   = opts.className || '';
    // ★rounded は追加の角丸クラス（c-thumbnail--sm など）。既定の角丸は .c-thumbnail が持つ
    const rounded = opts.rounded ?? '';
    const visual  = getEventMainVisual(project);
    const inner = visual
      ? `<img src="${visual}" alt="" class="c-thumbnail__image" loading="lazy" data-fallback="thumb">`
      : this.ThumbnailEmptyState();
    // ★未読バッジ（ホーム・フォルダ詳細）。イベントページへ入る前に「動きがあった」ことが
    //   分かるように、サムネイルの右上へ重ねる。opts.unread が true のときだけ出す
    //   （アーカイブの表紙など、通知と関係ない場所では出さない）。
    const badge = opts.unread ? this.UnreadBadge(project?.id) : '';
    // スタイル: public/css/object/component/_thumbnail.css
    // ★rounded は呼び出し側が Tailwind のクラスで渡してくる（Phase 3 で剥がす）。
    //   既定の角丸は .c-thumbnail が持つので、渡されなければそのままで良い。
    return `
      <div class="c-thumbnail ${rounded} ${extra}">
        ${inner}
        ${badge}
      </div>`;
  },

  /**
   * ユーザーアバター（画像があれば画像、無ければ頭文字）
   * @param {{username?:string, avatarUrl?:string|null}} user
   * @param {{size?:number, ring?:boolean, className?:string}} opts
   */
  /**
   * スキルタグ1つ（参加申請フォーム・イベント設定のプロフィール設定で共用）。
   * スタイル: public/css/object/component/_step-modal.css（.c-skill-tag）
   *
   * ★色だけに頼らず、できる=青＋チェック / やってみたい=黄緑＋プラス でも区別する。
   * @param {{id: string, label: string}} tag  SKILL_TAGS の1件
   * @param {object} opts
   *   on   … 選択中か
   *   kind … 'good'（できること）| 'want'（やってみたいこと）
   *   attr … タップを拾うための data 属性名（例 'data-jf-tag'）。値は tag.id
   */
  /**
   * 提出物の添付ファイル（PDF）のカード。1ページ目の絵＋名前＋「開く」「ダウンロード」。
   * タスク詳細とアーカイブで共用する。
   * ★ボタンは stopPropagation（アーカイブの記録はタップでタスク詳細を開くため）。
   * ★「開く」は R2 の公開 URL（ブラウザの PDF ビューアで開く）。「ダウンロード」は
   *   サーバーが署名付き URL へ転送し、元の名前で保存させる（別ドメインでは <a download> が効かない）。
   * @param {{url:string, name:string, size:number, thumb:string|null}} file
   * @param {string} eventId
   */
  /**
   * 提出画像（右上にダウンロード。2026-12-03）。cls は画面ごとの img のクラス、priv は非公開の中の画像。
   * ★R2 の画像はサーバーのダウンロード（署名付き URL へ転送）を通す。旧形式の dataURL はそのまま保存する
   */
  SubmissionImage(url, eventId, { cls = '', priv = false, index = 0 } = {}) {
    const ext = (/\.(png|webp|gif)(\?|$)/i.exec(url || '') || /^data:image\/(png|webp|gif)/.exec(url || '') || [null, 'jpg'])[1].toLowerCase();
    const name = `画像${index || ''}.${ext}`;
    const isData = /^data:/.test(url || '');
    const href = isData ? url : api.submissionFileDownloadUrl(eventId, url, name);
    return `<span class="c-media-save${priv ? ' u-private-text' : ''}">`
      + `<img src="${_escAttr(url)}" class="${_escAttr(cls)}" alt="提出画像" loading="lazy" data-fallback="submission">`
      + `<a href="${_escAttr(href)}"${isData ? ` download="${_escAttr(name)}"` : ''} class="c-media-save__button" aria-label="画像をダウンロード"`
      + ` onclick="event.stopPropagation()" data-log="submission_image_download">`
      + `<span class="c-icon" style="--icon:url('/images/icon/icon-download.svg');--icon-size:18px" aria-hidden="true"></span></a></span>`;
  },

  // 横並びの画像（2〜3枚。utils.js の submissionSegments の imageRow）。高さをそろえ、幅は縦横比のまま（--ar は initImageRowRatio）
  SubmissionImageRow(items, eventId, { priv = false } = {}) {
    return `<div class="c-image-row${priv ? ' u-private-text' : ''}">`
      + (items || []).map(it => Components.SubmissionImage(it.url, eventId, { cls: 'c-image-row__img', index: it.index })).join('')
      + '</div>';
  },

  SubmissionFileCard(file, eventId) {
    const name = file?.name || 'document.pdf';
    const kind = fileKindLabel(name);
    const stop = 'onclick="event.stopPropagation()"';
    // ★PDF・動画・音声・テキストだけ「開く」（Word や ZIP は開いてもダウンロードになるだけ）
    const opens = fileOpensInBrowser(name);
    const dl = _escAttr(api.submissionFileDownloadUrl(eventId, file.url, name));
    return `
      <div class="c-file-card">
        <a href="${opens ? _escAttr(file.url) : dl}" ${opens ? 'target="_blank" rel="noopener noreferrer"' : ''} ${stop}
          class="c-file-card__preview" aria-label="${_escAttr(name)} を${opens ? '開く' : 'ダウンロード'}">
          ${file.thumb
            ? `<img src="${_escAttr(file.thumb)}" class="c-file-card__thumb" alt="" loading="lazy" data-fallback="submission">`
            : `<span class="c-file-card__badge">${_escText(kind)}</span>`}
        </a>
        <div class="c-file-card__body">
          <p class="c-file-card__name">${_escText(name)}</p>
          <p class="c-file-card__size">${_escText(kind)}・${_escText(formatFileSize(file.size))}</p>
        </div>
        <div class="c-file-card__actions">
          ${opens ? `<a href="${_escAttr(file.url)}" target="_blank" rel="noopener noreferrer" ${stop}
            class="c-file-card__action" data-log="submission_file_open">開く</a>` : ''}
          <a href="${dl}" ${stop}
            class="c-file-card__action c-file-card__action--primary" data-log="submission_file_download">ダウンロード</a>
        </div>
      </div>`;
  },

  /**
   * 「この活動記録を共有する」の大きなチェック（振り返りの shareable）。3か所で共用する：
   * 完了後の振り返り・振り返りの編集モーダル・アーカイブの編集モード。★文言を1か所に揃えるため、ここで作る。
   * @param {{ id?: string, checked?: boolean, attrs?: string }} opts  attrs は <input> に足す属性（data-*）
   */
  // ★文言はここ1か所（2026-11-05 に「この活動記録を共有する」から変更）。published＝そのイベントがタスクも含めて公開済み
  //   （publicKnowledge かつ開催後）。公開済みなら「公開されます」、まだなら「公開候補にします」と言い分ける
  ShareCheck({ id = '', checked = false, attrs = '', published = false } = {}) {
    return `
      <label class="c-share-check">
        <input type="checkbox" class="c-share-check__input" ${id ? `id="${_escAttr(id)}"` : ''} ${checked ? 'checked' : ''} ${attrs}>
        <span class="c-share-check__box" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"
            stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </span>
        <span class="c-share-check__body">
          <span class="c-share-check__title">この活動記録を共有する</span>
          <span class="c-share-check__note">${published
            ? '他の団体や学生がイベントづくりの参考にできるよう、この記録は公開されます。'
            : '他の団体や学生がイベントづくりの参考にできるよう、この記録を公開候補にします。'}</span>
        </span>
      </label>`;
  },

  SkillTag(tag, { on = false, kind = 'good', attr = 'data-skill-tag' } = {}) {
    const a = `${attr}="${_escText(tag.id)}"`;
    if (!on) {
      return `<button type="button" ${a} aria-pressed="false" class="c-skill-tag">${_escText(tag.label)}</button>`;
    }
    const isGood = kind === 'good';
    const icon = isGood
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4"><polyline points="20 6 9 17 4 12"></polyline></svg>'
      : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
    return `<button type="button" ${a} aria-pressed="true" class="c-skill-tag ${isGood ? 'is-good' : 'is-want'}">${icon}${_escText(tag.label)}</button>`;
  },

  /**
   * アバター。
   * @param {object} user  { username, avatarUrl }
   * @param {object} opts
   *   size      … px（--avatar-size に渡す。文字サイズも比例する）
   *   ring      … 白フチを付ける
   *   className … 追加クラス
   *   userId    … ★渡すとタップでユーザー紹介モーダルが開く。
   *               自分自身や、イベントのメンバーでない相手（招待プレビューの
   *               表示など）には渡さないこと。開いても中身が引けない。
   */
  UserAvatar(user, opts = {}) {
    // スタイル: public/css/object/component/_avatar.css
    const size = opts.size || 28;
    const ring = opts.ring ? ' c-avatar--ring' : '';
    const extra = opts.className ? ` ${opts.className}` : '';
    const username = user?.username || '';
    const url = user?.avatarUrl || null;
    const sizeVar = `--avatar-size:${size}px`;

    const inner = url
      // ★Google の画像は referrerpolicy が要る。読めなければ頭文字の代替へ差し替える
      ? `<img src="${_escAttr(url)}" alt="${_escText(username)}" referrerpolicy="no-referrer"
          class="c-avatar${ring}${extra}" style="${sizeVar}"
          onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">
        <div class="c-avatar c-avatar--fallback${ring}${extra}"
          style="${sizeVar};display:none">${_initial(username)}</div>`
      : `<div class="c-avatar c-avatar--fallback${ring}${extra}" style="${sizeVar}">${_initial(username)}</div>`;

    if (!opts.userId) return inner;
    // ★タップ領域はアバターと同じ大きさに保つ（button の既定余白を殺す）。
    //   stopPropagation しているのは、メンバー行やチャットの吹き出しなど
    //   親側にもタップ処理がある場所で二重に反応させないため。
    return `<button type="button" class="c-avatar-button"
      onclick="event.stopPropagation(); window._app.openUserProfileModal('${_escText(opts.userId)}')"
      aria-label="${_escText(username)} のプロフィール">${inner}</button>`;
  },
};

/**
 * 画像の読み込み失敗を、無言にしない。
 *
 * ★配線は document への**キャプチャ**リスナー1本。`error` はバブルしないので
 *   第3引数を false にすると一切動かない。
 * ★委譲にしているのは、この画面が innerHTML を丸ごと作り直す作りだから。
 *   個々の <img> に onerror を書くと、再描画のたびに文字列が増え、
 *   <picture> では兄弟要素への差し替え（アバターの方式）が破綻する。
 * ★対象は `data-fallback` を付けた <img> だけ（オプトイン）。
 *   同梱アイコン・山の素材（100枚超）・アバターには付けないこと。
 *   全部に付けると画面が箱だらけになり、本当の失敗が埋もれる。
 *   アバターは頭文字のフォールバックが既にあり、そちらのほうが良い代替になる。
 *
 * main.js の起動部から1回だけ呼ぶ。
 */
/**
 * 横並びの画像（Components.SubmissionImageRow）の縦横比を --ar に入れる（2026-12-05）。
 * ★高さをそろえて幅を縦横比で分けるため（_image-row.css）。読み込むまでは等分。
 * ★load はバブルしないのでキャプチャで受ける。main.js の起動部から1回だけ呼ぶ
 */
export function initImageRowRatio() {
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img?.tagName !== 'IMG' || !img.closest('.c-image-row')) return;
    if (!img.naturalWidth || !img.naturalHeight) return;
    img.closest('.c-media-save')?.style.setProperty('--ar', (img.naturalWidth / img.naturalHeight).toFixed(4));
  }, true);
}

export function initImageFallback() {
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    if (img.dataset.fallback === undefined) return;
    if (img.dataset.fallbackDone) return;
    img.dataset.fallbackDone = '1';

    // ★<picture> ごと差し替える。<img> だけ抜くと <source> が残って何も描かれない。
    //   avif→webp→png の選択は type によるリクエスト前の選択なので、
    //   落ちた候補の代わりに別の <source> を試し直すブラウザは無い
    //   （＝ここへ来た時点で「全部ダメ」と判断してよい）。
    const target = img.closest('picture') || img;

    // スタイル: public/css/object/component/_broken-image.css
    const box = document.createElement('div');
    box.className = 'c-broken-image';
    box.innerHTML =
      // ★引き継いだ「前回の記録」の画像は、前の代のイベントで削除されると読めなくなる（コピーしない。指示書D の返信 §2）。
      //   技術的な失敗に見せないよう、原因が分かる文にする
      `<span class="c-broken-image__text">${img.dataset.fallback === 'inherited' ? 'この画像は、前の代のイベントで削除されました' : '画像を読み込めませんでした'}</span>` +
      `<button type="button" class="c-broken-image__retry">再読み込み</button>`;

    box.querySelector('.c-broken-image__retry').addEventListener('click', (ev) => {
      // ★カードのタップ（イベントを開く等）と競合させない
      ev.stopPropagation();
      ev.preventDefault();
      const src = img.getAttribute('src') || '';
      img.dataset.fallbackDone = '';
      box.replaceWith(target);
      // キャッシュされた失敗を避けるため毎回違う URL にする
      img.src = src.split('#')[0] + (src.includes('?') ? '&' : '?') + '_r=' + Date.now();
    });

    target.replaceWith(box);
  }, true);   // ★capture。error はバブルしないので false にすると動かない
}
