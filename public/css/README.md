# public/css — スタイルの置き場所

**「この見た目を変えたい」→「このファイルのこのクラス」** を迷わず辿れる状態を保つための規約。

- 書くのは素の CSS ＋ `@import` だけ。**分割の仕方も書き方も今までどおり**
- ただし**配信するのは連結した1本**（`style.bundle.css`）。理由と運用は下の「連結について」を読む
- `style.css` は**ソースの正**（`@import` の並び＝詳細度の順）。ブラウザはこれを読まない
- `style.css` には **`@import` 以外を書かない**。順番＝詳細度の弱い順で、**入れ替えるとカスケードが壊れる**
- パーシャルは `_` 始まり（単体では読み込まないファイルの目印。ビルドが無いので機能的な意味は無く、規約として統一している）

> **Tailwind は使っていない**（2026-08-18 に CDN を撤去）。
> ブラウザ既定の打ち消し（Preflight 相当）は `foundation/_reset.css` が担っている。
> **`class="flex items-center gap-2"` のようなユーティリティを書き足さないこと。**
> 当たるものが何も無く、静かに無視される。

---

## 1. どこに書くか（判断の順序）

| レイヤー | 接頭辞 | 書くもの | 判断基準 |
|---|---|---|---|
| Foundation | なし（要素セレクタ／CSS 変数） | reset、トークン、素の要素、タイプスケール、共有 `@keyframes` | 「アプリ全体の前提」か？ |
| Layout | `l-` | ヘッダー、タブ、`#app`、固定フッター、ローディング | **1画面に1つしか存在しない領域**か？ |
| Component | `c-` | ボタン、入力、カード、タグ、シート、モーダル | **2画面以上で使い回す**か？ 中身に依存せず単体で成立するか？ |
| Project | `p-` | 各画面固有のブロック・並び | 特定の画面だけで意味を持つか？ |
| Utility | `u-` | `u-hidden` など単一目的 | **他で表現できないときの最後の手段。安易に増やさない** |

**迷ったら**：まず `c-` を疑い、1画面でしか使わないと確信できたら `p-`。
`u-` を作りたくなったら、`c-` の modifier で表現できないかを先に考える。

### 守ること

- **Component は自身の外側の余白（margin）と位置を持たない。** 配置は親（`l-` / `p-`）が決める
- **Project から Component の中身を直接上書きしない。** 必要なら `c-` 側に modifier を足す
  - ✗ `.p-home .c-card__title { font-size: 20px; }`
  - ✓ `.c-card--feature .c-card__title { font-size: 20px; }`
- **`!important` は禁止**（例外は `u-hidden` の1つだけ。§5 参照）
- **CSS Nesting は使わない。** 1セレクタ1ブロックで書く
- **`id` にスタイルを当てない。** `#app` / `#loading-screen` も `.l-app` / `.l-loading` を併記してある
- **色・サイズを直書きしない。** `foundation/_variables.css` に名前を付けてから使う

---

## 2. 早見表 — 変えたい見た目 → 触るファイル

| 変えたいもの | ファイル |
|---|---|
| 色・余白・角丸・影・z-index の値そのもの | `foundation/_variables.css` |
| 画面全体の背景色・基本フォント | `foundation/_base.css` |
| 見出し・本文の文字サイズ（`heading-*` / `text-*`） | `foundation/_typography.css` |
| アニメーションの動き方（`@keyframes`） | `foundation/_animation.css` |
| 要素の初期化（`box-sizing` など） | `foundation/_reset.css` |
| アプリの最大幅・中央寄せ | `layout/_app.css` |
| ヘッダー（HOME / イベント） | `layout/_header.css` |
| スマホのボトムナビ（ホーム・メインボード・アーカイブ）とアクティブ表示 | `layout/_bottom-nav.css` |
| メインボード下部のパネル・FAB | `layout/_fixed-bottom.css` |
| 広い画面のメインボードの左端の列（丸いボタン） | `layout/_rail.css` |
| 起動時のローディング画面 | `layout/_loading.css` |
| 画面切り替え時のフェード | `object/utility/_transition.css` |
| ボタン（`c-button--primary` / `--secondary` / `--danger` / `--muted` / `--block`） | `object/component/_button.css` |
| 入力欄（`c-input`） | `object/component/_input.css` |
| ラベルタグの色・形（`c-tag`） | `object/component/_tag.css` |
| ユーザーアイコン（`c-avatar`） | `object/component/_avatar.css` |
| いいねボタン（`c-like-button`。公開ページ） | `object/component/_like-button.css` |
| イベントのサムネイル（`c-thumbnail`） | `object/component/_thumbnail.css` |
| 読み込めなかった画像の代わり（`c-broken-image`） | `object/component/_broken-image.css` |
| アイコンを文字の色で塗る（`c-icon`。SVG を mask で型抜き） | `object/component/_icon.css` |
| ペンなどアイコンだけのボタン | `object/component/_icon-button.css` |
| 進捗のドット（`c-step-indicator`） | `object/component/_step-indicator.css` |
| メール未認証などの告知バナー | `object/component/_banner.css` |
| モーダル・シートの暗幕（`c-overlay`） | `object/component/_overlay.css` |
| 中央モーダルの箱（`c-modal`） | `object/component/_modal.css` |
| ボトムシートの開閉（`c-sheet` / `.is-open`） | `object/component/_sheet.css` |
| 確認ダイアログ（`c-dialog`） | `object/component/_dialog.css` |
| トースト（`c-toast`） | `object/component/_toast.css` |
| 色付きの囲みメッセージ（`c-notice`） | `object/component/_notice.css` |
| フォームの1項目（ラベル・エラー・`is-error`） | `object/component/_field.css` |
| 読み込み中のくるくる（`c-spinner`） | `object/component/_spinner.css` |
| 招待の中身（参加中メンバー・意気込み） | `object/component/_invite-preview.css` |
| ワンタイムコードのマス目入力 | `object/component/_otp-input.css` |
| 1問ずつ聞くモーダル・スキルタグ | `object/component/_step-modal.css` |
| ツールチップ・ツアー（③作成モーダル） | `object/component/_tooltip.css` |
| セグメンテッドコントロール（`c-segmented`。つまみが左右に滑る） | `object/component/_segmented.css` |
| 設定の1項目（カード型・一覧型どちらも） | `object/component/_settings-card.css` |
| 長押し・右クリックのメニュー | `object/component/_context-menu.css` |
| リアクションの絵文字を選ぶシート | `object/component/_emoji-picker.css` |
| コーチマークの脈動・指の動き | `object/component/_coach-mark.css` |
| 利用規約・プライバシーポリシー（本文の見出し・表も） | `object/project/_legal.css` |
| プロジェクト（フォルダ）詳細 | `object/project/_project-detail.css` |
| 提案キャラクター（mizu / mori / iwa）と目・登場のアニメーション | `object/project/_character.css` |
| ユーザー紹介モーダル（アイコンタップで開く自己紹介） | `object/project/_user-profile.css` |
| アーカイブ：参加時の回答一覧（ユーザー別／質問別） | `object/project/_answers.css` |
| アーカイブ：みんなの活躍（横棒グラフ3種） | `object/project/_stats.css` |
| ホーム（イベント一覧・プロジェクト一覧・承認待ちカード） | `object/project/_home.css` |
| ログイン・アカウント作成・パスワードリセット | `object/project/_auth.css` |
| アカウント設定（プロフィール・通知・退会） | `object/project/_account.css` |
| イベント作成フロー（STEP 1〜7・開催日カレンダー） | `object/project/_create-event.css` |
| ミッション詳細（完了入力・チャット・吹き出し） | `object/project/_mission-detail.css` |
| 完了後の振り返りページ（成否チップ・粒の演出） | `object/project/_mission-reflect.css` |
| 柱を立てる・直すページ（候補・削除の確認） | `object/project/_pillar-edit.css` |
| 柱をキャラクターで描く（設定ページ・タスク作成の2画面目） | `object/project/_pillar-char.css` |
| 目的のボックス（メインボード。スマホ・広い画面共用。柱を立てる入口を含む） | `object/project/_purpose.css` |
| 柱ごとの進み具合（メインボード上部・0件の警告） | `object/project/_pillar-board.css` |
| タスクを柱に振り分けるページ | `object/project/_pillar-assign.css` |
| 宣伝用に公開するかの確認（項目の設定済み／未設定） | `object/project/_public-basic.css` |
| 公開の確認ページ（枠・説明・3つのチェック） | `object/project/_publish-confirm.css` |
| 公開されるイベントの見た目（確認ページと公開ページ /explore で共通） | `object/project/_public-archive.css` |
| 公開ページ「みんなの記録」（/explore の一覧・告知モーダル・ナレッジページ・コメント） | `object/project/_explore.css` |
| 引き継ぎ（前の代から追加・タスク詳細の前回の記録・系譜・前回と今回の柱） | `object/project/_handover.css` |
| ミッションの作成・編集モーダル | `object/project/_mission-form.css` |
| タスク作成の確認モーダル（未設定の項目を知らせる） | `object/project/_mission-check.css` |
| 担当者の選択・おすすめ | `object/project/_assignee.css` |
| 新しいタグを作るシート | `object/project/_tag-creator.css` |
| メンバーの承認・ロール付与 | `object/project/_member-manage.css` |
| ユーザーメニュー・参加確認・操作履歴 | `object/project/_app-shell.css` |
| イベント設定（イベント管理・メンバー・ロール・脱退） | `object/project/_event-settings.css` |
| メインボードのメインタブ（日付チップ・提案・ミッションカード） | `object/project/_main-board.css` |
| アーカイブタブ（概要カード・ミッションの記録） | `object/project/_archive.css` |
| 通知タブ（応募待ち・確認待ち・通知一覧） | `object/project/_notification.css` |
| 入口画面（新規登録 / ログイン） | `object/project/_welcome.css` |
| アカウント作成フロー（STEP 0〜8） | `object/project/_signup.css` |
| 山登りパスビジュアル（背景の地形・植物・雲・マス・スクロール窓） | `object/project/_mountain.css` |
| 山頂の看板を丸く切り抜いた絵（開催初日の「ついに今日から！」モーダル） | `object/project/_summit-badge.css` |
| 背景の景色の作り方（地形の間隔・植物の数と大きさ・雲の速さと向き） | `public/js/mountainThemes.js`（CSS ではない）|
| 参加・招待まわりのモーダル（🔥・招待リンク） | `object/project/_invite.css` |
| 開発者からのお知らせ | `object/project/_announcement.css` |
| スケジュールのシート（カレンダー・ガント） | `object/project/_schedule.css` |
| メインボードのダッシュボード表示（タブレット・PC の2列。右列のやること｜カレンダー｜ガント） | `object/project/_board-dashboard.css` |
| 日付を選ぶモーダル（ミッション期間・開催日・応募期限） | `object/project/_date-picker.css` |
| 通知セットアップの案内・HOME の通知バナー | `object/project/_push-setup.css` |
| アカウント作成後のオンボーディング（機能紹介3枚・ホームに置いておこう） | `object/project/_welcome-tour.css`（文言と画像のパスは `public/js/welcomeTour.js`）|
| 操作を選ばせるボトムシート（長押しメニュー） | `object/component/_action-sheet.css` |
| オン・オフのスイッチ | `object/component/_toggle.css` |
| 一覧を出すボトムシート（承認待ち・確認待ち・履歴） | `object/component/_list-sheet.css` |
| 提出物に添付した PDF のカード（開く・ダウンロード） | `object/component/_file-card.css` |
| 提出画像の右上のダウンロードボタン | `object/component/_media-save.css` |
| 提出画像の横並び（2〜3枚を1列に） | `object/component/_image-row.css` |
| 文章の中の URL のリンク（アーカイブ） | `object/component/_text-link.css` |
| 文章の途中に画像・PDF を置ける編集欄（完了フォーム・提出内容の編集） | `object/component/_editor.css` |
| 本文の見出し・箇条書き（書式の印 {{h}} / {{l}}） | `object/component/_rich-text.css` |
| 非公開テキスト（書式の印 {{p}}。半透明＋左の線） | `object/utility/_private-text.css` |
| 「この活動記録を共有する」の大きなチェック | `object/component/_share-check.css` |
| 前の代の目的・概要・柱（読むだけ） | `object/component/_prev-gen.css` |
| モーダルのフェードイン（`u-animate-fade`） | `object/utility/_transition.css` |
| ノッチ・ホームインジケータの回避 | `object/utility/_safe-area.css` |
| スクロールバーを隠す（`u-no-scrollbar`） | `object/utility/_scroll.css` |
| 要素を隠す（`u-hidden`） | `object/utility/_display.css` |

---

## 3. 命名規則

**形式**: `接頭辞 + Block__Element--Modifier`（英語・小文字・ケバブケース）

```
.c-mission-card                  Block
.c-mission-card__title           Element
.c-mission-card__title--long     Modifier
.c-mission-card--completed       Block の Modifier
```

- Element の入れ子で `__` を重ねない（`__a__b` にしない）。深くなるなら別 Block に切り出す
- **1要素のクラスは原則3個まで**（Block ＋ modifier ＋ `js-`）。超えるなら Block を切り出す

### 状態は `is-` 接頭辞

単独では定義せず、**必ず対象クラスと連結して書く**。

```css
.c-sheet.is-open { transform: translateY(0); }   /* ✓ */
.is-open { ... }                                  /* ✗ */
```

使う語彙は統一する：
`is-open` / `is-hidden` / `is-active` / `is-selected` / `is-disabled` / `is-loading` / `is-error` / `is-expanded`

### JS から掴む目印は `js-` か `data-*`

**`js-` にはスタイルを一切当てない。** スタイルと JS フックを同じクラスに兼ねさせると、
見た目の都合でクラスを消したときに機能が無言で壊れる。

```html
<div class="c-notice-card js-notif-swipe-card" data-notif-id="...">
```

**現在ある `js-` フック**（クラス名を変えるときは対になる JS も直すこと）:

| クラス | 掴んでいる場所 | 用途 |
|---|---|---|
| `js-mountain-sticky` | `mountainPath.js` | ヘッダー＋タブの下端を測り、山ビジュアルの上端を合わせる |
| `[data-otp-box]` | `views/signup.js` | ワンタイムコードのマスを引く（旧 `.flex > div`）|
| `notif-swipe-card` | `views/mainBoard.js` | 通知の横スワイプ削除の対象 |
| `announce-chevron` | `views/mainBoard.js` | アナウンス折りたたみの矢印を回す |
| `archive-section-body` / `-arrow` | `main.js` | アーカイブのカテゴリ折りたたみ |

---

## 4. ファイルの書き方

**先頭に必ずヘッダーコメントを置き、使用箇所を書く。** JS 側からも対応する CSS を辿れるよう、
マークアップ生成関数の直前にも `スタイル: public/css/...` と書く（**双方向に辿れる状態を作る**）。

```css
/* ==========================================================================
   c-mission-card — ミッションカード
   使用箇所: views/mainBoard.js, views/missionDetail.js
   ========================================================================== */

.c-mission-card {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-4);
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
}

/* 完了済み：淡く沈ませる */
.c-mission-card.is-completed {
  opacity: .5;
}
```

- **1コンポーネント＝1ファイル。1画面＝1ファイル**
- 200行を超えたら分割を検討する
- **新しいファイルを作ったら `style.css` の `@import` とこの README の早見表を同時に更新する**

### 連結について（`style.bundle.css`）

`index.html` が読むのは `style.bundle.css?v=<ハッシュ>` **1本だけ**。
`scripts/buildCss.mjs` が `style.css` の `@import` を順番に連結して作る。

- **なぜ**：`@import` 73本は「`style.css` を読む → 73本を取る」の2段になり、しかも
  全部 `no-cache` なので**毎回73本の 304 が飛ぶ**。回線が細い環境ではこれ自体が失敗の種になる。
  連結＋`?v=` の immutable 配信で、2回目以降は往復ごと消える
- **開発中は何もしなくてよい**。サーバーが要求のたびに作り直す（`IS_DEV` のときだけ）
- **コミットする前に `npm run css:build` を流す**。生成物はリポジトリに入れる。
  流し忘れは `npm run check:flocss` が中身を作り直して比べ、一致しなければ落とす
- ★**`style.bundle.css` を手で編集しないこと**（次の生成で消える）
- ★**`url()` は絶対パス（`/images/...`）で書くこと。** 相対パスは連結でベースがずれて
  画像が出なくなる（`check:flocss` が検査する）

### インライン `style` を許可する場合

**JS が計算した値（座標・高さ・ユーザーが選んだ色）だけ**。静的な値は CSS に置く。

```js
// ✓ getBoundingClientRect() の実測値（coachMark.js / tooltipTour.js）
finger.style.left = `${cx - FW / 2}px`;
// ✓ ユーザーが選んだタグ色
`<span class="c-tag" style="--tag-color:${custom.color}">`
// ✗ 静的な値
`<div style="padding: 16px">`
```

---

## 5. `!important` を使っている箇所

| 箇所 | 理由 |
|---|---|
| `object/utility/_display.css` の `u-hidden` | JS が表示制御に使う。`display:flex` を持つ要素にも効かないと意味がないため、**唯一の恒久的な例外**とする |

`u-fab-safe` / `u-pb-safe` に付けていた `!important` は、Tailwind 撤去に伴い外した。
**新しく `!important` を足さないこと。** 勝てないときは、まずセレクタの層が正しいかを疑う。

---

## 6. 全体構成（計画）

Phase が進むにつれてファイルが増える。**まだ存在しないものは「未作成」**。

```
public/css/
├─ style.css                    エントリ。@import のみ
├─ README.md                    このファイル
│
├─ foundation/
│  ├─ _variables.css            ✅ デザイントークン
│  ├─ _reset.css                ✅ 要素の初期化
│  ├─ _base.css                 ✅ html / body / data-sheet-handle
│  ├─ _animation.css            ✅ 共有 @keyframes
│  └─ _typography.css           ✅ heading-* / text-*
│
├─ layout/
│  ├─ _app.css                  ✅ .l-app（#app）
│  ├─ _loading.css              ✅ .l-loading（#loading-screen）
│  ├─ _header.css               ✅ .l-header（--home / --event）／.l-header-stack
│  ├─ _bottom-nav.css           ✅ .l-bottom-nav（.is-active）／.l-fab--above-nav
│  ├─ _fixed-bottom.css         ✅ .l-bottom-panel / .l-fab
│  └─ _rail.css                 ✅ .l-rail（広い画面のメインボードの左端の列）
│
├─ object/component/
│  ├─ _button.css               ✅ c-button（--primary/--secondary/--danger/--muted/--block）
│  ├─ _input.css                ✅ c-input
│  ├─ _tag.css                  ✅ c-tag（色は --tag-color）
│  ├─ _avatar.css               ✅ c-avatar（大きさは --avatar-size）
│  ├─ _like-button.css          ✅ c-like-button（公開ページのいいね）
│  ├─ _thumbnail.css            ✅ c-thumbnail
│  ├─ _broken-image.css         ✅ c-broken-image
│  ├─ _icon.css                 ✅ c-icon（素材の SVG を currentColor で塗る）
│  ├─ _icon-button.css          ✅ c-icon-button（PenIcon）
│  ├─ _step-indicator.css       ✅ c-step-indicator（.is-active / .is-done）
│  ├─ _banner.css               ✅ c-banner（VerifyBanner）
│  ├─ _overlay.css              ✅ c-overlay（用途別に z-index を持つ）
│  ├─ _modal.css                ✅ c-modal
│  ├─ _sheet.css                ✅ c-sheet（.is-open）
│  ├─ _dialog.css               ✅ c-dialog（dialog.js）
│  ├─ _toast.css                ✅ c-toast
│  ├─ _notice.css               ✅ c-notice（--info/--danger/--warning/--muted）
│  ├─ _field.css                ✅ c-field / c-input--block / .is-error
│  ├─ _spinner.css              ✅ c-spinner
│  ├─ _invite-preview.css       ✅ c-invite-members / c-invite-motivation
│  ├─ _otp-input.css            ✅ c-otp（[data-otp-box]）
│  ├─ _step-modal.css           ✅ c-step-modal / c-skill-tag
│  ├─ _tooltip.css              ✅ c-tooltip
│  ├─ _segmented.css            ✅ c-segmented（__thumb が滑る）
│  ├─ _settings-card.css        ✅ c-settings-card / c-settings-list
│  ├─ _action-sheet.css         ✅ 操作を選ばせるボトムシート
│  ├─ _toggle.css               ✅ オン・オフのスイッチ
│  ├─ _list-sheet.css           ✅ 一覧を出すボトムシート
│  ├─ _file-card.css            ✅ c-file-card（提出物の PDF）
│  ├─ _media-save.css           ✅ c-media-save（提出画像のダウンロード）
│  ├─ _image-row.css            ✅ c-image-row（提出画像の横並び）
│  ├─ _text-link.css            ✅ c-text-link（文章の中の URL）
│  ├─ _editor.css               ✅ c-editor / c-editor-field（clearEditor.js）
│  ├─ _rich-text.css            ✅ c-rich-text（本文の見出し・箇条書き）
│  ├─ _share-check.css          ✅ c-share-check（Components.ShareCheck）
│  ├─ _prev-gen.css             ✅ c-prev-gen（前の代の目的・概要・柱）
│  ├─ _context-menu.css         ✅ c-context-menu
│  ├─ _emoji-picker.css         ✅ c-emoji-picker
│  ├─ _coach-mark.css           ✅ coachMark.js
│  ├─ _card.css                 ⬜ Phase 3 — 各画面のカードを見てから切り出す
│  ├─ _empty.css                ⬜ Phase 3 — 空状態
│  └─ _tooltip.css              ⬜ Phase 4 — tooltipTour.js
│
├─ object/project/              （1画面1ファイル）
│  ├─ _legal.css                ✅ 法務ドキュメント（markdown.js の出力もここ）
│  ├─ _project-detail.css       ✅ プロジェクト詳細
│  ├─ _character.css           ✅ 提案キャラクター（体・目・状態ごとのアニメーション）
│  ├─ _user-profile.css        ✅ ユーザー紹介モーダル
│  ├─ _answers.css             ✅ アーカイブ：参加時の回答一覧
│  ├─ _stats.css               ✅ アーカイブ：みんなの活躍（グラフ）
│  ├─ _home.css                 ✅ ホーム
│  ├─ _auth.css                 ✅ ログイン前の画面（auth / passwordReset）
│  ├─ _account.css              ✅ アカウント設定
│  ├─ _create-event.css         ✅ イベント作成フロー
│  ├─ _mission-detail.css       ✅ ミッション詳細
│  ├─ _mission-reflect.css      ✅ 完了後の振り返りページ
│  ├─ _pillar-edit.css          ✅ 柱を立てる・直すページ
│  ├─ _pillar-char.css          ✅ 柱をキャラクターで描く
│  ├─ _purpose.css              ✅ 目的のボックス
│  ├─ _pillar-board.css         ✅ 柱ごとの進み具合
│  ├─ _pillar-assign.css        ✅ タスクを柱に振り分けるページ
│  ├─ _public-basic.css         ✅ 宣伝用に公開するかの確認
│  ├─ _publish-confirm.css      ✅ 公開の確認ページ
│  ├─ _public-archive.css       ✅ 公開されるイベントの見た目（確認ページ・公開ページ共通）
│  ├─ _explore.css              ✅ 公開ページ「みんなの記録」（/explore）
│  ├─ _handover.css             ✅ 引き継ぎ（前の代から追加・前回の記録・系譜・柱の比較）
│  ├─ _mission-form.css         ✅ ミッションの作成・編集モーダル
│  ├─ _mission-check.css        ✅ p-mission-check
│  ├─ _assignee.css             ✅ 担当者の選択・おすすめ
│  ├─ _tag-creator.css          ✅ 新しいタグを作るシート
│  ├─ _member-manage.css        ✅ メンバーの承認・ロール付与
│  ├─ _app-shell.css            ✅ ユーザーメニュー・参加確認・操作履歴
│  ├─ _event-settings.css       ✅ イベント設定
│  ├─ _main-board.css           ✅ メインタブ・バナー・アナウンス
│  ├─ _archive.css              ✅ アーカイブタブ
│  ├─ _notification.css         ✅ 通知タブ
│  ├─ _welcome.css              ✅ 入口画面（新規登録 / ログイン）
│  ├─ _signup.css               ✅ アカウント作成フロー
│  ├─ _mountain.css             ✅ 山登りパスビジュアル
│  ├─ _summit-badge.css         ✅ 山頂の看板を丸く切り抜いた絵
│  ├─ _invite.css               ✅ 参加・招待まわりのモーダル
│  ├─ _announcement.css         ✅ 開発者からのお知らせ
│  ├─ _schedule.css             ✅ スケジュール（カレンダー・ガント）
│  ├─ _board-dashboard.css      ✅ メインボードのダッシュボード表示（広い画面の2列）
│  ├─ _date-picker.css          ✅ 日付を選ぶモーダル
│  ├─ _push-setup.css           ✅ 通知セットアップの案内
│  └─ _welcome-tour.css         ✅ アカウント作成後のオンボーディング
│  └─ _main-board / _mission-modal / │     _event-settings / _signup / │     _calendar / _onboarding                            ⬜ Phase 4
│
└─ object/utility/
   ├─ _transition.css           ✅ u-page-transition / u-animate-fade
   ├─ _display.css              ✅ u-hidden
   ├─ _safe-area.css            ✅ u-fab-safe / u-pb-safe
   ├─ _scroll.css               ✅ u-no-scrollbar
   ├─ _private-text.css         ✅ u-private-text（非公開テキスト）
   ├─ _display.css              ⬜ Phase 5 — u-hidden
   ├─ _text.css                 ⬜ Phase 5
   └─ _spacing.css              ⬜ Phase 5
```

> **空ファイルは先に作らない方針にしている。** `@import` 1本ごとに HTTP リクエストが増え、
> `.css` は `no-cache`（毎回 ETag 再検証）で配信されるため、中身の無いファイルを並べると
> 表示のたびに無駄な往復が増えるため。**構成の全体像はこの節で示し、実体は各 Phase で作る。**

---

## 7. 旧クラス名からの対応（移行中）

| 旧 | 新 | 状況 |
|---|---|---|
| `#loading-screen` | `.l-loading` | ✅ Phase 0 |
| `.hide`（ローディング） | `.is-hidden` | ✅ Phase 0（`state.js` / `main.js` も同時に修正済み） |
| `.fab-safe` | `.u-fab-safe` | ✅ Phase 0 |
| `.pb-safe` | `.u-pb-safe` | ✅ Phase 0 |
| `.sticky`（`mountainPath.js` のフック） | `.js-mountain-sticky` | ✅ Phase 1 |
| `.fab-safe`（FAB） | `.l-fab` に統合 | ✅ Phase 1 |
| `.btn-primary` / `.btn-secondary` | `.c-button--primary` / `--secondary` | ✅ Phase 2 |
| `.input-field` | `.c-input` | ✅ Phase 2 |
| `translate-y-full`（シート開閉） | `.c-sheet` ＋ `.is-open` | ✅ Phase 2 |
| `LABEL_CONFIG` の `bg`/`border`/`text` | 削除（未使用だった） | ✅ Phase 2 |
| `.heading-*` / `.text-*` | 据え置き（Foundation のタイプスケール。Tailwind 由来ではない） | ✅ Phase 5 |
| `.no-scrollbar` | `.u-no-scrollbar` | ✅ Phase 5 |
| `.animate-fadeIn` | `.u-animate-fade` | ✅ Phase 5 |
| `.page-transition` | `.u-page-transition` | ✅ Phase 5 |
| Tailwind の `hidden` | `.u-hidden` | ✅ Phase 5 |
| `.coach-pulse` / `.coach-finger` | `.c-coach-pulse` / `.c-coach-finger` | ✅ Phase 5 |
| `.archive-section-*` | `.p-archive__section-*` | ✅ Phase 5 |
| `.announce-chevron` | `.p-main-board__announce-chevron` | ✅ Phase 5 |
| `.notif-swipe-card` | `.p-notification__swipe-card` | ✅ Phase 5 |
| Tailwind の Preflight | `foundation/_reset.css` | ✅ Phase 5 |
