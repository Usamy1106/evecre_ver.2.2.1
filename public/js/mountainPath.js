// ===== 山登りパスビジュアル（メインボード）=====
// プラント成長表示の後継。デュオリンゴの道UIを参考に、下から上へ円形マスがジグザグに
// 増えていく「山登りの道」を描く。
//
// 構成（★ビジュアルは画面全体・スクロール操作は上部領域のみ）：
// - 背景レイヤー `#mountain-bg`（position:fixed、ヘッダー/タブの下〜画面下端、z-0）に
//   道キャンバス `#mountain-canvas`（全マス分の縦長）を描画。メインタブのコンテンツ
//   （日付/お知らせ=上部固定、提案/タスク=下部パネル、いずれも z-10 以上）の裏側で
//   画面全体に見える。
// - スクロール窓 `#mountain-path-scroll`（上部の透明領域）＝キャンバスと同じ高さのスペーサーを
//   持つだけの「スクロール操作の受け皿」。scroll イベントで背景キャンバスを translateY 同期する
//   （ネイティブ慣性がそのまま効く）。下部パネルが被さった領域はパネル側のスクロールになる。
//
// ★マスは「完了したタスクの数」だけ並び、その先に灰色のマスが1つだけ出る。
//   ＝1つ完了すると1マス色がつき、次の1マスが現れる。
//   ★未完了タスクが何個あっても、先に見えるマスは常に1つだけ。残り全体の長さを
//     見せないことで、タスクを追加しても「後退した」ように見えない構造にしてある。
//   ★したがってマスとタスク一覧は1対1で対応しない（意図的）。タップ不可・タイトル無し。
//
// 初期表示は最上部（山頂＝道の先端）。再レンダリングをまたぐスクロール位置保持は
// mainBoard.js が capture → initMountainPathSync(restoreTop) で復元する。

// ── 遠近感 ────────────────────────────────────────────────
// 手前（画面下）ほど大きく、奥（画面上）ほど小さく見せる。
// ★基準点は「画面下端」に固定する。画面中央を基準にすると、スクロール中に
//   マスが一度縮んでから膨らむ動きになり酔いやすい。下端基準なら
//   「手前が大きく、奥ほど小さい」が常に保たれる。
// 大きさの遠近。★手前は等倍より大きく、奥は思い切り小さくする。
//   SCALE_MAX を上げすぎるとマスが縦に重なる。上限の目安は
//   NODE_GAP ÷（--node-size × --node-squash）＝ 72 ÷ (104 × .55) ≒ 1.26。
const SCALE_MAX = 1.20;   // いちばん手前での倍率
const SCALE_MIN = 0.16;   // いちばん奥での倍率
// ★遠近の効き方のカーブ。1 で直線、大きいほど「手前は大きいまま、奥で一気に
//   小さくなる」。実際の遠近はこの形なので、直線より奥行きが強く見える。
const DEPTH_CURVE = 1.8;
// ★薄くしすぎないこと。完了マスは「登ってきた道」の記録なので、奥が見えなく
//   なると達成感が削がれる。0.35 を下限にしてある。
const OPACITY_MIN   = 0.05;  // いちばん奥での不透明度（ほぼ消える）
const OPACITY_RANGE = 0.95;  // 1.0 - OPACITY_MIN
// ★薄まり方は大きさと別のカーブにする。DEPTH_CURVE より小さい値にすると
//   早い段階から薄くなり、奥がしっかり霞む。大きさは保ったまま透明度だけ
//   落としたいので、ここは 1 前後にしてある。
const OPACITY_CURVE = 1.5;
// ★画面上端の帯。ここに入ったマスは追加でフェードさせ、上から「にじみ出る」
//   ように現れる。遠近だけだと、上端で急に切り取られたように見えてしまう。
// ★マスの**間隔**にも遠近を掛ける割合（2026-09-28）。0＝間隔は一定（以前）、1＝大きさに比例。
//   間隔が一定だと、手前ほどマスが大きいのに詰まって見え、奥はまばらに見えていた。
//   手前の端を基準に縦の位置を伸び縮みさせる（手前は広く、奥は狭く）。
//   ★1 にすると奥がほとんど重なる（SCALE_MIN が小さいため）。
const GAP_PERSPECTIVE = 0.7;
// ★草木（WorldSpawnedObjects）にもマスと同じ遠近を掛ける（2026-09-28）。手前は大きくなりすぎるので、
//   t（0=手前の端〜1=奥の端）が OBJ_FADE_START を下回ると薄くなり、OBJ_FADE_END で透明になる。
const OBJ_FADE_START = 0.32;
const OBJ_FADE_END   = 0.08;
const FADE_IN_BAND = 120;    // 上端からこの高さ(px)でフェードイン

// ★仮想化のしきい値。可視範囲 ±1画面ぶんの外にあるマスは毎フレームの
//   書き込み対象から外す。実データは最大でも数十マスなので、いまは
//   「書き込みを間引く」ところまで。DOM から抜く実装は要らなくなるまで入れない
//   （抜くと道の破線 SVG との対応が崩れ、復帰時のちらつき対策も要る）。
const CULL_MARGIN = 1;     // 画面高の何倍まで面倒を見るか

import { findObject } from './mountainObjects.js';
// ★素材の一覧は自動生成。ファイル名・拡張子・パスをこのファイルに書かないこと
//   （素材を足すたびに手で直すことになる）。URL の組み立ても bgUrl に任せる。
import { BG_ASSETS, BG_SHARED, BG_SHARED_DIR, bgUrl } from './mountainAssets.generated.js';
import { BG_THEMES } from './mountainThemes.js';

// ── 背景セグメント ────────────────────────────────────────
// 背景は「1枚の絵を、手前（下）の1枚の裏へ 22.2% 潜り込ませて重ねる」ことで
// 継ぎ目なく上へ繋がっていく。素材側がその重なりを前提に描かれている。
//
//   素材 2048 × 3600
//     └ 下 800px（22.2%）＝ 重ねしろ。次の1枚がこのぶん裏に隠れる
//     └ 送り 2800px（77.8%）＝ 1枚ぶん進む量
//
// ★手前（画面下）のセグメントが**上に重なる**こと。逆にすると重ねしろが
//   表に出て継ぎ目が見える。z-index で下のセグメントほど手前にしている。
// ★セグメントの高さと位置は CSS が幅から算出する（aspect-ratio と
//   translateY の %）。JS で px を計算すると、端末幅ごとに実描画の高さが
//   変わるため必ずずれる。JS が決めるのは「何枚出すか」と「どの絵か」だけ。
// ★かつては「マス数 × NODE_GAP」でセグメント高を決め、境界をマスと一致させて
//   いた。境界にクロスフェードの線が見えるためだったが、重ねて繋ぐ今は
//   境界そのものが無いので、その制約は外した（SEGMENT_MASSES は廃止）。
//   ★戻さないこと。固定すると画像を縦へ 12〜34% 歪めることになる
//     （端末幅ごとに実描画の高さが変わるため）。
// ── パーツから組み立てる背景 ──────────────────────────────
// 背景は完成した1枚絵ではなく、**地形（landform）のパーツを下から積み上げて**作る。
// 素材の一覧は `mountainAssets.generated.js`（自動生成）、テーマごとの積み方は
// `mountainThemes.js`（手書きの調整ファイル）が持つ。ここは物理法則だけを持つ。
//
//   素材 2049 × (1481 / 1781 / 2241)
//     └ 下 800px ＝ 塗り潰しの余白。次の1枚をこの範囲内に重ねるかぎり
//                   高さがバラバラでも隙間が出ない
//
// ★座標系は「素材px」ひとつ。画面pxへの変換は CSS の `--art-unit` が一手に担う。
//   JS で端末pxを計算すると、320px 端末と 430px 端末で景色が変わり
//   「全メンバーが同じ景色を見る」が壊れる。JS が決めるのは
//   「どの絵を・素材px でどこに置くか」だけ。
// ★手前（画面下）のパーツが**上に重なる**こと。逆にすると重ねしろが表に出て
//   継ぎ目が見える（1枚絵だった頃と同じ原則）。
// ★これは「設計上の幅」であって、素材の書き出し解像度ではない。
//   素材が何px 幅で書き出されていても、この幅に正規化してから配置する
//   （_artHeight）。だから解像度を下げても景色は1ミリも変わらない。
//   ★逆に、この値を変えると advance / sink / 雲の大きさなど art px で書いた
//     設定がすべてずれる。**触らないこと。**
const ART_W = 2049;        // 座標系の基準幅
// 地形素材は下 LF_OVERLAP px が塗り潰しの余白になっている。次の地形を
// この範囲内で重ねるかぎり、素材の高さ（1481/1781/2241）に関わらず隙間が出ない。
// ★テーマ設定の advanceMax がこの値を超えないこと（超えると地形の間が抜ける）。
const LF_OVERLAP = 800;
// ★何枚ごとにテーマを替えるか。小さくすると景色がころころ変わって落ち着かず、
//   大きくすると登っても代わり映えしない。隣り合う帯には必ず違うテーマが入る。
// ★6（2026-09-19。以前は 14＝iPhone で約18マスごと）。
//   実測の中央値：375px 幅 7.4 マス／390px 7.7／430px 8.5／448px 8.9。
//   参考：8 にするとスマホでおよそ10マスごと（375px 9.9／390px 10.3）。
//   ★マスの数で切り替えないこと。マスは画面px、地形は素材px で、画面幅によって
//     対応がずれるので、マス基準にすると端末ごとに景色が変わってしまう。
//   ★変えると全イベントの景色の帯の区切りが一斉に変わる（全員で同じように変わる）。
const THEME_RUN = 8;
// ★1イベントで積むパーツ数の上限。素材1枚が平均 247KB なので、
//   ここを上げると通信量とメモリが素直に増える。実際に必要な枚数は
//   キャンバスの高さから決まり、たいていこの上限には届かない。
const MAX_PARTS = 60;
// 土台（いちばん下の地形のさらに下の1枚）を上へ重ねる量（素材px）。境目が小数点以下の丸めで
// わずかに離れ、広い画面で細い線が見えたため。土台はいちばん奥なので、重ねたぶんは隠れる。
const FOOT_TUCK = 6;
// ★地形の絵は「見えるぶんだけ」敷く（2026-09-20）。**追加のみ。一度敷いたら外さない。**
//   ここは3回作り直して background-image に戻ってきた箇所なので、経緯を読んでから触ること
//   （失敗1: lazy が発火せず絵が出ない／2: <img> を解放せずタブごと落ちる／
//     3: 解放したら白く抜ける）。今回は <img> にせず、外しもしないので、どれにも当たらない。
//   代わりに増える失敗は「敷く処理が動かず背景が出ない」なので、保険を3つ持つ：
//     (a) いちばん下の LF_EAGER 枚は描画時から敷いておく
//     (b) スクロールのあるタブ（paint）と、背景だけのタブ（syncMountainBackdrop）の両方で敷く
//     (c) LF_FALLBACK_MS たっても一度も敷かれていなければ、残り全部を敷く
const LF_EAGER       = 6;      // 描画時から絵を入れておく枚数（下＝手前から）
const LF_LOAD_MARGIN = 1.5;    // 画面の何倍先まで先に敷くか（素早いスクロールで白く見せない）
const LF_FALLBACK_MS = 2000;   // 保険(c)。これを過ぎても敷かれていなければ全部敷く
// ★保険(c)が発火したときは**束に分けて**敷く。一度に全部だと、完了の多いイベントで
//   最大 MAX_PARTS(60) 枚・数MB が同時に走り、初回の同時接続のピークになる。
//   回線が細い環境（家庭回線のポート枯渇など）では、ここで接続ごと落ちうる。
//   ★枚数を減らすのではなく、**時間に散らす**だけ。最終的には全部敷かれるので
//     「背景が丸ごと出ない」という保険の役目は変わらない。
const LF_BATCH    = 8;         // 一度に敷く枚数
const LF_BATCH_MS = 200;       // 次の束までの間隔
// ★植物を植えるのは「実際に見えている地形」だけ。手前の地形に隠れて
//   ほとんど出ていない地形に植えても、正しく隠れて見えないまま DOM だけ増える。
const PLANT_MIN_STRIP = 200;   // 見えている帯がこれ未満（素材px）の地形には植えない
// ★植物の総数の上限。1本ずつは軽い画像だが、要素数が増えるとスクロールの
//   合成コストが効いてくる。0.5CPU 環境が基準。
// ★200（2026-09-19 に 120 から上げた）。一時「見えている地形1枚あたり3〜4本」にした際、
//   完了の多いイベントで 120 に当たったため。今の設定（1枚あたり1本前後）では
//   1イベント最大 40 本前後で、上限には届かない。上げるときは iPhone 実機で
//   スクロールの滑らかさを確かめること。
const MAX_PLANTS = 200;
// ★植物の横位置を引き直す回数。等分スロットに1本ずつ置く方式は「左・中・右」に
//   きれいに並んで横一列に見えたので、幅いっぱいから引いて重なりだけ避ける方式にした。
//   上げすぎると、狭い場所へ無理に押し込んで結局くっついて見える。
// ★16（本数を増やしたので 8 から上げた）。見つからなければその1本は諦める。
const PLANT_TRIES = 16;
// 植物どうしの最低すき間（素材px）。0 にすると葉が触れて1本の茂みに見える
const PLANT_GAP = 60;
// ★**別の地形**の草木どうしが重なってよい割合（重なった面積 ÷ 小さいほうの絵の面積）。2026-11-29。
//   地形は縦に重ねて積むので、手前の地形の草木の先端が奥の地形の草木に食い込む。以前は同じ地形の
//   中でしか重なりを見ておらず、草木の8割が別の草木と重なっていた（重なりすぎという指摘）。
//   「多少重なるのはよい」ので 0 にはしない（奥行きが出る・本数を減らしすぎない）。
//   ★同じ地形の中は従来どおり _plantsCollide（重ならない・PLANT_GAP 込み）。
//   ★check:mountain も同じ値で検査する。
const PLANT_CROSS_OVERLAP = 0.15;
// ★根元を散らす高さの最小の幅（素材px）。見えている斜面がとても狭い地形でも、
//   これだけの幅に根元を散らす。幅が0に近いと、同じ高さに横一列で並んでしまう
//   （check:mountain の「同じ高さに並ばない」で検出した）。
//   ★手前の地形の稜線は、その枠の上端より sinkMin 程度下にあるので、枠の上端より
//     少し下までは実際に見えている。200 ならその範囲に収まる。
const PLANT_MIN_BAND = 200;
// ★草木を「植える／植えない」の判定（天井・看板よけ）に使う**基準の画面**（画面px）。
//   ★実際の画面で判定しないこと。積む地形の枚数と看板の位置は画面の大きさで変わるので、
//     実画面で判定すると**同じイベントでも端末ごとに草木が違っていた**（約半数のイベントで
//     本数や位置が変わっていた。2026-09-19 に修正）。
//   ★この大きさは「地形がいちばん少なく積まれる画面」（幅が最大の 448・背が低い）。
//     天井がいちばん低くなるので、これより大きい端末では草木が稜線から浮くことが無い。
//     代償として、背の高い端末では基準より上に積まれた地形に草木が生えない。
//   ★これより小さい画面（背の低い PC のウィンドウなど）では、その端末の天井を超える
//     草木だけを描かない（_renderBgLayer）。
const PLANT_REF_W = 448;
const PLANT_REF_H = 600;
// 山頂の看板のまわりに空ける余白(素材px)。★看板には文字が乗るので、
// 草木が前に生えると読めない。ぎりぎりだと葉先が掛かるので少し広めに取る。
const BOARD_CLEAR = 60;
// ★横に流れる要素（雲）の総数の上限。**ここを上げないこと。**
//   transform のアニメーション中は合成レイヤーに昇格するので、数がそのまま
//   メモリと合成コストになる。0.5CPU / 512MB 環境が基準。
const MAX_DRIFT = 6;

// ── 山頂の看板 ────────────────────────────────────────────
// 開催の最終日以降だけ立てる。
// ★立てるのは**いちばん上の地形の底面**（2026-09-23）。看板の上に残るのは
//   その1枚だけ＝最後の山頂の先で、そこから上は空になる。
//   ★以前は「上から2枚目の稜線」に立てていたが、実際には頭を押さえる上限に
//     引っかかって**そこまで届いておらず**、看板の上に地形が 1500〜2200 素材px
//     残っていた（「まだまだ地形の続きがあるように見える」という報告を受けた）。
//   ★「いちばん上の地形の**上端**」には戻さないこと。そこに立てると看板の背後に
//     何も無く、宙に浮いて見える（底面なら、その1枚がまるごと背後に残る）。
// ★横位置は中央固定（抽選しない）。山頂は1つしかない目印なので、
//   イベントごとに左右へ動くと「頂上に着いた」感じが薄れる。
// ★絵そのものは CSS 変数（foundation/_variables.css の --summit-board-N）。
//   ここに置くのは「何種類あるか」だけ。ファイル名を手書きの JS に書かないこと。
const SUMMIT_BOARD_COUNT = 2;
// ★看板の見た目を調整するのはこの2つだけ（単位は素材px）。
//
//   SUMMIT_W    … 看板の大きさ。素材が正方形なので幅＝高さ。
//                  大きくすると文字も一緒に大きくなる（CSS が幅から算出している）。
//                  ★変えたら _mountain.css の --summit-w も同じ値にすること。
//   SUMMIT_SINK … いちばん上の地形の**底面から下へ**どれだけ沈めるか。
//                  大きくするほど看板が下がる。0 なら底面ちょうど。
//
// 位置関係（数字は素材px）：
//
//           ／＼            ← 最後の山頂の先。この上は空
//        ┌──────────┐  ← 看板の上端 = 底面 + SUMMIT_W - SUMMIT_SINK
//        │   看板    │     SUMMIT_W = 1100
//        └──────────┘  ← 看板の下端 = いちばん上の地形の底面 - SUMMIT_SINK
//   ～～～～～～～～～～     ＝ 1枚下の地形の斜面（看板の背後に残る）
//
const SUMMIT_W = 1100;
const SUMMIT_SINK = 0;
// 看板の**上端**より上に残してよい地形の厚み（素材px）。
// ★地形の高さは3種（1481 / 1781 / 2241）ある。底面に立てるだけだと、背の高い1枚に
//   当たったときに看板の上へ 1141 素材px（約250画面px）も地形が残り、
//   「まだ山が続く」に戻ってしまう。厚い回だけ看板を持ち上げて揃える。
// ★大きくしすぎないこと（山頂の先が無くなり、看板が空に浮いて見える）。
const SUMMIT_TIP = 300;
// スクロールを送りきったとき、山の最高点の上に見せる空の高さ（見えている帯に対する割合）。
// ★0 にしないこと。地形が画面のてっぺんまで詰まり、「ここで終わり」が伝わらない
//   （「まだ地形が画面一番上まであり空が見えない」という報告を受けて追加。2026-09-23）。
const SUMMIT_SKY = 0.15;
// アーカイブの背景を読み進めるのに合わせて動かすとき（2026-11-09）、背景が文字の何倍の速さまで動いてよいか。
// ★1 未満に保つこと（背景が文字より速く動くと目が疲れる）。山が長いイベントでは麓まで下りきらずに終わる（それでよい）
const BACKDROP_SPEED_MAX = 0.5;
// ★かつてここに SUMMIT_REACH（看板の頭を「道の天井＋120px」で押さえる上限）があった。
//   **復活させないこと。** 上限が常に効いてしまい、看板は一度も本来の位置に立てず、
//   上に地形が 1500〜2200 素材px 残っていた（2026-09-23 に削除）。
//   「山頂が遠い」を防ぐのは上限ではなく **SUMMIT_TOP_ALLOWANCE**（終わったイベントでは
//   逃げの地形を積まない）の役目。余分に積まなければ看板は自然と道の天井の近くに来る。
// 標高＝完了タスク数 × これ。マスの数と一致させてある
const METERS_PER_CLEAR = 100;

/** どちらの看板を立てるか。★イベントIDから決定的に決める（全メンバーが同じ絵を見る） */
function _pickSummitBoard(eventId) {
  const i = (_hash(`${eventId}:summit`) % SUMMIT_BOARD_COUNT) + 1;
  return `var(--summit-board-${i})`;
}

// 看板の Web フォントは「看板を描くときだけ」読む。
//
// ★以前は index.html から常に読んでいた。使い先は _mountain.css の
//   .p-mountain__summit-title / __summit-alt の2箇所だけで、看板は開催最終日を
//   過ぎたイベントにしか出ない（_isSummit）。ほぼ全員が、自分には出ない要素のために
//   fonts.googleapis.com と fonts.gstatic.com への接続を2つ払っていた。
//   接続先ドメインの数は、回線の細い環境（家庭回線のポート枯渇など）で効いてくる。
// ★URL は1文字も変えないこと（family の順序・display=swap を含む。
//   変えると Google 側のキャッシュキーが変わる）。
// ★display=swap なので、読めなくても代替フォントで看板は出る（空にならない）。
// ★index.html の <noscript> は残してある（JS 無効ならこの関数は走らないため）。
const SUMMIT_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Yuji+Syuku&family=Noto+Serif+Georgian:wght@700&display=swap';
let _summitFontRequested = false;

function _loadSummitFonts() {
  if (_summitFontRequested) return;   // 1回だけ
  _summitFontRequested = true;
  try {
    const link = document.createElement('link');
    link.rel  = 'stylesheet';
    link.href = SUMMIT_FONT_HREF;
    document.head.appendChild(link);
  } catch (_) { /* 読めなくても代替フォントで出る */ }
}

// ★マス間の縦間隔。狭めるほど手前に多くのマスが並ぶ。
//   マスの見た目の高さ（--node-size × --node-squash ＝ 約64px）より
//   小さくすると重なるので、下げすぎないこと。
const NODE_GAP   = 86;
// ★広い画面（タブレット・PC）ではマスを大きくする（2026-09-28）。倍率は「山の列の幅 ÷ スマホの幅(448)」を
//   1〜TILE_SCALE_MAX に収めたもの。マスの大きさ（CSS の --tile-scale）と間隔（NODE_GAP × 倍率）の両方に掛ける
//   （大きさだけ上げると縦に重なる）。
//   ★草木の計画（PLANT_REF_*）には掛けない（端末ごとに草木が変わってしまう）。
const TILE_SCALE_MAX = 1.5;
const TILE_BASE_W = 448;
const TOP_PAD    = 96;  // 道の先端より上に取る余白(px)。★山頂マーカーも山頂背景も撤去済みだが、
                        //   先端のマスがキャンバス上端に貼り付かないようにこの余白は残す。
// ★下端の余白。マスがここより下には来ない。
//   #mainboard-bottom-panel の裏にいちばん下のマスが潜り込まないよう、パネルの高さぶんの逃げを取ってある。狭めないこと。
//   ★パネルの位置（views/mainBoard.js の PANEL_COLLAPSED_RATIO）と対になっている（393 は 0.62 のときに決めた値）。
//   ★この値を動かすと地形と草木の並びが変わり、check:mountain の「植物の無い区間」「マスの間隔」が落ちる（2026-10-25 に確認）
const BOTTOM_PAD = 393;
// ★下部パネルの上端に乗っている波の装飾（images/front/…svg）の高さ。
//   パネルの矩形上端より上に波が張り出すぶん、実際にマスが隠れ始める高さが
//   変わる。遠近の基準帯と初期スクロールの両方でこのぶんを補正する。
//   ★CSS の --panel-wave-h と必ず同じ値にすること（片方だけ変えるとずれる）。
//   補正は波の中心線（高さの半分）で取る。谷と山の平均がいちばん破綻しない。
const PANEL_WAVE_H = 38;

// ★いちばん新しいマスを、下部パネルのどれだけ上まで持ってこられるようにするか。
//   スクロールを最後まで送ったとき、最新のマスがここに来る。
//   これが無いとスクロールが上限に当たり、最新のマスが画面中ほどの小さいまま
//   止まってしまう（＝手前の大きさで見られない）。
const NEAR_MARGIN = 56;
// ★広い画面（ダッシュボード表示）で、スクロールを上まで戻したときに一番上のマス（次にやる灰色の1マス）の
//   中心を、山の窓（#mountain-path-scroll）の上端からどれだけ下に置くか（画面px。2026-11-05）。
//   ★広い画面は「マスのある範囲だけスクロールできる」。上下の余りは _wideScrollRange が詰める。
//     下端は NEAR_MARGIN（一番下のマスが台の波のすぐ上に来る）。
const WIDE_TOP_MARGIN = 72;
// ★広い画面で、下まで送ったときに一番下のマスの中心を、提案キャラ（台の上にはみ出している）の上端から
//   どれだけ上に置くか（画面px）。手前のマスの高さ（約 78px）の半分＋すき間。キャラが無いときは NEAR_MARGIN だけ見る
const WIDE_BOTTOM_CLEAR = 52;
// ── 道の曲がり方 ──────────────────────────────────────────
// 左右に振れる道を正弦カーブで滑らかに曲げる。
// ★ARC_NODES は「弧ひとつぶんのマス数」＝半周期。6 なら
//   中央 → 右端 → 中央 → 左端 → 中央 で 12 マス一巡になる（値を上げるほど緩い）。
// ★X_CENTER ± X_AMPLITUDE が手前での振れ幅。
const X_CENTER    = 50;
// ★完了したマスの横に出すオブジェクト（絵文字）を描くか。2026-11-13 に非表示にした（素材を足すまで）。
//   抽選と保存（サーバーが submissions の objectId に書く）は続けているので、true に戻せば過去の完了ぶんもそのまま出る
const SHOW_OBJECTS = false;
const X_AMPLITUDE = 28;   // 24%〜76%。マスの幅を足しても画面内に収まる
const ARC_NODES   = 5;

// ★振れ幅は「画面のどこにいるか」で決まる。画面下ほど大きく振れ、
//   上へ行くほど中央に寄る（大きさ・不透明度と同じ軸で遠近を作る）。
//   AMP_MIN は画面上端での倍率。
//   ★キャンバス上の位置ではなく画面位置で決めるので、スクロールすると
//     マスは横にも動く。paint() の中で毎フレーム計算する。
const AMP_MIN = 0.22;

/** i 番目のマスの x 座標（%）。これは画面下端にいるときの位置 */
function _xAt(i) {
  return X_CENTER + X_AMPLITUDE * Math.sin((Math.PI * i) / ARC_NODES);
}

function _esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 画面の高さ viewH・マス n 個のときのキャンバスの高さ（画面px） */
function _canvasHFor(viewH, n, gap = NODE_GAP) {
  return Math.max(
    viewH - 120, // 画面全体に見せる最低高
    TOP_PAD + Math.max(n - 1, 0) * gap + BOTTOM_PAD + 44,
  );
}

/**
 * この端末でのマスの倍率（1〜TILE_SCALE_MAX）。広い画面（<html class="is-wide">）だけ 1 より大きい。
 * ★広い画面の判定は layoutMode.js が付ける is-wide を読むだけ（ここで matchMedia を書かない）。
 * ★山の列の幅は --board-side-width と同じ式：min((画面幅 − 左端の列) ÷ 2, 画面の高さ × --board-side-ratio)。
 *   左端の列の幅と比率は CSS 変数から読む（2026-11-05 に高さの比率を足した）。
 */
function _tileScale() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 1;
  const root = document.documentElement;
  if (!root?.classList?.contains('is-wide')) return 1;
  const cs = getComputedStyle(root);
  const rail = parseFloat(cs.getPropertyValue('--board-rail-width')) || 0;
  const ratio = parseFloat(cs.getPropertyValue('--board-side-ratio'));
  const half = ((window.innerWidth || 0) - rail) / 2;
  const colW = Number.isFinite(ratio) && ratio > 0 ? Math.min(half, (window.innerHeight || 0) * ratio) : half;
  return Math.min(TILE_SCALE_MAX, Math.max(1, colW / TILE_BASE_W));
}

// マス列とキャンバス寸法（背景・スクロール窓で共有）
// ★n は「完了数 + 1」。タスク数ではない（先に見えるマスは常に1つだけ）。
function _layout(p) {
  const missions = p.missions || [];
  // ★完了した順ではなく作成順に並べる。完了のたびに既存のマスが入れ替わると
  //   「登ってきた道」が作り直されてしまう。
  const cleared = missions
    .filter(m => m.status === 'cleared')
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const clearedCount = cleared.length;
  const n = clearedCount + 1;   // 完了マス + 1個先の灰色マス
  const tileScale = _tileScale();
  const gap = NODE_GAP * tileScale;
  const canvasH = _canvasHFor((typeof window !== 'undefined' ? window.innerHeight : 640), n, gap);
  const xFor = i => _xAt(i);
  const yFor = i => canvasH - BOTTOM_PAD - i * gap;
  return { missionCount: missions.length, cleared, clearedCount, n, canvasH, xFor, yFor, tileScale };
}

/**
 * 山頂に着いているか。
 *
 * ★「開催の最終日を迎えたら、進み具合に関わらず必ず山頂を出す」。
 *   完了数で決めないのは、片付けの段階に入ったチームに「まだ着いていない」と
 *   言っても仕方がないため（フェーズの自動遷移と同じ考え方）。
 * ★最終日「当日」から出す（過ぎてからではない）。その日が登り切る日なので。
 * ★開催日が未設定なら出さない（基準が無い）。
 * @param {object} p flat 形式のイベント
 */
function _isSummit(p) {
  const dates = Array.isArray(p?.dates) ? [...p.dates].filter(Boolean).sort() : [];
  const last = dates.at(-1);
  if (!last) return false;
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return today >= last;
}

/**
 * 背景で覆いきる必要のある高さ（素材px）。
 *
 * ★実際の配置は CSS（--art-unit）なので、ここは「どこまで積めば足りるか」だけを出す。
 *   足りないと上端に背景の無い帯ができるが、余っても切られるだけで害はない。
 * ★幅を 448px（アプリ幅の上限 --layout-max-width）で頭打ちにする。
 *   実際の幅がこれより狭ければ1枚あたりの見かけの送りが小さくなり、
 *   必要な高さは増える＝必ず足りる側に倒れる。
 */
// 道の上端より上に、どれだけ余分に地形を積むか（画面の高さに対する割合）。
// ★これは「スクロールで上へ送ったときに空が見えないための逃げ」でしかない。
//   逃げが要る量は headroom（measure() が実測する）で、実測すると画面の
//   2〜3割に収まる。以前はここが **1画面まるごと**だったため、
//   完了0件（道はマス1個＝1画面ぶん）でも地形が12枚積まれ、その**てっぺんに立つ
//   山頂まで 1300px 以上スクロールさせられていた**（実際にその報告を受けた）。
// ★下げすぎると上端に空の帯が出る。0.3 未満にするときは実機で上まで送って確かめること。
const TOP_ALLOWANCE = 0.35;
// ★開催が終わったイベント（山頂あり）だけは**逃げを積まない**（2026-09-23）。
//   終わった山は「ここで終わり」が見えているほうがよく、上端に空が出るのは
//   不具合ではなく**狙い**だから。逃げを積んだままだと、いちばん上の地形の底面に
//   立てた看板が道の天井からどんどん遠のき、山頂に着くまで余分に送ることになる。
// ★0 にすること（＝道を覆うところで止める）。値を戻すと看板が遠のく。
const SUMMIT_TOP_ALLOWANCE = 0;

/**
 * 画面px → 素材px。
 * ★使ってよいのは「どこまで積むか」を決める**組み立ての段階だけ**。
 *   描画の座標に使わないこと（端末幅で景色が変わる。換算は CSS の --art-unit）。
 */
function _pxToArt(px, viewW) {
  const vw = viewW ?? ((typeof window !== 'undefined' ? window.innerWidth : 400) || 400);
  const w = Math.min(vw, 448);
  return px * ART_W / w;
}

/**
 * viewW / viewH を省略すると実際の画面。草木の判定では基準の画面（PLANT_REF_*）を渡す。
 * ★isSummit のときは逃げを積まない（SUMMIT_TOP_ALLOWANCE）。
 * ★**草木の抽選（refParts）には isSummit を渡さないこと。** 渡すと、開催が
 *   終わった瞬間に草木の計画そのものが変わる。いまは計画は変えず、その端末で
 *   見えてはいけないものだけを hiddenHere が隠している（天井を超える・看板に重なる）。
 */
function _needTopArt(canvasH, viewW, viewH, isSummit) {
  const vh = viewH ?? ((typeof window !== 'undefined' ? window.innerHeight : 640) || 640);
  // キャンバスぶん＋逃げ（headroom で下へずらす量ぶん）
  const allowance = isSummit ? SUMMIT_TOP_ALLOWANCE : TOP_ALLOWANCE;
  return _pxToArt(canvasH + vh * allowance, viewW);
}

/**
 * 文字列 → 32bit の非負整数（FNV-1a）。
 * ★暗号用途ではない。「同じ入力なら必ず同じ出力」であればよい。
 */
function _hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 決定的な整数の抽選（[min, max] の両端を含む）。
 * ★Math.random() を使わないこと。同じ seed なら誰がいつ見ても同じ値になる。
 */
function _rndInt(seed, min, max) {
  if (!(max > min)) return min;
  return min + (_hash(seed) % (max - min + 1));
}

/**
 * _rndInt と同じだが、ハッシュの後に murmur3 の仕上げ（fmix32）で**よく混ぜる**。
 *
 * ★FNV-1a は**種の最後の1文字だけが違うと結果がほとんど混ざらない**
 *   （最後の文字は XOR してから1回掛けるだけのため）。`…:ps:${k}:${j}` のように末尾で
 *   番号を回すと、範囲によっては値が 1 ずつしか違わず、同じ地形の草木7本の根元が
 *   すべて同じ高さに並んだ（2026-09-19 に check:mountain で検出）。横位置の引き直し
 *   （末尾が試行回数）も同じで、何回引き直してもほぼ同じ場所を試していた。
 * ★草木（_plantingPlan）の抽選はこれを使う。
 * ★地形・雲・テーマの抽選を _rndInt からこちらへ移さないこと。**全イベントの景色が
 *   一斉に作り直される**（草木は今回作り直したので構わないが、地形は据え置く）。
 */
function _rndIntMix(seed, min, max) {
  if (!(max > min)) return min;
  let h = _hash(seed);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return min + ((h >>> 0) % (max - min + 1));
}

/**
 * 山札から count 枚を配る。**同じキーが2回続かない**ように取る。
 *
 * ★保存しない。seedBase（イベントIDなど）から決定的に導出する。
 *   - DB に持たせないので CRDT の管理対象が増えず、同時完了の競合も起きない
 *   - 既存イベントにも遡って適用されるので移行処理が要らない
 *   - 全メンバー・全デバイスで必ず同じ結果になる
 * ★Math.random() / Date.now() / ユーザーID / 完了時刻 / **完了数**を混ぜないこと。
 *   完了数を混ぜると、1つ完了しただけで山全体が作り直される。
 * ★独立ハッシュ（_hash(id:k) % 残り枚数）で毎回引く方式に戻さないこと。
 *   1枚も出ない素材や、同じ絵が3回出るイベントが実際にできた（実測）。
 *
 * @param {Array} cards   配る対象
 * @param {string} seedBase
 * @param {number} count
 * @param {(c:any)=>string} keyOf 「同じ」とみなす基準（テーマIDや色）
 * @param {string|null} prevKey 直前に出たキー（帯をまたいで続けるときに渡す）
 */
/**
 * 直前のカードと「ぶつかる」か。
 *
 * ★キーは `\u0000` 区切りの**多段**にできる（色だけでなく傾きも見るため）。
 *   どれか1段でも直前と同じならぶつかりとみなす。空の段は制約なし。
 * ★1段だけのキーを渡す既存の使い方（テーマ・通し番号）は挙動が変わらない。
 */
function _deckClash(a, b) {
  if (a == null || b == null) return false;
  const x = String(a).split('\u0000'), y = String(b).split('\u0000');
  return x.some((v, i) => v !== '' && v === y[i]);
}

function _dealDeck(cards, seedBase, count, keyOf, prevKey = null) {
  const out = [];
  if (!Array.isArray(cards) || cards.length === 0) return out;
  let deck = [];
  let cycle = 0;
  const draw = () => _shuffleDeck(cards, `${seedBase}:${cycle++}`);

  for (let k = 0; k < count; k++) {
    // ★山札が尽きたら切り直す。1巡で全部が必ず1回ずつ出るので出番が偏らない。
    if (deck.length === 0) deck = draw();

    let idx = deck.findIndex(c => !_deckClash(keyOf(c), prevKey));
    if (idx < 0) {
      // ★山札の残りが全部「直前と同じキー」だった場合。ここを手当てしないと、
      //   1巡の切れ目でだけ同じものが2回続く（実測で発生した）。
      deck = deck.concat(draw());
      idx = deck.findIndex(c => !_deckClash(keyOf(c), prevKey));
      if (idx < 0) idx = 0;   // 候補が1種類しか無いときだけ
    }
    const pick = deck.splice(idx, 1)[0];
    out.push(pick);
    prevKey = keyOf(pick);
  }
  return out;
}

/**
 * 素材の高さを ART_W（設計上の幅）に正規化する。
 *
 * ★これがあるおかげで、**書き出し解像度を自由に変えられる**。
 *   2049px 幅で書き出しても 900px 幅で書き出しても、縦横比が同じなら
 *   まったく同じ景色になる（配置の計算は正規化後の値だけを使う）。
 * ★解像度を下げるのは通信量とデコード量を減らすため。1枚のデコード量は
 *   幅の2乗に効くので、900px にすると約1/5になる。
 * ★植物と雲は「描画後の幅」を設定で決め、高さは w:h の比から出しているので、
 *   もともと解像度に依存しない（ここを通す必要は無い）。
 */
function _artHeight(a) {
  return a.w > 0 ? Math.round(a.h * ART_W / a.w) : a.h;
}

/** 設定と素材が両方そろっているテーマだけを使う（片方だけのものは黙って飛ばす） */
function _usableThemes() {
  return BG_THEMES.filter(t => (BG_ASSETS[t.id]?.landform || []).length > 0);
}

// 保険(c)用。描画のたびに false に戻し、一度でも敷いたら true にする
let _lfRevealed = false;
let _lfFallbackTimer = null;

/** 1枚に絵を敷く（追加のみ。**外す処理を足さないこと**）*/
function _revealLandform(el) {
  const url = el.dataset.lfImg;
  if (!url) return;
  el.style.setProperty('--lf-img', `url('${url}')`);
  el.dataset.lfLoaded = '1';
  _lfRevealed = true;
}

/** 残り全部を敷く（保険(c)と、幅が測れないなどで判定できないときの逃げ道）。
 *  ★一度に全部ではなく LF_BATCH 枚ずつ LF_BATCH_MS おきに敷く。
 *    最終的に全部敷かれる点は変わらない（保険の役目は保たれる）。
 *  ★最初の束だけは同期で敷く。非同期にすると「1枚も出ない時間」ができる。 */
function _revealAllLandforms(root = document) {
  const rest = Array.from(
    root.querySelectorAll('.p-mountain__lf[data-lf-img]:not([data-lf-loaded])'),
  );
  const step = () => {
    rest.splice(0, LF_BATCH).forEach(_revealLandform);
    if (rest.length && typeof window !== 'undefined') setTimeout(step, LF_BATCH_MS);
  };
  step();
}

/**
 * 背景だけのタブ（アーカイブ・通知）で、見えているぶんを敷く。
 * ★こちらは rAF の中ではないので getBoundingClientRect を読んでよい。
 *   スクロールのあるタブは paint() が算術だけで判定する（DOM を読まない）。
 */
function _revealLandformsByRect(bg) {
  const viewH = window.innerHeight || 640;
  const margin = viewH * LF_LOAD_MARGIN;
  bg.querySelectorAll('.p-mountain__lf[data-lf-img]:not([data-lf-loaded])').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.top < viewH + margin && r.bottom > -margin) _revealLandform(el);
  });
}

/**
 * 同じ地形の草木2本が「重なっている」か（素材px）。
 * **絵の箱どうしが縦横とも重なったら true**（横は PLANT_GAP のすき間も込み）。
 *
 * ★2026-09-23 に厳密な判定へ変えた。それまでは「横に重なっても根元の高さが
 *   十分違えば別の段として許す」形（PLANT_ROW_RATIO）で、奥行きが出て本数も入る
 *   代わりに絵が重なって見えていた（重なるなという指摘を受けた）。
 *   ★実測では本数はほとんど減らない（6イベント×完了48件で 134 → 126 本）。
 * ★代償：入る本数が減る。テーマ設定の count を増やしても、置き場所が無ければ
 *   入らない（_plantingPlan が諦める）ので、密度の検査は期待値を計算している。
 * ★check:mountain も同じ条件で検査する。条件を変えるときは両方を直すこと。
 */
function _plantsCollide(a, b) {
  const xHit = a.x < b.x + b.w + PLANT_GAP && b.x < a.x + a.w + PLANT_GAP;
  const yHit = a.y < b.y + b.h && b.y < a.y + a.h;
  return xHit && yHit;
}

/**
 * **別の地形**の草木2本が重なりすぎているか。座標はどちらも**キャンバス下端から**（地形の y を足したもの）。
 * 重なった面積が、小さいほうの絵の PLANT_CROSS_OVERLAP を超えたら true。
 * ★絵の箱で見る（素材は透明の余白を持つので、実際の葉の重なりはこれより小さい）。
 */
function _plantsOverlapTooMuch(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (ox <= 0 || oy <= 0) return false;
  return ox * oy > PLANT_CROSS_OVERLAP * Math.min(a.w * a.h, b.w * b.h);
}

/**
 * 地形を下から積む計画を立てる。
 *
 * 座標 y は**キャンバス下端からの素材px**。パーツ k の下端が y_k、上端が y_k + h_k。
 * 次のパーツは「前の下端から advance px 上」に置く。advance ≤ LF_OVERLAP なので、
 * 各パーツの下 LF_OVERLAP px（塗り潰しの余白）が途切れずに繋がり、
 * 素材の高さがバラバラでも隙間が出ない。
 *
 * ★needTopArt はパーツの**枚数**にしか影響しない。k 番目の中身は eventId と k だけで
 *   決まるので、タスクが完了してキャンバスが伸びても既存のパーツは動かない
 *   （上に足されるだけ）。ここを崩すと1つ完了するたびに山全体が変わる。
 * ★テーマは THEME_RUN 枚ごとの帯で交代し、隣り合う帯は必ず違うテーマになる。
 */
function _landformPlan(eventId, needTopArt) {
  const themes = _usableThemes();
  if (themes.length === 0) return [];

  // 帯の並び。★MAX_PARTS ぶんを賄えるだけ用意する（needTopArt に依存させない）
  const bands = _dealDeck(themes, `${eventId}:band`, Math.ceil(MAX_PARTS / THEME_RUN) + 1, t => t.id);

  const parts = [];
  let y = 0;
  let prevKey = null;   // ★色と傾きの連続を帯をまたいで避ける（色が無いテーマは通し番号で代用）

  for (let b = 0; b < bands.length; b++) {
    const theme = bands[b];
    const list = BG_ASSETS[theme.id].landform;
    // ★seed に帯の番号 b を必ず入れる。テーマIDだけだと、同じテーマが再登場した
    //   帯で**まったく同じ並び**が繰り返される（bands.indexOf で書いて踏んだ）。
    // ★「同じ色」はテーマの中でだけ意味を持つ。色サフィックスは全テーマ共通の
    //   a / b / c なので、テーマ名で修飾しないと「morning-meadow の b」と
    //   「windy-meadow の b」が同じ色とみなされ、帯の境目で無関係に候補が弾かれる。
    // ★1段目＝色（テーマで修飾する）／2段目＝傾き（r / l / o）。
    //   傾きは**テーマで修飾しない**。色と違って「右肩上がり」はどのテーマでも
    //   同じ意味なので、帯の境目でも続けたくない。
    //   ★傾きが読めない素材は2段目を空にして制約なしにする（判定から静かに
    //     漏れるのを防ぐため、名前は check:mountain が4つ組を強制している）。
    const colorKey = (a) => `${theme.id}:${a.c || a.n}\u0000${a.s || ''}`;
    const picks = _dealDeck(list, `${eventId}:lf:${b}`, THEME_RUN, colorKey, prevKey);

    for (const a of picks) {
      // ★手前の地形の上端より上にはみ出したぶんが、この地形の見える帯。
      //   高さがバラバラなので、送りが小さいと丸ごと隠れる地形も出る（想定内）。
      const prev = parts.at(-1);
      // ★素材の実ピクセルではなく、ART_W に正規化した高さで配置する
      const h = _artHeight(a);
      const strip = prev ? (y + h) - (prev.y + prev.h) : h;
      parts.push({ theme: theme.id, file: a.f, v: a.v, y, h, strip });
      prevKey = colorKey(a);
      // ★覆いきったら止める。塗り潰しの余白の上端まで届いていれば隙間は出ない
      if (y + LF_OVERLAP >= needTopArt) return parts;
      if (parts.length >= MAX_PARTS) return parts;
      y += _rndInt(`${eventId}:adv:${parts.length}`,
        theme.landform.advanceMin, Math.min(theme.landform.advanceMax, LF_OVERLAP));
    }
  }
  return parts;
}

/**
 * 決定的にシャッフルした山札を作る（Fisher-Yates）。
 * ★Math.random() を使わないこと。イベントIDと巡目だけから決まるので、
 *   全メンバーで必ず同じ並びになり、リロードでも変わらない。
 */
function _shuffleDeck(cards, seed) {
  const d = cards.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = _hash(`${seed}:${i}`) % (i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/**
 * どの地形に何を植えるかを決める。
 *
 * ★「地形1枚ごとに植える」のは**やめた**（1イベントで100本を超え、密林になった）。
 *   まず「実際に見えている地形」を候補として洗い出し、そこから `every` 枚おきに選ぶ。
 *   ★`every` で間引くのは候補の側。生の通し番号 k で間引くと、選ばれた地形が
 *     たまたま隠れていたときに長い区間まるごと植物が消える。
 *
 * ★横位置は**自由に散らす**。等分したスロットに1本ずつ置く方式は、重なりこそ
 *   起きないが「左・中・右」にきれいに並んで**横一列に見える**（実際にそうなって
 *   作り直した）。ここでは幅いっぱいから候補を引き、既に置いたものと重なったら
 *   別の候補を引き直す。決定的なハッシュから引くので結果は毎回同じ。
 * ★縦位置も1本ごとに散らす。同じ地形の2本が同じ高さに並ぶと、それだけで
 *   「横並び」に見えてしまう。
 * ★座標は地形の要素の中（左下が原点）。親と一緒に動くので、
 *   稜線から浮くことが原理的に起きない。
 *
 * @returns {Map<number, Array>} 地形の添字 → その地形に植える植物
 */
function _plantingPlan(eventId, parts, board) {
  const out = new Map();

  /**
   * その位置に置くと**山頂の看板と重なる**か（素材px の矩形どうし）。
   *
   * ★看板は文字が乗るので、草木が前に生えると読めない。少し余白も取る。
   * ★いまの呼び出し元（_renderBgLayer）は board に null を渡す（開催前は看板よけをしない。
   *   開催後の看板の前は _renderBgLayer がその端末で隠す）。board を渡したときだけ効く。
   * ★x が空いていれば諦めずに引き直す（下の PLANT_TRIES のループの中で見る）。
   *   先に諦めると、看板の高さ帯の草木がまるごと消えて一段だけ禿げて見える。
   */
  const hitsBoard = (partY, x, y, w, h) => {
    if (!board) return false;
    const x0 = x - BOARD_CLEAR, x1 = x + w + BOARD_CLEAR;
    const y0 = partY + y - BOARD_CLEAR, y1 = partY + y + h + BOARD_CLEAR;
    return x0 < board.x1 && board.x0 < x1 && y0 < board.y1 && board.y0 < y1;
  };

  // ★草木の**先端**がここを超えてはいけない（山のシルエットの最高点）。
  //   草木は地形の上端付近を足元にして上へ伸びるので、先端はその地形の上端を
  //   1000 素材px ほど超えることがある。途中の地形ならそれで正しく、はみ出した分は
  //   一段上の地形が隠してくれる（稜線から覗いて自然に見える）。
  //   隠してくれる相手がいないのは**いちばん高い地形だけ**で、そこを超えると
  //   空に浮いて見える（実際にその報告を受けた）。
  // ★parts.at(-1) で代用しないこと。地形の高さは3種あってバラバラなので、
  //   いちばん上の地形が低いと**1つ下のほうが高く突き出す**（実測で 5.7% のイベント、
  //   差は最大 281 素材px）。最高点は必ず全パーツから取る。
  // ★山頂の看板の有無（isSummit）で変えないこと。開催が終わった瞬間に草木が
  //   消えると「全メンバーがいつでも同じ景色を見る」が崩れる。
  const ceiling = parts.length ? Math.max(...parts.map(p => p.y + p.h)) : 0;

  // 候補＝「素材があるテーマ」かつ「実際に見えている」地形
  const cands = [];
  for (let k = 0; k < parts.length; k++) {
    const theme = BG_THEMES.find(t => t.id === parts[k].theme);
    const cfg = theme?.WorldSpawnedObjects;
    if (!cfg || !(cfg.every > 0)) continue;
    if ((BG_ASSETS[parts[k].theme]?.WorldSpawnedObjects || []).length === 0) continue;
    // ★ほとんど隠れている地形に植えても、正しく隠れて見えないまま DOM が増える
    if (parts[k].strip < PLANT_MIN_STRIP) continue;
    cands.push({ k, cfg });
  }

  let budget = MAX_PLANTS;
  // ★ほかの地形に植えた草木（キャンバス下端からの座標）。別の地形の草木と重なりすぎないよう引き直すのに使う。
  //   地形は下（手前）から順に植えるので、手前の草木が先に場所を取り、奥の草木がそれを避ける。
  const placedAll = [];
  for (let i = 0; i < cands.length; i++) {
    const { k, cfg } = cands[i];
    if (i % cfg.every !== 0) continue;      // ★候補の並びで間引く
    if (budget <= 0) break;

    const part = parts[k];
    const list = BG_ASSETS[part.theme].WorldSpawnedObjects;
    const count = Math.min(_rndIntMix(`${eventId}:pc:${k}`, cfg.countMin, cfg.countMax), budget);
    if (count <= 0) continue;

    const picks = _dealDeck(list, `${eventId}:pl:${k}`, count, x => x.n);
    const placed = [];

    // ★根元は**見えている斜面の上から下まで**に散らす（2026-09-19）。
    //   以前は稜線のすぐ下の細い帯（sink）だけに置いていたので、稜線に沿って1列に並び、
    //   地形ごとに固まって見えた。
    //   - 上限：稜線から sinkMin 下（素材の稜線は枠の上端より下にあるため）
    //   - 下限：手前の地形の上端（part.h - strip）。これより下に根元を置くと、
    //     根元が手前の地形に隠れて草木が宙に浮いて見える
    //   - sinkMax：帯がとても高い地形（いちばん下の地形など）で下へ行きすぎない上限
    //   - 幅は最低 PLANT_MIN_BAND 確保する（狭すぎると同じ高さに横一列で並ぶ）
    const rootTop = Math.max(0, part.h - cfg.sinkMin);
    const rootBot = Math.max(0, Math.min(
      Math.max(part.h - part.strip, part.h - cfg.sinkMax),
      rootTop - PLANT_MIN_BAND,
    ));

    for (let j = 0; j < picks.length; j++) {
      const x0 = picks[j];
      const w = _rndIntMix(`${eventId}:pw:${k}:${j}`, cfg.sizeMin, cfg.sizeMax);
      const h = Math.max(1, Math.round(w * x0.h / x0.w));
      const y = _rndIntMix(`${eventId}:ps:${k}:${j}`, rootBot, rootTop);

      // ★先端が天井を超えるなら、この1本は諦める（位置も大きさも調整しない）。
      //   下げたり縮めたりして救うと、天井付近で高さが揃って**横一直線の生け垣**に
      //   見える。「並んで見える」のはこの背景で一番避けたい失敗。
      // ★x の探索より**前**に弾くこと。後ろに置くと PLANT_TRIES を無駄に回すうえ、
      //   placed に積まれて他の草木の居場所まで奪う。
      if (part.y + y + h > ceiling) continue;

      // ★重ならない位置が見つかるまで引き直す。見つからなければその1本は諦める
      //   （無理に詰めると等分スロットと同じ「並んだ」見た目に戻る）。
      // ★重なりは**絵の箱どうし**で見る（縦横とも重なったら置かない）。
      let x = -1;
      for (let t = 0; t < PLANT_TRIES; t++) {
        const cand = _rndIntMix(`${eventId}:px:${k}:${j}:${t}`, 0, Math.max(0, ART_W - w));
        const hit = placed.some(q => _plantsCollide(q, { x: cand, y, w, h }))
          || placedAll.some(q => _plantsOverlapTooMuch(q, { x: cand, y: part.y + y, w, h }));
        if (!hit && !hitsBoard(part.y, cand, y, w, h)) { x = cand; break; }
      }
      if (x < 0) continue;

      placed.push({ file: x0.f, v: x0.v, x, y, w, h });
    }

    // ★奥（根元が高い＝上）のものから先に DOM へ並べる。後から描かれる手前の草木が
    //   奥の草木に重なって見える（同じ地形の中の前後関係）。
    placed.sort((a, b) => b.y - a.y);

    if (placed.length === 0) continue;
    for (const q of placed) placedAll.push({ x: q.x, y: part.y + q.y, w: q.w, h: q.h });
    out.set(k, placed);
    budget -= placed.length;
  }
  return out;
}

/**
 * 横に流れる要素（雲）を決める。
 *
 * ★地形の**裏**を流れる（z を地形の間に差し込む）。手前に出すと道とマスに被る。
 * ★総数は MAX_DRIFT まで。候補が多いときは間引くが、下から順ではなく
 *   山全体に散らす（下だけ賑やかで上が空になるのを避ける）。
 * ★開始位相を負の animation-delay でずらす。これが無いと全部の雲が
 *   同じタイミングで画面を横切り、作り物に見える。
 * ★動きの向きは JS が --cl-x0 / --cl-x1（素材px）で渡し、CSS は1つの
 *   @keyframes で両方向を賄う。向きごとに keyframes を分けないこと。
 */
function _driftPlan(eventId, parts) {
  const list = BG_SHARED.cloud || [];
  if (list.length === 0) return [];

  // どの地形に添えるかの候補を先に洗い出す
  const cands = [];
  for (let k = 0; k < parts.length; k++) {
    const cfg = BG_THEMES.find(t => t.id === parts[k].theme)?.cloud;
    if (!cfg || !cfg.dir || !(cfg.every > 0)) continue;
    if (k % cfg.every !== 0) continue;
    cands.push({ k, cfg });
  }
  if (cands.length === 0) return [];

  // ★上限を超えるときは等間隔で間引く（山全体に散らす）
  const step = Math.max(1, Math.ceil(cands.length / MAX_DRIFT));
  const chosen = cands.filter((_, i) => i % step === 0).slice(0, MAX_DRIFT);

  const picks = _dealDeck(list, `${eventId}:cl`, chosen.length, a => a.n);

  return chosen.map(({ k, cfg }, i) => {
    const a = picks[i];
    const part = parts[k];
    const w = _rndInt(`${eventId}:cw:${k}`, cfg.sizeMin, cfg.sizeMax);
    const h = Math.max(1, Math.round(w * a.h / a.w));
    // 地形の上端から上へ。素材px なので端末幅によらず同じ高さに浮かぶ
    const y = part.y + part.h + _rndInt(`${eventId}:cy:${k}`, cfg.skyMin, cfg.skyMax);

    const rtl = cfg.dir === 'rtl' || (cfg.dir === 'both' && _rndInt(`${eventId}:cd:${k}`, 0, 1) === 1);
    // 画面の外から外へ抜けきる。ART_W が入れ物の幅（素材px）
    const x0 = rtl ? ART_W : -w;
    const x1 = rtl ? -w : ART_W;

    const dur = _rndInt(`${eventId}:cs:${k}`, cfg.speed[0], cfg.speed[1]);
    // ★負の delay で開始位相をずらす。0〜1周ぶんの範囲で散らす
    const delay = -_rndInt(`${eventId}:cp:${k}`, 0, Math.max(1, dur - 1));

    return { k, file: a.f, v: a.v, y, w, h, x0, x1, dur, delay, z: 2 * (parts.length - k) - 1 };
  });
}

// ── 読み込み ──────────────────────────────────────────────
// ★地形は <img> ではなく **background-image** で敷く。ここは何度も失敗して
//   戻ってきた設計なので、変えるときは経緯を読むこと：
//
//   1. `<img loading="lazy">` … キャンバスは position:fixed のコンテナの中で
//      transform で動かしているため、端末によっては lazy が発火せず
//      **マスだけ出て絵が1枚も出ない**。
//   2. JS で「見えているぶんだけ eager にする」… 解放しないとデコード済み
//      ビットマップが積み上がり（1枚 約12.8MB）、**スクロール中にタブごと落ちる**。
//   3. 枚数に上限を付けて範囲外を解放 … 今度は**解放したところが白く抜ける**。
//
//   → background-image なら、ブラウザが「描画するときだけラスタライズし、
//     画面外のデコード結果は自分で捨てる」。上限管理も lazy の発火判定も要らない。
//     1枚絵だった頃はこの方式で問題が出ていなかった。
//
// ★代償：全パーツの画像を取りに行く（1イベントあたり最大 10MB 前後）。
//   `immutable` 配信なので2回目以降はネットワークに出ないが、初回は重い。
//   **減らす正しい手当ては素材の解像度を下げること**（表示幅は最大 448px なのに
//   素材は 2049px ＝ 約4.6倍の過剰解像度。900px 幅にすれば通信もデコードも約1/5）。
// ★<img> に戻さないこと。上の1〜3をもう一度踏むことになる。

// ── 背景 DOM の使い回し ───────────────────────────────────
// ★mainBoard.js は再描画のたび container.innerHTML を丸ごと差し替える。背景は
//   <img> が 100 個以上あるので、素直に作り直すと毎回すべて再取得・再デコードされ、
//   一瞬白くなる（0.5CPU 環境では体感できるほど遅い）。
//   中身が変わっていなければ、DOM ごと元の要素に差し戻す。
// ★効くのは2つの場面：
//   1. SSE の再描画（同じ画面のまま作り直される）
//   2. **タスク詳細など他のページから戻ってきたとき**。退避を持ち続けるので、
//      戻った瞬間に既に読み込み済みの絵がそのまま出る（＝背景が遅れて現れない）
// ★流れている雲のアニメーションも途切れずに済む（作り直すと毎回先頭に戻る）。
let _bgKeep = null;

/**
 * 今の背景を退避する。innerHTML を差し替える**前**と、描画し終えた**後**に呼ぶ。
 * ★背景が見つからないときは、前の退避をそのまま持ち続ける。
 *   他のページを開いている間は #mountain-bg が DOM に無いので、ここで捨てると
 *   「戻ってきたときに使い回す」が成立しない。
 */
const _BG_LAYERS = ['.p-mountain__bg-layer', '.p-mountain__cloud-layer'];

export function captureBgLayer() {
  const els = _BG_LAYERS.map(sel => document.querySelector(`#mountain-bg ${sel}`));
  if (els.every(el => el && el.dataset.bgSig)) _bgKeep = { sig: els[0].dataset.bgSig, els };
}

/** 差し替えた**後**に呼ぶ。署名が同じなら退避した背景に戻す（背景と雲の2層） */
export function restoreBgLayer() {
  const keep = _bgKeep;
  if (!keep) return;
  const fresh = _BG_LAYERS.map(sel => document.querySelector(`#mountain-bg ${sel}`));
  if (fresh.some(el => !el)) return;
  if (fresh.some(el => el.dataset.bgSig !== keep.sig)) {
    _bgKeep = null;               // ★中身が変わった。抱え込まずに手放す
    return;
  }
  fresh.forEach((el, i) => el.replaceWith(keep.els[i]));
}

/**
 * 背景（積み上げた地形）のマークアップ。
 *
 * ★#mountain-canvas の内側・最背面に置く。別レイヤーにして別々に translate
 *   すると、サブピクセルの丸めや rAF のタイミング差で必ずマスとずれる。
 *   キャンバスの transform 1つで背景もマスも同時に動くので、ずれが原理的に起きない。
 * ★位置と大きさは CSS が --art-unit（素材1px の画面px）を掛けて決める。
 *   JS が渡すのは素材px の数値だけ。ここで画面px を計算しないこと。
 * ★下（手前）ほど z-index を大きくする。DOM 順のままだと後に描かれる上のパーツが
 *   手前に来て、重ねしろが表に出て継ぎ目が見える。
 *   ★z を 2 刻みにしてあるのは、雲や気象をパーツの**間**に差し込めるようにするため。
 * ★<img> で出す（background-image では loading="lazy" が効かない）。
 *   画面外のぶんはブラウザがデコード済みビットマップを捨てられる。
 */
/**
 * 看板の矩形（素材px）。計算の中身は _renderBgLayer の「山頂」の節を参照。
 * ★整数に丸める。_pxToArt は小数を返すので、そのまま CSS 変数に出すと
 *   --lf-y:3566.5975 のような値になる（他のパーツはすべて整数）。
 * 横は中央固定（CSS が left:50% + translateX(-50%)）。
 */
function _summitRect(parts) {
  // いちばん上の地形の**底面**。その1枚だけが看板の上に残り、そこから上は空になる。
  const top = parts.at(-1);
  const base = Math.max(0, (top ? top.y : 0) - SUMMIT_SINK);
  // ★背の高い1枚に当たった回は、看板の上に残る厚みを SUMMIT_TIP に揃えるため持ち上げる。
  //   持ち上げても看板の背後にはその1枚が残るので、空に浮いて見えることはない。
  const peak = parts.length ? Math.max(...parts.map(q => q.y + q.h)) : 0;
  const y0 = Math.max(base, Math.min(peak - SUMMIT_W - SUMMIT_TIP, peak));
  return { x0: (ART_W - SUMMIT_W) / 2, x1: (ART_W + SUMMIT_W) / 2, y0: Math.max(0, Math.round(y0)),
    y1: Math.max(0, Math.round(y0)) + SUMMIT_W };
}

/** 山頂のシルエット（開催後の切り抜き）。イベントIDから決定的に1枚 */
function _pickSummitMask(eventId) {
  const list = BG_SHARED.summitMask || [];
  if (list.length === 0) return null;
  return list[_hash(`${eventId}:mask`) % list.length];
}

function _renderBgLayer(p, canvasH, isSummit, clearedCount) {
  // ★終わったイベントは逃げを積まない（看板を道の天井の近くに保つため）。
  //   代わりに、いちばん上の地形より上は空になる。これは狙いどおり。
  const parts = _landformPlan(String(p?.id || ''), _needTopArt(canvasH, undefined, undefined, isSummit));
  const n = parts.length;

  const eventId = String(p?.id || '');

  // この端末での看板の位置（実際に看板を立てる場所）
  const board = _summitRect(parts);
  const summitY = board.y0;

  // ★草木は**基準の画面（PLANT_REF_*）で**決める。全メンバー・全端末で同じ草木にするため。
  //   地形の k 番目の中身は eventId と k だけで決まる（画面では変わらない）ので、
  //   基準の画面で決めた k 番目の草木を、この端末の k 番目の地形にそのまま植えられる。
  //   ★実画面の parts / board を _plantingPlan に渡さないこと（端末ごとに草木が変わる）。
  //   ★開催前は看板よけをしない（board に null）。2026-09-19 に「草木をもっと散らして
  //     たくさん」という要望で決めた。以前は開催前から看板の予定地（斜面の真ん中の
  //     幅1100の四角）を空けており、完了が少ないうちは斜面の真ん中が禿げて見えた。
  //     代わりに、開催後は下の hiddenHere がその端末の看板の前の草木を隠す
  //     （＝開催が終わった瞬間、看板の前の草木だけ消える。看板の文字を読むため）。
  const refCanvasH = _canvasHFor(PLANT_REF_H, clearedCount + 1);
  const refParts   = _landformPlan(eventId, _needTopArt(refCanvasH, PLANT_REF_W, PLANT_REF_H));
  const planting   = _plantingPlan(eventId, refParts, null);

  // ★この端末でだけ描かない草木（どちらも「見えてはいけない」ものに限る）：
  //   - この端末の天井を超えるもの … 基準より小さい画面だけで起きる（空に浮くのを防ぐ）
  //   - 開催後、この端末の看板に重なるもの … 看板の文字を読めることを優先する
  //   ★この2つ以外で端末ごとに草木を変えないこと。
  const ceiling = parts.length ? Math.max(...parts.map(q => q.y + q.h)) : 0;
  // ★開催後は、いちばん上の地形を山頂のシルエット（summit/musk）で切り抜く（2026-09-28）。
  //   切り抜きの帯（シルエットの高さ）より上に頭が出る草木は空に浮くので描かない。
  const mask = (isSummit && parts.length) ? _pickSummitMask(eventId) : null;
  const maskRatio = mask ? mask.h / mask.w : 0;
  const capBottom = ceiling - ART_W * maskRatio;   // シルエットの下端（素材px）
  const hiddenHere = (pt, pl) => {
    if (pt.y + pl.y + pl.h > ceiling) return true;
    if (mask && pt.y + pl.y + pl.h > capBottom) return true;
    if (!isSummit) return false;
    const x0 = pl.x - BOARD_CLEAR, x1 = pl.x + pl.w + BOARD_CLEAR;
    const y0 = pt.y + pl.y - BOARD_CLEAR, y1 = pt.y + pl.y + pl.h + BOARD_CLEAR;
    return x0 < board.x1 && board.x0 < x1 && y0 < board.y1 && board.y0 < y1;
  };

  const lf = parts.map((pt, k) => {

    // ★植物は地形の**子**にする。親と一緒に動くので稜線から浮かない。
    //   座標は地形の中（左下が原点）なので、地形の位置計算とは独立している。
    //   ★どの地形に植えるかは _plantingPlan がまとめて決める（地形1枚ごとではない）。
    //
    // ★loading="lazy" を付けないこと。**一部の植物が永久に出なくなる。**
    //   キャンバスは position:fixed のコンテナの中で transform で動かしているため、
    //   端末によっては交差判定が働かず lazy が発火しない（地形を <img> から
    //   background-image へ移したのと同じ原因。実機で「表示されないものがある」
    //   という報告を受けた）。
    //   ★lazy をやめても通信は増えない。**素材はユニークで12個・合計 48KB しかなく**、
    //     同じ src はブラウザが1回しか取りに行かない。何枚並べても取得は12回まで。
    //     1枚 250KB の地形とは事情がまったく違う（デコード量の問題も起きない）。
    const plantHtml = (planting.get(k) || []).filter(pl => !hiddenHere(pt, pl)).map(pl => `
        <img class="p-mountain__plant" src="${bgUrl(pt.theme, 'WorldSpawnedObjects', pl.file, pl.v)}" alt=""
          decoding="async" fetchpriority="low" data-oy="${pt.y + pl.y}"
          style="--pl-x:${pl.x};--pl-y:${pl.y};--pl-w:${pl.w};--pl-h:${pl.h}">`).join('');

    // ★地形の絵はこの <div> の background-image。<img> にしないこと（上の経緯を参照）。
    //   位置と大きさを持つこの入れ物が、そのまま植物の親にもなる
    //   （入れ物ごと動くので、植物が稜線からずれることが原理的に起きない）。
    // ★絵は「見えるぶんだけ」敷く（上の LF_EAGER のコメントを参照）。
    //   下（手前）から LF_EAGER 枚は描画時から入れておく＝保険(a)。
    //   残りは data-lf-img に URL だけ持たせ、paint() / syncMountainBackdrop が敷く。
    // ★data-lf-y / data-lf-h は paint() が読む（毎フレーム DOM を読まずに済ませるため、
    //   マスの data-node-y と同じ考え方）。
    const url   = bgUrl(pt.theme, 'landform', pt.file, pt.v);
    const eager = k < LF_EAGER;
    return `
      <div class="p-mountain__lf" data-lf-y="${pt.y}" data-lf-h="${pt.h}"
        data-lf-img="${url}"${eager ? ' data-lf-loaded="1"' : ''}
        style="--lf-y:${pt.y};--lf-h:${pt.h};${eager ? `--lf-img:url('${url}');` : ''}z-index:${2 * (n - k)}">
        ${plantHtml}
      </div>`;
  }).join('');

  // ★山頂。開催の最終日以降だけ**看板**を立てる。
  //   ★地形はそのまま（専用の1枚絵は使わない）。
  //   ★立てるのは**いちばん上の地形の底面**。看板の上に残るのはその1枚だけで、
  //     そこから上は空になる。「いちばん上の地形の上端」には戻さないこと
  //     （背後に何も無くなり、宙に浮いて見える）。
  //   ★横位置は中央固定。ここだけは抽選しない（山頂は1つしかない目印なので、
  //     イベントごとに左右へ動くと「頂上に着いた」感じが薄れる）。
  //   ★どちらの看板が出るかはイベントIDから決定的に決める。全メンバーが同じ絵を見る。
  //   ★ここまでスクロールで登れるよう、initMountainPathSync が上端の余白（headroom）
  //     を広げている。片方だけ直すと看板が永久に画面へ入らない。
  // ★位置（summitY）と矩形（board）は**この関数の先頭で先に決めてある**。
  //   草木を植える前に知っている必要があるため（看板と重なる場所には生やさない）。
  // ★「山頂が遠い」を防ぐのは上限（旧 SUMMIT_REACH）ではなく、終わったイベントで
  //   逃げの地形を積まないこと（SUMMIT_TOP_ALLOWANCE）。余分に積まなければ、
  //   いちばん上の地形の底面はもともと道の天井の近くにある。
  //   measure() は (看板の上端 − canvasH) ぶん headroom を足してスクロールを伸ばす。
  let summitHtml = '';
  if (isSummit) {
    _loadSummitFonts();   // ★看板を描くときだけ Web フォントを取りに行く
    const boardImg = _pickSummitBoard(eventId);
    // 標高＝完了タスク数 × 100m。マスの数と一致するので「ここまで登ってきた」が伝わる
    const meters = clearedCount * METERS_PER_CLEAR;
    summitHtml = `
      <div class="p-mountain__summit" style="--lf-y:${summitY};--summit-img:${boardImg};z-index:${2 * n + 1}">
        <p class="p-mountain__summit-title">${_esc(p?.name || 'イベント')}山頂</p>
        <p class="p-mountain__summit-alt">${meters}m</p>
      </div>`;
  }
  const summit = summitHtml;

  // ★雲はマス（道）より**手前**の別の層（cloud-layer）に置く（2026-09-28）。常に少し透かす
  //   （_mountain.css の --cloud-opacity）。地形の子にすると、親の高さで切られたり親ごと
  //   transform されたりして「山と一緒にスクロールしつつ、横に流れる」が両立しない。
  const clouds = _driftPlan(eventId, parts).map(c => `
      <img class="p-mountain__cloud" src="${bgUrl(null, BG_SHARED_DIR.cloud, c.file, c.v)}" alt=""
        decoding="async" fetchpriority="low"
        style="--cl-y:${c.y};--cl-w:${c.w};--cl-h:${c.h};--cl-x0:${c.x0};--cl-x1:${c.x1};--cl-dur:${c.dur}s;--cl-delay:${c.delay}s">`).join('');

  // ★地形と草木の入れ物（terrain）。開催後はここを山頂のシルエットで切り抜く（CSS の mask）。
  //   看板は外に置く（切り抜かれないように）。
  const maskStyle = mask
    ? `--ground-top:${ceiling};--summit-mask:url('${bgUrl(null, BG_SHARED_DIR.summitMask, mask.f, mask.v)}');--summit-mask-ratio:${maskRatio.toFixed(4)}`
    : '';
  // ★山頂より上の「頂上から見た風景」の入れ物。★素材はまだ無い（CSS の --mtn-summit-view）
  const summitView = mask ? `<div class="p-mountain__summit-view" aria-hidden="true" style="${maskStyle}"></div>` : '';
  const terrain = `<div class="p-mountain__terrain${mask ? ' p-mountain__terrain--summit' : ''}" style="${maskStyle}">${lf}</div>`;

  // ★土台（2026-09-28）。いちばん下の地形のさらに下に1枚、キャンバスの下端から下へ置く（上端＝キャンバスの下端）。
  //   スクロールを下まで送ると、キャンバスの下端がスクロール窓の下端に来て、その下（PC の提案キャラの台の手前・
  //   スマホの下部パネルの裏）に空が見えていた。どの地形も下 LF_OVERLAP は塗り潰しなので、その部分で埋める。
  //   ★z-index はいちばん奥（0）。キャンバスの中では手前の地形に隠れ、はみ出した部分だけが見える。
  //   ★既存の地形の並び（k 番目の中身）は変えない。★絵は1枚目と同じものを**上下反転**して、上端をキャンバスの
  //     下端に合わせる（1枚目の下端の行と鏡合わせでつながる）。違う絵・反転なしでは、キャンバスの下端に
  //     横一直線の色・明るさの段差が見えた。反転しても下の LF_OVERLAP 以上は塗り潰しなので、はみ出しは埋まる。
  //   ★地形の入れ物（terrain）の外に置く。山頂の切り抜き（mask）はキャンバスの下端までしか無いので、中に入れると消える。
  //   ★絵は描画時から敷く（見えるぶんだけ敷く対象にしない。いちばん下なので必ず最初に見える）。
  let foot = '';
  if (parts.length) {
    const a = (BG_ASSETS[parts[0].theme]?.landform || []).find(x => x.f === parts[0].file);
    if (a) {
      const url = bgUrl(parts[0].theme, 'landform', a.f, a.v);
      const h = _artHeight(a);
      foot = `<div class="p-mountain__lf p-mountain__lf--foot" data-lf-loaded="1"
        style="--lf-y:${-h + FOOT_TUCK};--lf-h:${h};--lf-img:url('${url}');z-index:0"></div>`;
    }
  }

  // ★署名。SSE の再描画で「中身が同じなら DOM ごと使い回す」判定に使う
  //   （captureBgLayer / restoreBgLayer）。背景の中身を決める入力を全部含めること。
  const sig = `${eventId}:${n}:${isSummit ? 1 : 0}`;

  return {
    html: `<div class="p-mountain__bg-layer" data-bg-sig="${sig}">${summitView}${foot}${terrain}${summit}</div>`,
    cloudHtml: `<div class="p-mountain__cloud-layer" data-bg-sig="${sig}">${clouds}</div>`,
    // 開催後、切り抜いた先に見える空の色（いちばん上の地形のテーマ）
    sky: mask ? (BG_THEMES.find(t => t.id === parts.at(-1).theme)?.sky || null) : null,
    summitY,
    // 山のシルエットの最高点（素材px）。measure() が「その上に空を見せる」ために読む
    peakY: parts.length ? Math.max(...parts.map(q => q.y + q.h)) : 0,
  };
}

/**
 * そのタスクで出たオブジェクトを引く。
 * ★保存先は submissions（clearedData）。タスク本体（CRDT）には持たせていない。
 *   個別完了は `<missionId>_u_<userId>` の複合キーで人数分あるので、
 *   代表として自分のぶん → 無ければ最初に見つかったものを使う。
 */
function _objectFor(p, mission) {
  if (!mission) return null;
  const cd = p.clearedData || {};
  let rec = cd[mission.id];
  if (!rec?.objectId && mission.individualClear) {
    const prefix = `${mission.id}_u_`;
    const mine = cd[`${prefix}${(typeof window !== 'undefined' && window.state?.currentUser?.id) || ''}`];
    rec = mine?.objectId ? mine
        : Object.entries(cd).find(([k, v]) => k.startsWith(prefix) && v?.objectId)?.[1];
  }
  return rec?.objectId ? findObject(rec.objectId) : null;
}

/**
 * 山頂の看板を、空と地面ごと丸く切り抜いた絵（2026-11-14。開催初日の「ついに今日から！」モーダルで使う）。
 * ★山頂の看板（renderMountainBg の summitHtml）と同じもの：看板の絵（_pickSummitBoard）・「〇〇山頂」・標高。
 * ★空と地面は、このイベントの山の**山頂に積まれる地形**（開催後と同じ積み方の、いちばん上の1枚）とそのテーマの空の色。
 *   メインボードの山と景色がそろう。イベントIDから決まる（端末の高さで、いちばん上の1枚が変わることはある。山と同じ）
 * ★CSS は object/project/_summit-badge.css
 * @param {object} p イベント（flat 形式）
 */
export function summitBadgeHtml(p) {
  const eventId = String(p?.id || '');
  const { clearedCount, canvasH } = _layout(p || {});
  const top = _landformPlan(eventId, _needTopArt(canvasH, undefined, undefined, true)).at(-1);
  const sky = (top && BG_THEMES.find(t => t.id === top.theme)?.sky) || BG_THEMES[0]?.sky || '';
  const ground = top ? bgUrl(top.theme, 'landform', top.file, top.v) : '';
  const clouds = (BG_SHARED.cloud || []).slice(0, 2).map(c => bgUrl(null, BG_SHARED_DIR.cloud, c.f, c.v));
  _loadSummitFonts();   // ★看板を描くときだけ Web フォントを取りに行く（山頂と同じ）
  return `
    <div class="p-summit-badge" style="--badge-sky:${_esc(sky)}" aria-hidden="true">
      ${clouds.map((u, i) => `<img class="p-summit-badge__cloud p-summit-badge__cloud--${i + 1}" src="${_esc(u)}" alt="">`).join('')}
      ${ground ? `<div class="p-summit-badge__ground" style="--badge-ground:url('${_esc(ground)}')"></div>` : ''}
      <div class="p-summit-badge__board" style="--summit-img:${_pickSummitBoard(eventId)}">
        <p class="p-summit-badge__title">${_esc(p?.name || 'イベント')}<span class="p-summit-badge__suffix">山頂</span></p>
        <p class="p-summit-badge__alt">${clearedCount * METERS_PER_CLEAR}m</p>
      </div>
    </div>`;
}

// 看板の脚が立つあたり（画像の幅に対する割合）。円は地面の素材の中央 62% を映し、看板はそのまた中央にある
const BADGE_RIDGE_XS = [0.42, 0.5, 0.58];

/**
 * summitBadgeHtml の地面を、看板の足元に稜線が来る高さへ合わせる（DOM に入れたあとに1回だけ呼ぶ）。
 * ★素材ごとに稜線の高さが違う（中央で画像の高さの 0〜44%）ので、決め打ちの位置だと看板が宙に浮く。
 *   画像の縦1列ずつ（3本）の不透明な最初の行を読み、いちばん低いもの（脚が両方地面に届く）を使う。
 * ★失敗しても地面は出す（is-ready。上端合わせのまま）
 * @param {Element} root summitBadgeHtml を入れた要素（またはその親）
 */
export function fitSummitBadge(root) {
  const el = root?.querySelector?.('.p-summit-badge__ground');
  if (!el) return;
  const done = () => el.classList.add('is-ready');
  const m = /url\(['"]?([^'")]+)['"]?\)/.exec(el.style.getPropertyValue('--badge-ground') || '');
  if (!m) { done(); return; }
  const img = new Image();
  img.onload = () => {
    try {
      const w = img.naturalWidth, h = img.naturalHeight;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      let ridge = 0;
      for (const rx of BADGE_RIDGE_XS) {
        const d = g.getImageData(Math.round(w * rx), 0, 1, h).data;
        let y = 0;
        while (y < h && d[y * 4 + 3] < 200) y++;
        ridge = Math.max(ridge, y);
      }
      el.style.setProperty('--badge-img-ratio', String(h / w));
      el.style.setProperty('--badge-ridge', String(ridge / h));
    } catch (_) { /* 読めなければ上端合わせのまま */ }
    done();
  };
  img.onerror = done;
  img.src = m[1];
}

/**
 * 背景レイヤー（画面全体のビジュアル本体）。メインタブのときだけ描画する。
 * top はヘッダー高に依存するため initMountainPathSync が実測でセットする。
 * @param {object} p イベント（flat 形式）
 */
export function renderMountainBg(p, opts = {}) {
  const { missionCount, cleared, clearedCount, n, canvasH, xFor, yFor, tileScale } = _layout(p);
  const isSummit = _isSummit(p);
  const bg = _renderBgLayer(p, canvasH, isSummit, clearedCount);

  // ★保険(c)：描画から LF_FALLBACK_MS たっても一度も絵が敷かれていなければ、残り全部を敷く。
  //   配線（initMountainPathSync / syncMountainBackdrop）が呼ばれない画面や、
  //   例外で途中まで進んだ場合に、背景が丸ごと出ないのを防ぐ。
  //   ★ここを消さないこと。消すと「絵が1枚も出ない」という過去の失敗1と同じ見え方に戻りうる。
  _lfRevealed = false;
  if (typeof window !== 'undefined') {
    clearTimeout(_lfFallbackTimer);
    _lfFallbackTimer = setTimeout(() => { if (!_lfRevealed) _revealAllLandforms(); }, LF_FALLBACK_MS);
  }

  // ★タスク完了の演出。完了すると clearedCount が 1 増えるので、
  //   「今しがた色がついたマス」＝ clearedCount - 1、「新しく現れた灰色のマス」＝ n - 1。
  //   データ側は既にこの形になっているので、ここは印を付けるだけでよい。
  //   演出を出さないときは -1（どのマスにも一致しない）。
  const popIdx    = opts.celebrate && clearedCount > 0 ? clearedCount - 1 : -1;
  const appearIdx = opts.celebrate ? n - 1 : -1;

  // マス（★装飾のみ。タップ不可・タイトル無し）
  // 下から順に「完了したぶん」を塗り、いちばん上の1つだけ灰色（＝次の1マス）にする。
  // ★背景としてだけ見せるモード（アーカイブ・通知タブ）。景色だけを出し、
  //   マス（道）は出さない。マスの遠近は paint() が毎フレーム書くもので、
  //   スクロール窓の無いタブでは配線されず、等倍・不透明のまま並んでしまう。
  const backdrop = !!opts.backdrop;

  const nodes = backdrop ? '' : Array.from({ length: n }, (_, i) => {
    const x = xFor(i);
    const y = yFor(i);
    const isDone = i < clearedCount;
    // ★完了したマスの横に、そのタスクで出たオブジェクトを置く。
    //   何を完了したかが景色として残る。抽選はサーバーが完了時に1回だけ行い、
    //   結果は clearedData（submissions）に入っている。ここは読むだけ。
    const obj = SHOW_OBJECTS && isDone ? _objectFor(p, cleared[i]) : null;
    // 道の外側（中央から遠い側）へ置く。道やマスと重ならないようにするため
    const objHtml = obj
      ? `<span class="p-mountain__object${x < X_CENTER ? ' p-mountain__object--left' : ''}${i === popIdx ? ' p-mountain__object--pop' : ''}"
             role="img" aria-label="${_esc(obj.name)}" title="${_esc(obj.name)}">${obj.icon}</span>`
      : '';
    // ★円盤（傾ける）とチェック（傾けない）を分けている。1つにまとめると
    //   チェックまで潰れて斜めになり、読めなくなる。
    // 完了の演出。★アニメーションを載せるのは円盤（子）であって .p-mountain__pin ではない。
    //   pin の transform は paint() が毎フレーム --node-scale / --node-dx で書き換えるので、
    //   ここで transform を持つアニメーションを付けると遠近と喧嘩して跳ねる。
    const pop    = i === popIdx    ? ' p-mountain__node--pop'    : '';
    const appear = i === appearIdx ? ' p-mountain__node--appear' : '';
    // ★チェックはマスの**子**にする。マスは足場のイラストで、黄色い天板は
    //   上半分にしかない。兄弟にしてピンの中央へ置くと、天板ではなく側面の
    //   あたりに乗ってしまう。位置は CSS の --tile-top-cy（素材の cy）が持つ。
    const check = isDone
      ? `<svg class="p-mountain__check${i === popIdx ? ' p-mountain__check--pop' : ''}" width="32" height="32" viewBox="0 0 24 24" fill="none"
           stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
      : '';
    const disc = `<div class="p-mountain__node${isDone ? ' p-mountain__node--cleared' : ''}${pop}${appear}">${check}</div>`;

    // ★data-node-y はスクロール時の遠近計算が読む。毎フレーム DOM から
    //   位置を読み直さずに済むよう、描画時に確定した値を持たせておく
    //   （読み取りと書き込みを混ぜるとレイアウトスラッシングが起きる）。
    // ★data-node-dx は「中央からのずれ幅（%）」。paint() が画面位置に応じて
    //   これを縮め、奥ほど中央へ寄せる。毎フレーム DOM を読まずに済ませるため
    //   描画時に持たせておく。
    return `
      <div class="p-mountain__pin" data-node-y="${y}" data-node-dx="${(x - X_CENTER).toFixed(2)}"
        style="left:${x}%;top:${y}px">
        ${disc}${objHtml}
      </div>`;
  }).join('');

  // ★プログレスマップの上には文字もイラストも置かない。
  //   山頂のイラストとイベント名、下端の「スタート」はいずれも撤去した。
  //   背景イラストの上に載ると読みづらく、地図としても情報が増えすぎるため。

  const emptyHint = (!backdrop && missionCount === 0)
    ? `<p class="p-mountain__pin p-mountain__pin--center p-mountain__empty" style="top:220px">タスクを作ると<br>山頂への道が伸びていきます</p>`
    : '';

  return `
    <!-- ★top はヘッダー＋タブの実測高に合わせて initMountainPathSync が設定する -->
    <!-- ★data-summit は initMountainPathSync が読む（山頂までスクロールできるよう
         上端の余白を広げるため）。JS から再判定せず、描画時の結果を渡す。 -->
    <!-- ★--mtn-sky は開催後だけ（山頂より上の空の色。mountainThemes.js の sky） -->
    <div id="mountain-bg" class="p-mountain${backdrop ? ' p-mountain--backdrop' : ''}" style="top:110px;--tile-scale:${tileScale.toFixed(3)};${bg.sky ? `--mtn-sky:${bg.sky}` : ''}"
      data-summit="${isSummit ? '1' : '0'}" data-summit-y="${bg.summitY}" data-peak-y="${bg.peakY}">
      <div id="mountain-canvas" class="p-mountain__canvas" style="height:${canvasH}px">
        ${bg.html}
        ${nodes}
        ${emptyHint}
        ${bg.cloudHtml}
      </div>
      <!-- ★お試し：画面上ほど白くかすませて奥行きを出すレイヤー。
           キャンバスの**外**に置くこと。中に入れるとスクロールで一緒に動いてしまい、
           「画面の上ほど」ではなく「道の上ほど」になる（＝スクロールすると霞が流れる）。
           キャンバスより後に置いてあるので、背景もマスもまとめて霞ませる。
           不要になったらこの1行と _mountain.css の .p-mountain__haze を消すだけ。 -->
      <div class="p-mountain__haze" aria-hidden="true"></div>
    </div>`;
}

/**
 * スクロール窓（透明・上部領域を埋める flex-1）。中身はキャンバスと同じ高さのスペーサーのみ。
 * このウィンドウ内のスクロールで山を遡れる（下部パネルが被さった領域はパネル側のスクロール）。
 */
export function renderMountainScrollWindow(p) {
  const { canvasH } = _layout(p);
  return `
    <div id="mountain-path-scroll" class="p-mountain__scroll u-no-scrollbar">
      <!-- ★スクロール量を決めるスペーサー。initMountainPathSync が上端の余白
           （headroom）ぶんを足して高さを書き換えるので、目印を消さないこと。 -->
      <div data-mtn-spacer style="height:${canvasH}px"></div>
    </div>`;
}

/**
 * レンダリング後の配線（mainBoard.js から呼ぶ）：
 * - 背景レイヤーの top をヘッダー/タブの実測高に合わせる
 * - スクロール窓の scroll → 背景キャンバスの translateY 同期
 * @param {number|null} restoreTop 再レンダリング前のスクロール位置（null なら最上部＝道の先端）
 */
/**
 * 背景としてだけ見せるときの配線（アーカイブ・通知タブ）。
 *
 * スクロール窓が無いので initMountainPathSync は使えない（先頭で return する）。
 * ここでやるのは2つだけ：
 *   - ヘッダー＋タブの実測下端に合わせて top を置く
 *   - 素材px → 画面px の換算（--art-unit）を実測で書く
 * ★スクロールもマスも無いので、paint() もリスナーも要らない。
 *   ここに毎フレームの処理を足さないこと（背景は動かない）。
 */
export function syncMountainBackdrop({ scroll = false } = {}) {
  const bg = document.getElementById('mountain-bg');
  const canvas = document.getElementById('mountain-canvas');
  _backdrop = null;
  if (!bg || !canvas) return;

  const sticky = document.querySelector('#app .js-mountain-sticky')
              || document.querySelector('.js-mountain-sticky');
  if (sticky) bg.style.top = `${Math.round(sticky.getBoundingClientRect().bottom)}px`;

  // ★CSS にも初期値はあるが、448〜640px の幅では実際の幅と食い違う
  //   （--layout-max-width が 100% から 448px に切り替わる境目）。実測で上書きする。
  const w = bg.getBoundingClientRect().width || canvas.clientWidth || 0;
  if (w > 0) canvas.style.setProperty('--art-unit', `${w / ART_W}px`);

  // ★アーカイブだけ：読み進めるのに合わせて山頂から麓へ下りる（_initBackdropScroll）
  if (scroll && w > 0) _initBackdropScroll(bg, canvas, w);

  // ★背景だけのタブでも絵を敷く＝保険(b)。ここを外すと、アーカイブ・通知タブで
  //   下の LF_EAGER 枚しか出ない（＝背景がほとんど無い画面になる）。
  _revealLandformsByRect(bg);
}

// ===== アーカイブ：読み進めると山頂から麓へ下りる（2026-11-09）=====
// ★開いたときは山の上（開催後なら山頂の看板と空）が見え、下へ読むほど麓へ下りる。
//   背景は**文字と同じ向き**に、文字より**ゆっくり**動く（BACKDROP_SPEED_MAX）。逆向き（登る）にしないこと（目が疲れる）。
// ★どの記録がどの高さ、という対応は持たない（並びはラベル別・完了日順・優先度順と変わるため）。
// ★動かすのは transform だけ。scroll では DOM を読まない（寸法は初回・resize・中身の高さが変わったときだけ測る）。
// ★prefers-reduced-motion では動かさない（従来どおり山の上を静止で見せる）。
// ★リスナーは window に1組だけ（描き直しのたびに足さない）。_backdrop が null なら何もしない。
let _backdrop = null;
let _backdropBound = false;
let _backdropScheduled = false;
let _backdropRO = null;

function _initBackdropScroll(bg, canvas, canvasW) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const canvasH = parseFloat(canvas.style.height) || canvas.offsetHeight || 0;
  if (!canvasH) return;
  const unit = canvasW / ART_W;
  const bgTop = bg.getBoundingClientRect().top;
  const viewH = Math.max(1, window.innerHeight || 640);
  const bgH = Math.max(1, viewH - bgTop);
  // 開催後：はじめに山頂の看板と最高点の上の空が見えるよう、キャンバスを下げる（メインタブの measure() と同じ式）
  let headroom = 0;
  const summitEl = bg.querySelector('.p-mountain__summit');
  if (summitEl) {
    const summitTop = (+bg.dataset.summitY || 0) * unit + summitEl.getBoundingClientRect().height;
    const peakTop   = (+bg.dataset.peakY || 0) * unit;
    headroom = Math.max(0, Math.round(Math.max(summitTop, peakTop + Math.round(bgH * SUMMIT_SKY)) - canvasH));
  }
  canvas.style.marginTop = `${headroom}px`;
  const lf = [...bg.querySelectorAll('.p-mountain__lf[data-lf-img]:not([data-lf-loaded])')]
    .map(el => ({ el, y: +el.dataset.lfY || 0, h: +el.dataset.lfH || 0 }));
  _backdrop = { bg, canvas, canvasH, headroom, unit, bgTop, viewH, range: Math.max(0, canvasH + headroom - bgH), docMax: 1, lf };
  _measureBackdropDoc();

  if (!_backdropBound) {
    _backdropBound = true;
    window.addEventListener('scroll', _requestBackdropPaint, { passive: true });
    window.addEventListener('resize', () => {
      // 寸法が変わったら測り直す（描き直しはしない）
      if (_backdrop && _backdrop.bg.isConnected) syncMountainBackdrop({ scroll: true });
    });
  }
  // 中身の高さ（記録を開く・画像が読み込まれる）が変わったら、スクロールできる量だけ測り直す
  if (typeof ResizeObserver === 'function') {
    _backdropRO?.disconnect();
    _backdropRO = new ResizeObserver(() => { _measureBackdropDoc(); _requestBackdropPaint(); });
    _backdropRO.observe(document.body);
  }
  _paintBackdrop();
}

function _measureBackdropDoc() {
  if (!_backdrop) return;
  const el = document.scrollingElement || document.documentElement;
  _backdrop.docMax = Math.max(1, el.scrollHeight - window.innerHeight);
}

function _requestBackdropPaint() {
  if (!_backdrop || _backdropScheduled) return;
  _backdropScheduled = true;
  requestAnimationFrame(_paintBackdrop);
}

function _paintBackdrop() {
  _backdropScheduled = false;
  const b = _backdrop;
  if (!b) return;
  if (!b.canvas.isConnected) { _backdrop = null; _backdropRO?.disconnect(); return; }
  const k = Math.min(BACKDROP_SPEED_MAX, b.range / b.docMax);
  const shift = Math.min(b.range, Math.max(0, window.scrollY * k));
  b.canvas.style.transform = `translateY(${-shift}px)`;
  // 見えるぶん（±LF_LOAD_MARGIN 画面）の地形に絵を敷く。算術だけ（paint() と同じ式）。追加のみ
  if (b.lf.length > 0) {
    const margin = b.viewH * LF_LOAD_MARGIN;
    const base = b.bgTop + b.headroom + b.canvasH - shift;   // キャンバス下端の画面Y
    b.lf = b.lf.filter(o => {
      const bottom = base - o.y * b.unit;
      const top = bottom - o.h * b.unit;
      if (top < b.viewH + margin && bottom > -margin) { _revealLandform(o.el); return false; }
      return true;
    });
  }
}

/**
 * 手前の端からの距離 u（画面px）を、間隔の遠近を掛けた距離に写す。
 * 間隔の倍率 k(t) = 1 + (倍率(t) − 1) × GAP_PERSPECTIVE を 0〜u で積分したもの（閉じた式）。
 * ★手前の端（u=0）は動かない。単調増加なので並び順は変わらない。
 */
function _gapMap(u, span) {
  const G = GAP_PERSPECTIVE, C = DEPTH_CURVE;
  const kAt = (sc) => 1 + (sc - 1) * G;
  if (u <= 0) return u * kAt(SCALE_MAX);
  const T = u / span;
  const integ = (x) => (1 - G) * x + G * (SCALE_MAX * x - (SCALE_MAX - SCALE_MIN) * Math.pow(x, C + 1) / (C + 1));
  if (T <= 1) return span * integ(T);
  return span * integ(1) + (u - span) * kAt(SCALE_MIN);
}

/**
 * _gapMap の逆（画面での距離 → 線形の距離）。_gapMap は単調増加なので二分法で解く。
 * ★measure()（初回と resize）でだけ呼ぶ。paint() で呼ばないこと（毎フレーム 40 回まわる）。
 */
function _gapMapInv(s, span) {
  if (s <= 0) return s / (1 + (SCALE_MAX - 1) * GAP_PERSPECTIVE);
  let lo = 0, hi = Math.max(1, s);
  while (_gapMap(hi, span) < s) hi *= 2;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (_gapMap(mid, span) < s) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * 広い画面で「マスのある範囲だけ」スクロールさせるための、上端の余白とスクロールの上限（2026-11-05）。
 * - 上まで戻したとき：一番上のマスの中心が「山の窓の上端 ＋ WIDE_TOP_MARGIN」に来る
 * - 下まで送ったとき：一番下のマスの中心が「手前の端（台の波）− NEAR_MARGIN」に来る
 *   （提案キャラが出ているときは、キャラの上端 − WIDE_BOTTOM_CLEAR より下にしない＝キャラに隠れない）
 * - マスが窓に収まるときはスクロールさせず、一番下のマスを下端の位置に置く
 * ★画面上の位置は paint() と同じ式（depthBottom − _gapMap(depthBottom − 線形の位置)）を逆にして出す。
 * ★スマホでは使わない（下部パネルの開閉でマスの見え方が変わるため、従来の headroom のまま）。
 * @returns {{headroom:number, maxTop:number}}
 */
function _wideScrollRange(pins, { bgTop, winTop, depthBottom, depthSpan, charsTop }) {
  const ys = pins.map(p => p.y);
  const yTop = Math.min(...ys), yBot = Math.max(...ys);
  const linTop = depthBottom - _gapMapInv(depthBottom - (winTop + WIDE_TOP_MARGIN), depthSpan);
  // 下端：台の波の手前 NEAR_MARGIN。提案キャラが出ているときは、キャラに隠れない高さまで上げる
  let nearY = depthBottom - NEAR_MARGIN;
  if (Number.isFinite(charsTop)) nearY = Math.min(nearY, charsTop - WIDE_BOTTOM_CLEAR);
  const linBot = depthBottom - _gapMapInv(depthBottom - nearY, depthSpan);
  // 線形の画面位置 ＝ bgTop + headroom + y − scrollTop（paint() と同じ）
  let headroom = linTop - bgTop - yTop;          // 上まで戻したとき一番上のマスが linTop
  let maxTop   = bgTop + headroom + yBot - linBot; // 下まで送ったとき一番下のマスが linBot
  if (maxTop <= 0) {                               // 窓に収まる：スクロールさせず下に寄せる
    headroom = linBot - bgTop - yBot;
    maxTop = 0;
  }
  return { headroom: Math.round(headroom), maxTop: Math.max(0, Math.round(maxTop)) };
}

export function initMountainPathSync(restoreTop = null) {
  // ★前回の配線を必ず外す。この関数は再描画のたびに呼ばれるので、
  //   window に張ったリスナーが積み上がる（scroll は要素と一緒に消えるが
  //   resize / orientationchange は残る）。
  _teardown();

  const bg     = document.getElementById('mountain-bg');
  const canvas = document.getElementById('mountain-canvas');
  const win    = document.getElementById('mountain-path-scroll');
  if (!bg || !canvas || !win) return;

  // ヘッダー＋タブ（sticky ラッパー）の直下から画面全体に敷く。
  // ★offsetHeight（要素の高さ）ではなく getBoundingClientRect().bottom（画面上の実位置）を使う。
  //   standalone では viewport-fit=cover によりステータスバー領域が加わるため、
  //   「高さ」と「下端の位置」が一致しない場合がある。
  // ★目印は js-mountain-sticky（views/mainBoard.js のヘッダー＋タブのラッパー）。
  //   以前は Tailwind の .sticky を掴んでいたため、ユーティリティを外した瞬間に
  //   山の上端がずれる状態だった。スタイルではなく JS フック用のクラスを見ること。
  const sticky = document.querySelector('#app .js-mountain-sticky')
              || document.querySelector('.js-mountain-sticky');
  if (sticky) bg.style.top = `${Math.round(sticky.getBoundingClientRect().bottom)}px`;

  // ── 毎フレームの書き込み対象を先に集める ──────────────────
  // ★ここでまとめて読み、以後スクロール中は一切読まない。
  const pins = Array.from(canvas.querySelectorAll('[data-node-y]')).map(el => ({
    el,
    y: parseFloat(el.dataset.nodeY) || 0,
    // 中央からのずれ幅（%）。奥へ行くほどこれを縮めて中央に寄せる
    dx: parseFloat(el.dataset.nodeDx) || 0,
  }));

  // 画面の寸法はスクロール中に変わらない。ここで測って使い回す
  // （毎フレーム getBoundingClientRect を呼ぶと読み書きが交互になる）。
  // ★キャンバス上端に足す余白。スクロールを最後まで送ったときに、いちばん新しい
  //   マスが下部パネルのすぐ上（＝いちばん手前・いちばん大きい位置）まで下りてくる量。
  //   canvas ごと下へずらすので、背景もマスも一緒に動く＝ずれない。
  // ★遠近を掛ける絵（草木）。高さは描画時の data-oy（素材px・下端から）から読む。
  //   画面上の位置は measure() が px に直して yPx に入れる（paint の中で DOM を読まない）。
  const objs = Array.from(canvas.querySelectorAll('[data-oy]')).map(el => ({
    el, oy: parseFloat(el.dataset.oy) || 0, yPx: 0,
  }));

  const spacer  = win.querySelector('[data-mtn-spacer]');
  const canvasH = parseFloat(canvas.style.height) || canvas.offsetHeight || 0;

  let bgTop = 0, viewH = 1, canvasW = 0, depthBottom = 1, depthSpan = 1, headroom = 0;
  // ★広い画面の判定は layoutMode.js が付ける is-wide を読むだけ（ここで matchMedia を書かない）。
  //   下部パネルがある（＝スマホの形）ときは従来どおり
  const isWide = !!document.documentElement?.classList?.contains('is-wide') && !document.getElementById('mainboard-bottom-panel');
  const measure = () => {
    const r = bg.getBoundingClientRect();
    bgTop = r.top;
    // 振れ幅を px で出すのに要る（data-node-dx は % のため）
    canvasW = r.width || canvas.clientWidth || 0;
    viewH = Math.max(1, window.innerHeight || 640);
    // ★遠近の基準は「実際に見えている帯」＝ヘッダー下端 〜 下部パネル上端。
    //   画面全体を基準にすると、いちばん手前の倍率はパネルの裏でしか出ず、
    //   見えている範囲は中途半端な大きさばかりになる。
    const pTop = _panelVeilTop(viewH);
    depthBottom = (pTop > bgTop + 40) ? pTop : viewH;
    depthSpan = Math.max(1, depthBottom - bgTop);

    // ★上端の余白は実測から決める。「スクロールを送りきったとき、いちばん最後の
    //   **完了済み**マスがパネルのすぐ上に来る」ぶんだけキャンバスを下へずらす。
    //   ★先頭（いちばん上）のマスは「次にやる灰色の1マス」で、まだ完了していない。
    //     そこを基準にすると、最後の完了マスがパネルの裏に隠れてしまう。
    //   ここは初回と resize のときだけ書く（スクロール中には書かない）。
    const targetY = _lastClearedY(pins);
    headroom = Math.max(0, Math.round((depthBottom - NEAR_MARGIN) - bgTop - targetY));
    // ★広い画面は「マスのある範囲だけ」スクロールさせる（2026-11-05）。上下の余りを詰める。
    //   wideMaxTop が null のときは従来どおり（スピーサーの高さ＝キャンバス＋headroom）。
    let wideMaxTop = null;
    if (isWide && pins.length > 0) {
      // 提案キャラ（台の上の並び）の上端。キャラが出ないイベントでは並びが空なので測らない
      const chars = document.querySelector('[data-mountain-veil] .p-main-board__proposals');
      const cr = chars && chars.children.length ? chars.getBoundingClientRect() : null;
      const charsTop = cr && cr.height > 0 ? cr.top : NaN;
      const r = _wideScrollRange(pins, { bgTop, winTop: win.getBoundingClientRect().top, depthBottom, depthSpan, charsTop });
      headroom = r.headroom;
      wideMaxTop = r.maxTop;
    }

    // ★山頂が出ているときは、そこまでスクロールで登れるように上端の余白を広げる。
    //   この余白が足りないと、絵は敷かれているのに永久に画面へ入らない。
    //   ★幅は実測（canvasW）を使う。素材は幅いっぱいに伸縮されるので、
    //     端末ごとに必要な余白が変わる。
    // ★送りきったときに「山の最高点＋空の帯」まで見えるところまで広げる（2026-09-23）。
    //   看板の**上端**までしか送れなかったため、地形が画面のてっぺんまで詰まったままで
    //   「ここで終わり」が伝わらなかった（報告を受けて変更）。最高点は看板より上に
    //   あるので、この式は従来より必ず大きい＝看板は必ず画面に入る。
    // ★高さは実測する（素材の縦横比を JS に書かないため）。背景画像＋aspect-ratio
    //   なので、画像の読み込みを待たずにレイアウトは確定している。
    const summitEl = bg.querySelector('.p-mountain__summit');
    if (summitEl && canvasW > 0) {
      const unit = canvasW / ART_W;
      const summitTop = (+bg.dataset.summitY || 0) * unit + summitEl.getBoundingClientRect().height;
      const peakTop   = (+bg.dataset.peakY || 0) * unit;
      // 空の帯は「見えている帯」に対する割合（端末の大きさに合わせる）
      const sky = Math.round((depthBottom - bgTop) * SUMMIT_SKY);
      // ★足さずに**下限として使う**（`+=` にしないこと）。足すと道のぶんの余白と
      //   二重になり、送りきったときの空の帯が端末や完了数でばらつく。
      //   ここで決めたいのは「送りきったとき、最高点が帯の上端から sky 下に来る」だけ。
      const before = headroom;
      headroom = Math.max(headroom, Math.round(Math.max(summitTop, peakTop + sky) - canvasH));
      // ★広い画面：山頂のために上を広げたぶん、下の止まる位置も同じだけずらす（下端はマスのまま）
      if (wideMaxTop !== null) wideMaxTop += headroom - before;
    }

    // ★素材px → 画面px の換算はこの1変数に集約する。**ここ（初回と resize）でだけ書く。**
    //   paint() に足すと毎フレーム全パーツのレイアウトが起きて確実に落ちる。
    // ★幅が測れなかったときは**書かない**。0 を入れると全ての地形が
    //   height:0 / bottom:0 になり、マスだけ残して**背景が丸ごと消える**。
    //   CSS 側に初期値（画面幅から算出）があるので、書かなければそちらが効く。
    //   必ずフェールセーフの向きにすること。
    if (canvasW > 0) canvas.style.setProperty('--art-unit', `${canvasW / ART_W}px`);
    // キャンバス上端からの px（素材px は下端から測っている）
    const unitNow = canvasW > 0 ? canvasW / ART_W : 0;
    for (const o of objs) o.yPx = canvasH - o.oy * unitNow;

    canvas.style.marginTop = `${headroom}px`;
    if (spacer && canvasH) {
      // ★広い画面はスクロールの上限を「一番下のマスが手前の端に来るところ」で止める（＝スペーサー＝窓の高さ＋上限）
      spacer.style.height = wideMaxTop !== null
        ? `${wideMaxTop + win.clientHeight}px`
        : `${canvasH + headroom}px`;
    }
  };
  measure();

  // ── 1フレーム1回だけ書く ─────────────────────────────────
  // ★scroll ハンドラから直接 DOM を触らない。iOS の慣性スクロールは
  //   1フレームに何度も scroll を発火させるため、そのまま書くと確実に落ちる。
  // ★絵をまだ敷いていない地形。位置は描画時に持たせた data-lf-y / data-lf-h から読む
  //   （paint の中で getBoundingClientRect を呼ばないため。マスの data-node-y と同じ考え方）。
  //   敷いたら配列から外すので、ループは進むほど短くなる。
  let lfPending = [...bg.querySelectorAll('.p-mountain__lf[data-lf-img]:not([data-lf-loaded])')]
    .map(el => ({ el, y: +el.dataset.lfY || 0, h: +el.dataset.lfH || 0 }));

  let scheduled = false;
  const paint = () => {
    scheduled = false;
    const top = win.scrollTop;

    // 道全体を動かすのは transform だけ（レイアウトを起こさない）
    canvas.style.transform = `translateY(${-top}px)`;

    // ★見えるぶん（±LF_LOAD_MARGIN 画面）の地形に絵を敷く。**追加のみ・外さない。**
    //   ★幅が測れていないときは判定できないので、残り全部を敷いて逃がす
    //     （背景が出ないより、多めに読むほうが軽傷。フェールセーフの向きを守る）。
    if (lfPending.length > 0) {
      const unit = canvasW > 0 ? canvasW / ART_W : 0;
      if (unit <= 0) {
        lfPending.forEach(o => _revealLandform(o.el));
        lfPending = [];
      } else {
        const lfMargin = viewH * LF_LOAD_MARGIN;
        const base = bgTop + headroom + canvasH - top;   // キャンバス下端の画面Y
        lfPending = lfPending.filter(o => {
          const bottom = base - o.y * unit;
          const elTop  = bottom - o.h * unit;
          if (elTop < viewH + lfMargin && bottom > -lfMargin) { _revealLandform(o.el); return false; }
          return true;
        });
      }
    }

    // マスの遠近。画面下端からの距離で倍率を決める
    const margin = viewH * CULL_MARGIN;
    for (let i = 0; i < pins.length; i++) {
      // ★canvas は headroom ぶん下にずれているので、画面上の位置にも足す
      const linearY = bgTop + headroom + (pins[i].y - top);
      // ★間隔の遠近：手前の端（depthBottom）からの距離を写して、表示する位置を決める
      const screenY = depthBottom - _gapMap(depthBottom - linearY, depthSpan);
      // 可視範囲 ±1画面の外は書かない（見えないものに毎フレーム書かない）
      if (screenY < -margin || screenY > viewH + margin) continue;
      // 0=手前（帯の下端＝パネルの上）〜 1=奥（帯の上端）。
      // ★倍率・透過・振れ幅を同じ t から出す。ループを分けないこと
      //   （マスの数だけ走るので2周させない）。
      const t = Math.min(1, Math.max(0, (depthBottom - screenY) / depthSpan));
      // ★カーブをかける。手前は大きいまま保ち、奥で一気に落とす
      const d = Math.pow(t, DEPTH_CURVE);
      const scale = Math.max(SCALE_MIN, SCALE_MAX - d * (SCALE_MAX - SCALE_MIN));
      // 遠近ぶんの薄さ。★大きさとは別のカーブ（奥をより霞ませる）
      const od = Math.pow(t, OPACITY_CURVE);
      let opacity = Math.max(OPACITY_MIN, 1 - od * OPACITY_RANGE);
      // ★上端の帯でさらに薄くする。★基準は画面の上端ではなく山の上端（bgTop）。
      //   山はヘッダーの下から始まるので、そこから にじみ出るように現れる。
      const fromTop = screenY - bgTop;
      if (fromTop < FADE_IN_BAND) {
        opacity *= Math.min(1, Math.max(0, fromTop / FADE_IN_BAND));
      }
      // ★振れ幅も同じ t から。画面下ほど大きく振れ、上へ行くほど中央に寄る。
      //   横位置は left（レイアウト）ではなく transform で動かす。
      const amp = AMP_MIN + (1 - AMP_MIN) * (1 - d);
      const dx = -(1 - amp) * (pins[i].dx / 100) * canvasW;
      // ★translate(-50%, -50%) は CSS 側が持つ。ここは倍率・ずらし量・透過だけを
      //   渡して合成させる（transform をまるごと書くと中央寄せが消える）。
      //   どれも GPU 合成されるので追加コストは小さい。
      pins[i].el.style.setProperty('--node-scale', scale.toFixed(3));
      pins[i].el.style.setProperty('--node-opacity', opacity.toFixed(3));
      pins[i].el.style.setProperty('--node-dx', `${dx.toFixed(1)}px`);
      pins[i].el.style.setProperty('--node-dy', `${(screenY - linearY).toFixed(1)}px`);
    }

    // 草木の遠近。マスと同じ t から倍率を出し、手前の端では消す
    // （OBJ_FADE_START → OBJ_FADE_END で半透明 → 透明）。★ループは1周。見えないものには書かない
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      const sy = bgTop + headroom + (o.yPx - top);
      if (sy < -margin || sy > viewH + margin) continue;
      const t = Math.min(1, Math.max(0, (depthBottom - sy) / depthSpan));
      const d = Math.pow(t, DEPTH_CURVE);
      const scale = Math.max(SCALE_MIN, SCALE_MAX - d * (SCALE_MAX - SCALE_MIN));
      const opacity = Math.min(1, Math.max(0, (t - OBJ_FADE_END) / (OBJ_FADE_START - OBJ_FADE_END)));
      o.el.style.setProperty('--obj-scale', scale.toFixed(3));
      o.el.style.setProperty('--obj-opacity', opacity.toFixed(3));
    }
  };
  const request = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(paint);
  };

  const onResize = () => { measure(); request(); };
  win.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  _teardownFns = [
    () => win.removeEventListener('scroll', request),
    () => window.removeEventListener('resize', onResize),
    () => window.removeEventListener('orientationchange', onResize),
  ];

  if (restoreTop !== null) win.scrollTop = restoreTop;
  else win.scrollTop = _initialScrollTop(win, pins, bgTop + headroom, viewH);

  // 初回は rAF を待たずに描く（1フレーム分マスが素の大きさで見えるのを防ぐ）
  paint();
}

/**
 * 「見えている帯」の下端＝下部パネルに隠され始める高さ。
 *
 * ★パネルの矩形上端そのものではなく、波の中心線を返す。パネルの背景は
 *   上端に波の装飾が乗っており、矩形上端はいちばん高い所ではないため、
 *   矩形上端をそのまま使うと帯を波1つぶん狭く見積もることになる。
 * @param {number} fallback パネルが無いときの値（＝画面下端）
 */
function _panelVeilTop(fallback) {
  const panel = document.getElementById('mainboard-bottom-panel');
  if (panel) return panel.getBoundingClientRect().top + PANEL_WAVE_H / 2;
  // ★広い画面（ダッシュボード表示）には下部パネルが無い。左列の下の台（提案キャラを載せる）が
  //   同じ役目を持つ（views/mainBoard.js の data-mountain-veil）。台にも同じ波が乗っている
  const veil = document.querySelector('[data-mountain-veil]');
  if (veil) return veil.getBoundingClientRect().top + PANEL_WAVE_H / 2;
  return fallback;
}

/**
 * スクロールで手前まで持ってきたいマスの y。
 *
 * ★いちばん上のマスは「次にやる灰色の1マス」（未完了）。そこを基準にすると
 *   最後の完了マスがパネルの裏に隠れるので、**その1つ下（＝最後の完了マス）**を
 *   基準にする。完了が0件のときは灰色の1マスしかないので、それを使う。
 * @param {Array<{y:number}>} pins DOM 順（i 昇順＝下から上）
 */
function _lastClearedY(pins) {
  if (pins.length === 0) return 0;
  const i = pins.length >= 2 ? pins.length - 2 : pins.length - 1;
  return pins[i].y;
}

/**
 * 初回表示のスクロール位置。
 *
 * ★いちばん新しいマス（＝次にやる灰色の1マス）を、下部パネルより上の
 *   「見えている帯」の中に入れる。これを入れないとマスがキャンバスの
 *   最下部に置かれたままで、下部パネル（#mainboard-bottom-panel）
 *   の裏に完全に隠れてしまう。
 * ★測るのはここ1回だけ。スクロール中には測らない。
 */
function _initialScrollTop(win, pins, bgTop, viewH) {
  if (pins.length === 0) return 0;
  // 見えている帯の下端＝下部パネルの上端（無ければ画面下端）
  const panelTop = _panelVeilTop(viewH);
  const visibleBottom = Math.min(viewH, panelTop > bgTop ? panelTop : viewH);
  // 帯の下寄り（62%）に置く。真ん中だと上に無駄な空きが出て、
  // 下端ちょうどだとパネルの縁に接して窮屈に見える
  const target = bgTop + (visibleBottom - bgTop) * 0.62;
  const max = Math.max(0, (win.scrollHeight || 0) - (win.clientHeight || 0));
  return Math.min(max, Math.max(0, Math.round(bgTop + _lastClearedY(pins) - target)));
}

// 前回の配線を外すための後始末。initMountainPathSync が毎回呼ぶ。
let _teardownFns = [];
function _teardown() {
  for (const fn of _teardownFns) { try { fn(); } catch (_) {} }
  _teardownFns = [];
}
