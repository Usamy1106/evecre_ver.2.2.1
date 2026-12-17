// ===== 山の背景テーマの調整テーブル =====
//
// 背景は完成した1枚絵ではなく、地形（landform）・植物（plant）・気象（phenomenon）・
// 雲（cloud）のパーツからその場で組み立てる。**その組み立て方をテーマごとに決めるのが
// このファイル**。景色の印象を変えたいときは、ここの数字だけを触ればよい。
//
// ★ここは手書き。素材の一覧（枚数・寸法・色）は `mountainAssets.generated.js` が持つ。
//   ファイル名をこのファイルに書かないこと（素材を足すたびに手で直すことになる）。
// ★`lib/pushRules.js` と同じ「宣言的テーブル」の作り。テーマを増やすときは
//   配列に1エントリ足すだけで、`mountainPath.js` は書き換えない。
// ★`id` は `public/images/bg/<id>/` のフォルダ名と一致させること。
//   一致しないテーマは素材が引けないので、生成時に黙って飛ばされる。
//
// ── 単位について ──────────────────────────────────────────
// 距離・大きさはすべて**素材px**（landform の原寸幅 2049 を基準にした座標系）。
// 画面pxではない。実寸への変換は CSS の `--art-scale` が一手に引き受ける。
// ★ここに画面pxやvhを書かないこと。端末幅で景色が変わり、
//   「全メンバーが同じ景色を見る」が壊れる。

export const BG_THEMES = [
  {
    id: 'morning-meadow',
    // 開催後、山頂のシルエットで切り抜いた先に見える空の色（仮。「頂上から見た風景」の素材ができたら差し込む）
    sky: '#DCEEF7',

    // ── 地形 ────────────────────────────────────────────
    // 次の地形を「前の地形の下端から何px上」に置くか。毎回この範囲で抽選する。
    // ★advanceMax は素材の重ねしろ（下の塗り潰し 800px）を超えないこと。
    //   超えると地形の間に隙間が空く。
    // ★小さくするほど地形が密に重なって険しく、大きくするほど間延びして
    //   なだらかに見える。同時に**1画面あたりの枚数＝通信量**も変わる。
    landform: { advanceMin: 420, advanceMax: 720 },

    // ── 植物 ────────────────────────────────────────────
    // every: 「見えている地形」N 枚につき1枚に植える（雲の every と同じ考え方）。
    //        使わないテーマは `WorldSpawnedObjects: null`。
    // count: 選ばれた1枚に植える本数（この範囲で毎回抽選）
    //
    // ★密度の目安：**(countMin + countMax) ÷ 2 ÷ every** 本を植えようとし、置き場所が
    //   見つからない・天井を超える分を諦めるので、実際はその6〜8割になる。
    //   2026-09-19 の調整：morning-meadow 0〜2本 / windy-meadow 0〜3本（大きめの草木）で、
    //   見えている地形1枚あたり 0.6〜0.9 本・1イベント最大 40 本前後。
    //   （一度 5〜7本＝1枚あたり3〜4本にしたが、多すぎたので戻した）
    //   countMin を 0 にすると、1本も生えない地形が混ざって疎密ができる。
    //   総数は mountainPath.js の MAX_PLANTS（200）で頭打ちになる。
    // size : 描画後の幅（素材px）。素材の縦横比は保つので、細長い草と
    //        横広の茂みが同じ幅で並ぶ
    // sink : 根元を置く高さの範囲。**稜線から下へ**何px か（素材px）。
    //        ★根元は「見えている斜面」全体に散らす。sinkMin は稜線のすぐ下の上限
    //          （素材の稜線は枠の上端より下にある）。下は手前の地形の上端までで、
    //          sinkMax はとても高く見えている地形で下へ行きすぎないための上限。
    //        ★sinkMin を 0 に近づけると稜線から浮く。素材ごとに稜線の高さが違うので、
    //          実機を見ながら詰める値
    // ★横位置は幅いっぱいから自由に散らし、重なったときだけ引き直す。重なりは縦横の
    //   2次元で見るので、根元の高さが違えば横に重なってよい（奥行きが出る）。
    //   置き場所が見つからなかった1本は諦めるので、countMax を上げても
    //   際限なく詰まることはない（無理に詰めると結局くっついて見える）。
    WorldSpawnedObjects: { every: 1, countMin: 0, countMax: 2,
             sizeMin: 480, sizeMax: 900, sinkMin: 150, sinkMax: 1400 },

    // ── 気象 ────────────────────────────────────────────
    // 素材が無いテーマは null。★フォルダが空でも null と同じ扱いになる。
    phenomenon: null,

    // ── 雲 ──────────────────────────────────────────────
    // every: 地形 N 枚につき1つ出す（大きいほどまばら）
    // speed: 画面を横切りきるのにかかる秒数の範囲。大きいほどゆっくり
    // dir  : 'rtl'（右→左）/ 'ltr'（左→右）/ 'both'（1つずつ抽選）
    // size : 描画後の幅（素材px）
    // sky  : 地形の上端から**上へ**何px のところに浮かべるか
    //
    // ★このテーマで雲を出したくないときは **`cloud: null`** と書く。
    //   （`dir: null` や `every: 0` でも止まるが、意図が読み取れる null に揃える。
    //     植物を使わないテーマの `phenomenon: null` と同じ書き方）
    //   影の濃さ・ぼかしは CSS 側（_mountain.css の --cloud-shadow-*）。
    //
    // ★雲は地形の**裏**を流れる。手前に出すと道とマスに被って読みにくくなる。
    // ★動く要素は合成レイヤーを増やす。総数の上限は mountainPath.js の MAX_DRIFT。
    cloud: { every: 5, speed: [90, 160], dir: 'rtl',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 900 },
  },

  {
    id: 'windy-meadow',
    sky: '#D6ECF6',
    // ★「風」のテーマなので地形は間隔を広めに取り、雲を多く・速く流す。
    landform: { advanceMin: 460, advanceMax: 760 },
    WorldSpawnedObjects: { every: 1, countMin: 0, countMax: 3,
             sizeMin: 540, sizeMax: 820, sinkMin: 160, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 3, speed: [55, 100], dir: 'both',
             sizeMin: 460, sizeMax: 820, skyMin: 150, skyMax: 1000 },
  },

  {
    id: 'snowy-mountain',
    sky: '#E3EEF6',
    // ★雪山。地形をやや詰めて険しく見せる。草木は生えないので
    //   world-spawned-objects フォルダを空にしてある（設定も null）。
    landform: { advanceMin: 400, advanceMax: 760 },
    WorldSpawnedObjects: null,
    phenomenon: null,
    // 稜線しか無いテーマなので、雲を最大まで出して空の情報量を補う。
    // ★every:1 は「見えている地形すべてが候補」＝ mountainPath.js の
    //   MAX_DRIFT(6) の上限まで出る。2〜3 にしても候補が6を超える限り
    //   見た目はほぼ変わらない（間引かれて結局6つになる）。
    //   速さは他テーマより遅くして、雪山の静けさを出している。
    cloud: { every: 1, speed: [110, 190], dir: 'rtl',
             sizeMin: 500, sizeMax: 880, skyMin: 250, skyMax: 1100 },
  },

  // ── 2026-12-17 に足した9テーマ ─────────────────────────────
  // ★草木の量は「素材の種類の数」で決めた。種類が少ないのにたくさん植えると、
  //   同じ絵が何度も並んで見える（ユーザーの指示：種類が少ないテーマは控えめに）。
  //     6種 … every 1・0〜2本（morning-meadow と同じ）
  //     4〜5種 … every 2・0〜2本（半分）
  //     3種 … every 3・0〜1本（ときどき1本）
  //     0種 … null（雲で空の情報量を補う。snowy-mountain と同じ考え方）
  //   素材を足したら、この段階に合わせて見直すこと。
  // ★雲は全テーマで出す（ユーザーの指示）。

  {
    id: 'snowfield',
    sky: '#E6EEF5',
    // 雪原。草木なし。snowy-mountain より少しなだらかに
    landform: { advanceMin: 420, advanceMax: 760 },
    WorldSpawnedObjects: null,
    phenomenon: null,
    cloud: { every: 2, speed: [110, 190], dir: 'rtl',
             sizeMin: 500, sizeMax: 880, skyMin: 250, skyMax: 1100 },
  },

  {
    id: 'tranquil-forest',
    sky: '#DDEFE6',
    // 静かな森。草木の素材なし。雲はゆっくり
    landform: { advanceMin: 440, advanceMax: 740 },
    WorldSpawnedObjects: null,
    phenomenon: null,
    cloud: { every: 2, speed: [120, 200], dir: 'rtl',
             sizeMin: 500, sizeMax: 880, skyMin: 220, skyMax: 1000 },
  },

  {
    id: 'deep-cold',
    sky: '#E2E6EE',
    // 草木6種
    landform: { advanceMin: 420, advanceMax: 720 },
    WorldSpawnedObjects: { every: 1, countMin: 0, countMax: 2,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 4, speed: [100, 170], dir: 'rtl',
             sizeMin: 500, sizeMax: 880, skyMin: 200, skyMax: 950 },
  },

  {
    id: 'light-mist',
    sky: '#EAF4F2',
    // 草木6種。霧のテーマなので雲は多めでゆっくり
    landform: { advanceMin: 440, advanceMax: 740 },
    WorldSpawnedObjects: { every: 1, countMin: 0, countMax: 2,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 3, speed: [120, 200], dir: 'both',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 1000 },
  },

  {
    id: 'fairy-garden',
    sky: '#EEF3DC',
    // 草木5種
    landform: { advanceMin: 420, advanceMax: 720 },
    WorldSpawnedObjects: { every: 2, countMin: 0, countMax: 2,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 4, speed: [90, 160], dir: 'rtl',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 900 },
  },

  {
    id: 'sun-dappled',
    sky: '#F2EEDB',
    // 草木4種
    landform: { advanceMin: 420, advanceMax: 720 },
    WorldSpawnedObjects: { every: 2, countMin: 0, countMax: 2,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 4, speed: [90, 160], dir: 'ltr',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 900 },
  },

  {
    id: 'danse',
    sky: '#DDEFE3',
    // 草木3種
    landform: { advanceMin: 420, advanceMax: 720 },
    WorldSpawnedObjects: { every: 3, countMin: 0, countMax: 1,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 3, speed: [90, 160], dir: 'rtl',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 950 },
  },

  {
    id: 'lush',
    sky: '#DCEFE8',
    // 草木3種
    landform: { advanceMin: 400, advanceMax: 720 },
    WorldSpawnedObjects: { every: 3, countMin: 0, countMax: 1,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 3, speed: [90, 160], dir: 'both',
             sizeMin: 520, sizeMax: 900, skyMin: 200, skyMax: 950 },
  },

  {
    id: 'rust',
    sky: '#EFE8DC',
    // 草木3種
    landform: { advanceMin: 420, advanceMax: 740 },
    WorldSpawnedObjects: { every: 3, countMin: 0, countMax: 1,
             sizeMin: 480, sizeMax: 860, sinkMin: 150, sinkMax: 1400 },
    phenomenon: null,
    cloud: { every: 3, speed: [80, 150], dir: 'rtl',
             sizeMin: 500, sizeMax: 880, skyMin: 200, skyMax: 950 },
  },
];

/** テーマ設定を id で引く。未知の id は null（呼び出し側で読み飛ばす） */
export function themeConfig(id) {
  return BG_THEMES.find(t => t.id === id) || null;
}
