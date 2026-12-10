// ===== Express サーバー（MongoDB 版）=====
// ストレージ: JSON ファイル → MongoDB Atlas
// セッション: users.sessions[] → sessions コレクション
// 通知: data/notifications/*.json → notifications コレクション
// イベント: data/projects/*.json → events コレクション
// 招待: data/invites/*.json → invites コレクション
// 提出物: project.clearedData → submissions コレクション + R2

try { require('dotenv').config(); } catch (_) {}

const express      = require('express');
const crypto       = require('crypto');
const bcrypt       = require('bcryptjs');
const cookieParser = require('cookie-parser');

const { connectDb, closeDb, getDb, pingDb } = require('./lib/db');
const userStore       = require('./lib/userStore');
const sessionStore    = require('./lib/sessionStore');
const inviteStore     = require('./lib/inviteStore');
const eventStore      = require('./lib/eventStore');
const projectStore    = require('./lib/projectStore');
const notifStore      = require('./lib/notificationStore');
const submissionStore  = require('./lib/submissionStore');
const publicData      = require('./lib/publicData');
const chatStore        = require('./lib/chatStore');
const pushStore        = require('./lib/pushStore');
const pushClient       = require('./lib/pushClient');
const pushScheduler    = require('./lib/pushScheduler');
const pushRules        = require('./lib/pushRules');
const pushDispatchLog  = require('./lib/pushDispatchLog');
const webhookStore     = require('./lib/webhookStore');
const exploreStore     = require('./lib/exploreStore');   // 公開ページ（/explore）のいいね・コメント
const webhookClient    = require('./lib/webhookClient');
const webhookScheduler = require('./lib/webhookScheduler');
const eventLogStore    = require('./lib/eventLogStore');
const surveyStore     = require('./lib/surveyStore');
const r2               = require('./lib/r2');
const proposalEngine   = require('./lib/proposalEngine');
const aiProposalClient = require('./lib/aiProposalClient');
const eventBus        = require('./lib/eventBus');
const crdt            = require('./lib/crdt');
const { sendOtpEmail, sendPasswordResetEmail, generateOtp, IS_DEV, logTransportStatus } = require('./lib/email');

// Google サインイン用（オプショナル）
let googleAuthClient = null;
try {
  const { OAuth2Client } = require('google-auth-library');
  if (process.env.GOOGLE_CLIENT_ID) {
    googleAuthClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  }
} catch (e) {
  console.warn('google-auth-library が見つかりません（Google サインイン機能は無効）');
}

// ===== COOKIE_SECRET は必須（ファイル自動生成は廃止）=====
const COOKIE_SECRET = process.env.COOKIE_SECRET;
if (!COOKIE_SECRET) {
  console.error('[fatal] 環境変数 COOKIE_SECRET が設定されていません。');
  console.error('        openssl rand -hex 32 で生成して .env に追加してください。');
  process.exit(1);
}

const SALT_ROUNDS    = 12;
const SESSION_COOKIE = 'eve_sess';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30日
const OTP_TTL_MS     = 1000 * 60 * 10;             // 10分
const OTP_MAX_TRIES  = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;          // 再送クールダウン（ユーザー単位）
const INVITE_COOKIE  = 'invite_token';
const INVITE_COOKIE_MAX_AGE = 1000 * 60 * 60 * 24 * 7; // 7日
const RESET_TTL_MS   = 30 * 60 * 1000; // 30分

// ── 画像アップロード上限（512MB インスタンスでの OOM 対策）────────────────
// dataURL の文字列長で判定する（base64 は元バイナリの約 4/3 に膨らむ）。
// 上限を超えた dataURL はサーバ内で「生ボディ → JS 文字列 → Buffer デコード」と
// 多重に展開されるため、1 リクエストで上限の数倍のメモリを一時的に消費する。
// クライアント側でも送信前にリサイズしている（modals/helpers.js の handleImageSelect）。
const AVATAR_MAX_BYTES     = 600 * 1024;       // 600KB（従来からの値）
const SUBMISSION_MAX_BYTES = 2 * 1024 * 1024;  // 2MB（ミッション提出物）
// 1つの提出に添えられる画像の枚数。★public/js/constants.js の SUBMISSION_MAX_IMAGES と揃えること
// ★画像は1枚ずつ POST /api/events/:id/submission-images で送る。完了にまとめて載せないこと
//   （express.json の上限 5MB に 2MB の dataURL は2枚しか入らない）
const SUBMISSION_MAX_IMAGES = 10;
// 添付ファイル。★public/js/constants.js の SUBMISSION_MAX_FILES / SUBMISSION_FILE_MAX_BYTES と揃えること
// ★2026-12-02 から、ファイルはブラウザから R2 へ直接送る（POST …/submission-files/sign で署名付き URL を渡す）。
//   サーバーのメモリを通らないので 100MB まで。旧経路（PDF をサーバー経由で送る）は SUBMISSION_PDF_RELAY_MAX_BYTES まで
const SUBMISSION_MAX_FILES      = 10;
const SUBMISSION_FILE_MAX_BYTES = 100 * 1024 * 1024;
const SUBMISSION_PDF_RELAY_MAX_BYTES = 10 * 1024 * 1024;
// 添付できる形式（拡張子 → Content-Type）。★public/js/constants.js の ATTACH_TYPES と同じ中身に保つこと（check:flocss が比べる）
// ★Content-Type はここで決めて署名に入れる（送る側が text/html などに変えられない）。
//   HTML・SVG・JS のようにブラウザが中身を実行しうる形式を足さないこと（R2 の公開 URL でそのまま開ける）
const ATTACH_TYPES = {
  pdf:  'application/pdf',
  doc:  'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt:  'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls:  'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt:  'text/plain; charset=utf-8',
  csv:  'text/csv; charset=utf-8',
  mp4:  'video/mp4',
  mov:  'video/quicktime',
  mp3:  'audio/mpeg',
  m4a:  'audio/mp4',
  wav:  'audio/wav',
  zip:  'application/zip',
  ai:   'application/postscript',
  psd:  'image/vnd.adobe.photoshop',
};
/** ファイル名・キーの拡張子（ATTACH_TYPES にあるものだけ。無ければ null） */
function _attachExt(name) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(String(name || ''));
  const ext = m ? m[1].toLowerCase() : null;
  return ext && Object.prototype.hasOwnProperty.call(ATTACH_TYPES, ext) ? ext : null;
}
/** 表示・ダウンロードに使う名前（制御文字を落として 120 字まで） */
function _attachName(name, fallback) {
  return String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || fallback;
}
const IMAGE_DATA_URL_RE    = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/;

// PUT /api/data の処理時間がこれを超えたら警告ログを出す（接続待ち・スロークエリの検知用）
const SLOW_SAVE_WARN_MS = 500;
// SSE（GET /api/events）の接続まわり。
// ★retry はクライアントの再接続間隔、lifetime は1本の接続の寿命。
//   どちらも lib/eventBus.js のハートビート（25秒）とは別物。
const SSE_RETRY_MS        = 15_000;
const SSE_MAX_LIFETIME_MS = 50 * 60 * 1000;

const rateLimit = require('express-rate-limit');

const app = express();

// Render / 一般的なリバースプロキシ対応
// req.ip が正しいクライアント IP を返すようになる（rate limiting に必要）
app.set('trust proxy', 1);

// ===== レスポンス圧縮 =====
// ★JS/CSS が無圧縮で 1,662KB あり、1ファイルずつ gzip しても 533KB になる（実測。br ならさらに小さい）。
//   本番（Render）の手前でも圧縮されていなかった（2026-09-19 に content-encoding 無しを確認）。
//   静的配信・API レスポンスの両方に効かせるため、express.json より前・
//   express.static より前に置く。順番を変えないこと。
// ★SSE（GET /api/events）は圧縮してはいけない（バッファされてリアルタイム性が死ぬ）。
//   このミドルウェアは Cache-Control に no-transform があるレスポンスを自動で
//   スキップする。SSE 側は 'no-cache, no-transform' を送っている。
//   **あの no-transform を消すと SSE が壊れる。**
// ★ブラウザが対応していれば Brotli（br）を優先し、未対応なら gzip になる（compression@1.8 の既定）。
//   強さは既定のまま（br は quality 4、gzip は level 6）。どちらも CPU 負担は同程度。
//   Render は 0.5 CPU なので上げないこと。
// ★画像（webp/png）は compressible ではないので対象外になる。CPU は無駄にならない。
app.use(require('compression')());

// 5MB：提出物画像の上限 2MB（base64 で約 2.7MB）＋余裕。
// PUT /api/data の実測ボディは最大 146KB（全イベント全文送信でも）なので影響しない。
app.use(express.json({ limit: '5mb' }));
// ★フォーム（urlencoded）を読むのは iOS の Google サインイン（POST /api/auth/google）だけ。
//   全体に掛けないこと（ほかのサイトのフォームから送られた値を、どのルートも読めてしまう）
const _formBody = express.urlencoded({ extended: false, limit: '1mb' });
app.use(cookieParser(COOKIE_SECRET));

// ── CSRF 対策（2026-10-28）─────────────────────────────────
// 本番のセッション Cookie は SameSite=None（モバイル Chrome の Google サインインのため）なので、
// ほかのサイトのフォームから POST されても Cookie が付いてくる。2段で止める：
//   1. 変更系（POST/PUT/PATCH/DELETE）で、ほかのサイトから来たもの（Sec-Fetch-Site / Origin）は 403
//   2. POST の本文は JSON だけ（PDF の送信と Google サインインのフォームは例外）。それ以外は 415
//      （ほかのサイトのフォームが送れるのは urlencoded / multipart / text/plain だけ）
// ★新しく JSON 以外を受けるルートを足すときは _CSRF_BODY_EXCEPTIONS に足すこと
const _CSRF_BODY_EXCEPTIONS = [
  { re: /^\/api\/auth\/google$/,                      types: ['application/json', 'application/x-www-form-urlencoded'] },
  { re: /^\/api\/events\/[^/]+\/submission-files$/, types: ['application/pdf'] },
];
app.use('/api', (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const site = req.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'same-site') {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }
  const origin = req.get('origin');
  if (origin) {
    let host = null;
    try { host = new URL(origin).host; } catch (_) {}
    if (!host || host !== req.get('host')) {
      return res.status(403).json({ ok: false, error: 'forbidden' });
    }
  }
  if (req.method === 'POST') {
    const type = String(req.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const path = req.originalUrl.split('?')[0];
    const ex   = _CSRF_BODY_EXCEPTIONS.find(e => e.re.test(path));
    const ok   = ex ? ex.types.includes(type) : type === 'application/json';
    if (!ok) return res.status(415).json({ ok: false, error: 'unsupported content type' });
  }
  next();
});

// ── レート制限 ─────────────────────────────────────────────
// 開発環境ではレート制限をスキップ（CI / テストを壊さないよう）
const _skipInDev = () => IS_DEV;

/** ログイン・登録・Google サインイン：10回 / 15分 / IP */
const authLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            30,
  standardHeaders: true,   // RateLimit-* ヘッダを返す（RFC 6585）
  legacyHeaders:  false,   // X-RateLimit-* は返さない
  skip:           _skipInDev,
  message: { ok: false, error: 'リクエストが多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

/** 行動ログ投稿：60回 / 分 / IP */
const logLimiter = rateLimit({
  windowMs:       60 * 1000,
  max:            60,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  message: { ok: true },
});

/** パスワードリセット・メール/パスワード変更：5回 / 15分 / IP（より厳しく） */
const strictLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            5,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  message: { ok: false, error: 'リクエストが多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

/**
 * 提出画像のアップロード：60回 / 15分 / **ユーザー**。
 * ★IP 単位にしないこと（同じ学校の Wi-Fi から複数人が同時に提出すると潰し合う。otpLimiter と同じ理由）。
 *   requireAuth の後ろに置くので req.user がある。
 */
const uploadLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            60,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  keyGenerator:   (req) => `u:${req.user?.id || 'anon'}`,
  message: { ok: false, error: '画像の送信が多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

/**
 * 新規登録の OTP（送信・検証）専用：30回 / 15分 / IP。
 *
 * ★strictLimiter（5回/15分/IP）を使ってはいけない。
 *   アカウント作成では「自動送信 → 入力ミス → 再送 → 再入力」で1人が容易に5回を超える。
 *   さらに IP 単位のため、同じ学校の Wi-Fi から複数人が同時に登録すると
 *   互いのカウントを潰し合い、全員が登録できなくなる（本サービスの主な利用シーン）。
 *   コードの総当たりは users.otp.tries（OTP_MAX_TRIES=5、ユーザー単位）が、
 *   再送の連打は OTP_RESEND_COOLDOWN_MS（ユーザー単位）が防ぐ。
 *   ここは自動化された大量アクセスへの保険として緩く効かせる。
 */
const otpLimiter = rateLimit({
  windowMs:       15 * 60 * 1000,
  max:            30,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  message: { ok: false, error: 'リクエストが多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

/**
 * 外部連携（Discord / Slack）の URL 登録・テスト送信：10回 / 10分 / ユーザー。
 * ★通知のオン／オフの切り替えには掛けない（スイッチを何度か触るだけで当たるため）。
 */
const webhookLimiter = rateLimit({
  windowMs:       10 * 60 * 1000,
  max:            10,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  keyGenerator:   (req) => `u:${req.user?.id || 'anon'}`,
  message: { ok: false, error: '操作が多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

// ヘルスチェック（Render がデプロイ成功の確認に使う）
app.get('/healthz', async (_req, res) => {
  const dbOk = await pingDb();
  if (dbOk) {
    res.json({ ok: true, db: 'ok' });
  } else {
    res.status(503).json({ ok: false, db: 'unreachable' });
  }
});

// ===== /js/v<ハッシュ>/… を /js/… に読み替える =====
// ★ファイルは1つも動かさない。index.html の module スクリプトのパスにだけ版が入っており、
//   ES Modules の相対 import はその接頭辞の下に解決されるので、この読み替え1つで
//   起動時に読む 62 本すべてが immutable 配信になる（2回目以降は 304 の往復ごと消える）。
// ★版は scripts/genJsVersion.mjs が public/js の中身から計算して index.html に焼く。
//   **手で上げないこと**（上げ忘れると immutable なので古い JS が永久に配信される）。
//   check:flocss が再計算して不一致なら落とす。
// ★開発中（IS_DEV）は immutable にしない。JS を直すたびに版を振り直さないと
//   反映されない、という手触りにしないため。
// ★古い版のパスもここで剥がれて現在のファイルが返る（404 にしない）。
//   index.html 自体は no-cache なので、次の読み込みで新しいパスに切り替わる。
// ★長期キャッシュを付けてよいのは「本番として配信しているとき」だけ。
//   この判定に IS_DEV を使わないこと。ローカルの .env は NODE_ENV=production に
//   してある（Cookie の sameSite とメール送信を本番に揃えるため）ので、
//   IS_DEV で判定すると**開発機でも immutable になり、直した JS/CSS が反映されない**。
//   接続元のホスト名で見る：localhost と private な LAN（同じ Wi-Fi のスマホで
//   確認するとき）は開発扱い、それ以外（Render の公開ドメイン）は本番扱い。
const LOCAL_HOST_RE =
  /^(localhost|127\.0\.0\.1|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i;
const isLocalRequest = (req) => LOCAL_HOST_RE.test(req.hostname || '');

const JS_VERSION_PREFIX = /^\/js\/v[0-9a-f]{8}\//;
// 連結した CSS（style.bundle.css）は ?v=<ハッシュ> 付きで来る。
// ★ファイル名は固定でハッシュはクエリに置いている（名前に入れると、CSS を直すたびに
//   git 上でファイルが増減して履歴が荒れる）。生成は scripts/buildCss.mjs。
const CSS_VERSIONED = /^\/css\/style\.bundle\.css\?v=[0-9a-f]{8}$/;
app.use((req, res, next) => {
  if (JS_VERSION_PREFIX.test(req.url)) {
    req.url = req.url.replace(JS_VERSION_PREFIX, '/js/');
    res.locals.immutableJs = !isLocalRequest(req);
  } else if (CSS_VERSIONED.test(req.url)) {
    res.locals.immutableJs = !isLocalRequest(req);
  }
  next();
});

// ローカルからの要求のときだけ、連結 CSS を要求のたびに作り直す。
// ★CSS を直すたびに npm run css:build を流す手間を無くすため。本番では一切走らない。
// ★index.html の ?v= はローカルでは古いままになりうるが、ローカルでは immutable に
//   していないので害は無い。
// ★判定に IS_DEV を使わないこと（上の isLocalRequest のコメントを参照）。
app.use((req, res, next) => {
  if (!req.path.startsWith('/css/style.bundle.css')) return next();
  if (!isLocalRequest(req)) return next();
  import('./scripts/buildCss.mjs')
    .then(m => m.writeBundleFile())
    .catch(e => console.warn('[css] 作り直しに失敗:', e.message))
    .finally(() => next());
});

// 静的配信。JS/HTML/CSS のキャッシュは setHeaders で権威的に制御する
// （express.static はデフォルトで Cache-Control: public, max-age=0 を自分でセットするため、
//  別ミドルウェアで設定しても上書きされうる。ここで一元管理する）。
// 本番は no-cache（ETag で必ず再検証 → 変更時のみ再取得、未変更なら 304）。
// これをしないとデプロイ後も古い JS がキャッシュされ続ける（特に iOS WebKit は強力にキャッシュ）。
// ES モジュールは import 先のファイルも個別にキャッシュされるため、ファイル単位で再検証させるのが要点。
app.use(require('express').static(require('path').join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    // この express/mime のバージョンは avif を知らず application/octet-stream になる。
    // <picture> の type 属性で表示はできるが、正しい MIME を明示しておく。
    // ★キャッシュの分岐より前に置く（どの分岐に落ちても型は正しくする）。
    if (/\.avif$/i.test(filePath)) res.setHeader('Content-Type', 'image/avif');

    // 版つきパス（/js/v<ハッシュ>/…）で来た JS。中身が変われば版が変わるので長期キャッシュ。
    // ★.js の no-cache 判定より**前**に置くこと（後ろだと先にそちらが当たる）。
    if (res.locals && res.locals.immutableJs) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return;
    }

    // .md は法務ドキュメント（public/legal/）の実体。改訂したら即座に反映させたいので
    // JS/HTML/CSS と同じ no-cache 扱いにする（古い規約が配信され続けるのを防ぐ）。
    // ★同梱のサードパーティ製ライブラリ（public/js/vendor/<名前>/<バージョン>/）は
    //   パスにバージョンが入っているので長期キャッシュにする。2回目以降は
    //   ETag の確認通信ごと消える（lottie は 165KB で、毎回1往復していた）。
    //   ★.js の no-cache 判定より**前**に置くこと（後ろだと先にそちらが当たる）。
    //   ★代償：更新するときは必ずパスのバージョンを変えること。同じパスのまま
    //     中身を差し替えると古いものが配信され続ける（images/bg と同じ約束）。
    if (/[\\/]js[\\/]vendor[\\/]/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (/\.(js|html|css|md)$/.test(filePath)) {
      if (IS_DEV) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      } else {
        res.setHeader('Cache-Control', 'no-cache');
      }
    } else if (/[\\/]images[\\/]bg[\\/]/.test(filePath)) {
      // 山の背景素材。パーツから風景を組み立てるので、1画面で数十枚を読む。
      // ★既定（max-age=0 + ETag）のままだと、表示のたびに枚数ぶんの 304 往復が起きる。
      //   素材は内容が変わらない前提なので、長期キャッシュで往復ごと無くす。
      // ★代償：**素材を差し替えるときは必ずファイル名を変えること**。
      //   同じ名前で中身だけ差し替えても、immutable なので古い絵が出続ける。
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    // ★背景以外の画像（アイコン・キャラクター・エンプティステート・プリセットアバター）は
    //   既定（max-age=0 + ETag）のまま＝**毎回再検証する**。
    //   一度 max-age=86400 にしたが、すぐに「アイコンが古いまま出る」で戻した（2026-09-24）。
    //   これらは URL に版を持たないので、キャッシュを持たせると差し替え
    //   （npm run icons）の反映が遅れ、原因の分からない不具合に見える。
    //   削れるのは1画面あたり数本の 304 で、割に合わない。
    //   ★持たせたくなったら、先に /images/bg/ と同じ ?v=<ハッシュ> を付けること。
  },
}));

// ===== バリデーション =====

// 表示名（ニックネーム）。半角スペースと全角スペースを許可している。
// ★「山田 太郎」「Rina S」のような入力を弾かないため（アカウント作成では
//   「みんなに表示される名前」として案内しており、姓名を空けて書く人が必ずいる）。
// 呼び出し側で trim 済みのため、前後の空白は入り込まない。
const USERNAME_RE = /^[\p{L}\p{N}_\- 　]{2,20}$/u;
const EMAIL_RE    = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateUsername(name) {
  if (!name) return 'ユーザー名を入力してください';
  if (!USERNAME_RE.test(name)) return '2〜20文字の英数字・日本語・全角文字で入力してください（記号は - と _ のみ可）';
  return null;
}

/**
 * 表示名が未指定のときの仮の名前を作る（アカウント作成の STEP 4 で本人が上書きする）。
 * 新フローでは register の時点でまだ表示名を聞いていないため必要になる。
 */
async function generateTempUsername() {
  for (let i = 0; i < 10; i++) {
    const name = `ユーザー${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    const taken = await getDb().collection('users').countDocuments({ username: name }, { limit: 1 });
    if (!taken) return name;
  }
  return `ユーザー${crypto.randomBytes(3).toString('hex')}`;
}

// ===== オンボーディング（アカウント作成のプロフィール質問）=====
//
// ★1ステップ完了ごとに即時保存する。まとめて最後に保存すると、途中離脱で全部消える。
//   保存は users への $set（CRDT 対象外）。/api/data（state.save()）は経由させない。
//
// 値は「選択肢のIDだけ」を受け付けるホワイトリスト方式にしてある。
// クライアントから任意のキー・任意の文字列を users に書き込ませないため。
const ONBOARDING_ENUMS = {
  acquisitionChannel: ['friend', 'sns', 'search', 'school', 'invite', 'other'],
  eventExperience:    ['first', 'few', 'many'],
  workStylePlanning:  ['planner', 'mover'],
  workStyleSocial:    ['group', 'solo'],
  notificationPreference: ['enabled', 'skipped', 'ios_pending', 'unsupported'],
};
// 自由記述として受け付けるもの（長さだけ制限する）
const ONBOARDING_TEXTS = {
  acquisitionChannelOther:  100,
  acquisitionInviteEventId: 64,
};
// オンボーディングのステップ名（currentStep の値域）。
// ★step9（お知らせの受け取り方）はオンボーディングから外し、完了後の HOME で
//   モーダルとして出す方式に変えた。既に step9 を持つユーザーが居るため値域には残す。
const ONBOARDING_STEPS = ['step4', 'step5', 'step6', 'step7', 'step8', 'step9', 'complete'];

/** 新規アカウント作成時のオンボーディング初期値 */
function newOnboarding(startStep) {
  return { currentStep: startStep, completedSteps: [], completedAt: null };
}

/**
 * リクエスト body からオンボーディングの更新分だけを取り出す。
 * 未知のキー・値域外は黙って捨てる（不正な値を users に書かせない）。
 */
function pickOnboardingFields(body) {
  const out = {};
  for (const [key, allowed] of Object.entries(ONBOARDING_ENUMS)) {
    if (body[key] === undefined) continue;
    const v = String(body[key]);
    if (allowed.includes(v)) out[key] = v;
  }
  for (const [key, maxLen] of Object.entries(ONBOARDING_TEXTS)) {
    if (body[key] === undefined) continue;
    const v = String(body[key]).trim().slice(0, maxLen);
    if (v) out[key] = v;
  }
  return out;
}

/**
 * 規約同意の記録を body から取り出す。
 * バージョン文字列は画面（constants.js の CONSENT_VERSION）から送られてくるので、
 * 長さだけ検証してそのまま保存する。同意がなければ null（＝記録しない）。
 */
function pickConsent(body) {
  const v = String(body?.consentVersion ?? '').trim();
  if (!v || v.length > 20) return null;
  return { consentVersion: v, consentAcceptedAt: Date.now() };
}
function validateEmail(email) {
  if (!email) return 'メールアドレスを入力してください';
  if (!EMAIL_RE.test(email)) return 'メールアドレスの形式が正しくありません';
  return null;
}
// パスワード要件：8文字以上、かつ 英大文字/英小文字/数字/記号 のうち3種類以上。
// ★public/js/views/signup.js の _pwCheck と同じ条件にすること
//   （片方だけ変えると、画面は通るのにサーバーで弾かれる状態になる）。
const PW_MIN_LEN   = 8;
const PW_MIN_KINDS = 3;

function passwordKinds(pw) {
  return [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/].filter(re => re.test(pw)).length;
}

function validatePassword(pw) {
  if (!pw) return 'パスワードを入力してください';
  if (pw.length < PW_MIN_LEN) return `パスワードは${PW_MIN_LEN}文字以上にしてください`;
  if (pw.length > 100)        return 'パスワードが長すぎます';
  if (passwordKinds(pw) < PW_MIN_KINDS) {
    return `英大文字・英小文字・数字・記号のうち${PW_MIN_KINDS}種類以上を含めてください`;
  }
  return null;
}

// ===== セッション =====

function newToken() { return crypto.randomBytes(32).toString('hex'); }

async function attachSession(res, userId) {
  const token     = newToken();
  const expiresAt = Date.now() + SESSION_TTL_MS;
  await sessionStore.createSession(userId, token, expiresAt);
  // 本番(HTTPS)では SameSite=None; Secure を使う。
  // モバイル Chrome の Google サインイン(FedCM)直後、/api/auth/google のレスポンスが
  // クロスサイト文脈とみなされ、SameSite=Lax だと Cookie の保存が拒否されてログインできない
  // （デスクトップ/他ブラウザはポップアップで同一サイト扱いになり Lax でも通る）。
  // SameSite=None には Secure 必須。ローカル開発(HTTP)では None が使えないため Lax にフォールバック。
  const isProd = process.env.NODE_ENV === 'production';
  res.cookie(SESSION_COOKIE, `${userId}.${token}`, {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    signed: true, maxAge: SESSION_TTL_MS, path: '/',
  });
  // ★公開ページ（/explore）で匿名で押したいいねを、ログインした直後に1回だけ自分のものに付け替える（2026-11-12）。
  //   同じイベントに自分のいいねが既にあれば匿名の方を消す（二重に数えない）。★オブザーバーは付け替えない（読み取り専用）
  //   失敗してもログインは止めない
  const vid = _visitorId(res.req);
  if (vid && !OBSERVER_USER_IDS.has(userId)) {
    try { await exploreStore.claimAnonLikes(`a:${vid}`, `u:${userId}`); }
    catch (e) { console.warn('[explore] いいねの付け替えに失敗:', e.message); }
  }
}

// ── 公開ページ（/explore）の匿名の閲覧者 ID（いいねの「1人1回」に使う。2026-11-12）──
// ★中身は推測できない乱数だけ（個人を特定する情報を入れない）。署名付き・httpOnly。発行は初めていいねを押したときだけ
// ★署名が合わない値は cookie-parser が false にするので、無かったものとして扱われる
const VISITOR_COOKIE = 'evecre_vid';
const VISITOR_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const _VISITOR_ID_RE = /^[a-f0-9]{32}$/;
function _visitorId(req) {
  const v = req?.signedCookies?.[VISITOR_COOKIE];
  return typeof v === 'string' && _VISITOR_ID_RE.test(v) ? v : null;
}
function _ensureVisitorId(req, res) {
  let v = _visitorId(req);
  if (!v) {
    v = crypto.randomBytes(16).toString('hex');
    res.cookie(VISITOR_COOKIE, v, {
      httpOnly: true, signed: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
      path: '/', maxAge: VISITOR_TTL_MS,
    });
  }
  return v;
}

/**
 * ログインしていれば req.user を入れる（していなければ null。応答は返さない）。
 * ★確かめ方は requireAuth と同じ。ログインが任意のルート（公開ページ）で使う
 */
async function _optionalUser(req) {
  req.user = null;
  const raw = req.signedCookies?.[SESSION_COOKIE];
  if (!raw || typeof raw !== 'string' || !raw.includes('.')) return null;
  const [userId, token] = raw.split('.');
  const sess = await sessionStore.findByToken(token);
  if (!sess || sess.userId !== userId || sess.expiresAt < Date.now()) return null;
  const user = await userStore.findById(userId);
  if (!user) return null;
  req.user = user;
  return user;
}

async function requireAuth(req, res, next) {
  try {
    const raw = req.signedCookies[SESSION_COOKIE];
    if (!raw || typeof raw !== 'string' || !raw.includes('.')) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    const [userId, token] = raw.split('.');
    const sess = await sessionStore.findByToken(token);
    if (!sess || sess.userId !== userId || sess.expiresAt < Date.now()) {
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    const user = await userStore.findById(userId);
    if (!user) {
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    req.user = user; // フル情報（passwordHash 含む）。レスポンスに含めないこと
    _touchLastSeen(user);
    next();
  } catch (e) {
    next(e);
  }
}

// 最終アクティビティ（users.lastSeenAt）を記録する。
// ★「ログイン」ではなく「最後にアプリを使った時刻」。セッション TTL は 30 日あるため、
//   ログイン日時では「7日使っていない」を判定できない（定期通知の idle_* が誤爆する）。
// 全リクエストで書き込むと Atlas M0 と 0.5CPU を圧迫するので 1 時間に 1 回だけ更新する。
// レスポンスを遅らせないよう await しない（失敗しても実害なし）。
const LAST_SEEN_THROTTLE_MS = 60 * 60 * 1000;
function _touchLastSeen(user) {
  const prev = user.lastSeenAt instanceof Date
    ? user.lastSeenAt.getTime()
    : (typeof user.lastSeenAt === 'number' ? user.lastSeenAt : 0);
  if (Date.now() - prev < LAST_SEEN_THROTTLE_MS) return;
  const now = new Date();
  user.lastSeenAt = now; // 同一リクエスト内で再度呼ばれても二重更新しない
  userStore.update(user.id, { lastSeenAt: now })
    .catch(e => console.warn('[lastSeen] 更新に失敗:', e.message));
}

// ★ここ1箇所を直せば me / register / login / google の全レスポンスに反映される。
//   onboarding を含めているのは、iOS の Google サインイン（フォーム POST → リダイレクト）で
//   JS の状態が消えても「どこまで進んだか」をサーバーから復元するため。
function userPublic(u) {
  return {
    id:         u.id,
    username:   u.username,
    email:      u.emailLower,
    isVerified: !!u.isVerified,
    avatarUrl:  u.avatarUrl || null,
    // ★Google で作ったアカウント（パスワードを持たない）。アカウント作成で STEP 4・5 を出さない判定に使う（signup.js）
    googleSignup: !!u.googleSub && !u.passwordHash,
    // ★undefined（＝新フロー以前からの既存ユーザー）は「完了済み」として扱う。
    //   ここで null を返し、クライアント側でオンボーディングへ引き戻さない。
    onboarding: u.onboarding || null,
    profile: {
      acquisitionChannel:      u.acquisitionChannel      || null,
      acquisitionChannelOther: u.acquisitionChannelOther || null,
      eventExperience:         u.eventExperience         || null,
      workStylePlanning:       u.workStylePlanning       || null,
      workStyleSocial:         u.workStyleSocial         || null,
      notificationPreference:  u.notificationPreference  || null,
    },
  };
}

// ===== OTP ヘルパ =====
// user オブジェクトを直接変更後、呼び出し側で userStore.update() する

async function setVerificationOtp(user, purpose, extra = {}) {
  const code = generateOtp();
  user.otp = {
    purpose,
    codeHash:  await bcrypt.hash(code, 8),
    expiresAt: Date.now() + OTP_TTL_MS,
    tries: 0,
    lastSentAt: Date.now(),   // 再送クールダウンの判定に使う
    ...extra,
  };
  return code;
}

/**
 * 再送クールダウンの残り時間（ミリ秒）。0 なら送ってよい。
 * ★IP 単位のレート制限ではなくユーザー単位でここを見る（otpLimiter のコメント参照）。
 */
function otpResendWaitMs(user) {
  const last = user?.otp?.lastSentAt;
  if (!last) return 0;
  return Math.max(0, OTP_RESEND_COOLDOWN_MS - (Date.now() - last));
}

/**
 * OTP を照合する。
 * error に加えて code を返す（クライアントで「期限切れ」と「不一致」の出し分けに使う）。
 * @returns {{ok:boolean, otp?:object, error?:string, code?:'not_requested'|'expired'|'locked'|'mismatch'}}
 */
async function consumeOtp(user, purpose, inputCode) {
  const otp = user.otp;
  if (!otp || otp.purpose !== purpose) {
    return { ok: false, code: 'not_requested', error: 'コードが要求されていません' };
  }
  if (Date.now() > otp.expiresAt) {
    return { ok: false, code: 'expired', error: 'コードの有効期限が切れました。送り直してください' };
  }
  if (otp.tries >= OTP_MAX_TRIES) {
    return { ok: false, code: 'locked', error: '入力回数の上限を超えました。送り直してください' };
  }
  otp.tries += 1;
  // tries の更新を即時永続化（失敗試行もカウント）
  await userStore.update(user.id, { otp });
  let ok = false;
  try { ok = await bcrypt.compare(String(inputCode || ''), otp.codeHash); } catch (_) {}
  if (!ok) {
    const left = Math.max(0, OTP_MAX_TRIES - otp.tries);
    return { ok: false, code: 'mismatch', triesLeft: left, error: 'コードが正しくありません' };
  }
  return { ok: true, otp };
}

// ===== 招待 Cookie 自動受諾 =====

async function consumeInviteCookieIfAny(req, res, user) {
  const token = req.cookies?.[INVITE_COOKIE];
  if (!token) return null;

  const clearCookie = () => res.clearCookie(INVITE_COOKIE, { path: '/' });
  // ★文字列で、/invite/:token が受け付けるのと同じ形のときだけ使う。
  //   cookie-parser は「j:」で始まる Cookie を JSON として読むので、そのまま渡すと
  //   {"$ne":null} などが MongoDB の検索条件になり、他の団体の招待を引けた（2026-10-27 の監査）。
  if (typeof token !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(token)) { clearCookie(); return null; }

  try {
    const inv = await inviteStore.loadInvite(token);
    if (!inv) { clearCookie(); return null; }

    const now = Date.now();
    if (inv.expiresAt && inv.expiresAt < now)              { clearCookie(); return null; }
    if (inv.maxUses   && inv.usedBy.length >= inv.maxUses) { clearCookie(); return null; }

    const p = await eventStore.loadEvent(inv.eventId);
    if (!p) { clearCookie(); return null; }

    const eventName = p.fields?.name?.v || 'イベント';

    if (eventStore.isMember(p, user.id)) {
      clearCookie();
      return { eventId: p.id, pending: false, eventName };
    }

    if ((p.pendingMembers || []).some(m => m.userId === user.id)) {
      // すでに申請済み → 再申請不要。メッセージだけ表示
      clearCookie();
      return { eventId: p.id, pending: true, eventName, alreadyPending: true };
    }

    // pendingMembers には追加しない。クライアント側で「参加申請する」ボタン押下後に
    // POST /api/invites/:token/accept を呼ばせる
    clearCookie();
    return { eventId: p.id, needsJoinConfirm: true, eventName, inviteToken: token };
  } catch (e) {
    console.error('consumeInviteCookieIfAny error:', e);
    clearCookie();
    return null;
  }
}

// ===== 通知ヘルパ =====

function _getManagerIds(project) {
  const roles = eventStore.getRoles(project);
  return (project.members || [])
    .filter(m => {
      const ids = eventStore.getMemberRoleIds(project, m.userId);
      return ids.some(rid => roles.find(r => r.id === rid)?.canManage);
    })
    .map(m => m.userId);
}

async function _notifyAssignmentDecided(p, mid, m, decidedUserIds, actor) {
  if (!Array.isArray(decidedUserIds) || decidedUserIds.length === 0) return;
  const users = await userStore.findManyByIds(decidedUserIds);
  const namesMap = {};
  for (const u of users) namesMap[u.id] = `@${u.username}`;
  const namesStr = decidedUserIds.map(uid => namesMap[uid] || '誰か').join('、');
  const memberIds = (p.members || []).map(x => x.userId);
  await notifStore.notifyAll(memberIds, {
    type:      'assignment_decided',
    message:   `「${m.title}」の担当が決定しました：${namesStr}`,
    eventId: p.id,
    missionId: mid,
    actorId:   actor?.id   || null,
    actorName: actor?.username || null,
  });

  // ★push は**選ばれた人だけ**に鳴らす（アプリ内通知は全メンバー宛だが、
  //   端末を鳴らすのは自分の担当が決まった人だけでよい）。
  //   これも「割り当てられた」ことに変わりはないので、
  //   PUT /api/data 側の mission_assigned と同じ文面に揃える。
  _sendMissionPush(
    decidedUserIds.filter(uid => uid !== actor?.id),
    p.id, mid,
    'ミッションが割り当てられました',
    `「${m.title}」が割り当てられました！`,
  );
}

// ===== 提案生成に渡すラベル =====
// AI プロンプトは人間が読む日本語を受け取るほうが精度が出るため、id をラベルに直す。
// ★public/js/constants.js の EVENT_TYPES / EXPECTED_SCALES / MOTIVATION_CARDS と
//   対応させること（選択肢を足したらここにも足す。未知の id は null になり行ごと省略される）。
const _EVENT_TYPE_LABELS = {
  exhibit:          '作品展示会・展覧会',
  festival_market:  'フェス・マーケット（物販・飲食の出店あり）',
  live_performance: 'ライブ・公演（音楽・演劇）',
  contest:          '大会・コンテスト',
  social:           '交流会・パーティー',
  other:            'その他',
};

const _SCALE_LABELS = {
  small:  '身内中心（5〜30人）',
  medium: '学校全体（100〜500人）',
  large:  '地域・一般客（1,000人〜）',
};

const _MOTIVATION_LABELS = {
  lead:      'みんなを引っ張っていく',
  listen:    '一人ひとりの声を聞く',
  enjoy:     'みんなで楽しむ',
  finish:    '最後までやりきる',
  challenge: '新しいことに挑戦する',
  // ★'trust'（仲間を信じて任せる）は選択肢から削除済み（2026-08-31）。
  //   既存イベントに保存された 'trust' は未知の id として無視され、行ごと省略される。
};

// ===== 参加申請フォームの回答 =====
// ★public/js/constants.js の SKILL_TAGS と1対1で対応させること。
//   保存は英数キーのみ。日本語ラベルは通知や承認画面の表示にだけ使う。
const _SKILL_LABELS = {
  design:      'デザイン',
  planning:    '企画',
  pr:          '広報・SNS',
  writing:     '文章',
  finance:     'お金の管理',
  negotiation: '交渉・外部対応',
  mc:          '司会・人前',
  photo:       '写真・映像',
  equipment:   '機材・設営',
  admin:       '事務作業',
  onsite:      '当日運営',
  physical:    '力仕事',
};
const JOIN_MESSAGE_MAX = 50;   // ★クライアント（public/js/constants.js の JOIN_MESSAGE_MAX）と同じ値にすること

/**
 * 参加申請フォームの回答を検証して正規化する。
 * ★クライアントから任意のキー・値を pendingMembers に書かせない
 *  （users のオンボーディング回答と同じ方針）。
 * 未回答なら空配列・空文字を返す（回答したが空、と区別する必要はない）。
 */
function _sanitizeJoinAnswers(body) {
  const pick = (v) => (Array.isArray(v) ? v : [])
    .map(String)
    .filter(id => Object.prototype.hasOwnProperty.call(_SKILL_LABELS, id))
    .filter((id, i, a) => a.indexOf(id) === i)          // 重複除去
    .slice(0, Object.keys(_SKILL_LABELS).length);

  const skillsGood = pick(body?.skillsGood);
  // ★同じタグが両方に入っていてよい（「得意だし、もっとやりたい」は普通の回答）。
  //   ここで落とすとフォームで選べても保存されず、静かに消える。
  //   二重カウントは assigneeSuggest.js 側が得意を優先して除いている。
  const skillsWant = pick(body?.skillsWant);
  const joinMessage = String(body?.joinMessage ?? '').trim().slice(0, JOIN_MESSAGE_MAX);

  return {
    skillsGood,
    skillsWant,
    joinMessage,
    joinedAnswersAt: (skillsGood.length || skillsWant.length || joinMessage) ? Date.now() : null,
  };
}

/** スキルIDの配列を日本語ラベルに直す（通知・承認画面の表示用） */
function _skillLabels(ids) {
  return (Array.isArray(ids) ? ids : []).map(id => _SKILL_LABELS[id]).filter(Boolean);
}

/** 意気込み（カード＋一言）を1行にまとめる。何も無ければ null（行ごと省略される） */
function _motivationLine(flat) {
  const tags = (Array.isArray(flat.motivationTags) ? flat.motivationTags : [])
    .map(id => _MOTIVATION_LABELS[id]).filter(Boolean);
  const text = (flat.motivationText || '').trim();
  const parts = [...tags];
  if (text) parts.push(`「${text}」`);
  return parts.length ? parts.join('／') : null;
}

// ===== ミッションヘルパ =====

function _missionToFlat(cm, mid) {
  if (!cm || cm.deletedAt) return null;
  const flat = { id: mid };
  for (const k of Object.keys(cm.fields || {})) {
    flat[k] = cm.fields[k]?.v;
  }
  return flat;
}

function _setMissionField(p, mid, field, value, ts) {
  if (!p.missions[mid]) return false;
  if (!p.missions[mid].fields) p.missions[mid].fields = {};
  p.missions[mid].fields[field] = { v: value, t: ts || Date.now() };
  return true;
}

/**
 * イベント本体の CRDT セルを書く。
 * ★形は { v, t }。{ val, ts } と書き間違えると静かに壊れる（過去に複数回あった）。
 * ★対象は lib/crdt.js の FLAT_EVENT_FIELDS に載っているフィールドだけ。
 *   載っていないキーを書いても保存されない。
 */
// 概要の実体＝初期タスク def-3 の提出内容（2026-10-02）。description へ写すときは画像・PDF・書式の印を外す
const SUMMARY_TASK_ID = 'def-3';
function _summaryTextOf(content, format) {
  if (format === 'image') return '';
  // ★非公開テキスト（{{p}}…{{/p}}）は中身ごと消してから印を外す（publicData.publicText）。
  //   description は公開の概要・招待ページ・AI の提案に使われるので、ここで非公開を残さない
  return publicData.publicText(content);
}

function _setEventField(p, field, value, ts) {
  if (!p.fields) p.fields = {};
  p.fields[field] = { v: value, t: ts || Date.now() };
}

// ===== 提出物画像のバリデーション =====
// 提出物は format==='image' でも、実体が dataURL とは限らない（R2 アップロード後の
// URL や、テキスト/リンク形式の完了データも通る）。dataURL のときだけ検証する。
// @returns {string|null} エラーコード（'invalid_image' | 'image_too_large'）。問題なければ null
// ミッション完了時の「振り返り」（任意入力）を正規化する。
// ★クライアントの maxlength は表示上の制限でしかない。ここで必ず切ること。
// ★shareable は既定 false。true が明示的に送られたときだけ true にする
//   （「公開してよい」を取り違えると、他団体に見せる前提のデータに
//     公開意思のないものが混ざる）。
// 山に出るオブジェクトの抽選（public/js/mountainObjects.js）。
// ★クライアントと同じ定義を使うため dynamic import する。あちらは ESM なので
//   require では読めない。初回だけ読み、以後は使い回す。
let _mtnObjects = null;
async function _mountainObjects() {
  if (!_mtnObjects) _mtnObjects = await import('./public/js/mountainObjects.js');
  return _mtnObjects;
}

/**
 * 完了したミッションに出るオブジェクトを決める。
 * ★必ずサーバー側で引く。クライアントに引かせると改ざんできる。
 * ★期限内かどうかもサーバーの時刻で判定する（TZ=Asia/Tokyo が前提）。
 * @returns {{ objectId: string, objectTier: string }}
 */
async function _rollMissionObject(m) {
  try {
    const O = await _mountainObjects();
    const base = O.rollTagObject(O.primaryTag(m));
    // dates 未設定は期限が無いので対象外（isOnTime が false を返す）
    const onTime = O.isOnTime(m?.dates, new Date());
    const up = O.rollUpgrade({ priority: Number(m?.priority) || 3, onTime });
    const picked = up || base;
    return { objectId: picked?.id || '', objectTier: picked?.tier || '' };
  } catch (e) {
    // ★オブジェクトが決まらなくても完了自体は通す（演出のために完了を落とさない）
    console.error('[mountain] object roll error:', e.message);
    return { objectId: '', objectTier: '' };
  }
}

const REFLECTION_MAX = 200;
// 振り返りの成否（どうだったか）。★これ以外の値は null に落とす
const REFLECTION_OUTCOMES = ['success', 'struggle'];

/**
 * 振り返り（困った／どう乗り越えた／公開可否／成否）を正規化する。
 *
 * ★`partial: true` のときは**送られてきた項目だけ**を返す（PATCH 用）。
 *   振り返りページは「チップを押した時点で outcome だけ保存 → あとで本文を保存」と
 *   2段階で書くので、毎回3項目を返すと**本文が空で上書きされる**。
 * ★`shareable` は本文とセットでしか動かさない（本文が無いのに公開可だけ立つ状態を作らない）。
 * ★partial のとき、送られてこなかった欄は書かない（2026-11-07 に修正）。以前は1つの欄だけを送ると
 *   もう1つの欄が空・shareable が false で上書きされていた（アーカイブのその場の編集は1欄ずつ送る）。
 *   本文があるかの判定には opts.existing（今の提出物）の欄を使う。
 * @param {object} body
 * @param {{partial?: boolean, existing?: object}} opts
 */
// ★振り返りの欄は書式の印（{{b}} {{i}} {{h}} {{l}} {{p}}）を持てる（2026-11-12）。200 字は印を外した文字で数える。
//   超えたら印を外した文字を 200 字で切る（印の途中で切って壊さない）。印つきでも全体は 1000 字まで
const _REFLECT_MARK_RE = /\{\{\/?(?:b|i|h|l|p)\}\}/g;
function _trimReflectionText(v) {
  const t = String(v ?? '').replace(/\r\n?/g, '\n').trim().replace(/\{\{(?:image|file):\d+\}\}/g, '');
  const plain = t.replace(_REFLECT_MARK_RE, '');
  if (plain.length <= REFLECTION_MAX && t.length <= REFLECTION_MAX * 5) return t;
  return plain.slice(0, REFLECTION_MAX);
}

function _sanitizeReflection(body, opts = {}) {
  const trim = (v) => _trimReflectionText(v);
  const has  = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
  const out = {};
  const partial = !!opts.partial;
  const ex = opts.existing || {};

  if (!partial || has('struggle')) out.struggle = trim(body?.struggle);
  if (!partial || has('solution')) out.solution = trim(body?.solution);
  if (!partial || has('struggle') || has('solution') || has('shareable')) {
    // ★2026-11-14：振り返りを書いていなくても公開の候補にできる（タスクの内容＝提出物の本文・画像も記録として公開されるため）
    out.shareable = !partial || has('shareable') ? body?.shareable === true : ex.shareable === true;
  }
  if (!opts.partial || has('outcome')) {
    out.outcome = REFLECTION_OUTCOMES.includes(body?.outcome) ? body.outcome : null;
  }
  return out;
}

/**
 * 提出物の format を決める（text / image / link）。
 * ★link は本文が http(s) の URL 1つのときだけ。それ以外は text にする
 *   （画面は link をそのまま <a href> にするので、javascript: などを通さない。2026-10-27 の監査）
 */
function _submissionFormat(format, content, eventId) {
  const f = ['text', 'image', 'link'].includes(format) ? format : 'text';
  if (f === 'link' && !/^https?:\/\/\S+$/i.test(String(content ?? '').trim())) return 'text';
  // ★image の content は dataURL か「このイベントの提出画像」の R2 URL だけ（2026-10-28）。
  //   ほかの URL を通すと、他人のアバターや他イベントの画像を「自分の提出物」として登録でき、
  //   イベント削除の後始末でそれを R2 から消させられた
  if (f === 'image') {
    const c = String(content ?? '');
    if (!c.startsWith('data:') && !_r2KeyUnder(c, `submissions/${eventId}/`)) return 'text';
  }
  return f;
}

/**
 * R2 の URL を、決まった接頭辞の下のキーとして読む。下でなければ null。
 * ★R2 から消すときは必ずこれを通すこと（urlToKey だけで消さない）。
 * ★「..」「.」の区切り・「//」・「\」を含むキーは弾く（接頭辞の文字列一致をすり抜けさせない）
 */
function _r2KeyUnder(url, prefix) {
  const key = typeof url === 'string' ? r2.urlToKey(url) : null;
  if (!key || !prefix || !key.startsWith(prefix) || key.length === prefix.length) return null;
  if (/(^|\/)\.\.?(\/|$)|\/\/|\\/.test(key)) return null;
  return key;
}

function _validateSubmissionImage(content, format) {
  if (format !== 'image') return null;
  if (typeof content !== 'string' || !content.startsWith('data:')) return null; // URL 等は対象外
  if (!IMAGE_DATA_URL_RE.test(content)) return 'invalid_image';
  if (content.length > SUBMISSION_MAX_BYTES) return 'image_too_large';
  return null;
}

// PUT /api/data の clearedData に含まれる画像を一括検証する。
// applyPatch を走らせる前に弾く（途中まで保存されるのを防ぐ）。
// @returns {string|null} 最初に見つかったエラーコード
function _validateIncomingSubmissions(incoming) {
  for (const p of incoming || []) {
    for (const sub of Object.values(p?.clearedData || {})) {
      const err = _validateSubmissionImage(sub?.content, sub?.format);
      if (err) return err;
      if (sub?.images !== undefined && _sanitizeSubmissionImages(p.id, sub.images).error) return 'invalid_images';
      if (sub?.files  !== undefined && _sanitizeSubmissionFiles(p.id, sub.files).error)   return 'invalid_files';
    }
  }
  return null;
}

/**
 * 提出物の images（R2 の URL の配列）を検証する。
 * ★受け付けるのは「このイベントの提出画像として R2 に置いたもの」だけ
 *   （キーが submissions/<eventId>/ で始まる URL）。dataURL・外部 URL・他イベントの画像は弾く。
 *   dataURL を通すと events/submissions の文書が数MBに膨らむ。
 * @returns {{ images: string[] } | { error: string }}
 */
function _sanitizeSubmissionImages(eventId, raw) {
  if (raw === undefined || raw === null) return { images: [] };
  if (!Array.isArray(raw)) return { error: 'invalid_images' };
  if (raw.length > SUBMISSION_MAX_IMAGES) return { error: 'too_many_images' };
  const prefix = `submissions/${eventId}/`;
  const out = [];
  for (const u of raw) {
    if (typeof u !== 'string') return { error: 'invalid_images' };
    if (!_r2KeyUnder(u, prefix)) return { error: 'invalid_images' };
    if (!out.includes(u)) out.push(u);
  }
  return { images: out };
}

/**
 * 提出物の files（添付 PDF）を検証する。[{ url, name, size, thumb }]
 * ★url は「このイベント用に R2 へ置いた添付」（submissions/<eventId>/file_*.<拡張子>）だけ。
 *   thumb（1ページ目の絵）は提出画像と同じ扱い（submissions/<eventId>/ の R2 URL）か null。
 * ★name は表示とダウンロード時の名前にしか使わない。制御文字を落とし、長さを切る。
 * @returns {{ files: object[] } | { error: string }}
 */
function _sanitizeSubmissionFiles(eventId, raw) {
  if (raw === undefined || raw === null) return { files: [] };
  if (!Array.isArray(raw)) return { error: 'invalid_files' };
  if (raw.length > SUBMISSION_MAX_FILES) return { error: 'too_many_files' };
  const prefix = `submissions/${eventId}/`;
  const out = [];
  for (const f of raw) {
    if (!f || typeof f !== 'object') return { error: 'invalid_files' };
    // ★url は「このイベント用に R2 へ置いた添付」（submissions/<eventId>/file_*.<ATTACH_TYPES の拡張子>）だけ
    const key = _r2KeyUnder(f.url, prefix + 'file_');
    const ext = key && _attachExt(key);
    if (!ext) return { error: 'invalid_files' };
    let thumb = null;
    if (f.thumb) {
      if (!_r2KeyUnder(f.thumb, prefix)) return { error: 'invalid_files' };
      thumb = f.thumb;
    }
    const name = _attachName(f.name, `file.${ext}`);
    const size = Math.max(0, Math.min(SUBMISSION_FILE_MAX_BYTES, Number(f.size) || 0));
    if (!out.some(x => x.url === f.url)) out.push({ url: f.url, name, size, thumb });
  }
  return { files: out };
}

// ===== ミッションの担当者・push ヘルパ =====

/**
 * ミッションの担当者 userId を解決する。
 * 実データでは複数担当 `assignees`（配列）が使われ、`assignee`（単数）は後方互換で
 * 残っているだけだが、どちらも書かれうるので両方見る。
 * @returns {string[]} 重複なしの userId 配列（担当者不在なら空）
 */
/** チャットの通知用：担当者（個人の割り当て ∪ ロールで割り当てたときはそのロールを持つメンバー） */
function _chatAssigneeIds(p, m) {
  const ids = new Set(_resolveAssigneeIds(m));
  if (m?.assignee?.type === 'role' && m.assignee.roleId) {
    for (const mem of p.members || []) {
      const roles = Array.isArray(mem.roles) && mem.roles.length ? mem.roles : [mem.role];
      if (roles.includes(m.assignee.roleId)) ids.add(mem.userId);
    }
  }
  return [...ids].filter(Boolean);
}

function _resolveAssigneeIds(m) {
  const ids = [];
  if (Array.isArray(m?.assignees)) ids.push(...m.assignees);
  if (m?.assignee?.type === 'user' && m.assignee.userId) ids.push(m.assignee.userId);
  return [...new Set(ids)].filter(Boolean);
}

/** 通知タップ時の遷移先。既存のディープリンク形式を再利用する */
function _missionUrl(eventId, missionId) {
  return `/m/${eventId}/${missionId}`;
}

// ===== 外部連携（Discord / Slack の Incoming Webhook）=====
// ★URL は event_webhooks（webhookStore）にだけ持つ秘密情報。CRDT・SSE・/api/data・公開データに載せない。
// ★どれも保存が成功した後に fire-and-forget で呼ぶ（中で必ず catch。本処理を止めない）。

/**
 * タスクの作成・完了を投稿する。
 * @param {'created'|'cleared'} type
 * @param {{ eventId, eventName, actorName, items: {id, title, assigneeIds?, dates?}[] }} o
 *   created は items を1通にまとめる。cleared は呼び出し側が1件ずつ呼ぶ
 */
async function _postMissionWebhook(type, { eventId, eventName, actorName, items }) {
  try {
    if (!items || items.length === 0) return;
    const doc = await webhookStore.get(eventId);
    if (!doc || doc.status !== 'ok') return;
    if (webhookStore.normalizeNotify(doc.notify)[type] !== true) return;

    const uids = [...new Set(items.flatMap(i => i.assigneeIds || []))];
    const users = uids.length ? await userStore.findManyByIds(uids) : [];
    const nameOf = new Map(users.map(u => [u.id, u.username]));
    const verb = type === 'created' ? '作成' : '完了';
    await webhookClient.send(eventId, {
      title:  `${actorName}さんがタスクを${verb}しました`,
      items:  items.map(i => ({
        title:     i.title || '(無題のタスク)',
        url:       `${doc.origin || ''}${_missionUrl(eventId, i.id)}`,
        assignees: (i.assigneeIds || []).map(id => nameOf.get(id)).filter(Boolean),
        deadline:  pushRules.missionDeadline({ dates: i.dates }),   // ★dates は未ソートで保存されている
      })),
      footer: eventName || '',
    });
  } catch (e) {
    console.error('[webhook] mission post error:', e.message);
  }
}

/**
 * ミッション関連の Web Push を送る（fire-and-forget）。
 * ★アプリ内通知（notifications）とは宛先が異なるため独立した経路にしている。
 *   例：完了時、アプリ内は全メンバーへ出すが push は管理者だけに鳴らす。
 * pushClient は VAPID 未設定なら no-op、送信失敗でも例外を投げない。
 */
function _sendMissionPush(userIds, eventId, missionId, title, body) {
  const ids = [...new Set(userIds || [])].filter(Boolean);
  if (ids.length === 0) return;
  pushClient.sendPushToUsers(ids, {
    title,
    body,
    url: _missionUrl(eventId, missionId),
    // 同じミッションの通知は積み上げず置き換える（tag があると renotify で鳴り直す）
    tag: `mission-${missionId}`,
  }).catch(e => console.error('[push] mission push error:', e.message));
}

/**
 * イベント単位の Web Push を送る（fire-and-forget）。ミッションに紐づかない通知用。
 * ★遷移先はイベントページ。ディープリンクはミッション用（/m/...）しか無いので、
 *   ここではルートへ送り、アプリ側の通常の復帰に任せる。
 */
function _sendEventPush(userIds, eventId, title, body, tagSuffix) {
  const ids = [...new Set(userIds || [])].filter(Boolean);
  if (ids.length === 0) return;
  pushClient.sendPushToUsers(ids, {
    title,
    body,
    url: '/',
    // 同じ種類の通知は積み上げず置き換える
    tag: `event-${eventId}-${tagSuffix}`,
  }).catch(e => console.error('[push] event push error:', e.message));
}

// ★参加申請の push を、同じイベント・同じ宛先に対して短時間で連投しないための間隔。
//   1人ずつ申請が届くたびに全管理者の端末が鳴るのを防ぐ。この時間内の2件目以降は
//   push を送らない（アプリ内通知は従来どおり毎回作られるので、取りこぼしはしない）。
const APPLIED_PUSH_INTERVAL_MS = 3 * 60 * 60 * 1000;   // 3時間

/**
 * 参加申請の push を送る（間隔ゲート付き）。
 * ★冪等性は push_dispatch_log の unique 制約に任せる（定期通知と同じ仕組み）。
 *   「送信前に insert して、取れた人にだけ送る」ので、同時に2件届いても二重に鳴らない。
 */
async function _sendMemberAppliedPush(managerIds, eventId, eventName, applicantName) {
  const ids = [...new Set(managerIds || [])].filter(Boolean);
  if (ids.length === 0) return;
  // 3時間ごとのバケツ番号をキーに混ぜる（同じバケツでは1回しか取れない）
  const bucket = Math.floor(Date.now() / APPLIED_PUSH_INTERVAL_MS);
  const winners = [];
  for (const uid of ids) {
    try {
      const ok = await pushDispatchLog.claim(`applied:${eventId}:${uid}:${bucket}`, {
        userId: uid, ruleId: 'member_applied', slot: 'event', dateJst: String(bucket),
      });
      if (ok) winners.push(uid);
    } catch (_) { /* ログの失敗で申請自体を止めない */ }
  }
  if (winners.length === 0) return;
  _sendEventPush(
    winners, eventId,
    'イベクリ',
    `「${eventName}」に参加申請したユーザーがいるよ。`,
    'applied',
  );
}

// ミッションの「内容変更」とみなすフィールド（管理者が編集モーダルで触る項目）。
// status / daysLeft / assignee / claimApplicants / individualClearedBy / clearFormat など
// 自動・完了フロー・専用通知のある項目は除外して、変更通知の誤発火を防ぐ。
const _MISSION_CONTENT_FIELDS = [
  'title', 'description', 'dates', 'tag', 'tags', 'priority', 'checklist',
  'selfClaim', 'claimMode', 'claimDeadline',
  'noInput', 'individualClear', 'announce', 'announceText',
];
function _missionContentChanged(prev, m) {
  return _MISSION_CONTENT_FIELDS.some(k =>
    JSON.stringify(prev[k] ?? null) !== JSON.stringify(m[k] ?? null));
}

/**
 * flat イベントの clearedData を submissions コレクションに分離して保存する。
 * - format === 'image' かつ content が dataURL の場合、R2 にアップロードして URL に置換。
 * - R2 未設定の場合はそのまま submissions に保存（dataURL のまま）。
 * - flat.clearedData を in-place で削除して返す（applyPatch に渡さないよう除外）。
 *
 * ★クライアントは保存のたびに全イベントの clearedData を丸ごと送ってくる
 *   （GET /api/data で受け取ったものをそのまま持っているため）。
 *   - **中身が変わっていない提出物は書かない。** 以前は毎回すべて書き直しており、
 *     イベント数 × 提出物数の書き込みが保存を遅くしていた
 *   - **書くときも本文まわりの項目だけ**（upsertSubmissionFields）。saveSubmission で
 *     丸ごと差し替えると、振り返り（struggle / solution / shareable）と山のオブジェクト
 *     （objectId / objectTier）が空に戻る。以前はそれで管理者が保存するたびに消えていた
 *     （2026-09-19 に発見・修正。消えた値は戻らない）。**saveSubmission に戻さないこと。**
 *
 * @param {string} projectId
 * @param {object} flat  クライアントから来たフラット形式イベント（変更あり）
 */
async function _extractClearedData(projectId, flat) {
  if (!flat.clearedData || typeof flat.clearedData !== 'object') return;
  const entries = Object.entries(flat.clearedData);
  if (entries.length === 0) { delete flat.clearedData; return; }

  // 変わったかどうかを比べるため、今の提出物を1回で読む
  const current = await submissionStore.getSubmissionsForProject(projectId);

  await Promise.all(entries.map(async ([missionId, submission]) => {
    if (!submission) return;
    let content = submission.content;
    // ★本文の上限（_submissionTooLong）。ここは 400 を返せないので、超えて伸ばした本文は書かずに今のまま残す
    if (typeof content === 'string' && _submissionTooLong(content, submission.format, current[missionId])) {
      console.warn(`[submission] too long, kept previous event=${projectId} key=${missionId}`);
      content = undefined;
    }

    // 画像 dataURL → R2 アップロード
    if (
      submission.format === 'image' &&
      typeof content === 'string' &&
      content.startsWith('data:') &&
      r2.isConfigured()
    ) {
      try {
        const ext = content.startsWith('data:image/png') ? 'png' : 'jpg';
        const key = `submissions/${projectId}/${missionId}_${r2.randomSuffix()}.${ext}`;
        content = await r2.uploadDataUrl(content, key);
      } catch (e) {
        console.error('[r2] submission upload error:', e.message);
        // R2 失敗時はそのまま保存（graceful degradation）
      }
    }

    // ★送られてきた項目だけを書く（undefined は「変更なし」。既存の値を空で潰さない）
    const fields = {
      content,
      // ★link は http(s) の URL のときだけ（それ以外は text）。/complete・PATCH …/submission と同じ規則
      format:      submission.format === undefined ? undefined : _submissionFormat(submission.format, content, projectId),
      // ★検証は _validateIncomingSubmissions が済ませている（不正なら保存前に 400）
      images:      submission.images === undefined ? undefined
                 : _sanitizeSubmissionImages(projectId, submission.images).images,
      files:       submission.files === undefined ? undefined
                 : _sanitizeSubmissionFiles(projectId, submission.files).files,
      title:       submission.title,
      timestamp:   submission.timestamp,
      submittedBy: submission.submittedBy,
    };
    const prev = current[missionId];
    // ★images は配列なので中身で比べる（=== だと毎回「変わった」になり全件書き直す）
    const same = (k) => (k === 'images' || k === 'files')
      ? JSON.stringify(fields[k]) === JSON.stringify(prev[k] || [])
      : fields[k] === prev[k];
    if (prev && Object.keys(fields).every(k => fields[k] === undefined || same(k))) return;

    await submissionStore.upsertSubmissionFields(projectId, missionId, fields);
  }));

  // CRDT には clearedData を渡さない（submissions コレクションで管理）
  delete flat.clearedData;
}

/**
 * イベントのフラット表現に submissions データをマージする。
 * クライアントは引き続き project.clearedData として受け取れる。
 *
 * @param {string} projectId
 * @param {object} flatProject  crdtToFlat() の結果（変更あり）
 */
/**
 * 提出物と、それが R2 に置いているファイルを消す（未完了に戻した・タスクを削除したとき）。
 * ★消すのは記録が先、ファイルは fire-and-forget（R2 の失敗で保存を止めない）。
 * ★消すファイルは `submissions/<eventId>/` の下だけ（ほかのイベントの物を消さない）。
 * @param {Object} subs  getSubmissionsForProject の結果（呼び出し側で読んだもの）
 * @param {string[]} keys  消す clearedData のキー
 */
async function _purgeSubmissions(eventId, subs, keys) {
  const targets = keys.filter(k => subs[k]);
  if (targets.length === 0) return;
  await submissionStore.deleteSubmissions(eventId, targets);
  for (const k of targets) {
    for (const url of submissionStore.storedUrlsOf(subs[k])) {
      const key = _r2KeyUnder(url, `submissions/${eventId}/`);
      if (key) {
        r2.deleteObject(key).catch(e => console.warn('[r2] purged submission delete warn:', e.message));
      }
    }
  }
}

/**
 * 保存の差分から「提出物を消すべきキー」を集める。
 *   - 完了 → 未完了に戻した：そのタスクの提出物
 *   - 個別完了の完了者から外れた人：`<mid>_u_<userId>`
 *   - タスクを削除した：そのタスクの提出物と、個別完了の全員分
 * ★判定はサーバーの差分で行う（クライアントが clearedData を消したかどうかは見ない）。
 *   以前はクライアントの手元から消すだけで、再読み込みすると古い提出内容が戻ってきていた。
 */
function _submissionKeysToPurge(prevMissionsMap, incomingMissions, missionDeletions, subs) {
  const keys = new Set();
  for (const m of incomingMissions || []) {
    const prev = prevMissionsMap[m.id];
    if (!prev) continue;
    if (prev.status === 'cleared' && (m.status || 'yet') !== 'cleared') keys.add(m.id);
    if (Array.isArray(prev.individualClearedBy) && Array.isArray(m.individualClearedBy)) {
      const now = new Set(m.individualClearedBy);
      for (const uid of prev.individualClearedBy) if (!now.has(uid)) keys.add(`${m.id}_u_${uid}`);
    }
  }
  for (const mid of missionDeletions || []) {
    keys.add(mid);
    for (const k of Object.keys(subs)) if (k.startsWith(`${mid}_u_`)) keys.add(k);
  }
  return [...keys];
}

async function _mergeSubmissions(projectId, flatProject) {
  const submissions = await submissionStore.getSubmissionsForProject(projectId);
  flatProject.clearedData = submissions;
}

// ===== 認証エンドポイント =====

// 新規登録
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const username = (req.body?.username ?? '').trim();
    const email    = (req.body?.email    ?? '').trim();
    const password =  req.body?.password ?? '';

    const errors = {};
    // ★username は任意。アカウント作成では表示名を OTP のあと（STEP 4）に聞くため、
    //   この時点ではまだ受け取っていない。未指定なら仮の名前を入れておき、
    //   STEP 4 の /api/account/change-username で本人が上書きする。
    if (username) { const e1 = validateUsername(username); if (e1) errors.username = e1; }
    const e2 = validateEmail(email);       if (e2) errors.email    = e2;
    const e3 = validatePassword(password); if (e3) errors.password = e3;
    if (Object.keys(errors).length) return res.status(400).json({ ok: false, errors });

    const emailLower = email.toLowerCase();
    if (await userStore.emailExists(emailLower)) {
      const existing = await userStore.findByEmail(emailLower);
      return res.status(409).json({
        ok: false,
        // Google で登録済みの場合はその旨を伝える（「登録できないが理由が分からない」を避ける）
        code: existing?.googleSub && !existing?.passwordHash ? 'google_account' : 'email_taken',
        errors: {
          email: existing?.googleSub && !existing?.passwordHash
            ? 'このメールアドレスは Google アカウントで登録済みです。「Googleではじめる」からログインしてください'
            : 'このメールアドレスは既に登録されています',
        },
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const id = crypto.randomBytes(8).toString('hex');
    const user = {
      id,
      username: username || await generateTempUsername(),
      emailLower, passwordHash,
      isVerified: false,
      createdAt: Date.now(),
      // メール経由は表示名（STEP 4）から聞く
      onboarding: newOnboarding('step4'),
      ...(pickConsent(req.body) || {}),
    };
    await userStore.insert(user);

    await attachSession(res, id);
    res.json({ ok: true, user: userPublic(user) });
  } catch (e) {
    console.error('register error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 認証コード再送
app.post('/api/auth/resend-verification', otpLimiter, requireAuth, async (req, res) => {
  try {
    if (req.user.isVerified) return res.json({ ok: true, alreadyVerified: true });

    // ユーザー単位の再送クールダウン（連打とメール爆撃の防止）
    const wait = otpResendWaitMs(req.user);
    if (wait > 0) {
      return res.status(429).json({
        ok: false, code: 'cooldown',
        retryAfterSec: Math.ceil(wait / 1000),
        error: `再送はしばらく待ってからお試しください`,
      });
    }

    const code = await setVerificationOtp(req.user, 'verify');
    await userStore.update(req.user.id, { otp: req.user.otp });
    const mail = await sendOtpEmail(req.user.emailLower, code, '新規登録');
    res.json({
      ok: true,
      devCode: mail.devCode,
      mailError: mail.ok ? null : mail.error,
      cooldownSec: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
    });
  } catch (e) {
    console.error('resend-verification error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メール認証コード照合
app.post('/api/auth/verify-email', otpLimiter, requireAuth, async (req, res) => {
  try {
    const code = String(req.body?.code ?? '').trim();
    if (req.user.isVerified) return res.json({ ok: true, alreadyVerified: true });
    const r = await consumeOtp(req.user, 'verify', code);
    // code を返してクライアントで「期限切れ」と「不一致」を出し分けられるようにする
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error, code: r.code, triesLeft: r.triesLeft });
    req.user.isVerified = true;
    delete req.user.otp;
    await userStore.update(req.user.id, { isVerified: true, otp: null });
    const inv = await consumeInviteCookieIfAny(req, res, req.user);
    res.json({
      ok: true,
      user:             userPublic(req.user),
      pendingEventId:   inv?.eventId       || null,
      pendingApproval:  inv?.pending       ?? false,
      pendingEventName: inv?.eventName     || null,
      needsJoinConfirm: inv?.needsJoinConfirm ?? false,
      inviteToken:      inv?.inviteToken   || null,
    });
  } catch (e) {
    console.error('verify-email error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// アカウント作成中のメールアドレス変更。
//
// ★これが無いと、STEP 3 で「メールアドレスを変更する」を押した人が
//   STEP 1 に戻って別のメールで登録し直し、アカウントが二重にできてしまう。
//   キャリアメールや学校ドメインは弾かれることがあるので、逃げ道自体は必須。
//
// 未認証（isVerified:false）のときだけ許可する。この状態はどちらのアドレスの
// 所有も証明されていないので、差し替えてもセキュリティ上の後退にならない。
// 認証済みユーザーの変更は従来どおり /api/account/change-email/*（新旧両方に OTP）を使う。
app.post('/api/auth/change-signup-email', otpLimiter, requireAuth, async (req, res) => {
  try {
    if (req.user.isVerified) {
      return res.status(400).json({ ok: false, code: 'already_verified', error: '認証済みのため、この方法では変更できません' });
    }
    const email = String(req.body?.email ?? '').trim();
    const err = validateEmail(email);
    if (err) return res.status(400).json({ ok: false, errors: { email: err } });

    const emailLower = email.toLowerCase();
    if (emailLower === req.user.emailLower) {
      return res.status(400).json({ ok: false, errors: { email: '現在と同じメールアドレスです' } });
    }
    if (await userStore.emailExists(emailLower, req.user.id)) {
      return res.status(409).json({ ok: false, code: 'email_taken', errors: { email: 'このメールアドレスは既に登録されています' } });
    }

    req.user.emailLower = emailLower;
    const code = await setVerificationOtp(req.user, 'verify');
    await userStore.update(req.user.id, { emailLower, otp: req.user.otp });

    const mail = await sendOtpEmail(emailLower, code, '新規登録');
    res.json({
      ok: true,
      user: userPublic(req.user),
      devCode: mail.devCode,
      mailError: mail.ok ? null : mail.error,
      cooldownSec: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
    });
  } catch (e) {
    console.error('change-signup-email error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ログイン
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const email    = String((req.body?.email ?? req.body?.identifier ?? '')).trim();
    const password =  req.body?.password ?? '';
    if (!email || !password) return res.status(400).json({ ok: false, error: 'メールアドレスとパスワードを入力してください' });

    const emailLower = email.toLowerCase();
    const user = await userStore.findByEmail(emailLower);

    const hashToCompare = user?.passwordHash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalida';
    let ok = false;
    try { ok = await bcrypt.compare(password, hashToCompare); } catch (_) {}
    if (!user || !ok) return res.status(401).json({ ok: false, error: 'メールアドレスまたはパスワードが違います' });

    await attachSession(res, user.id);
    const inv = await consumeInviteCookieIfAny(req, res, user);
    res.json({
      ok: true,
      user:             userPublic(user),
      pendingEventId:   inv?.eventId       || null,
      pendingApproval:  inv?.pending       ?? false,
      pendingEventName: inv?.eventName     || null,
      needsJoinConfirm: inv?.needsJoinConfirm ?? false,
      inviteToken:      inv?.inviteToken   || null,
    });
  } catch (e) {
    console.error('login error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 公開設定（Google Client ID など）
app.get('/api/config', (req, res) => {
  res.json({
    ok: true,
    googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    googleEnabled:  !!googleAuthClient,
    // 外部サイト（公開ページ）の本番の URL（2026-11-07。指示書B §4-6）。★新しい環境変数は足さず、
    //   PUBLIC_SITE_ORIGINS の「localhost でない最初の値」を使う。無ければ null（アーカイブのメニューに「リンクをコピー」を出さない）
    publicSiteUrl: _publicSiteUrl(),
    // 引き継ぎリンク（作成フローの STEP 7）を受け付ける外部サイトのオリジン（2026-11-11。指示書C）。
    //   ★PUBLIC_SITE_ORIGINS そのもの。これ以外のホストのリンクはクライアントが弾く
    publicSiteOrigins: [...PUBLIC_SITE_ORIGINS],
  });
});

// Google サインイン
// iOS(WebKit/ITP) では XHR レスポンスの Set-Cookie が保存されないため、クライアントは
// トップレベルのフォーム POST（application/x-www-form-urlencoded）で送ってくる。その場合は
// JSON ではなくリダイレクトで応答し、Cookie を first-party のトップレベル遷移で保存させる。
app.post('/api/auth/google', authLimiter, _formBody, async (req, res) => {
  const isFormPost = !!req.is('application/x-www-form-urlencoded');
  const fail = (status, code, jsonError) => {
    if (isFormPost) return res.redirect(`/?gerror=${code}`);
    return res.status(status).json({ ok: false, error: jsonError });
  };
  try {
    if (!googleAuthClient) {
      return fail(503, 'config', 'Google サインインは設定されていません');
    }
    const credential = String(req.body?.credential || '');
    if (!credential) return fail(400, 'nocred', 'credential が必要です');

    let payload = null;
    try {
      const ticket = await googleAuthClient.verifyIdToken({
        idToken: credential, audience: process.env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch (e) {
      console.error('[google-signin] ID トークン検証失敗:', e?.message);
      return fail(401, 'verify', 'Google ID トークンの検証に失敗しました');
    }

    if (!payload?.email) return fail(400, 'email', 'Google アカウントのメールアドレスが取得できませんでした');
    if (payload.email_verified === false) return fail(400, 'email', 'Google アカウントのメールアドレスが未認証です');

    const email     = String(payload.email).toLowerCase().trim();
    const googleSub = String(payload.sub);

    let pictureUrl = payload.picture || null;
    if (pictureUrl) pictureUrl = pictureUrl.replace(/=s\d+-c$/, '=s256-c');

    let user = await userStore.findByEmailOrGoogleSub(email, googleSub);

    // 規約同意は STEP 0 で取っている。JSON 経路・iOS のフォーム POST 経路の
    // どちらも body に consentVersion を載せてくるので、同じ関数で拾う。
    const consent = pickConsent(req.body);

    if (user) {
      // ★メールで見つかったアカウントが別の Google アカウントに紐づいていたら断る（2026-10-28）
      if (user.googleSub && user.googleSub !== googleSub) {
        return fail(409, 'conflict', 'このメールアドレスは別の Google アカウントに紐づいています');
      }
      const updates = {};
      if (!user.googleSub) updates.googleSub = googleSub;
      // ★メール未確認のままのパスワード付きアカウント＝持ち主か確かめられていない（他人が先に登録しえた）。
      //   そのまま紐づけると先に登録した人のパスワードとログインが生き続け、乗っ取られる（2026-10-28）。
      //   パスワードを外し、今あるログインをすべて切ってから紐づける（パスワードはリセットで付け直せる）
      const unproven = user.isVerified !== true && !!user.passwordHash;
      if (unproven) {
        updates.passwordHash = null;
        updates.otp = null;
        updates.passwordReset = null;
        await sessionStore.deleteAllForUser(user.id);
        eventBus.disconnect(r => r.__userId === user.id);
      }
      updates.isVerified = true;
      // 既に同意記録があれば上書きしない（初回同意の日時を保つ）
      if (consent && !user.consentVersion) Object.assign(updates, consent);
      if (pictureUrl && (!user.avatarUrl || !String(user.avatarUrl).startsWith('data:'))) {
        updates.avatarUrl = pictureUrl;
      }
      await userStore.update(user.id, updates);
      user = { ...user, ...updates };
    } else {
      let base = String(payload.name || email.split('@')[0] || 'user').trim();
      base = base.replace(/[^\p{L}\p{N}_\-]/gu, '').slice(0, 18) || 'user';
      // ユーザー名衝突回避（MongoDB で都度チェック）
      let username = base;
      let n = 1;
      while (true) {
        // ユーザー名の重複チェック（username フィールドで検索）
        const taken = await getDb().collection('users').countDocuments({ username }, { limit: 1 });
        if (!taken) break;
        username = `${base}_${n}`;
        n++;
      }
      user = {
        id: crypto.randomBytes(8).toString('hex'),
        username, emailLower: email,
        passwordHash: null, googleSub,
        isVerified: true,
        avatarUrl: pictureUrl,
        createdAt: Date.now(),
        // Google は表示名とアバターが Google 側から埋まるので STEP 4・5 を飛ばす
        onboarding: newOnboarding('step6'),
        ...(consent || {}),
      };
      await userStore.insert(user);
    }

    await attachSession(res, user.id);
    // ★iOS(フォーム POST) では招待 Cookie を**消費しない**（2026-10-01 に修正）。
    //   トップレベル遷移なのでレスポンスの JSON は誰も読まない。ここで消費すると
    //   Cookie が消え、`/` に戻ったあとの `/api/auth/me` が招待を読めず、
    //   **参加申請フォームに一度も到達できなかった**（「アプリ(/)に戻すと me が
    //   Cookie を読む」という前のコメントは、消費したあとなので成り立っていなかった）。
    if (isFormPost) {
      return res.redirect('/');
    }

    const inv = await consumeInviteCookieIfAny(req, res, user);

    res.json({
      ok: true,
      user:             userPublic(user),
      pendingEventId:   inv?.eventId       || null,
      pendingApproval:  inv?.pending       ?? false,
      pendingEventName: inv?.eventName     || null,
      needsJoinConfirm: inv?.needsJoinConfirm ?? false,
      inviteToken:      inv?.inviteToken   || null,
    });
  } catch (e) {
    console.error('google-signin error:', e);
    if (isFormPost) return res.redirect('/?gerror=server');
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ログアウト
app.post('/api/auth/logout', async (req, res) => {
  try {
    const raw = req.signedCookies[SESSION_COOKIE];
    if (raw && raw.includes('.')) {
      const token = raw.split('.')[1];
      await sessionStore.deleteByToken(token);
      if (token) eventBus.disconnect(r => r.__sessionToken === token);
    }
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  } catch (e) {
    console.error('logout error:', e);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  }
});

// セッション確認
app.get('/api/auth/me', async (req, res) => {
  try {
    const raw = req.signedCookies[SESSION_COOKIE];
    if (!raw || !raw.includes('.')) return res.json({ ok: true, user: null });

    const [userId, token] = raw.split('.');
    const sess = await sessionStore.findByToken(token);
    if (!sess || sess.userId !== userId || sess.expiresAt < Date.now()) {
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      return res.json({ ok: true, user: null });
    }
    const user = await userStore.findById(userId);
    if (!user) {
      res.clearCookie(SESSION_COOKIE, { path: '/' });
      return res.json({ ok: true, user: null });
    }
    // ★このエンドポイントは requireAuth を通らない（独自にセッションを読む）ため、
    //   最終アクティビティの記録をここでも行う。アプリ起動時に必ず呼ばれる＝
    //   「アプリを開いた」ことの最も確実な指標なので、記録から漏らさない。
    _touchLastSeen(user);

    const inv = await consumeInviteCookieIfAny(req, res, user);
    res.json({
      ok: true,
      user:             userPublic(user),
      pendingEventId:   inv?.eventId       || null,
      pendingApproval:  inv?.pending       ?? false,
      pendingEventName: inv?.eventName     || null,
      needsJoinConfirm: inv?.needsJoinConfirm ?? false,
      inviteToken:      inv?.inviteToken   || null,
    });
  } catch (e) {
    console.error('GET /api/auth/me error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== アカウント設定 =====

// ユーザー名変更
app.post('/api/account/change-username', requireAuth, async (req, res) => {
  try {
    const newName = (req.body?.username ?? '').trim();
    const e1 = validateUsername(newName);
    if (e1) return res.status(400).json({ ok: false, errors: { username: e1 } });
    if (newName === req.user.username) return res.json({ ok: true, user: userPublic(req.user) });
    await userStore.update(req.user.id, { username: newName });
    req.user.username = newName;
    res.json({ ok: true, user: userPublic(req.user) });
  } catch (e) {
    console.error('change-username error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メールアドレス変更：コード送信
app.post('/api/account/change-email/request', requireAuth, async (req, res) => {
  try {
    const newEmail = (req.body?.email ?? '').trim();
    const e1 = validateEmail(newEmail);
    if (e1) return res.status(400).json({ ok: false, errors: { email: e1 } });

    const newLower = newEmail.toLowerCase();
    if (newLower === req.user.emailLower)
      return res.status(400).json({ ok: false, errors: { email: '現在のメールアドレスと同じです' } });
    if (await userStore.emailExists(newLower, req.user.id))
      return res.status(409).json({ ok: false, errors: { email: 'このメールアドレスは既に登録されています' } });

    const password = req.body?.password ?? '';
    if (!password) return res.status(400).json({ ok: false, errors: { password: '現在のパスワードを入力してください' } });
    const okPw = await bcrypt.compare(password, req.user.passwordHash);
    if (!okPw) return res.status(401).json({ ok: false, errors: { password: 'パスワードが違います' } });

    const code = await setVerificationOtp(req.user, 'changeEmail', { pendingEmail: newLower });
    await userStore.update(req.user.id, { otp: req.user.otp });
    const mail = await sendOtpEmail(newLower, code, 'メールアドレス変更');
    res.json({ ok: true, devCode: mail.devCode, mailError: mail.ok ? null : mail.error });
  } catch (e) {
    console.error('change-email/request error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メールアドレス変更：コード照合 → 適用
app.post('/api/account/change-email/confirm', requireAuth, async (req, res) => {
  try {
    const code = String(req.body?.code ?? '').trim();
    const r = await consumeOtp(req.user, 'changeEmail', code);
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });

    const newLower = r.otp.pendingEmail;
    if (!newLower) {
      await userStore.update(req.user.id, { otp: null });
      return res.status(400).json({ ok: false, error: '保留中の変更が見つかりません' });
    }
    if (await userStore.emailExists(newLower, req.user.id)) {
      await userStore.update(req.user.id, { otp: null });
      return res.status(409).json({ ok: false, error: 'このメールアドレスは既に登録されています' });
    }

    await userStore.update(req.user.id, { emailLower: newLower, isVerified: true, otp: null });
    req.user.emailLower = newLower;
    req.user.isVerified = true;
    res.json({ ok: true, user: userPublic(req.user) });
  } catch (e) {
    console.error('change-email/confirm error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// パスワード変更：コード送信
app.post('/api/account/change-password/request', requireAuth, async (req, res) => {
  try {
    const currentPassword = req.body?.currentPassword ?? '';
    const newPassword     = req.body?.newPassword     ?? '';

    const errors = {};
    if (!currentPassword) errors.currentPassword = '現在のパスワードを入力してください';
    const eNew = validatePassword(newPassword);
    if (eNew) errors.newPassword = eNew;
    if (Object.keys(errors).length) return res.status(400).json({ ok: false, errors });

    const okCur = await bcrypt.compare(currentPassword, req.user.passwordHash);
    if (!okCur) return res.status(401).json({ ok: false, errors: { currentPassword: '現在のパスワードが違います' } });
    if (currentPassword === newPassword) return res.status(400).json({ ok: false, errors: { newPassword: '現在のパスワードと同じです' } });

    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    const code = await setVerificationOtp(req.user, 'changePassword', { pendingPasswordHash: newHash });
    await userStore.update(req.user.id, { otp: req.user.otp });
    const mail = await sendOtpEmail(req.user.emailLower, code, 'パスワード変更');
    res.json({ ok: true, devCode: mail.devCode, mailError: mail.ok ? null : mail.error });
  } catch (e) {
    console.error('change-password/request error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// パスワード変更：コード照合 → 適用
app.post('/api/account/change-password/confirm', requireAuth, async (req, res) => {
  try {
    const code = String(req.body?.code ?? '').trim();
    const r = await consumeOtp(req.user, 'changePassword', code);
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });

    const newHash = r.otp.pendingPasswordHash;
    if (!newHash) {
      await userStore.update(req.user.id, { otp: null });
      return res.status(400).json({ ok: false, error: '保留中の変更が見つかりません' });
    }

    const raw = req.signedCookies[SESSION_COOKIE];
    const currentToken = (raw && raw.includes('.')) ? raw.split('.')[1] : null;
    if (currentToken) {
      await sessionStore.deleteAllExceptToken(req.user.id, currentToken);
      eventBus.disconnect(r => r.__userId === req.user.id && r.__sessionToken !== currentToken);
    }
    await userStore.update(req.user.id, { passwordHash: newHash, otp: null });
    res.json({ ok: true });
  } catch (e) {
    console.error('change-password/confirm error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// アバター変更
// オンボーディングの1問1保存。
// body 例: { step:'step6', completed:true, acquisitionChannel:'friend' }
//   step      … 今いるステップ。次の currentStep はサーバー側で決める
//   completed … true なら completedSteps に加える（スキップ時は false）
//   その他    … pickOnboardingFields のホワイトリストに載っているものだけ保存
app.patch('/api/account/onboarding', requireAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const step = String(body.step || '');

    // ★step を省略した場合は「回答だけ更新」する（onboarding の進行は動かさない）。
    //   通知の意向はオンボーディング完了後の HOME でも聞くため、
    //   ステップ進行と切り離して保存できる必要がある。
    if (!step) {
      const fields = pickOnboardingFields(body);
      if (Object.keys(fields).length === 0) {
        return res.status(400).json({ ok: false, error: 'no_fields' });
      }
      await userStore.update(req.user.id, fields);
      Object.assign(req.user, fields);
      return res.json({ ok: true, user: userPublic(req.user) });
    }

    if (!ONBOARDING_STEPS.includes(step)) {
      return res.status(400).json({ ok: false, error: 'invalid_step', validSteps: ONBOARDING_STEPS });
    }

    const ob = req.user.onboarding || newOnboarding(step);
    const completedSteps = new Set(ob.completedSteps || []);
    if (body.completed) completedSteps.add(step);
    // スキップした項目は completedSteps に入れない（後日プロフィール完成度として回収できる）
    else                completedSteps.delete(step);

    const idx  = ONBOARDING_STEPS.indexOf(step);
    const next = ONBOARDING_STEPS[Math.min(idx + 1, ONBOARDING_STEPS.length - 1)];
    const done = step === 'complete';

    const fields = {
      ...pickOnboardingFields(body),
      onboarding: {
        currentStep:    done ? 'complete' : next,
        completedSteps: [...completedSteps],
        completedAt:    done ? Date.now() : (ob.completedAt || null),
      },
    };

    await userStore.update(req.user.id, fields);
    Object.assign(req.user, fields);
    res.json({ ok: true, user: userPublic(req.user) });
  } catch (e) {
    console.error('PATCH /api/account/onboarding error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== アカウント削除（退会）=====
//
// プライバシーポリシー第7項・第10項、利用規約第16条に対応する。
// 「アカウントの削除は設定画面からも行える」と明記しているため、この導線が実体。
//
// ★所属イベントの扱い（ポリシー第7項の記載と揃えること）:
//   - 自分がオーナーで他にメンバーがいない → イベントごと完全削除（残骸を残さない）
//   - 自分がオーナーで他にメンバーがいる   → オーナーを引き継いでイベントは残す
//     （「他のメンバーの利用のために残ることがあります」に対応）
//   - 自分がオーナーでない                 → members から自分を外すだけ
//
// ★新しいコレクションを足したら、ここの消去にも追加すること
//   （イベント削除の後始末と対になっている。CLAUDE.md「イベント削除時のデータ消去」参照）
app.delete('/api/account', requireAuth, async (req, res) => {
  const userId = req.user.id;
  try {
    const events = await eventStore.listEventsForUser(userId);
    const summary = { eventsDeleted: 0, eventsTransferred: 0, eventsLeft: 0 };

    for (const p of events) {
      const others = (p.members || []).filter(m => m.userId !== userId);
      const isOwner = p.ownerId === userId;

      if (isOwner && others.length === 0) {
        // 誰も使っていないイベント → 関連データごと完全に消す
        // （R2 の提出画像は実体が残るため、submissions を消す前に逆引きして削除する）
        try {
          const subs = await submissionStore.getSubmissionsForProject(p.id);
          for (const mid of Object.keys(subs)) {
            // ★images・旧形式の画像・添付ファイルをすべて消す（submissionStore.storedUrlsOf）
            for (const url of submissionStore.storedUrlsOf(subs[mid])) {
              const key = _r2KeyUnder(url, `submissions/${p.id}/`);
              if (key) r2.deleteObject(key).catch(e => console.warn('[r2] submission image delete warn:', e.message));
            }
          }
        } catch (e) { console.warn('[account-delete] R2 cleanup warn:', e.message); }

        // ヘッダー画像（イベントの項目。提出物ではないので上の後始末に入らない）
        const headerKey = _r2KeyUnder(p.fields?.headerImage?.v, `submissions/${p.id}/`);
        if (headerKey) r2.deleteObject(headerKey).catch(e => console.warn('[r2] header image delete warn:', e.message));
        await eventStore.deleteEvent(p.id);
        await submissionStore.deleteAllForProject(p.id);
        await notifStore.deleteByEventId(p.id);
        await eventLogStore.deleteByProject(p.id);
        await inviteStore.deleteForProject(p.id);
        await chatStore.deleteAllForEvent(p.id);
        await webhookStore.remove(p.id);   // 外部連携（Discord / Slack の URL）も残さない
        await exploreStore.deleteForEvent(p.id);   // 公開ページのいいね・コメント
        eventBus.broadcast(p.id, 'eventDeleted', { eventId: p.id });
        eventBus.closeChannel(p.id);
        summary.eventsDeleted++;
        continue;
      }

      // 他のメンバーがいる → 自分を外す。オーナーなら引き継ぐ
      p.members = others;
      if (isOwner) {
        // 引き継ぎ先は「管理者権限を持つ最古参」→ いなければ「最古参」
        const roles = eventStore.getRoles(p);
        const canManageIds = new Set(roles.filter(r => r.canManage).map(r => r.id));
        const sorted = [...others].sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
        const heir = sorted.find(m =>
          (eventStore.getMemberRoleIds(p, m.userId) || []).some(rid => canManageIds.has(rid))
        ) || sorted[0];

        p.ownerId = heir.userId;
        // owner ロールも移す（owner は付け外し禁止の特別ロールなので明示的に付け替える）。
        // ★setMemberRoleIds は roles[0] を後方互換の role にコピーするため、owner を先頭に置く。
        const heirRoles = (eventStore.getMemberRoleIds(p, heir.userId) || []).filter(r => r !== 'owner');
        eventStore.setMemberRoleIds(p, heir.userId, ['owner', ...heirRoles]);

        await eventStore.saveEvent(p);
        eventBus.broadcast(p.id, 'memberLeft', { eventId: p.id, userId });
        eventBus.revoke(p.id, userId);
        logServerEvent(p.id, heir.userId, 'owner_transferred', { from: userId, reason: 'account_deleted' });
        summary.eventsTransferred++;
      } else {
        await eventStore.saveEvent(p);
        eventBus.broadcast(p.id, 'memberLeft', { eventId: p.id, userId });
        eventBus.revoke(p.id, userId);
        logServerEvent(p.id, userId, 'member_left', { reason: 'account_deleted' });
        summary.eventsLeft++;
      }
    }

    // アバター画像（R2 にある場合のみ。data: URL や Google の picture は対象外）
    const avatarKey = _r2KeyUnder(req.user.avatarUrl, `avatars/${req.user.id}_`);
    if (avatarKey) r2.deleteObject(avatarKey).catch(e => console.warn('[r2] avatar delete warn:', e.message));

    // ★アンケート回答だけは匿名化して残す（サービス改善の集計に使うため）。
    //   userId・メール・表示名・招待元イベントは持ち越さない（lib/surveyStore.js 参照）。
    //   失敗しても退会自体は止めない。
    try {
      await surveyStore.saveAnonymized(req.user);
    } catch (e) {
      console.warn('[account-delete] アンケートの保存に失敗:', e.message);
    }

    // ユーザーに紐づくデータを消去
    await pushStore.deleteByUserId(userId);
    await exploreStore.deleteForUser(userId);   // 公開ページのいいね・コメント（退会したら消す。2026-11-12 ユーザー決定）
    await notifStore.clearAll(userId);
    await eventLogStore.deleteByUser(userId);
    await sessionStore.deleteAllForUser(userId);
    eventBus.disconnect(r => r.__userId === userId);
    await userStore.remove(userId);

    res.clearCookie(SESSION_COOKIE, { path: '/' });
    console.log(`[account-delete] user=${userId} ${JSON.stringify(summary)}`);
    res.json({ ok: true, summary });
  } catch (e) {
    console.error('DELETE /api/account error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// プリセットアバターのファイル名ホワイトリスト。
// ★クライアントから任意のパスや外部 URL を avatarUrl に書かせないため、
//   受け取るのは ID だけにして、パスはサーバー側で組み立てる。
//   public/images/avatar/ に画像を足したらここにも追加する。
const AVATAR_PRESETS = Object.freeze(
  Array.from({ length: 10 }, (_, i) => `preset-avatar-${String(i + 1).padStart(2, '0')}`),
);
const AVATAR_PRESET_DIR = '/images/avatar';

app.get('/api/account/avatar-presets', (_req, res) => {
  res.json({
    ok: true,
    presets: AVATAR_PRESETS.map(id => ({ id, url: `${AVATAR_PRESET_DIR}/${id}.png` })),
  });
});

app.post('/api/account/change-avatar', requireAuth, async (req, res) => {
  try {
    // プリセット選択（アップロードではなく ID 指定）
    const presetId = String(req.body?.presetId || '');
    if (presetId) {
      if (!AVATAR_PRESETS.includes(presetId)) {
        return res.status(400).json({ ok: false, error: 'invalid_preset' });
      }
      // 旧アバターが R2 にあれば消す（プリセットへ切り替えると参照されなくなるため）
      const oldKey = _r2KeyUnder(req.user.avatarUrl, `avatars/${req.user.id}_`);
      if (oldKey) r2.deleteObject(oldKey).catch(e => console.warn('[r2] old avatar delete warn:', e.message));
      const avatarUrl = `${AVATAR_PRESET_DIR}/${presetId}.png`;
      await userStore.update(req.user.id, { avatarUrl });
      req.user.avatarUrl = avatarUrl;
      return res.json({ ok: true, user: userPublic(req.user) });
    }

    const dataUrl = String(req.body?.dataUrl || '');
    if (!dataUrl) {
      // 旧 R2 アバターがあれば削除
      const oldKey = _r2KeyUnder(req.user.avatarUrl, `avatars/${req.user.id}_`);
      if (oldKey) r2.deleteObject(oldKey).catch(e => console.warn('[r2] avatar delete warn:', e.message));
      await userStore.update(req.user.id, { avatarUrl: null });
      req.user.avatarUrl = null;
      return res.json({ ok: true, user: userPublic(req.user) });
    }
    if (dataUrl.length > AVATAR_MAX_BYTES) {
      return res.status(400).json({ ok: false, error: 'image_too_large' });
    }
    // ★頭だけでなく全体を確かめる（base64 の文字だけ）。R2 が無い環境では文字列のまま
    //   avatarUrl に入り、<img src> に埋め込まれるため、" などを通すとスクリプトが動く（2026-10-27 の監査）
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) {
      return res.status(400).json({ ok: false, error: 'invalid_image' });
    }

    let avatarUrl = dataUrl;
    if (r2.isConfigured()) {
      // R2 にアップロードして URL に置換
      const ext = dataUrl.startsWith('data:image/png') ? 'png' : 'jpg';
      const key = `avatars/${req.user.id}_${r2.randomSuffix()}.${ext}`;
      avatarUrl = await r2.uploadDataUrl(dataUrl, key);
      // 旧アバターを削除（エラーは無視）
      const oldKey = _r2KeyUnder(req.user.avatarUrl, `avatars/${req.user.id}_`);
      if (oldKey) r2.deleteObject(oldKey).catch(e => console.warn('[r2] old avatar delete warn:', e.message));
    }

    await userStore.update(req.user.id, { avatarUrl });
    req.user.avatarUrl = avatarUrl;
    res.json({ ok: true, user: userPublic(req.user) });
  } catch (e) {
    console.error('change-avatar error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== Web Push（購読管理）=====
// SSE（/api/events）は「開いている間のリアルタイム同期」、push は「閉じている間の呼び戻し」。
// 役割が違うので両方併存させる。SSE 側には手を入れない。

// 公開鍵の配布。クライアントに鍵をハードコードしないためのエンドポイント。
// 認証不要（公開鍵なので秘密ではない）。未設定なら enabled:false を返す。
app.get('/api/push/vapid-public-key', (_req, res) => {
  const publicKey = process.env.VAPID_PUBLIC_KEY || null;
  res.json({ ok: true, enabled: !!publicKey, publicKey });
});

app.post('/api/push/subscribe', requireAuth, async (req, res) => {
  try {
    const saved = await pushStore.saveSubscription(
      req.user.id, req.body, req.get('User-Agent') || '',
    );
    if (!saved) return res.status(400).json({ ok: false, error: 'invalid_subscription' });
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /api/push/subscribe error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
  try {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string' || !endpoint) return res.status(400).json({ ok: false, error: 'endpoint required' });
    await pushStore.deleteOwnByEndpoint(req.user.id, endpoint);
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /api/push/unsubscribe error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 運営者（環境変数 OPS_USER_IDS に並べた userId）だけが使える操作の判定。未設定なら誰も通さない。
// ★「イベントの管理者」で絞らないこと（イベントを作れば誰でも管理者になれる。2026-10-28 に修正）。
// ★IS_DEV や isLocalRequest で通さないこと（NODE_ENV の設定漏れ・X-Forwarded-Host で誰でも通る）
const OPS_USER_IDS = new Set(String(process.env.OPS_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean));
function _isOpsUser(req) { return !!req.user && OPS_USER_IDS.has(req.user.id); }

// ===== 運営の読み取り専用オブザーバー（ゴースト）=====
// ★evecredeveloper のような運営アカウントが、テストユーザーの動きを調べるために
//   「自分たち以外が作った全イベント」を**読み取りだけ**できるようにする（2026-11-10）。
// ★members を一切さわらないので、相手にはオブザーバーの存在が分からない
//   （イベント管理に出ない・人数に数えない・通知や SSE の宛先にならない）。
// ★書き込み系は全エンドポイントが isMember / canManage を要求する。オブザーバーは
//   メンバーではないので、追加・編集・完了・チャット送信はすべてサーバーが 403 で弾く。
//   ★この経路で「読める」口を増やすときは、必ず読み取り（GET）だけにすること。
// 設定はメールで持ち、起動時に userId へ解決する（_resolveObserverIds）。
//   DEV_OBSERVER_EMAILS          … オブザーバー本人（複数可・カンマ区切り）
//   DEV_OBSERVER_EXCLUDE_EMAILS  … 見せないオーナー（運営自身のアカウント。この人たちのイベントは出さない）
const _observerEmails = String(process.env.DEV_OBSERVER_EMAILS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const _observerExcludeEmails = String(process.env.DEV_OBSERVER_EXCLUDE_EMAILS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
let OBSERVER_USER_IDS      = new Set();  // オブザーバー本人の userId
let OBSERVER_EXCLUDE_IDS   = new Set();  // 見せないオーナーの userId
async function _resolveObserverIds() {
  OBSERVER_USER_IDS    = new Set();
  OBSERVER_EXCLUDE_IDS = new Set();
  for (const email of _observerEmails) {
    const u = await userStore.findByEmail(email).catch(() => null);
    if (u) OBSERVER_USER_IDS.add(u.id);
    else console.warn(`[observer] DEV_OBSERVER_EMAILS: ${email} のユーザーが見つかりません`);
  }
  for (const email of _observerExcludeEmails) {
    const u = await userStore.findByEmail(email).catch(() => null);
    if (u) OBSERVER_EXCLUDE_IDS.add(u.id);
  }
  // ★オブザーバー本人のイベントも「見せない側」に含める（自分のイベントは通常経路で出る）
  for (const id of OBSERVER_USER_IDS) OBSERVER_EXCLUDE_IDS.add(id);
  if (OBSERVER_USER_IDS.size > 0) {
    console.log(`👁  観察アカウント: ${OBSERVER_USER_IDS.size}人 / 除外オーナー: ${OBSERVER_EXCLUDE_IDS.size}人`);
  }
}
function _isObserver(req) { return !!req.user && OBSERVER_USER_IDS.has(req.user.id); }
/** そのユーザーが、このイベントにオブザーバーとして（メンバーでなく）アクセスしているか＝ゴースト閲覧 */
function _isObserverFor(user, event) {
  return !!user && OBSERVER_USER_IDS.has(user.id)
    && !eventStore.isMember(event, user.id)
    && !OBSERVER_EXCLUDE_IDS.has(event?.ownerId);
}

// 定期通知の手動実行（検証用）。
// ★無認証で公開しない。requireAuth に加えて、運営者（_isOpsUser）に限定する。
//   全ユーザー宛てに送れ、dryRun でも宛先の名前と文面が返るため。
//   dryRun を既定にしてあり、実際に送るには明示的に dryRun:false を渡す必要がある。
app.post('/api/push/run-slot', requireAuth, async (req, res) => {
  try {
    if (!_isOpsUser(req)) return res.status(403).json({ ok: false, error: 'forbidden' });

    const slot = String(req.body?.slot || '');
    if (!pushRules.activeSlots().includes(slot)) {
      return res.status(400).json({ ok: false, error: 'invalid_slot', validSlots: pushRules.activeSlots() });
    }
    // 既定は dryRun（明示的に false を渡したときだけ実送信）
    const dryRun = req.body?.dryRun !== false;
    const dateJst = req.body?.date ? String(req.body.date) : null;
    if (dateJst && !/^\d{4}-\d{2}-\d{2}$/.test(dateJst)) {
      return res.status(400).json({ ok: false, error: 'invalid_date' });
    }

    const summary = await pushScheduler.runSlot(slot, { dryRun, dateJst });
    res.json({ ok: true, summary });
  } catch (e) {
    console.error('POST /api/push/run-slot error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== 外部連携（Discord / Slack の Incoming Webhook）=====
// ★すべて管理者（canManage）だけ。URL はクライアントへ生で返さない（webhookStore.toClient の伏せ字のみ）。

/** 管理者として対象イベントを読む。だめなら res に返して null */
async function _loadEventForWebhook(req, res) {
  const p = await eventStore.loadEvent(req.params.id);
  if (!p) { res.status(404).json({ ok: false, error: 'not_found' }); return null; }
  if (!eventStore.isMember(p, req.user.id) || !eventStore.canManage(p, req.user.id)) {
    res.status(403).json({ ok: false, error: 'forbidden' }); return null;
  }
  return p;
}

app.get('/api/events/:id/webhook', requireAuth, async (req, res) => {
  try {
    const p = await _loadEventForWebhook(req, res);
    if (!p) return;
    res.json({ ok: true, webhook: webhookStore.toClient(await webhookStore.get(p.id)) });
  } catch (e) {
    console.error('GET webhook error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// body { url?, notify? }。url があれば検証 → 確認メッセージを送り、届いたときだけ保存する
app.put('/api/events/:id/webhook', requireAuth,
  (req, res, next) => (req.body?.url != null ? webhookLimiter(req, res, next) : next()),
  async (req, res) => {
    try {
      const p = await _loadEventForWebhook(req, res);
      if (!p) return;
      const eventName = p.fields?.name?.v ?? '';
      const current = await webhookStore.get(p.id);

      if (req.body?.url != null) {
        const url  = String(req.body.url).trim();
        const kind = webhookClient.detectKind(url);
        if (!kind) {
          return res.status(400).json({ ok: false, error: 'Discord か Slack のウェブフック URL を入力してください', code: 'invalid_url' });
        }
        const r = await webhookClient.sendRaw(kind, url, {
          title:  'イベクリと連携しました',
          text:   `「${eventName}」の更新をこのチャンネルに投稿します（タスクの作成・完了・締切）`,
          footer: eventName,
        });
        if (!r.ok) {
          return res.status(400).json({ ok: false, error: 'このURLには送信できませんでした', code: r.error });
        }
        const doc = await webhookStore.upsert(p.id, {
          kind, url,
          origin:    _publicOrigin(req),
          notify:    webhookStore.normalizeNotify(req.body?.notify, current?.notify),
          createdBy: req.user.id,
        });
        logServerEvent(p.id, req.user.id, 'webhook_connected', { kind, replaced: !!current });
        return res.json({ ok: true, webhook: webhookStore.toClient(doc) });
      }

      if (!current) return res.status(404).json({ ok: false, error: '連携が設定されていません' });
      const notify = webhookStore.normalizeNotify(req.body?.notify, current.notify);
      const doc = await webhookStore.upsert(p.id, { notify });
      logServerEvent(p.id, req.user.id, 'webhook_notify_changed', notify);
      res.json({ ok: true, webhook: webhookStore.toClient(doc) });
    } catch (e) {
      console.error('PUT webhook error:', e);
      res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
    }
  });

// テスト送信。★壊れている（broken）ときも送ってみる。届いたら ok に戻す
app.post('/api/events/:id/webhook/test', requireAuth, webhookLimiter, async (req, res) => {
  try {
    const p = await _loadEventForWebhook(req, res);
    if (!p) return;
    const doc = await webhookStore.get(p.id);
    if (!doc) return res.status(404).json({ ok: false, error: '連携が設定されていません' });
    const eventName = p.fields?.name?.v ?? '';
    const r = await webhookClient.sendRaw(doc.kind, doc.url, {
      title: 'テスト送信', text: 'イベクリからのテスト投稿です', footer: eventName,
    });
    if (r.ok) await webhookStore.setStatus(p.id, 'ok');
    else if (r.broken) await webhookStore.setStatus(p.id, 'broken', r.error);
    logServerEvent(p.id, req.user.id, 'webhook_test_sent', { ok: r.ok, error: r.error || null });
    res.json({ ok: r.ok, error: r.ok ? undefined : '送信できませんでした', code: r.error,
      webhook: webhookStore.toClient(await webhookStore.get(p.id)) });
  } catch (e) {
    console.error('POST webhook test error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.delete('/api/events/:id/webhook', requireAuth, async (req, res) => {
  try {
    const p = await _loadEventForWebhook(req, res);
    if (!p) return;
    await webhookStore.remove(p.id);
    logServerEvent(p.id, req.user.id, 'webhook_disconnected', {});
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE webhook error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 締切のまとめ投稿の手動実行（検証用）。運営者（_isOpsUser）だけ。既定は dryRun
app.post('/api/webhook/run-deadline', requireAuth, async (req, res) => {
  try {
    if (!_isOpsUser(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const dryRun = req.body?.dryRun !== false;
    const dateJst = req.body?.date ? String(req.body.date) : null;
    if (dateJst && !/^\d{4}-\d{2}-\d{2}$/.test(dateJst)) {
      return res.status(400).json({ ok: false, error: 'invalid_date' });
    }
    const summary = await webhookScheduler.runDeadline({ dryRun, dateJst });
    res.json({ ok: true, summary });
  } catch (e) {
    console.error('POST /api/webhook/run-deadline error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 手動テスト送信（自分自身へ）。実機疎通の確認用。
// 併せてサーバ側の診断情報を返す（TZ が JST になっているかはここで確認できる。
// 定期通知の 13:00 / 21:45 判定は JST 前提なので Phase 6 の前提条件になる）。
app.post('/api/push/test', requireAuth, async (req, res) => {
  try {
    const now  = new Date();
    const subs = await pushStore.findByUserId(req.user.id);
    const diag = {
      pushConfigured: pushClient.isConfigured(),
      subscriptions:  subs.length,
      serverTime:     now.toString(),
      tzOffsetMin:    now.getTimezoneOffset(), // JST なら -540
      tz:             process.env.TZ || '(未設定)',
      isJst:          now.getTimezoneOffset() === -540,
    };

    if (!diag.pushConfigured) {
      return res.status(503).json({ ok: false, error: 'push_not_configured', diag });
    }
    if (subs.length === 0) {
      return res.status(400).json({ ok: false, error: 'no_subscription', diag });
    }

    const result = await pushClient.sendPushToUser(req.user.id, {
      title: 'イベクリ',
      body:  'テスト通知が届きました！',
      url:   '/',
      tag:   'push-test',
    });
    res.json({ ok: true, result, diag });
  } catch (e) {
    console.error('POST /api/push/test error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== 通知 =====

app.get('/api/notifications', requireAuth, async (req, res) => {
  try {
    const data = await notifStore.loadNotifications(req.user.id);
    res.json({ ok: true, notifications: data.notifications || [] });
  } catch (e) {
    console.error('GET /api/notifications error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/notifications/read-all', requireAuth, async (req, res) => {
  try {
    // eventId 指定時はそのイベントの通知だけ既読にする（未指定なら全件・後方互換）
    const eventId = req.body?.eventId || null;
    await notifStore.markAllRead(req.user.id, eventId);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/notifications/:id/read', requireAuth, async (req, res) => {
  try {
    await notifStore.markRead(req.user.id, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.delete('/api/notifications/:id', requireAuth, async (req, res) => {
  try {
    await notifStore.deleteNotification(req.user.id, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.delete('/api/notifications', requireAuth, async (req, res) => {
  try {
    await notifStore.clearAll(req.user.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

/**
 * メンバー一覧に載せる「タイプ」。
 * ★アカウント作成時の診断（signup.js の STEP 7〜8）の回答だけを返す。
 *   同じイベントの仲間に自己紹介として見せる用途に限る。
 * ★ここに項目を足すときは「他人に見せてよいか」を必ず考えること。
 */
function _memberProfile(u) {
  if (!u) return null;
  const p = {
    eventExperience:   u.eventExperience   || null,
    workStylePlanning: u.workStylePlanning || null,
    workStyleSocial:   u.workStyleSocial   || null,
  };
  return (p.eventExperience || p.workStylePlanning || p.workStyleSocial) ? p : null;
}

// ===== イベント =====

/**
 * CRDT イベントの配列を、クライアントに返す flat 形式へまとめて変換する。
 *
 * ★members への username / avatarUrl / profile の埋め込みと clearedData のマージを、
 *   **イベント件数に関係なく2クエリ**で済ませる（旧実装はイベントごとに2クエリ＝N+1）。
 * ★GET /api/data・GET /api/projects/:id・PUT /api/data の ?return=events から呼ぶ。
 *   片方だけ直すと「作成直後だけ members が空」のような差が出るので、必ず共通化すること。
 * ★email / acquisitionChannel / notificationPreference は絶対に載せない
 *   （本人にしか返さない情報。_memberProfile が通すものだけに限る）。
 * ★旧フラット形式のイベントは crdtToFlat が値を引けない。これは旧実装と同じ挙動なので、
 *   ここでは対処しない（2026-09-19 時点で開発DBに旧形式は0件）。
 * ★flat.members は map で**再代入**すること（crdtToFlat が返す members は元の
 *   イベントの配列への参照なので、in-place で書き換えると入力を汚す）。
 *
 * @param {object[]} rawEvents  eventStore が返す CRDT 形式のイベント配列
 * @returns {Promise<object[]>} flat 形式のイベント配列（rawEvents と同じ順序）
 */
async function _enrichEventsForClient(rawEvents) {
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) return [];

  const flats = rawEvents.map(p => crdt.crdtToFlat(p));

  // (1) 全イベントのメンバーをまとめて1クエリで引く
  //     ★findManyByIds は空配列なら DB に問い合わせず [] を返すので、0件の分岐は不要。
  const memberIdSet = new Set();
  for (const flat of flats) {
    if (Array.isArray(flat.members)) {
      for (const m of flat.members) if (m?.userId) memberIdSet.add(m.userId);
    }
  }
  const users = await userStore.findManyByIds([...memberIdSet]);
  const usersMap = {};
  for (const u of users) usersMap[u.id] = u;

  // (2) 全イベントの提出物をまとめて1クエリで引く
  const subsByEvent = await submissionStore.getSubmissionsForProjects(rawEvents.map(p => p.id));

  return flats.map((flat, i) => {
    const p = rawEvents[i];
    if (Array.isArray(flat.members)) {
      flat.members = flat.members.map(mem => ({
        ...mem,
        username:  usersMap[mem.userId]?.username  || '(削除されたユーザー)',
        avatarUrl: usersMap[mem.userId]?.avatarUrl || null,
        // ★同じイベントのメンバーに見せてよい「タイプ」だけを載せる
        //   （ユーザー紹介モーダル・public/js/modals/userProfileModal.js が使う）。
        //   ★email / acquisitionChannel / notificationPreference は絶対に載せないこと。
        //     本人にしか返さない情報で、他人が見る画面には要らない
        //     （userPublic はログイン本人向けなので、あちらとは別物として扱う）。
        profile:   _memberProfile(usersMap[mem.userId]),
      }));
    }
    // submissions をマージ（clearedData として返す）
    flat.clearedData             = subsByEvent[p.id] || {};
    // CRDT外フィールドを付与
    flat.lastProposalGeneratedAt = p.lastProposalGeneratedAt || null;
    flat.folderId                = p.folderId                || null;
    return flat;
  });
}

// 全イベント取得（HOME 用）
// ★イベント件数に関係なく Atlas 往復は3回（イベント・メンバー・提出物）。
//   以前はイベントごとにメンバーと提出物を引いており 1+2N 回だった。
app.get('/api/data', requireAuth, async (req, res) => {
  try {
    const rawEvents = await eventStore.listEventsForUser(req.user.id);
    // ★運営の読み取り専用オブザーバー（ゴースト）：自分がメンバーのイベントに加えて、
    //   「自分たち以外が作った全イベント」も読めるようにする（重複はメンバー側を優先）。
    if (_isObserver(req)) {
      const mineIds = new Set(rawEvents.map(p => p.id));
      const ghost = await eventStore.listEventsForObserver([...OBSERVER_EXCLUDE_IDS]);
      for (const p of ghost) if (!mineIds.has(p.id)) rawEvents.push(p);
    }
    const events    = await _enrichEventsForClient(rawEvents);
    // ★ゴースト閲覧のイベントには印を付ける（クライアントのロガーが projectId を送らないため。
    //   サーバー側でも非メンバーの projectId は落とすので二重の保険）。members は変えない。
    if (_isObserver(req)) {
      const rawById = {};
      for (const p of rawEvents) rawById[p.id] = p;
      for (const e of events) if (_isObserverFor(req.user, rawById[e.id])) e._observer = true;
    }
    res.json({ events });
  } catch (e) {
    console.error('GET /api/data error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ★単一イベントの GET / PUT /api/events/:id は 2026-10-28 に削除した（クライアントが使っておらず、
//   PUT は通知・push・webhook を通らない別の書き込み口だったため）。保存は PUT/PATCH /api/data だけ

// ミッション提案を動的生成（ルールベースエンジン）
// ★AI（Cloudflare Workers AI）を呼ぶので、サーバーでも回数を絞る（2026-10-28。以前はクライアントの12時間ゲートだけ）
//   - 管理者だけ（提案はもともと管理者の画面にしか出ない）
//   - イベントごとに PROPOSAL_GEN_COOLDOWN_MS に1回（proposalGenClaimAt を原子的に取る。同時に来ても1回）
//     クライアントの12時間より少し短くして、ふだんの12時間ごとの更新は断らない
//   - 断るときは { ok:false, code:'too_soon' }。クライアントは今の提案を残して10分後に呼び直す
const PROPOSAL_GEN_COOLDOWN_MS = 11 * 60 * 60 * 1000;

// ★提案の3枠の属性（2026-11-29）。左から 水（mizu）＝運営／森（mori）＝制作／岩（iwa）＝企画。
//   提案キャラクターの体の色がラベルの色を表すので、なるべくその属性の提案を入れる。
//   森は制作を優先し、無ければ広報も受ける（広報の体色のキャラは居ない）。
//   ★public/js/constants.js の PROPOSAL_CHARACTERS（domains）と同じ並びに保つこと。AI のプロンプト（lib/aiProposalClient.js）も同じ。
const PROPOSAL_SLOT_TAGS = [['運営'], ['制作', '広報'], ['企画']];

/**
 * 提案を属性の枠に振り分ける。返り値の slots は枠と同じ長さ（合うものが無い枠は null）、leftovers は入らなかったもの。
 * ★優先のタグで全枠を埋めてから、2番手のタグで空いた枠を埋める。
 */
function _arrangeProposalSlots(list) {
  const slots = PROPOSAL_SLOT_TAGS.map(() => null);
  const used = new Set();
  const maxRank = Math.max(...PROPOSAL_SLOT_TAGS.map(t => t.length));
  for (let rank = 0; rank < maxRank; rank++) {
    PROPOSAL_SLOT_TAGS.forEach((tags, i) => {
      if (slots[i] || !tags[rank]) return;
      const p = list.find(x => x && !used.has(x) && x.tag === tags[rank]);
      if (p) { slots[i] = p; used.add(p); }
    });
  }
  return { slots, leftovers: list.filter(x => x && !used.has(x)) };
}
/**
 * テンプレートで提案を作る。足りなければ避けるタイトルをゆるめて作り直す（2026-12-10）。
 * ★tiers は「避けるタイトル」の候補を厳しい順に並べたもの。need 件そろった最初の結果を返し、
 *   どれもそろわなければいちばん多かった結果を返す。
 * ★本番で「過去に出した提案（recentProposalTitles・30件）」を避けると、時期に合うテンプレートが尽きて
 *   1件しか返らず、空いた2枠に「12時間後に新しい提案が届きます」が出続けていた。
 *   既存のタスクのタイトルは、どの段階でも避ける（呼ぶ側が tiers の全部に入れる）。
 */
function _templateProposalsRelaxed(opts, tiers, need) {
  let best = null;
  for (const existingTitles of tiers) {
    const r = proposalEngine.generateProposals({ ...opts, existingTitles });
    const n = (r.proposals || []).length;
    if (!best || n > (best.proposals || []).length) best = r;
    if (n >= need) return r;
  }
  return best;
}

const proposalLimiter = rateLimit({
  windowMs:       60 * 60 * 1000,
  max:            20,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  keyGenerator:   (req) => `u:${req.user?.id || 'anon'}`,
  message: { ok: false, error: '操作が多すぎます。しばらく待ってから再試行してください。', code: 'rate_limited' },
});

app.post('/api/events/:id/proposals/generate', requireAuth, proposalLimiter, async (req, res) => {
  let claimedAt = null;
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'not_found' });
    if (!eventStore.isMember(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const claimNow = Date.now();
    const claim = await getDb().collection('events').updateOne(
      { _id: p.id, $or: [
        { proposalGenClaimAt: { $exists: false } },
        { proposalGenClaimAt: { $lt: claimNow - PROPOSAL_GEN_COOLDOWN_MS } },
      ] },
      { $set: { proposalGenClaimAt: claimNow } },
    );
    if (claim.modifiedCount === 0) return res.json({ ok: false, code: 'too_soon' });
    claimedAt = claimNow;

    const flat            = crdt.crdtToFlat(p);
    const missions        = Array.isArray(flat.missions) ? flat.missions : [];
    const existingTitles  = missions.map(m => m.title).filter(Boolean);
    const usedProposalIds = p.usedProposalIds || [];
    // 過去に生成した提案タイトルの履歴（CRDT外 $set フィールド、直近30件）。
    // 動的枠は12時間ごとに入れ替わるため、これが無いと「前回と同じ提案」が再登場する。
    const recentProposalTitles = Array.isArray(p.recentProposalTitles) ? p.recentProposalTitles : [];

    let proposals;
    let newUsedIds; // テンプレ経由のときだけ更新する（AI 経由では触らない）
    // 初期タスク def-3（企画の整理）の提出内容。画像・PDF の印は外す
    const planningText = await submissionStore.getSubmission(p.id, 'def-3')
      .then(s => (s && s.format !== 'image') ? String(s.content || '').replace(/\{\{(image|file):\d+\}\}|\{\{r\}\}/g, '').replace(/\{\{\/?[bi]\}\}/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 600) : '')
      .catch(() => '');

    try {
      // ── Cloudflare Workers AI で生成（イベント固有の文脈から動的生成） ──
      const existingMissions = missions
        .filter(m => m.title)
        .map(m => ({
          title:  m.title,
          tag:    (Array.isArray(m.tags) && m.tags[0]) || m.tag || '企画',
          status: m.status === 'cleared' ? '完了' : '未完了',
        }));
      const currentProposalTitles = (Array.isArray(flat.proposals) ? flat.proposals : [])
        .map(pr => pr.title).filter(Boolean);

      const aiProps = await aiProposalClient.generateMissionProposals({
        name:        flat.name || '',
        description: flat.description || '',
        // 初期タスク「どんなイベントか、概要を書いてみよう」(def-3) に書かれた内容。
        // ★概要（description）とは切り離したので、別の行で渡す（どちらも読ませる）
        // ★概要は def-3 の写しなので、同じ文章なら二重に渡さない
        planning:    planningText && planningText !== String(flat.description || '').trim() ? planningText : '',
        // 作成フローで聞いた項目（未設定なら null。プロンプト側で行ごと省略される）
        eventTypeLabel:     _EVENT_TYPE_LABELS[flat.eventType] || null,
        expectedScaleLabel: _SCALE_LABELS[flat.expectedScale] || null,
        catchphrase:        (flat.catchphrase || '').trim() || null,
        motivation:         _motivationLine(flat),
        // ★運営メンバー数は members の実測値（作成時に人数は尋ねない。
        //   作成時点では必ず1人で、計画を聞いても数日で陳腐化するため）
        memberCount: (p.members || []).length,
        phase:       proposalEngine.detectPhase({
                       eventDates: Array.isArray(flat.dates) ? flat.dates : [],
                       daysLeft:   typeof flat.daysLeft === 'number' ? flat.daysLeft : null,
                     }),
        eventPhase:  typeof flat.eventPhase === 'string' ? flat.eventPhase : null,
        daysLeft:    typeof flat.daysLeft === 'number' ? flat.daysLeft : null,
        existingMissions,
        avoidTitles: [...existingTitles, ...currentProposalTitles, ...recentProposalTitles],
      });

      proposals = aiProps.map(pr => ({
        id:          `ai_${crypto.randomBytes(6).toString('hex')}`,
        title:       pr.title,
        description: pr.description,
        tag:         pr.tag,
        format:      pr.format,
        priority:    5,
      }));
    } catch (e) {
      // ── フォールバック: LLM 失敗・タイムアウト・未設定時は既存テンプレエンジンへ退避 ──
      // 提案を絶対に空にしない（提案カードが消えるとUIが破綻するため）。
      console.error('[proposal] fell back to template engine:', e.message);
      // タイトル除外に「現在の提案」「過去の提案履歴」も含める（AI経路の avoidTitles と同等）
      const currentTitles = (Array.isArray(flat.proposals) ? flat.proposals : []).map(x => x.title).filter(Boolean);
      // ★3件そろわなければ、過去の提案 → いまの提案 の順に避けるのをやめる（既存のタスクは常に避ける）
      const r = _templateProposalsRelaxed({
        name:           flat.name        || '',
        // ★カテゴリ判定のキーワードは概要と企画の整理（def-3）の両方から拾う
        description:    [flat.description || '', planningText].filter(Boolean).join('\n'),
        // 明示された種別があればキーワード推測（detectCategory）より優先される
        eventType:      typeof flat.eventType === 'string' ? flat.eventType : null,
        expectedScale:  typeof flat.expectedScale === 'string' ? flat.expectedScale : null,
        usedProposalIds,
        eventDates:     Array.isArray(flat.dates) ? flat.dates : [],
        daysLeft:       typeof flat.daysLeft === 'number' ? flat.daysLeft : null,
        eventPhase:     typeof flat.eventPhase === 'string' ? flat.eventPhase : null,
        missions:       missions.map(m => ({
          tag: m.tag, tags: m.tags, status: m.status, dates: m.dates,
          originProposalId: m.originProposalId,
        })),
        slotTags:       PROPOSAL_SLOT_TAGS,
      }, [
        [...existingTitles, ...currentTitles, ...recentProposalTitles],
        [...existingTitles, ...currentTitles],
        existingTitles,
      ], PROPOSAL_SLOT_TAGS.length);
      proposals  = r.proposals;
      newUsedIds = r.newUsedIds;
    }

    // ★AI の提案を属性の枠（PROPOSAL_SLOT_TAGS）に振り分ける（2026-11-29）。AI には1件ずつ別の属性で
    //   返すよう頼んでいるが、守られないことがある（開発DBで3件そろった提案の半分は属性が偏っていた）。
    // ★合う提案が無い枠は、その属性のテンプレートで補う（下）。テンプレートも無ければ、枠に合わなかった
    //   AI の提案を入れる（属性はなるべく合わせるが、枠は空けない）。
    // ★AI の提案が重複除去で1〜2件に減ったときも、同じく補う（2026-09-29）。
    //   以前は減ったまま返し、生成時刻だけを「今」に打っていたので、12時間以上たって開いた直後でも
    //   空いた枠に「12時間後に新しい提案が届きます」と出ていた。
    //   ★避けるタイトルには、AI が今回出したぶんも入れる（補ったものと重ならないように）。
    const PROPOSAL_SLOTS = PROPOSAL_SLOT_TAGS.length;
    const arranged = _arrangeProposalSlots(proposals);
    const missingSlots = arranged.slots.map((x, i) => (x ? -1 : i)).filter(i => i >= 0);
    if (missingSlots.length && typeof newUsedIds === 'undefined') {
      try {
        // ★足りなければ避けるタイトルをゆるめる（_templateProposalsRelaxed）。AI が今回出したぶんは常に避ける
        const currentTitles = (Array.isArray(flat.proposals) ? flat.proposals : []).map(x => x.title).filter(Boolean);
        const aiTitles = proposals.map(x => x.title);
        const fill = _templateProposalsRelaxed({
          name:           flat.name        || '',
          description:    [flat.description || '', planningText].filter(Boolean).join('\n'),
          eventType:      typeof flat.eventType === 'string' ? flat.eventType : null,
          expectedScale:  typeof flat.expectedScale === 'string' ? flat.expectedScale : null,
          usedProposalIds,
          eventDates:     Array.isArray(flat.dates) ? flat.dates : [],
          daysLeft:       typeof flat.daysLeft === 'number' ? flat.daysLeft : null,
          eventPhase:     typeof flat.eventPhase === 'string' ? flat.eventPhase : null,
          missions:       missions.map(m => ({
            tag: m.tag, tags: m.tags, status: m.status, dates: m.dates,
            originProposalId: m.originProposalId,
          })),
          slotTags:       missingSlots.map(i => PROPOSAL_SLOT_TAGS[i]),
        }, [
          [...existingTitles, ...currentTitles, ...recentProposalTitles, ...aiTitles],
          [...existingTitles, ...currentTitles, ...aiTitles],
          [...existingTitles, ...aiTitles],
        ], missingSlots.length);
        const titles = new Set(proposals.map(x => x.title));
        const pool = (fill.proposals || []).filter(x => x && !titles.has(x.title));
        const extra = [];
        for (const i of missingSlots) {
          // その枠の属性に合うテンプレート → 枠に合わなかった AI の提案 → 残りのテンプレート
          const tags = PROPOSAL_SLOT_TAGS[i];
          const byTag = tags.map(t => pool.find(x => !extra.includes(x) && x.tag === t)).find(Boolean);
          if (byTag) { arranged.slots[i] = byTag; extra.push(byTag); continue; }
          const left = arranged.leftovers.shift();
          if (left) { arranged.slots[i] = left; continue; }
          const any = pool.find(x => !extra.includes(x));
          if (any) { arranged.slots[i] = any; extra.push(any); }
        }
        if (extra.length) {
          // ★補ったテンプレのぶんだけ既出にする（テンプレ経由の生成と同じ扱い）
          //   提案の id は「テンプレの id＋_＋接尾辞」（proposalEngine.generateProposals）なので、接尾辞を外して比べる
          const extraTplIds = new Set(extra.map(x => String(x.id).slice(0, String(x.id).lastIndexOf('_'))));
          newUsedIds = [...new Set([...usedProposalIds, ...(fill.newUsedIds || []).filter(id => extraTplIds.has(id))])];
        }
      } catch (e) {
        console.warn('[proposal] top-up with templates failed:', e.message);
      }
    }
    // 補えなかった枠には、枠に合わなかった提案を入れる（空けない）。並びは枠の順（水・森・岩）
    arranged.slots.forEach((x, i) => { if (!x && arranged.leftovers.length) arranged.slots[i] = arranged.leftovers.shift(); });
    proposals = arranged.slots.filter(Boolean).slice(0, PROPOSAL_SLOTS);

    // lastProposalGeneratedAt（常に更新）と usedProposalIds（テンプレ時のみ）を直接更新（CRDT外フィールド）
    const now = Date.now();
    const setFields = { lastProposalGeneratedAt: now };
    if (typeof newUsedIds !== 'undefined') setFields.usedProposalIds = newUsedIds;

    // 提案タイトル履歴を更新（重複を除いて直近30件を保持。次回生成時の禁止リストに使う）
    const RECENT_TITLE_MAX = 30;
    const mergedRecent = [...recentProposalTitles, ...proposals.map(x => x?.title).filter(Boolean)];
    const seenRecent = new Set();
    const recentDedup = [];
    for (let i = mergedRecent.length - 1; i >= 0 && recentDedup.length < RECENT_TITLE_MAX; i--) {
      if (!seenRecent.has(mergedRecent[i])) {
        seenRecent.add(mergedRecent[i]);
        recentDedup.unshift(mergedRecent[i]);
      }
    }
    setFields.recentProposalTitles = recentDedup;
    await getDb().collection('events').updateOne(
      { _id: req.params.id },
      { $set: setFields }
    );

    res.json({ ok: true, proposals, lastProposalGeneratedAt: now });
  } catch (e) {
    console.error('proposals/generate error:', e);
    // 途中で失敗したら取った枠を返す（クライアントの10分後の呼び直しを通す）
    if (claimedAt) {
      await getDb().collection('events').updateOne(
        { _id: req.params.id, proposalGenClaimAt: claimedAt },
        { $unset: { proposalGenClaimAt: '' } },
      ).catch(() => {});
    }
    res.status(500).json({ ok: false, error: e.message });
  }
});

// 旧 PUT /api/data（後方互換）
/**
 * 送られてきたイベントを保存する（新規作成＋既存更新）。**削除はここでは扱わない。**
 *
 * ★PUT /api/data（全件送信）と PATCH /api/data（変わったぶんだけ）の**両方**から呼ぶ。
 *   片方だけ直すと、通知・push・SSE の挙動が2つの経路でずれる。
 * ★「送られてこなかったイベント＝削除」という意味を**この関数に持たせないこと**。
 *   削除は PUT のハンドラにだけ残してある（事故の経路を1か所に閉じるため）。
 * ★res には触らない。エラーは戻り値（error）で返し、呼び出し元が応答する。
 *
 * @param {object} req      認証済みリクエスト（req.user / X-Client-Id を読む）
 * @param {object[]} incoming クライアントから届いた flat 形式のイベント
 * @param {object[]} current  そのユーザーの現在のイベント（CRDT 形式）
 * @param {number} now        タイムスタンプ（呼び出し元で1つに揃える）
 * @returns {Promise<{savedIds?: string[], error?: {status:number, body:object}}>}
 */
/**
 * クライアントから来たイベントの項目を検証する（flatToCrdt に渡す前）。
 * - headerImage … 空文字か「このイベントの提出画像として R2 に置いた URL」だけ。それ以外は捨てる
 *   （dataURL を CRDT に入れると events の文書が膨らみ、外部 URL は差し替えられうる）
 * - venue       … 文字列にして 200 字で切る
 * ★ヘッダー画像を差し替えたら、前の画像を R2 から消す（fire-and-forget）
 * @param {string} eventId
 * @param {object} flat      クライアントのイベント（書き換える）
 * @param {string|null} prevHeader  保存前のヘッダー画像
 */
function _sanitizeEventFields(eventId, flat, prevHeader = null) {
  // ★タスク・提案の id は英数字と - _ だけ（64字まで）。画面は id を onclick や属性にそのまま
  //   埋め込んでいるので、記号入りの id を通すとほかのメンバーの画面でスクリプトが動く（2026-10-27 の監査）。
  //   既存データ（本番・開発とも）はすべてこの形。合わないものは保存しない
  for (const key of ['missions', 'proposals']) {
    if (flat[key] !== undefined && !Array.isArray(flat[key])) delete flat[key];
    else if (Array.isArray(flat[key])) flat[key] = flat[key].filter(x => x && typeof x.id === 'string' && SAFE_ITEM_ID_RE.test(x.id));
  }
  // カスタムタグ。★色は #RRGGBB だけ、名前は文字列で TAG_NAME_MAX 字まで。
  //   色は style 属性、名前は画面のあちこちに入るので、形の合わないものは捨てる
  if (flat.customTags !== undefined) {
    if (!Array.isArray(flat.customTags)) delete flat.customTags;
    else flat.customTags = flat.customTags
      .filter(t => t && typeof t.id === 'string' && SAFE_ITEM_ID_RE.test(t.id)
        && typeof t.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(t.color)
        && typeof t.name === 'string' && t.name.trim() && t.name.length <= TAG_NAME_MAX)
      .map(t => ({ id: t.id, name: t.name.trim(), color: t.color }));
  }
  if (flat.headerImage !== undefined) {
    const v = flat.headerImage;
    const key = typeof v === 'string' && v ? _r2KeyUnder(v, `submissions/${eventId}/`) : null;
    if (v === '' || v === null) flat.headerImage = '';
    else if (!key) delete flat.headerImage;
    if (flat.headerImage !== undefined && prevHeader && prevHeader !== flat.headerImage) {
      const oldKey = _r2KeyUnder(prevHeader, `submissions/${eventId}/`);
      if (oldKey) r2.deleteObject(oldKey).catch(e => console.warn('[r2] header image delete warn:', e.message));
    }
  }
  if (flat.venue !== undefined) flat.venue = String(flat.venue ?? '').trim().slice(0, 200);
  // 基礎情報・ナレッジの公開。★boolean 以外は捨てる（"true" などの文字列を公開扱いにしない）
  if (flat.publicBasicInfo !== undefined && typeof flat.publicBasicInfo !== 'boolean') delete flat.publicBasicInfo;
  // 公開ページへのコメントの通知（undefined＝通知する）。boolean 以外は捨てる
  if (flat.publicCommentNotify !== undefined && typeof flat.publicCommentNotify !== 'boolean') delete flat.publicCommentNotify;
  if (flat.publicKnowledge !== undefined && typeof flat.publicKnowledge !== 'boolean') delete flat.publicKnowledge;
  // 「タスクも含めて公開するか」を聞いた時刻。★数値以外は捨てる
  if (flat.publicKnowledgePromptedAt !== undefined && !Number.isFinite(flat.publicKnowledgePromptedAt)) delete flat.publicKnowledgePromptedAt;
  // ★初回確認の印・公開前の確認の印はサーバーだけが書く（クライアントの値は信用しない）
  delete flat.shareConfirmedAt;
  delete flat.publishCheckedAt;
  // 前の代のイベント（2026-11-11。指示書C）。★文字列で SAFE_ITEM_ID_RE に合うものだけ（オブジェクトを
  //   通すと Mongo の検索条件になりうる）。★自分自身の id は捨てる。空文字は「外す」なので通す。
  //   ★公開されているかはここでは確かめない（公開は後から取り消されうる。形だけ守る）
  if (flat.parentEventId !== undefined) {
    const v = flat.parentEventId;
    if (v === '' || v === null) flat.parentEventId = '';
    else if (typeof v !== 'string' || !SAFE_ITEM_ID_RE.test(v) || v === eventId) delete flat.parentEventId;
  }
  // 目的を支える柱（最大3つ）。★id は書き換えない（クライアントが振った id をそのまま通す）。
  //   形の合わないもの・名前が空のもの・id が重複するものは捨てる
  if (flat.pillars !== undefined) {
    if (!Array.isArray(flat.pillars)) delete flat.pillars;
    else {
      const seen = new Set();
      flat.pillars = flat.pillars
        .filter(x => x && typeof x.id === 'string' && PILLAR_ID_RE.test(x.id) && !seen.has(x.id) && seen.add(x.id))
        // ★cat（区分 ops / make / plan。2026-11-14）は知っている値だけ残す。無い柱（それ以前の柱）はクライアントが名前・順番から決める
        .map(x => ({ id: x.id, name: String(x.name ?? '').trim().slice(0, PILLAR_NAME_MAX), ...(PILLAR_CATS.has(x.cat) ? { cat: x.cat } : {}) }))
        .filter(x => x.name)
        .slice(0, PILLARS_MAX);
    }
  }
  // タスクの柱。pillarIds＝id の配列（重複なし・最大3つ）。旧 pillarId＝単一の文字列か null（読むだけだが形は守る）
  if (Array.isArray(flat.missions)) {
    for (const m of flat.missions) {
      // ★前の代の記録（inherited）を書けるのは引き継ぎの取り込み（POST handover-import）だけ。
      //   ふだんの保存で送られてきた値は捨てる＝ LWW で前の値が残る（クライアントに記録を差し替えさせない）
      if (m && m.inherited !== undefined) delete m.inherited;
      if (!m) continue;
      if (m.pillarIds !== undefined) {
        if (!Array.isArray(m.pillarIds)) delete m.pillarIds;
        else m.pillarIds = [...new Set(m.pillarIds.filter(x => typeof x === 'string' && PILLAR_ID_RE.test(x)))].slice(0, PILLARS_MAX);
      }
      if (m.pillarId === undefined) continue;
      if (m.pillarId === null || m.pillarId === '') m.pillarId = null;
      else if (typeof m.pillarId !== 'string' || !PILLAR_ID_RE.test(m.pillarId)) delete m.pillarId;
    }
  }
}
// 柱の上限・名前の長さ・id の形（クライアントの constants.js の PILLARS_MAX / PILLAR_NAME_MAX と同じ値に保つこと）
const PILLARS_MAX = 3;
const PILLAR_NAME_MAX = 20;
// 柱の区分（クライアントの constants.js の PILLAR_CATEGORIES の id と同じ値に保つこと）
const PILLAR_CATS = new Set(['ops', 'make', 'plan']);
const PILLAR_ID_RE = /^pil_[a-z0-9]{4,24}$/;
// タスク・提案・カスタムタグの id の形（_sanitizeEventFields）。タグ名の長さ
// 初期タスク（イベント作成時に入る。編集・削除させない）
const _INITIAL_TASK_IDS = new Set(['def-1', 'def-3']);
const SAFE_ITEM_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TAG_NAME_MAX = 30;

/**
 * ナレッジを公開に切り替えようとしていたら、条件を満たすか確かめる（満たさなければ true を捨てる）。
 * ★開催日を過ぎていること・公開してよい振り返り（shareable かつ solution あり）が1件以上あること。
 *   日付はサーバーの時刻（TZ=Asia/Tokyo）で判定する。クライアントのスイッチは見た目の話でしかない
 */
async function _guardPublicKnowledge(eventId, flat, existing) {
  if (flat.publicKnowledge !== true || existing?.fields?.publicKnowledge?.v === true) return;
  // ★公開の確認ページ（3つのチェック）を一度も通していないイベントは、どの経路からも公開にできない（指示書B §5-3）。
  //   確認ページは POST /api/events/:id/publish が publishCheckedAt を立てる
  if (!existing?.fields?.publishCheckedAt?.v) {
    console.warn(`[public] knowledge publish rejected event=${eventId} reason=not_checked`);
    delete flat.publicKnowledge;
    return;
  }
  const dates = Array.isArray(flat.dates) ? flat.dates : (existing?.fields?.dates?.v || []);
  const subs  = await submissionStore.getSubmissionsForProject(eventId);
  const check = publicData.canPublishKnowledge(dates, subs);
  if (!check.ok) {
    console.warn(`[public] knowledge publish rejected event=${eventId} reason=${check.reason}`);
    delete flat.publicKnowledge;
  }
}

// ★アーカイブを公開した（宣伝用に／タスクも含めて）ことを、公開した本人も含めたメンバー全員へ知らせる（2026-11-26）。
//   公開の経路はいくつかある（確認ページ POST /publish・イベント設定のスイッチ・振り返り後の問いかけ＝ PUT/PATCH /api/data）。
//   どれも「false/未設定 → true」に変わったときだけ呼ぶ。アプリ内通知だけ（push は送らない）。
//   タップでそのイベントのアーカイブを開く（main.js の openNotification）。アイコンは icon-mainboard-pressed.svg（mainBoard.js の _NOTIF_ICONS）
function _notifyArchivePublished(raw, actor, { basic, knowledge }) {
  if (!basic && !knowledge) return;
  const ids = [...new Set((raw?.members || []).map(m => m.userId))].filter(Boolean);
  const name = actor?.username || 'だれか';
  notifStore.notifyAll(ids, {
    type: 'archive_published', eventId: raw.id,
    message: knowledge ? `${name} さんがアーカイブをタスクも含めて公開しました` : `${name} さんがアーカイブを宣伝用に公開しました`,
    actorId: actor?.id, actorName: name,
  }).catch(e => console.warn('[archive] 公開の通知に失敗:', e.message));
}

async function _saveIncomingEvents(req, incoming, current, now) {
  const currentIds = new Set(current.map(p => p.id));
  // --- 新規イベント ---
  // ★id は文字列だけ（オブジェクトを渡されると Mongo の検索条件になる）
  const created = incoming.filter(p => typeof p?.id === 'string' && p.id && !currentIds.has(p.id));
  if (created.length > 0 && !req.user.isVerified) {
    // ★呼び出し元が 403 を返す（この関数の中で res を触らない）
    return { error: { status: 403, body: { ok: false, error: 'メール認証が完了するまで新規イベントを作成できません', code: 'verification_required' } } };
  }
  // ★「自分のイベント一覧に無い id」＝「新規」ではない。他人のイベント id を送られても
  //   置き換えないよう、作るのは insertEvent（同じ id が既にあれば作らない）だけにする。
  //   以前は saveEvent（replaceOne upsert）で、他人のイベントを丸ごと乗っ取れた。
  //   メンバーから外された人の手元に残ったイベントが保存されても、同じく上書きしない。
  const createdIds = [];
  for (const p of created) {
    _sanitizeEventFields(p.id, p);
    delete p.publicKnowledge;   // 作ったばかりのイベントは開催後でも振り返りが無いので公開できない
    const cp = crdt.flatToCrdt(p, now);
    cp.members   = [{ userId: req.user.id, role: 'owner', roles: ['owner'], joinedAt: now }];
    cp.ownerId   = req.user.id;
    cp.createdAt = p.createdAt || now;
    cp.rev = 1;
    if (!(await eventStore.insertEvent(cp))) {
      console.warn(`[data] skipped create of existing event id=${p.id} by user=${req.user.id}`);
      continue;
    }
    createdIds.push(cp.id);
    eventBus.broadcast(cp.id, 'eventUpdated', {
      eventId: cp.id, rev: cp.rev, event: crdt.crdtToFlat(cp),
    });
  }

  // --- 既存イベントの更新 ---
  const clientId = req.get('X-Client-Id') || null;
  // ★保存できた id を返す。クライアントはこれを見て「保存済み」を確定させる
  //   （途中で失敗しても、保存できなかったぶんは次の保存で再送される）。
  const savedIds = [...createdIds];
  // ★current は同じリクエストで取得済み。ループ内で loadEvent を呼び直すと
  //   イベント件数ぶん無駄に往復する。id で引けるようにしておく。
  const currentById = new Map(current.map(p => [p.id, p]));
  for (const incomingP of incoming) {
    if (!currentIds.has(incomingP.id)) continue;
    // ★listEventsForUser は旧フラット形式を CRDT 形式へ昇格しない（loadEvent だけが行う）。
    //   昇格を経ないまま書き込み経路へ入ると、prevMissionsMap が壊れ、
    //   missionDeletions が存在しない id（"0","1"…）に tombstone を立て、applyPatch の
    //   $set: 'fields.X' がドキュメントと整合しなくなる。
    //   旧形式のときだけ loadEvent に落とし、昇格＋再保存を従来どおり起こさせる。
    //   旧形式のイベントが残っていなければ、この往復は1回も発生しない
    //   （2026-09-19 時点で本番・開発とも0件。将来の復元に備えた保険）。
    const cached   = currentById.get(incomingP.id);
    const existing = eventStore.isLegacyShape(cached)
      ? await eventStore.loadEvent(incomingP.id)
      : cached;
    if (!existing || !eventStore.isMember(existing, req.user.id)) continue;
    if (!eventStore.canManage(existing, req.user.id)) continue;

    // 通知トリガー検出（変更前後のミッション比較）
    const prevMissionsMap = {};
    for (const mid of Object.keys(existing.missions || {})) {
      const cm = existing.missions[mid];
      if (cm.deletedAt) continue;
      const flat = { id: mid };
      for (const k of Object.keys(cm.fields || {})) flat[k] = cm.fields[k]?.v;
      prevMissionsMap[mid] = flat;
    }

    const notifications = [];
    // push はアプリ内通知と宛先が異なるため別配列に積み、保存成功後に送る
    const pushJobs = [];
    // 外部連携（Discord / Slack）へ流すぶん。作成は1通にまとめ、完了は1件ずつ送る
    const webhookCreated = [];
    const webhookCleared = [];
    for (const m of (incomingP.missions || [])) {
      const prev = prevMissionsMap[m.id];
      const projectMembers = (existing.members || []).map(x => x.userId);

      // (A) 担当者の新規割当（手動アサイン）
      const prevAssigneeUser = (prev?.assignee?.type === 'user') ? prev.assignee.userId : null;
      const newAssigneeUser  = (m.assignee?.type  === 'user')    ? m.assignee.userId    : null;
      if (newAssigneeUser && newAssigneeUser !== prevAssigneeUser && newAssigneeUser !== req.user.id) {
        if (!m.selfClaim) {
          notifications.push({
            userIds: [newAssigneeUser],
            notif: {
              type:      'assigned_to_me',
              message:   `${req.user.username} さんが「${m.title}」をあなたに割り当てました`,
              eventId: incomingP.id,
              missionId: m.id,
              actorId:   req.user.id,
              actorName: req.user.username,
            },
          });
        }
      }

      // ── push：**既存ミッションに後から担当が付いた**とき ──
      // ★新規作成時の push は下の (D) が出す。こちらは「あとで割り当てられた」ぶん。
      //   割り当てはアプリを閉じている間に起きるので、push が無いと本人は
      //   次に開くまで気づけない（アプリ内通知だけでは届かない）。
      // ★単数 assignee だけでなく assignees（複数担当）も見る。実データは配列側で、
      //   単数は後方互換で書かれうるので _resolveAssigneeIds に揃える。
      // ★申告制（selfClaim）は自分で手を挙げた結果なので送らない。
      //   選定で決まったぶんは /select-claims が別途 push する。
      if (prev && !m.selfClaim) {
        const prevIds = new Set(_resolveAssigneeIds(prev));
        const added = _resolveAssigneeIds(m)
          .filter(uid => !prevIds.has(uid) && uid !== req.user.id);
        if (added.length > 0) {
          pushJobs.push({
            userIds: added,
            missionId: m.id,
            title: 'ミッションが割り当てられました',
            body:  `「${m.title}」が割り当てられました！`,
          });
        }
      }

      // (B) ミッション完了
      const prevStatus = prev?.status || 'yet';
      const newStatus  = m.status     || 'yet';
      if (prevStatus !== 'cleared' && newStatus === 'cleared') {
        webhookCleared.push({ id: m.id, title: m.title, assigneeIds: _resolveAssigneeIds(m), dates: m.dates });
        // push は管理者だけに鳴らす（アプリ内通知は従来どおり全メンバー）
        pushJobs.push({
          userIds: _getManagerIds(existing).filter(uid => uid !== req.user.id),
          missionId: m.id,
          title: 'ミッションが完了しました',
          body:  `${req.user.username}さんが「${m.title}」を完了しました！`,
        });
        notifications.push({
          userIds: projectMembers.filter(uid => uid !== req.user.id),
          notif: {
            type:      'mission_cleared',
            message:   `${req.user.username} さんが「${m.title}」を完了しました`,
            eventId: incomingP.id,
            missionId: m.id,
            actorId:   req.user.id,
            actorName: req.user.username,
          },
        });
      }

      // (E) アーカイブから未完了に戻された（cleared → cleared 以外）→ 全メンバー（実行者除く）
      if (prevStatus === 'cleared' && newStatus !== 'cleared') {
        notifications.push({
          userIds: projectMembers.filter(uid => uid !== req.user.id),
          notif: {
            type:      'mission_reverted',
            message:   `${req.user.username} さんが「${m.title}」を未完了に戻しました`,
            eventId: incomingP.id,
            missionId: m.id,
            actorId:   req.user.id,
            actorName: req.user.username,
          },
        });
      }

      // (D) 新規ミッション作成 / (F) 既存ミッションの内容変更
      if (!prev) {
        // ★新規イベントの作成（上の created のループ）は通らない＝初期タスクは投稿されない（意図どおり）
        webhookCreated.push({ id: m.id, title: m.title, assigneeIds: _resolveAssigneeIds(m), dates: m.dates });
        // アプリ内通知は従来どおり全メンバー（実行者除く）
        notifications.push({
          userIds: projectMembers.filter(uid => uid !== req.user.id),
          notif: {
            type:      'mission_created',
            message:   `${req.user.username} さんが「${m.title}」を作成しました`,
            eventId: incomingP.id,
            missionId: m.id,
            actorId:   req.user.id,
            actorName: req.user.username,
          },
        });

        // ── push（担当者の有無で排他。両方は送らない）──
        const assignees = _resolveAssigneeIds(m).filter(uid => uid !== req.user.id);
        if (assignees.length > 0) {
          pushJobs.push({
            userIds: assignees,
            missionId: m.id,
            title: 'ミッションが割り当てられました',
            body:  `「${m.title}」が割り当てられました！`,
          });
        } else {
          pushJobs.push({
            userIds: projectMembers.filter(uid => uid !== req.user.id),
            missionId: m.id,
            title: 'ミッションが作成されました',
            body:  `「${m.title}」が作成されました！`,
          });
        }
      } else if (_missionContentChanged(prev, m)) {
        // 内容変更は「担当者 ∪ 管理者」に絞る（従来は全メンバーで、編集のたびに
        // 無関係なメンバーにも通知が溜まっていた）。担当者がいなければ管理者のみ。
        const updateTargets = [...new Set([
          ..._resolveAssigneeIds(m),
          ..._getManagerIds(existing),
        ])].filter(uid => uid !== req.user.id);
        if (updateTargets.length > 0) {
          notifications.push({
            userIds: updateTargets,
            notif: {
              type:      'mission_updated',
              message:   `${req.user.username} さんが「${m.title}」を変更しました`,
              eventId: incomingP.id,
              missionId: m.id,
              actorId:   req.user.id,
              actorName: req.user.username,
            },
          });
        }
      }
    }

    const existingMissionIds  = Object.keys(existing.missions  || {});
    const existingProposalIds = Object.keys(existing.proposals || {});
    const incomingMissionIds  = new Set((incomingP.missions  || []).map(m => m.id));
    const incomingProposalIds = new Set((incomingP.proposals || []).map(p => p.id));
    // ★初期タスク（目的 def-1・企画 def-3。isDeletable:false）は消させない（送られてこなくても tombstone を立てない。2026-11-05）
    const _undeletable = (id) => _INITIAL_TASK_IDS.has(id) || existing.missions[id]?.fields?.isDeletable?.v === false;
    const missionDeletions   = existingMissionIds.filter(id  => !incomingMissionIds.has(id)  && !existing.missions[id].deletedAt && !_undeletable(id));
    const proposalDeletions  = existingProposalIds.filter(id => !incomingProposalIds.has(id) && !existing.proposals[id].deletedAt);

    // 未完了に戻した・完了者から外した・削除したタスクの提出物（R2 のファイルごと消す）
    let purgeSubs = null, purgeKeys = [];
    if (missionDeletions.length > 0 || (incomingP.missions || []).some(m => {
      const prev = prevMissionsMap[m.id];
      return prev && ((prev.status === 'cleared' && (m.status || 'yet') !== 'cleared')
        || (Array.isArray(prev.individualClearedBy) && prev.individualClearedBy.length > 0));
    })) {
      purgeSubs = await submissionStore.getSubmissionsForProject(incomingP.id);
      purgeKeys = _submissionKeysToPurge(prevMissionsMap, incomingP.missions, missionDeletions, purgeSubs);
    }

    // clearedData を submissions コレクションに分離
    const patchFlat = { ...incomingP };
    // ★消すキーは clearedData から外してから書く（同じ保存で書き戻して生き返らせない）
    if (purgeKeys.length > 0 && patchFlat.clearedData && typeof patchFlat.clearedData === 'object') {
      patchFlat.clearedData = { ...patchFlat.clearedData };
      for (const k of purgeKeys) delete patchFlat.clearedData[k];
    }
    _sanitizeEventFields(incomingP.id, patchFlat, existing.fields?.headerImage?.v || null);
    await _guardPublicKnowledge(incomingP.id, patchFlat, existing);
    await _extractClearedData(incomingP.id, patchFlat);

    const merged = await eventStore.applyPatch(incomingP.id, patchFlat, {
      timestamp: now, missionDeletions, proposalDeletions,
    });
    // アーカイブの公開（false/未設定 → true）をメンバーへ知らせる（イベント設定のスイッチ・振り返り後の問いかけの経路）
    _notifyArchivePublished(merged, req.user, {
      basic:     existing.fields?.publicBasicInfo?.v !== true && merged?.fields?.publicBasicInfo?.v === true,
      knowledge: existing.fields?.publicKnowledge?.v !== true && merged?.fields?.publicKnowledge?.v === true,
    });
    // ★消すのはタスクの保存が通ってから（保存に失敗したのに提出物だけ消えた、を起こさない）
    if (purgeKeys.length > 0) await _purgeSubmissions(incomingP.id, purgeSubs, purgeKeys);

    const broadcastFlat = crdt.crdtToFlat(merged);
    await _mergeSubmissions(incomingP.id, broadcastFlat);
    eventBus.broadcast(incomingP.id, 'eventUpdated', {
      eventId: incomingP.id, rev: merged.rev, event: broadcastFlat,
    }, clientId);

    await Promise.all(notifications.map(n => notifStore.notifyAll(n.userIds, n.notif)));

    // push は保存が成功してから送る（失敗しても本処理は止めない）
    for (const j of pushJobs) {
      _sendMissionPush(j.userIds, incomingP.id, j.missionId, j.title, j.body);
    }
    // 外部連携も保存が成功してから（fire-and-forget）
    if (webhookCreated.length > 0 || webhookCleared.length > 0) {
      const eventName = existing.fields?.name?.v ?? incomingP.name;
      const base = { eventId: incomingP.id, eventName, actorName: req.user.username };
      _postMissionWebhook('created', { ...base, items: webhookCreated });
      for (const c of webhookCleared) _postMissionWebhook('cleared', { ...base, items: [c] });
    }
    savedIds.push(incomingP.id);
  }

  return { savedIds };
}

app.put('/api/data', requireAuth, async (req, res) => {
  const _t0 = Date.now();
  try {
    const incoming  = req.body?.events || req.body?.projects || [];  // eventsが新名、projectsは後方互換

    // 提出物画像の検証は保存を始める前に行う（途中まで書き込まれるのを防ぐ）
    const submissionErr = _validateIncomingSubmissions(incoming);
    if (submissionErr) return res.status(400).json({ ok: false, error: submissionErr });

    const current     = await eventStore.listEventsForUser(req.user.id);
    const incomingIds = new Set(incoming.map(p => p.id));
    const now         = Date.now();

    // ★新規作成と既存更新は PATCH /api/data と共用（_saveIncomingEvents）。
    //   ここに処理を書き戻さないこと（2経路で挙動がずれる）。
    const saved = await _saveIncomingEvents(req, incoming, current, now);
    if (saved.error) return res.status(saved.error.status).json(saved.error.body);
    // --- 削除 ---
    for (const p of current) {
      if (incomingIds.has(p.id)) continue;
      const role = eventStore.getRole(p, req.user.id);
      if (role === 'owner') {
        // R2 の提出画像を削除（Mongo docs を消す前にURLからキーを逆引きする）。
        // 失敗してもイベント削除自体は止めない（fire-and-forget）。
        try {
          const subs = await submissionStore.getSubmissionsForProject(p.id);
          for (const mid of Object.keys(subs)) {
            // ★images・旧形式の画像・添付ファイルをすべて消す（submissionStore.storedUrlsOf）
            for (const url of submissionStore.storedUrlsOf(subs[mid])) {
              const key = _r2KeyUnder(url, `submissions/${p.id}/`);
              if (key) r2.deleteObject(key).catch(e => console.warn('[r2] submission image delete warn:', e.message));
            }
          }
        } catch (e) { console.warn('[delete] R2 cleanup warn:', e.message); }

        // 関連データを即時・完全に消去（残骸を残さない）
        // ヘッダー画像（イベントの項目。提出物ではないので上の後始末に入らない）
        const headerKey = _r2KeyUnder(p.fields?.headerImage?.v, `submissions/${p.id}/`);
        if (headerKey) r2.deleteObject(headerKey).catch(e => console.warn('[r2] header image delete warn:', e.message));
        await eventStore.deleteEvent(p.id);
        await submissionStore.deleteAllForProject(p.id);
        await notifStore.deleteByEventId(p.id);
        await eventLogStore.deleteByProject(p.id);
        await inviteStore.deleteForProject(p.id);
        await chatStore.deleteAllForEvent(p.id);
        await webhookStore.remove(p.id);   // 外部連携（Discord / Slack の URL）も残さない
        await exploreStore.deleteForEvent(p.id);   // 公開ページのいいね・コメント
        eventBus.broadcast(p.id, 'eventDeleted', { eventId: p.id });
        eventBus.closeChannel(p.id);
      } else if (role === 'member') {
        p.members = p.members.filter(m => m.userId !== req.user.id);
        await eventStore.saveEvent(p);
        eventBus.broadcast(p.id, 'memberLeft', { eventId: p.id, userId: req.user.id });
        eventBus.revoke(p.id, req.user.id);
        logServerEvent(p.id, req.user.id, 'member_left', {});
      }
    }

    // 遅い保存だけを記録する（常時ログは Hobby のログ保持を圧迫するため閾値付き）。
    // maxPoolSize=10 の接続待ちや Atlas M0 のスロークエリを検知する目的。
    const _ms = Date.now() - _t0;
    if (_ms > SLOW_SAVE_WARN_MS) {
      console.warn(`[slow] PUT /api/data ${_ms}ms events=${incoming.length} user=${req.user.id}`);
    }
    // ★?return=events のときだけイベント一覧を同梱する。
    //   イベント作成直後のクライアントは「サーバーで正規化された members/roles」が
    //   必要で、従来はそのために GET /api/data を別途叩いていた（往復が1回増えていた）。
    //   通常の保存では返さない（一覧の再読み込みぶんだけ重くなるため）。
    // ★整形は GET /api/data と同じ _enrichEventsForClient を使う。
    //   ここだけ独自に組むと「作成直後だけ形が違う」不具合になる。
    // ★スロー警告より後ろに置く（警告は保存本体の時間だけを測る。改善前後の比較に使うため）。
    if (req.query.return === 'events') {
      const fresh  = await eventStore.listEventsForUser(req.user.id);
      const events = await _enrichEventsForClient(fresh);
      return res.json({ ok: true, events });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('PUT /api/data error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// 変わったイベントだけを保存する（部分保存）。
//
// ★PUT /api/data との違いは**ただ1つ、削除を扱わないこと**。
//   PUT は「送られてこなかったイベント＝削除」という意味を持ち、オーナーなら
//   タスク・提出物・通知・行動ログ・招待・チャット・R2 の画像まで消える。
//   ふだんの保存でその経路を通らせないために、入口を分けてある。
// ★**このハンドラに削除の処理を足さないこと。** 足した瞬間に、部分保存が
//   「送らなかったぶんを消す」意味を持ってしまう（事故の経路が全保存に広がる）。
// ★保存できた id を savedIds で返す。クライアントはこれを見て「保存済み」を確定させ、
//   返ってこなかったぶんは次の保存で再送する（途中で失敗しても変更が失われない）。
// ★新規イベントの作成もここを通れるが、クライアントは従来どおり
//   PUT + ?return=events を使う（_createEventAndReturnId）。
app.patch('/api/data', requireAuth, async (req, res) => {
  const _t0 = Date.now();
  try {
    const incoming = req.body?.events || [];
    if (!Array.isArray(incoming) || incoming.length === 0) {
      return res.status(400).json({ ok: false, error: '保存するイベントがありません' });
    }

    // 提出物画像の検証は保存を始める前に行う（途中まで書き込まれるのを防ぐ）
    const submissionErr = _validateIncomingSubmissions(incoming);
    if (submissionErr) return res.status(400).json({ ok: false, error: submissionErr });

    const current = await eventStore.listEventsForUser(req.user.id);
    const saved   = await _saveIncomingEvents(req, incoming, current, Date.now());
    if (saved.error) return res.status(saved.error.status).json(saved.error.body);

    const _ms = Date.now() - _t0;
    if (_ms > SLOW_SAVE_WARN_MS) {
      console.warn(`[slow] PATCH /api/data ${_ms}ms events=${incoming.length} user=${req.user.id}`);
    }
    // ★?return=events のときは、保存したイベント（savedIds）だけを整形して同梱する（2026-11-12）。
    //   イベント作成がこれを使う。以前は作成のたびに PUT で全イベントを送っていて、イベントが十数件のユーザーで
    //   10秒を超え、クライアントの打ち切り（8秒）で「作成に失敗しました」と出ていた（実際には作られていた）。
    // ★整形は GET /api/data と同じ _enrichEventsForClient（形をそろえる）
    if (req.query.return === 'events') {
      const fresh  = await eventStore.loadEvents(saved.savedIds || []);
      const events = await _enrichEventsForClient(fresh);
      return res.json({ ok: true, savedIds: saved.savedIds || [], events });
    }
    res.json({ ok: true, savedIds: saved.savedIds || [] });
  } catch (e) {
    console.error('PATCH /api/data error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ===== 操作履歴（行動ログ） =====

// サーバー側の権威ある操作を event_logs に記録する（fire-and-forget）。
// クライアントの logger.js（同意制・任意）では取りこぼす重要操作の監査用。
// ログ失敗で本処理を妨げないよう必ず catch する。
function logServerEvent(eventId, userId, event, props = {}) {
  eventLogStore.insertEvents([{
    event:     String(event).slice(0, 64),
    ts:        new Date(),
    clientTs:  new Date(),
    userId:    userId || null,
    sessionId: null,
    projectId: eventId ? String(eventId).slice(0, 64) : null,
    props:     (props && typeof props === 'object' && !Array.isArray(props)) ? props : {},
    ctx:       { source: 'server' },
  }]).catch(e => console.error('[logServerEvent]', e.message));
}

// イベントの操作履歴を取得（管理者権限必須）。event_logs を projectId で絞って新しい順に返す。
app.get('/api/events/:id/logs', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'not_found' });
    // ★運営の読み取り専用オブザーバー（ゴースト）も操作履歴を読める（読み取りのみ）
    if (!eventStore.canManage(p, req.user.id) && !_isObserverFor(req.user, p))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 200));
    const docs  = await eventLogStore.findByProject(req.params.id, limit);

    // userId → username 解決（ログに残る非メンバー/退会者も拾えるよう userStore で引く）
    const ids   = [...new Set(docs.map(d => d.userId).filter(Boolean))];
    const users = await userStore.findManyByIds(ids);
    const nameById = new Map(users.map(u => [u.id, u.username]));

    const logs = docs.map(d => ({
      event:    d.event,
      ts:       d.ts,
      userId:   d.userId || null,
      username: d.userId ? (nameById.get(d.userId) || '不明なユーザー') : 'ゲスト',
      props:    (d.props && typeof d.props === 'object') ? d.props : {},
    }));
    res.json({ ok: true, logs });
  } catch (e) {
    console.error('events/:id/logs error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ===== メンバー =====

app.get('/api/events/:id/members', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const memberIds = (p.members || []).map(m => m.userId);
    const users = await userStore.findManyByIds(memberIds);
    const usersMap = {};
    for (const u of users) usersMap[u.id] = u;

    const members = (p.members || []).map(m => {
      const roleIds = eventStore.getMemberRoleIds(p, m.userId);
      return {
        userId:    m.userId,
        role:      roleIds[0] || null,
        roles:     roleIds,
        joinedAt:  m.joinedAt,
        username:  usersMap[m.userId]?.username  || '(削除されたユーザー)',
        avatarUrl: usersMap[m.userId]?.avatarUrl || null,
      };
    });

    res.json({ ok: true, members, ownerId: p.ownerId, roles: eventStore.getRoles(p) });
  } catch (e) {
    console.error('GET /api/events/:id/members error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メンバーのロール変更（後方互換：単一ロール）
app.put('/api/events/:id/members/:userId/role', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: '管理者権限が必要です' });

    const targetId = req.params.userId;
    const newRole  = String(req.body?.role || '');
    const roles = eventStore.getRoles(p);
    if (!roles.find(r => r.id === newRole) || newRole === 'owner')
      return res.status(400).json({ ok: false, error: 'invalid_role' });

    const target = (p.members || []).find(m => m.userId === targetId);
    if (!target) return res.status(404).json({ ok: false, error: 'member not found' });
    if (eventStore.getRole(p, targetId) === 'owner')
      return res.status(400).json({ ok: false, error: 'オーナーのロールは変更できません' });

    eventStore.setMemberRoleIds(p, targetId, [newRole]);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'memberRoleChanged', { eventId: p.id, userId: targetId, role: newRole });
    logServerEvent(p.id, req.user.id, 'role_changed', { targetUserId: targetId, roles: [newRole] });
    res.json({ ok: true });
  } catch (e) {
    console.error('PUT /api/events/:id/members/:userId/role error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メンバーのロール変更（複数ロール）
app.put('/api/events/:id/members/:userId/roles', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    const callerIds = eventStore.getMemberRoleIds(p, req.user.id);
    console.log('[roles PUT] caller=%s callerRoles=%j canManage=%s', req.user.id, callerIds, eventStore.canManage(p, req.user.id));
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: '管理者権限が必要です' });

    const targetId = req.params.userId;
    let newRoles = req.body?.roles;
    if (!Array.isArray(newRoles)) return res.status(400).json({ ok: false, error: 'roles is required (array)' });
    newRoles = [...new Set(newRoles.map(String))];

    const allRoles = eventStore.getRoles(p);
    if (newRoles.includes('owner')) return res.status(400).json({ ok: false, error: 'owner ロールは割当不可' });
    for (const rid of newRoles) {
      if (!allRoles.find(r => r.id === rid)) return res.status(400).json({ ok: false, error: `不明なロール: ${rid}` });
    }

    const target = (p.members || []).find(m => m.userId === targetId);
    if (!target) return res.status(404).json({ ok: false, error: 'member not found' });
    if (eventStore.getRole(p, targetId) === 'owner')
      return res.status(400).json({ ok: false, error: 'オーナーのロールは変更できません' });

    if (newRoles.length === 0) newRoles = ['member'];

    eventStore.setMemberRoleIds(p, targetId, newRoles);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'memberRolesChanged', { eventId: p.id, userId: targetId, roles: newRoles });
    logServerEvent(p.id, req.user.id, 'role_changed', { targetUserId: targetId, roles: newRoles });

    if (targetId !== req.user.id) {
      const roleNames = newRoles.map(rid => allRoles.find(r => r.id === rid)?.name || rid);
      const pName = p.fields?.name?.v || 'イベント';
      await notifStore.addNotification(targetId, {
        type:      'role_assigned',
        message:   `「${pName}」でロール「${roleNames.join('・')}」が付与されました`,
        eventId: p.id,
        actorId:   req.user.id,
        actorName: req.user.username,
      });
    }

    res.json({ ok: true });
  } catch (e) {
    console.error('PUT /api/events/:id/members/:userId/roles error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== カスタムロール CRUD =====

app.get('/api/events/:id/roles', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    res.json({ ok: true, roles: eventStore.getRoles(p) });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/events/:id/roles', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'ロールの追加は管理者権限を持つメンバーのみ可能です' });

    const name      = String(req.body?.name || '').trim();
    const canManage = !!req.body?.canManage;
    // ★管理者権限が付いていたら閲覧のみは無視する（両立させない）。
    //   判定側（eventStore.isViewOnly）でも管理者権限を優先しているが、
    //   保存する時点で落としておけば、後からロール一覧を見た人が混乱しない。
    const viewOnly  = !canManage && !!req.body?.viewOnly;
    if (!name || name.length > 20) return res.status(400).json({ ok: false, error: 'ロール名は1〜20文字で入力してください' });

    const roles = eventStore.getRoles(p);
    if (roles.some(r => r.name === name)) return res.status(409).json({ ok: false, error: '同じ名前のロールが既に存在します' });

    const newRole = { id: eventStore.newRoleId(), name, canManage, viewOnly, builtIn: false };
    roles.push(newRole);
    eventStore.setRoles(p, roles);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'rolesChanged', { eventId: p.id });
    res.json({ ok: true, role: newRole });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.put('/api/events/:id/roles/:roleId', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'ロールの編集は管理者権限を持つメンバーのみ可能です' });

    const roles  = eventStore.getRoles(p);
    const target = roles.find(r => r.id === req.params.roleId);
    if (!target) return res.status(404).json({ ok: false, error: 'role not found' });
    if (target.builtIn && req.params.roleId === 'owner') return res.status(400).json({ ok: false, error: 'オーナーロールは変更できません' });

    if (typeof req.body?.name === 'string') {
      const name = req.body.name.trim();
      if (!name || name.length > 20) return res.status(400).json({ ok: false, error: 'ロール名は1〜20文字で入力してください' });
      if (roles.some(r => r.name === name && r.id !== target.id)) return res.status(409).json({ ok: false, error: '同じ名前のロールが既に存在します' });
      target.name = name;
    }
    if (typeof req.body?.canManage === 'boolean') {
      if (req.params.roleId === 'owner') {
        // owner は常に true（変更不可）
      } else if (req.params.roleId === 'admin' && req.body.canManage === false) {
        return res.status(400).json({ ok: false, error: '管理者ロールの管理者権限は変更できません' });
      } else {
        target.canManage = req.body.canManage;
      }
    }
    if (typeof req.body?.viewOnly === 'boolean') {
      // ★組み込みロールには付けない（オーナー／管理者／メンバーの意味を変えない）
      if (target.builtIn) {
        return res.status(400).json({ ok: false, error: '組み込みロールには閲覧のみを設定できません' });
      }
      target.viewOnly = req.body.viewOnly;
    }
    // ★管理者権限が付いたら閲覧のみは落とす。両方立っている状態を保存しない
    //   （判定側でも管理者権限を優先するが、データ上も残さないほうが読みやすい）。
    if (target.canManage) target.viewOnly = false;

    eventStore.setRoles(p, roles);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'rolesChanged', { eventId: p.id });
    res.json({ ok: true, role: target });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.delete('/api/events/:id/roles/:roleId', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'ロールの削除は管理者権限を持つメンバーのみ可能です' });

    const roles  = eventStore.getRoles(p);
    const target = roles.find(r => r.id === req.params.roleId);
    if (!target) return res.status(404).json({ ok: false, error: 'role not found' });
    if (target.builtIn) return res.status(400).json({ ok: false, error: '組み込みロールは削除できません' });

    (p.members || []).forEach(m => {
      const ids      = eventStore.getMemberRoleIds(p, m.userId);
      const filtered = ids.filter(rid => rid !== target.id);
      eventStore.setMemberRoleIds(p, m.userId, filtered.length > 0 ? filtered : ['member']);
    });

    eventStore.setRoles(p, roles.filter(r => r.id !== target.id));
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'rolesChanged', { eventId: p.id });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== ミッション申告 =====

app.post('/api/events/:id/missions/:mid/claim', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const m = _missionToFlat(p.missions?.[req.params.mid], req.params.mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });
    if (!m.selfClaim) return res.status(400).json({ ok: false, error: 'このミッションは申告制ではありません' });

    if (m.claimDeadline && Date.now() > m.claimDeadline)
      return res.status(400).json({ ok: false, error: '応募期限を過ぎています' });
    if (Array.isArray(m.assignees) && m.assignees.length > 0)
      return res.status(400).json({ ok: false, error: '既に担当が確定しています' });

    const applicants = Array.isArray(m.claimApplicants) ? m.claimApplicants.slice() : [];
    if (applicants.includes(req.user.id)) return res.status(400).json({ ok: false, error: '既に申告済みです' });
    applicants.push(req.user.id);
    _setMissionField(p, req.params.mid, 'claimApplicants', applicants);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'missionApplicantAdded', { eventId: p.id, missionId: req.params.mid, userId: req.user.id });
    logServerEvent(p.id, req.user.id, 'claim_applied', { missionId: req.params.mid, title: m.title });

    const managerIds = _getManagerIds(p).filter(uid => uid !== req.user.id);
    await notifStore.notifyAll(managerIds, {
      type:      'someone_claimed',
      message:   `${req.user.username} さんが「${m.title}」に応募しました`,
      eventId: p.id, missionId: req.params.mid,
      actorId: req.user.id, actorName: req.user.username,
    });
    await notifStore.addNotification(req.user.id, {
      type:      'self_claimed',
      message:   `「${m.title}」に応募しました。担当者が決まり次第お知らせします`,
      eventId: p.id, missionId: req.params.mid,
      actorId: req.user.id, actorName: req.user.username,
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('POST claim error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 申告取り消し
app.delete('/api/events/:id/missions/:mid/claim', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const m = _missionToFlat(p.missions?.[req.params.mid], req.params.mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });
    if (!m.selfClaim) return res.status(400).json({ ok: false, error: 'このミッションは申告制ではありません' });

    if (Array.isArray(m.assignees) && m.assignees.length > 0)
      return res.status(400).json({ ok: false, error: '担当確定後は取り消せません' });
    const applicants = Array.isArray(m.claimApplicants) ? m.claimApplicants.slice() : [];
    const idx = applicants.indexOf(req.user.id);
    if (idx < 0) return res.status(400).json({ ok: false, error: '申告していません' });
    applicants.splice(idx, 1);
    _setMissionField(p, req.params.mid, 'claimApplicants', applicants);

    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'missionUnclaimed', { eventId: p.id, missionId: req.params.mid });
    logServerEvent(p.id, req.user.id, 'claim_unapplied', { missionId: req.params.mid, title: m.title });
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE claim error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 選定（selection）
app.post('/api/events/:id/missions/:mid/select-claims', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id)) return res.status(403).json({ ok: false, error: '管理者権限がありません' });

    const m = _missionToFlat(p.missions?.[req.params.mid], req.params.mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });
    if (!m.selfClaim)
      return res.status(400).json({ ok: false, error: '申告制のミッションのみ選定できます' });
    if (Array.isArray(m.assignees) && m.assignees.length > 0)
      return res.status(400).json({ ok: false, error: '既に選定済みです' });

    let selected = req.body?.userIds;
    if (!Array.isArray(selected) || selected.length === 0)
      return res.status(400).json({ ok: false, error: 'userIds (配列) を1名以上指定してください' });
    selected = [...new Set(selected.map(String))];

    const applicants = Array.isArray(m.claimApplicants) ? m.claimApplicants : [];
    for (const uid of selected) {
      if (!applicants.includes(uid)) return res.status(400).json({ ok: false, error: '申告者の中から選んでください' });
    }

    _setMissionField(p, req.params.mid, 'assignees', selected);
    _setMissionField(p, req.params.mid, 'assignee',  { type: 'user', userId: selected[0] });
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'missionSelected', { eventId: p.id, missionId: req.params.mid });
    logServerEvent(p.id, req.user.id, 'claim_selected', { missionId: req.params.mid, title: m.title, assignees: selected });
    await _notifyAssignmentDecided(p, req.params.mid, m, selected, req.user);
    res.json({ ok: true, assignees: selected });
  } catch (e) {
    console.error('select-claims error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ミッション完了（メンバー可）
// PUT /api/data は canManage 必須のため、一般メンバーが完了しても永続化されず
// 再読み込みで未完了に戻る不具合があった。完了はメンバーの正当な操作なので専用化する。
// load→mutate→saveEvent パターン（CLAUDE.md「ミッション操作系」）。
// 振り返り（困ったこと／どう乗り越えたか／公開可否）だけを後から編集する。
//
// ★/complete を流用しないこと。あちらは呼ぶたびに山のオブジェクトを引き直し
//   （_rollMissionObject）、完了通知と Web Push も再送する。振り返りの
//   書き直しでオブジェクトが変わると「完了時に1回だけ引いて以後は読むだけ」
//   という決まりが壊れ、リロードのたびに山の風景が変わる。
// ★編集できるのは「提出した本人」と「管理者権限を持つ人」。
//   本人＝自分の言葉を直せる。管理者＝アーカイブを整えられる
//   （概要・開催場所の編集と同じ権限）。
// ★個別完了は提出物が人数ぶんある。どれを編集するかはサーバー側で
//   自分の複合キー（<mid>_u_<userId>）から決める。クライアントに
//   キーを送らせると他人の提出物を書き換えられてしまう。
app.patch('/api/events/:id/missions/:mid/reflection', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const mid = req.params.mid;
    const m = _missionToFlat(p.missions?.[mid], mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });

    const canMgr = eventStore.canManage(p, req.user.id);
    // 対象の提出物を決める。
    //   個別完了 … 管理者は body.targetUserId で他人ぶんも直せる。指定が無ければ自分ぶん
    //   通常完了 … ミッションIDそのもの
    let key = mid;
    if (m.individualClear) {
      const target = (canMgr && typeof req.body?.targetUserId === 'string')
        ? req.body.targetUserId : req.user.id;
      key = `${mid}_u_${target}`;
    }

    const sub = await submissionStore.getSubmission(p.id, key);
    if (!sub) return res.status(404).json({ ok: false, error: '提出物が見つかりません' });
    // ★2026-12-02：担当者も直せる（個別完了は上で自分ぶんに絞っている）。PATCH …/submission と同じ判定
    if (!canMgr && sub.submittedBy !== req.user.id
        && (m.individualClear || !_resolveAssigneeIds(m).includes(req.user.id))) {
      return res.status(403).json({ ok: false, error: '編集できるのは完了した人・担当者・管理者だけです' });
    }

    // ★検証は完了時と同じ関数を通す（200字で切る／shareable は本文があるときだけ true）。
    //   ★partial：送られてきた項目だけを書く。振り返りページは outcome だけを先に保存するので、
    //     ここで3項目を毎回書くと本文が空で上書きされる。
    const reflection = _sanitizeReflection(req.body, { partial: true, existing: sub });
    if (Object.keys(reflection).length === 0) {
      return res.status(400).json({ ok: false, error: '更新する項目がありません' });
    }
    const ok = await submissionStore.updateReflection(p.id, key, reflection);
    if (!ok) return res.status(404).json({ ok: false, error: '提出物が見つかりません' });
    // 「他の団体にも公開してよい」が初めて選ばれたら、このイベントの確認を済ませた印を立てる
    // （クライアントは確認モーダルを出してから保存してくる。以後はだれが選んでもモーダルを出さない）
    const shareConfirmedAt = reflection.shareable === true
      ? ((await eventStore.markShareConfirmed(p.id)) ? Date.now() : (p.fields?.shareConfirmedAt?.v || Date.now()))
      : (p.fields?.shareConfirmedAt?.v || null);

    logServerEvent(p.id, req.user.id, 'reflection_edited', { missionId: mid });

    // ★イベント本体（CRDT）は触っていないので eventUpdated は流さない。
    //   提出物は /api/data の合成でしか配られないため、他の端末は次の取得で反映される。
    res.json({ ok: true, reflection, shareConfirmedAt });
  } catch (e) {
    console.error('PATCH reflection error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 提出内容（本文・画像・PDF）を書き換える。アーカイブの編集モードから（★管理者だけ）。
// ★振り返り・山のオブジェクト・提出者・日時は触らない（upsertSubmissionFields は渡した項目だけ $set）。
//   saveSubmission（丸ごと差し替え）を使わないこと。
// ★個別完了は targetUserId でその人の提出物（<mid>_u_<userId>）を直す。指定が無ければ 400。
// ★外した画像・PDF（とその1ページ目の絵）は R2 から消す。このイベントのものだけ。
// 提出内容の本文の上限（2026-11-07 に 20,000 → 1,000。指示書B §7-2。2026-11-14 に 4,000 へ広げた）。★安全網（貼り付け事故を止める）であって、
//   書く量を変えるのは目安と箇条書きの仕事。数えるのは印（{{…}}）を外した文字。
// ★既存の長い本文は切らない：前の本文より長くならない限り、上限を超えていても保存し直してよい
//   （切ると、編集して保存した瞬間に本文が消える）。超えて伸ばそうとしたら 400（黙って切らない）
const SUBMISSION_TEXT_MAX = 4000;
const SUBMISSION_TEXT_HARD_MAX = 20000;   // 何があってもこれ以上は受けない（以前の上限）
function _submissionTextLength(content, format) {
  if (format === 'image') return 0;
  return String(content ?? '').replace(/\{\{[^}]*\}\}/g, '').length;
}
function _submissionTooLong(content, format, prev) {
  const n = _submissionTextLength(content, format);
  if (n <= SUBMISSION_TEXT_MAX) return false;
  return n > (prev ? _submissionTextLength(prev.content, prev.format) : 0);
}
const SUBMISSION_TOO_LONG = `本文は${SUBMISSION_TEXT_MAX.toLocaleString('ja-JP')}字までです`;
app.patch('/api/events/:id/missions/:mid/submission', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★2026-12-02：管理者でなくても、完了した本人とそのタスクの担当者は直せる（閲覧のみのロールは不可）。
    //   個別完了は自分ぶんだけ。クライアント（mainBoard.js の _memberCanEditSub）と同じ判定に保つこと
    const canMgr = eventStore.canManage(p, req.user.id);
    if (!canMgr && eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const mid = req.params.mid;
    const m = _missionToFlat(p.missions?.[mid], mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });
    let key = mid;
    if (m.individualClear) {
      const target = req.body?.targetUserId;
      if (typeof target !== 'string' || !target) return res.status(400).json({ ok: false, error: 'targetUserId が必要です' });
      if (!canMgr && target !== req.user.id)
        return res.status(403).json({ ok: false, error: '直せるのは自分の提出だけです', code: 'not_owner' });
      key = `${mid}_u_${target}`;
    }
    const prev = await submissionStore.getSubmission(p.id, key);
    if (!prev) return res.status(404).json({ ok: false, error: '提出物が見つかりません' });
    if (!canMgr && !m.individualClear
        && prev.submittedBy !== req.user.id && !_resolveAssigneeIds(m).includes(req.user.id))
      return res.status(403).json({ ok: false, error: '直せるのは完了した人・担当者・管理者だけです', code: 'not_owner' });

    const imgs = _sanitizeSubmissionImages(p.id, req.body?.images);
    if (imgs.error) return res.status(400).json({ ok: false, error: imgs.error });
    const fls = _sanitizeSubmissionFiles(p.id, req.body?.files);
    if (fls.error) return res.status(400).json({ ok: false, error: fls.error });
    const images = imgs.images, files = fls.files;
    let content = String(req.body?.content ?? '').slice(0, SUBMISSION_TEXT_HARD_MAX);
    let format  = _submissionFormat(req.body?.format, content, p.id);
    if (_submissionTooLong(content, format, prev)) return res.status(400).json({ ok: false, error: SUBMISSION_TOO_LONG, code: 'too_long' });
    // 画像だけのときは旧形式（format:'image' + content に1枚目）も埋める（/complete と同じ）
    if (images.length > 0 && files.length === 0 && !content.trim()) { format = 'image'; content = images[0]; }

    await submissionStore.upsertSubmissionFields(p.id, key, { content, format, images, files });

    // 外したものを R2 から消す（fire-and-forget）
    const keep = new Set(submissionStore.storedUrlsOf({ content, format, images, files }));
    for (const url of submissionStore.storedUrlsOf(prev)) {
      if (keep.has(url)) continue;
      const k = _r2KeyUnder(url, `submissions/${p.id}/`);
      if (k) {
        r2.deleteObject(k).catch(e => console.warn('[r2] edited submission delete warn:', e.message));
      }
    }
    logServerEvent(p.id, req.user.id, 'submission_edited', { missionId: mid, individual: !!m.individualClear });
    // ★概要（def-3）を書き換えたら description にも写し、ほかの端末へ配る（概要はアーカイブの先頭・招待ページに出る）
    if (mid === SUMMARY_TASK_ID && !m.individualClear) {
      const updated = await eventStore.applyPatch(p.id, { id: p.id, description: _summaryTextOf(content, format) });
      if (updated) {
        const flat = crdt.crdtToFlat(updated);
        await _mergeSubmissions(p.id, flat);
        eventBus.broadcast(p.id, 'eventUpdated', { eventId: p.id, rev: updated.rev, event: flat }, req.get('X-Client-Id') || null);
      }
    }
    // ★それ以外の提出物は /api/data の合成でしか配られない（eventUpdated は流さない。振り返りの編集と同じ）
    res.json({ ok: true, submission: await submissionStore.getSubmission(p.id, key) });
  } catch (e) {
    console.error('PATCH submission error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 提出画像を1枚アップロードして URL を返す（完了の前に、1枚ずつ呼ばれる）。
// ★1回に1枚だけ受ける。複数枚をまとめて受けないこと（express.json の上限 5MB）。
// ★クライアントは順番に送る（並列にしない）。512MB / 0.5CPU で dataURL の展開が重なると詰まる。
// ★完了されなかった画像は R2 に残りうる（完了の直前に送るので、失敗して諦めたときだけ）。
app.post('/api/events/:id/submission-images', requireAuth, uploadLimiter, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const dataUrl = req.body?.dataUrl;
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:'))
      return res.status(400).json({ ok: false, error: 'invalid_image' });
    const imgErr = _validateSubmissionImage(dataUrl, 'image');
    if (imgErr) return res.status(400).json({ ok: false, error: imgErr });
    if (!r2.isConfigured())
      return res.status(503).json({ ok: false, error: '画像を保存できませんでした', code: 'storage_unavailable' });

    const ext = (/^data:image\/(png|webp|gif);/.exec(dataUrl) || [null, 'jpg'])[1];
    const key = `submissions/${p.id}/img_${r2.randomSuffix()}.${ext}`;
    const url = await r2.uploadDataUrl(dataUrl, key);
    res.json({ ok: true, url });
  } catch (e) {
    console.error('[r2] submission image upload error:', e.message);
    res.status(500).json({ ok: false, error: '画像を保存できませんでした' });
  }
});

// 添付ファイルを R2 へ直接送るための署名付き URL を渡す（2026-12-02）。body { name, size }
// ★ファイル本体はサーバーを通らない（ブラウザが R2 へ PUT する）。100MB の動画でもサーバーのメモリを食わない。
// ★形式は拡張子で決め、Content-Type と大きさ（Content-Length）を署名に入れる（送る側が変えられない）。
// ★キーはサーバーが決める（submissions/<eventId>/file_<乱数>.<拡張子>）。完了・保存の検査（_sanitizeSubmissionFiles）はこの形だけを通す。
// ★R2 バケットに CORS（このアプリのオリジンからの PUT）が要る。無いとブラウザの PUT が失敗する
//   （クライアントは PDF 10MB までなら下の旧経路に落とす）。
app.post('/api/events/:id/submission-files/sign', requireAuth, uploadLimiter, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const ext = _attachExt(req.body?.name);
    if (!ext) return res.status(400).json({ ok: false, error: 'unsupported_type' });
    const size = Number(req.body?.size);
    if (!Number.isSafeInteger(size) || size <= 0) return res.status(400).json({ ok: false, error: 'invalid_file' });
    if (size > SUBMISSION_FILE_MAX_BYTES) return res.status(413).json({ ok: false, error: 'file_too_large' });
    if (!r2.isConfigured())
      return res.status(503).json({ ok: false, error: 'ファイルを保存できませんでした', code: 'storage_unavailable' });

    const contentType = ATTACH_TYPES[ext];
    const key = `submissions/${p.id}/file_${r2.randomSuffix()}.${ext}`;
    const uploadUrl = await r2.presignUpload(key, contentType, size);
    res.json({ ok: true, uploadUrl, url: r2.publicUrlOf(key), contentType });
  } catch (e) {
    console.error('[r2] presign upload error:', e.message);
    res.status(500).json({ ok: false, error: 'ファイルを保存できませんでした' });
  }
});

// 添付ファイル（PDF）を1つアップロードして URL を返す（完了の前に、1つずつ呼ばれる）。
// ★2026-12-02 から旧経路（R2 へ直接送れなかったときの予備。PDF・SUBMISSION_PDF_RELAY_MAX_BYTES まで）。
// ★本文は JSON ではなく PDF そのもの（Content-Type: application/pdf）。dataURL にすると
//   3割膨らみ、express.json の上限 5MB に 10MB の PDF が入らない。
// ★上限を超えたら 413 を JSON で返す（express.raw の既定はエラーページ）。
const _pdfBody = express.raw({ type: 'application/pdf', limit: SUBMISSION_PDF_RELAY_MAX_BYTES });
function _readPdfBody(req, res, next) {
  _pdfBody(req, res, (err) => {
    if (err) {
      const tooLarge = err.type === 'entity.too.large';
      return res.status(tooLarge ? 413 : 400).json({ ok: false, error: tooLarge ? 'file_too_large' : 'invalid_file' });
    }
    next();
  });
}
app.post('/api/events/:id/submission-files', requireAuth, uploadLimiter, _readPdfBody, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const buf = req.body;
    // ★中身が本当に PDF か（先頭が %PDF-）。Content-Type は送る側が自由に付けられる
    if (!Buffer.isBuffer(buf) || buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-')
      return res.status(400).json({ ok: false, error: 'invalid_file' });
    if (!r2.isConfigured())
      return res.status(503).json({ ok: false, error: 'ファイルを保存できませんでした', code: 'storage_unavailable' });

    const key = `submissions/${p.id}/file_${r2.randomSuffix()}.pdf`;
    const url = await r2.uploadBuffer(buf, key, 'application/pdf');
    res.json({ ok: true, url });
  } catch (e) {
    console.error('[r2] submission file upload error:', e.message);
    res.status(500).json({ ok: false, error: 'ファイルを保存できませんでした' });
  }
});

// 添付ファイルのダウンロード。署名付きの一時 URL へ転送する（ファイル本体はサーバーを通らない）。
// ★メンバーだけ。受け付けるのはこのイベントの添付 PDF の URL だけ（任意の R2 オブジェクトを署名させない）。
app.get('/api/events/:id/files/download', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).send('not found');
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).send('forbidden');
    const url = String(req.query.u || '');
    // ★署名するのは、このイベントの添付（file_*.<ATTACH_TYPES>）と画像（submissions/<id>/ の下の png|jpg|jpeg|webp|gif。2026-12-03）だけ
    //   画像は旧形式のキー（<missionId>_<乱数>.jpg）もあるので、接頭辞ではなく拡張子で見る
    const fileKey = _r2KeyUnder(url, `submissions/${p.id}/file_`);
    const imgKey  = !fileKey && _r2KeyUnder(url, `submissions/${p.id}/`);
    const key = fileKey || imgKey;
    const ext = fileKey ? _attachExt(fileKey)
      : (imgKey && (/\.(png|jpe?g|webp|gif)$/i.exec(imgKey) || [])[1]?.toLowerCase()) || null;
    if (!ext || !r2.isConfigured())
      return res.status(400).send('invalid');
    // ★保存する名前の拡張子は、実体（キー）の拡張子にそろえる（名前だけ .exe などにさせない）
    const name = _attachName(req.query.n, `file.${ext}`);
    const nameExt = (/\.([a-z0-9]{1,5})$/i.exec(name) || [])[1]?.toLowerCase();
    res.redirect(302, await r2.presignDownload(key, nameExt === ext ? name : `${name}.${ext}`));
  } catch (e) {
    console.error('[r2] presign error:', e.message);
    res.status(500).send('error');
  }
});

app.post('/api/events/:id/missions/:mid/complete', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const mid = req.params.mid;
    const m = _missionToFlat(p.missions?.[mid], mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });
    if (m.status === 'cleared') return res.status(400).json({ ok: false, error: '既に完了しています' });

    const userId = req.user.id;
    let content   = String(req.body?.content ?? '').slice(0, SUBMISSION_TEXT_HARD_MAX);
    let format    = _submissionFormat(req.body?.format, content, p.id);
    if (_submissionTooLong(content, format, null)) return res.status(400).json({ ok: false, error: SUBMISSION_TOO_LONG, code: 'too_long' });
    // 画像（R2 の URL。1枚ずつ POST /submission-images で送ったもの）。本文と同時に持てる
    const imgs = _sanitizeSubmissionImages(p.id, req.body?.images);
    if (imgs.error) return res.status(400).json({ ok: false, error: imgs.error });
    const images = imgs.images;
    // 添付ファイル（PDF。1つずつ POST /submission-files で送ったもの）
    const fls = _sanitizeSubmissionFiles(p.id, req.body?.files);
    if (fls.error) return res.status(400).json({ ok: false, error: fls.error });
    const files = fls.files;
    // ★画像だけの提出は旧形式（format:'image' + content に1枚目）も埋めておく。
    //   images を知らない表示（古いクライアント・他の画面）でも1枚目は見えるようにするため。
    if (images.length > 0 && !content.trim()) { format = 'image'; content = images[0]; }
    const now     = Date.now();
    // 振り返り（任意）。★個別完了・通常完了のどちらでも受ける
    const reflection = _sanitizeReflection(req.body);
    // 山に出るオブジェクト。★サーバーでのみ引く（クライアントに引かせない）
    const rolled = await _rollMissionObject(m);

    // 画像の形式・サイズを検証（R2 へ送る前に弾く。OOM 対策）
    const imgErr = _validateSubmissionImage(content, format);
    if (imgErr) return res.status(400).json({ ok: false, error: imgErr });

    // 画像 dataURL → R2 アップロード（_extractClearedData と同じ扱い）
    if (format === 'image' && content.startsWith('data:') && r2.isConfigured()) {
      try {
        const ext = content.startsWith('data:image/png') ? 'png' : 'jpg';
        const key = `submissions/${p.id}/${mid}_${r2.randomSuffix()}.${ext}`;
        content = await r2.uploadDataUrl(content, key);
      } catch (e) {
        console.error('[r2] complete upload error:', e.message);
      }
    }

    let becameCleared        = false;
    // ★前の提出物が残っていたら、新しい提出に含まれないファイルを R2 から消す
    //   （saveSubmission は記録を丸ごと差し替えるので、消さないとファイルだけが残る）
    const subKey = m.individualClear ? `${mid}_u_${userId}` : mid;
    const prevSub = await submissionStore.getSubmission(p.id, subKey);

    if (m.individualClear) {
      // 個別完了：individualClearedBy に自分を追加し、composite key で提出を保存
      const clearedBy = Array.isArray(m.individualClearedBy) ? m.individualClearedBy.slice() : [];
      if (clearedBy.includes(userId)) return res.status(400).json({ ok: false, error: '既に完了しています' });
      clearedBy.push(userId);
      _setMissionField(p, mid, 'individualClearedBy', clearedBy, now);
      _setMissionField(p, mid, 'clearFormat', format, now);
      await submissionStore.saveSubmission(p.id, `${mid}_u_${userId}`, {
        content, format, images, files, title: m.title, timestamp: now, submittedBy: userId,
        ...reflection, ...rolled,
      });

      // 全担当者が完了したら status を進める
      const assigneeIds = Array.isArray(m.assignees) && m.assignees.length > 0
        ? m.assignees
        : (m.assignee?.type === 'user' ? [m.assignee.userId] : []);
      const allDone = assigneeIds.length > 0 && assigneeIds.every(id => clearedBy.includes(id));
      if (allDone) {
        _setMissionField(p, mid, 'status', 'cleared', now);
        becameCleared = true;
      }
    } else {
      _setMissionField(p, mid, 'clearFormat', format, now);
      _setMissionField(p, mid, 'status', 'cleared', now);
      await submissionStore.saveSubmission(p.id, mid, {
        content, format, images, files, title: m.title, timestamp: now, submittedBy: userId,
        ...reflection, ...rolled,
      });
      // ★初期タスク def-3（どんなイベントか、概要を書いてみよう）の提出内容が概要の実体（2026-10-02 にふたたびつないだ）。
      //   description に同じ文章（印を外したもの）を写す。AI の提案・公開データ・招待ページが description を読むため
      if (mid === SUMMARY_TASK_ID) _setEventField(p, 'description', _summaryTextOf(content, format), now);
      becameCleared = true;
    }

    await eventStore.saveEvent(p);

    if (prevSub) {
      const keep = new Set(submissionStore.storedUrlsOf({ content, format, images, files }));
      for (const url of submissionStore.storedUrlsOf(prevSub)) {
        if (keep.has(url)) continue;
        const k = _r2KeyUnder(url, `submissions/${p.id}/`);
        if (k) {
          r2.deleteObject(k).catch(e => console.warn('[r2] replaced submission delete warn:', e.message));
        }
      }
    }

    const flat = crdt.crdtToFlat(p);
    await _mergeSubmissions(p.id, flat);
    eventBus.broadcast(p.id, 'eventUpdated', {
      eventId: p.id, rev: p.rev, event: flat,
    }, req.get('X-Client-Id') || null);

    // 通知（PUT /api/data の (B) と同じ条件）
    if (becameCleared) {
      await notifStore.notifyAll(
        (p.members || []).map(x => x.userId).filter(uid => uid !== userId),
        {
          type: 'mission_cleared',
          message: `${req.user.username} さんが「${m.title}」を完了しました`,
          eventId: p.id, missionId: mid,
          actorId: userId, actorName: req.user.username,
        });
      // push は管理者だけに鳴らす（★通常の完了はこの経路を通る）
      _sendMissionPush(
        _getManagerIds(p).filter(uid => uid !== userId),
        p.id, mid,
        'ミッションが完了しました',
        `${req.user.username}さんが「${m.title}」を完了しました！`,
      );
      // 外部連携（Discord / Slack）。個別完了は全員が終わったときだけここに来る
      _postMissionWebhook('cleared', {
        eventId: p.id, eventName: p.fields?.name?.v ?? '', actorName: req.user.username,
        items: [{ id: mid, title: m.title, assigneeIds: _resolveAssigneeIds(m), dates: m.dates }],
      });
    }
    // ★引いたオブジェクトを返す。クライアントは完了トーストの文言に使う
    //   （アップグレードが起きたことが伝わらないと動機づけにならない）。
    // ★振り返りを一緒に送って（2026-11-12。完了の確定を振り返りのページの最後まで遅らせた）、共有してよいが選ばれていたら、
    //   PATCH …/reflection と同じく、このイベントの初回確認を済ませた印を立てる
    let shareConfirmedAt;
    if (reflection.shareable === true) {
      shareConfirmedAt = (await eventStore.markShareConfirmed(p.id)) ? Date.now() : (p.fields?.shareConfirmedAt?.v || Date.now());
    }
    res.json({ ok: true, mission: _missionToFlat(p.missions[mid], mid), object: rolled, ...(shareConfirmedAt ? { shareConfirmedAt } : {}) });
  } catch (e) {
    console.error('complete error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== ミッションチャット =====
// ミッション詳細ページのチャット。mission_chats コレクション（chatStore）で永続化。
// SSE: chatMessage / chatDeleted / chatReaction（送信元クライアントは除外）。

// メッセージに送信者の username/avatarUrl を合成（/api/data の members 合成と同じ発想）
async function _enrichChatMessages(messages) {
  const ids = [...new Set(messages.map(m => m.userId))];
  const users = await userStore.findManyByIds(ids);
  const byId = {};
  for (const u of users) byId[u.id] = u;
  return messages.map(m => ({
    ...m,
    username:  byId[m.userId]?.username  || '不明なユーザー',
    avatarUrl: byId[m.userId]?.avatarUrl || null,
  }));
}

// メッセージ一覧
app.get('/api/events/:id/missions/:mid/chat', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    // ★運営の読み取り専用オブザーバー（ゴースト）も読める。送信・削除・リアクションは isMember のままなので、読むだけ
    if (!eventStore.isMember(p, req.user.id) && !_isObserverFor(req.user, p))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const messages = await chatStore.listForMission(req.params.id, req.params.mid);
    res.json({ ok: true, messages: await _enrichChatMessages(messages) });
  } catch (e) {
    console.error('chat list error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メッセージ送信
app.post('/api/events/:id/missions/:mid/chat', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const mid = req.params.mid;
    const m = _missionToFlat(p.missions?.[mid], mid);
    if (!m) return res.status(404).json({ ok: false, error: 'mission not found' });

    const text = String(req.body?.text ?? '').trim();
    if (!text) return res.status(400).json({ ok: false, error: 'メッセージを入力してください' });
    if (text.length > 2000) return res.status(400).json({ ok: false, error: 'メッセージが長すぎます' });

    // 返信（引用）：返信元のスナップショットをサーバー側で確定（クライアントの引用文は信用しない）
    let replyTo = null;
    const replyToId = req.body?.replyTo ? String(req.body.replyTo) : '';
    if (replyToId) {
      const orig = await chatStore.getMessage(replyToId);
      if (orig && orig.eventId === p.id && orig.missionId === mid) {
        const [origEnriched] = await _enrichChatMessages([orig]);
        replyTo = {
          id:       orig.id,
          userId:   orig.userId,
          username: origEnriched.username,
          text:     orig.text.length > 100 ? orig.text.slice(0, 100) + '…' : orig.text,
        };
      }
    }

    // 参加者は送信「前」に取得（通知対象＝これまでにチャットした人。自分の初回発言で自分に通知しないため）
    const participants = await chatStore.participantIds(p.id, mid);
    const saved = await chatStore.addMessage(p.id, mid, req.user.id, text, replyTo);
    const [enriched] = await _enrichChatMessages([saved]);

    eventBus.broadcast(p.id, 'chatMessage', {
      eventId: p.id, missionId: mid, message: enriched,
    }, req.get('X-Client-Id') || null);

    // 通知：担当者 + 管理者権限 + チャット参加者（送信者自身は除外、メンバー限定）
    // ★担当者はロールの割り当ても展開する（2026-12-05。以前はロールで割り当てたタスクでは、そのロールの人に届かなかった）
    const assigneeIds = _chatAssigneeIds(p, m);
    const memberIds = new Set((p.members || []).map(x => x.userId));
    const targets = [...new Set([..._getManagerIds(p), ...assigneeIds, ...participants])]
      .filter(uid => uid !== req.user.id && memberIds.has(uid));
    // ★担当が誰にも決まっていないミッションは、全メンバーを宛先にする。
    //   担当未定のまま会話が始まっているので、拾える人が誰か分からないため。
    const pushTargets = (assigneeIds.length === 0
      ? [...memberIds]
      : targets
    ).filter(uid => uid !== req.user.id && memberIds.has(uid));

    if (targets.length > 0) {
      const snippet = text.length > 30 ? text.slice(0, 30) + '…' : text;
      await notifStore.notifyAll(targets, {
        type:      'chat_message',
        message:   `${req.user.username} さんが「${m.title}」にコメントしました：${snippet}`,
        eventId: p.id, missionId: mid,
        actorId:   req.user.id, actorName: req.user.username,
      });
    }
    if (pushTargets.length > 0) {
      // ★push はアプリ内通知と宛先を揃える（担当者 ∪ 管理者 ∪ 過去の発言者）。
      //   加えて担当未割当なら全メンバー。tag が mission-<id> なので、
      //   同じミッションの連投は積み上がらず最新だけが残る。
      const snippet = text.length > 40 ? text.slice(0, 40) + '…' : text;
      _sendMissionPush(
        pushTargets, p.id, mid,
        `${m.title}`,
        `${req.user.username}：${snippet}`,
      );
    }

    res.json({ ok: true, message: enriched });
  } catch (e) {
    console.error('chat post error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メッセージ削除（本人 or 管理者権限）
app.delete('/api/events/:id/missions/:mid/chat/:msgId', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const msg = await chatStore.getMessage(req.params.msgId);
    if (!msg || msg.eventId !== p.id || msg.missionId !== req.params.mid) {
      return res.status(404).json({ ok: false, error: 'message not found' });
    }
    if (msg.userId !== req.user.id && !eventStore.canManage(p, req.user.id)) {
      return res.status(403).json({ ok: false, error: '削除できるのは本人か管理者のみです' });
    }

    await chatStore.deleteMessage(msg.id);
    eventBus.broadcast(p.id, 'chatDeleted', {
      eventId: p.id, missionId: req.params.mid, messageId: msg.id,
    }, req.get('X-Client-Id') || null);

    res.json({ ok: true });
  } catch (e) {
    console.error('chat delete error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// リアクションのトグル
app.post('/api/events/:id/missions/:mid/chat/:msgId/reactions', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    // ★閲覧のみのロールは書き込めない（管理者権限があればそちらが優先される）
    if (eventStore.isViewOnly(p, req.user.id))
      return res.status(403).json({ ok: false, error: '閲覧のみのロールでは操作できません' });

    const emoji = String(req.body?.emoji ?? '').trim();
    if (!emoji || emoji.length > 16) return res.status(400).json({ ok: false, error: '絵文字が不正です' });

    const msg = await chatStore.getMessage(req.params.msgId);
    if (!msg || msg.eventId !== p.id || msg.missionId !== req.params.mid) {
      return res.status(404).json({ ok: false, error: 'message not found' });
    }

    const updated = await chatStore.toggleReaction(msg.id, emoji, req.user.id);
    eventBus.broadcast(p.id, 'chatReaction', {
      eventId: p.id, missionId: req.params.mid, messageId: msg.id, reactions: updated?.reactions || {},
    }, req.get('X-Client-Id') || null);

    res.json({ ok: true, reactions: updated?.reactions || {} });
  } catch (e) {
    console.error('chat reaction error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// メンバー脱退・除名
app.delete('/api/events/:id/members/:userId', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });

    const targetId   = req.params.userId;
    const myRole     = eventStore.getRole(p, req.user.id);
    const targetRole = eventStore.getRole(p, targetId);

    if (req.user.id !== targetId && myRole !== 'owner')
      return res.status(403).json({ ok: false, error: 'オーナーのみが他のメンバーを除名できます' });
    if (targetRole === 'owner')
      return res.status(400).json({ ok: false, error: 'オーナーは脱退・除名できません。イベントを削除してください' });

    p.members = (p.members || []).filter(m => m.userId !== targetId);
    await eventStore.saveEvent(p);
    eventBus.broadcast(p.id, 'memberLeft', { eventId: p.id, userId: targetId });
    eventBus.revoke(p.id, targetId);
    // 本人なら脱退、他者なら除名として記録
    logServerEvent(p.id, req.user.id,
      req.user.id === targetId ? 'member_left' : 'member_removed',
      { targetUserId: targetId });
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE member error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== 招待 =====

// ★招待リンクに期限は付けない（2026-12-02。以前は7日）。参加は必ず管理者の承認を通るので、
//   リンクが残っていても勝手にメンバーにはならない。止めたいときは取消（DELETE）。
//   expiresAt: null は TTL インデックスの対象外＝自動削除されない。ttlMs を明示したときだけ期限を付ける

app.get('/api/events/:id/invites', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    res.json({ ok: true, invites: await inviteStore.listInvitesForProject(p.id) });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/events/:id/invites', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: '管理者権限を持つメンバーのみ招待を作成できます' });

    const ttlMs   = Number(req.body?.ttlMs) > 0 ? Number(req.body.ttlMs) : null;
    const maxUses = Number(req.body?.maxUses) > 0 ? Number(req.body.maxUses) : null;

    const invite = {
      token:     inviteStore.newInviteToken(),
      eventId: p.id,
      createdBy: req.user.id,
      createdAt: Date.now(),
      expiresAt: ttlMs ? Date.now() + ttlMs : null,
      maxUses,
      usedBy: [],
    };
    await inviteStore.saveInvite(invite);
    res.json({ ok: true, invite });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.delete('/api/events/:id/invites/:token', requireAuth, async (req, res) => {
  try {
    const inv = await inviteStore.loadInvite(req.params.token);
    if (!inv || inv.eventId !== req.params.id)
      return res.status(404).json({ ok: false, error: 'invite not found' });
    const p = await eventStore.loadEvent(req.params.id);
    if (!eventStore.canManage(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    await inviteStore.deleteInvite(req.params.token);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 招待プレビュー（認証不要）
app.get('/api/invites/:token', async (req, res) => {
  try {
    const inv = await inviteStore.loadInvite(req.params.token);
    if (!inv) return res.status(404).json({ ok: false, error: 'invite_not_found' });

    const now = Date.now();
    if (inv.expiresAt && inv.expiresAt < now) return res.status(410).json({ ok: false, error: 'invite_expired' });
    if (inv.maxUses && inv.usedBy.length >= inv.maxUses) return res.status(410).json({ ok: false, error: 'invite_used_up' });

    const p = await eventStore.loadEvent(inv.eventId);
    if (!p) return res.status(404).json({ ok: false, error: 'project_not_found' });

    const owner = await userStore.findById(p.ownerId);
    const flat  = crdt.crdtToFlat(p);

    // 参加中メンバーのアバター（先頭8人まで）。招待トークンを持つ相手＝これから
    // 仲間になる人なので、誰がいるかを見せてよい。username はイニシャル表示の
    // フォールバックにも使うため一緒に返す。
    // ★members には username/avatarUrl が保存されていないので users から引く
    //   （/api/data と同じ合成。ここで手を抜くと「?」だらけの一覧になる）。
    const AVATAR_LIMIT = 8;
    const memberIds = (p.members || []).map(m => m.userId).slice(0, AVATAR_LIMIT);
    const memberUsers = memberIds.length ? await userStore.findManyByIds(memberIds) : [];
    const userMap = {};
    for (const u of memberUsers) userMap[u.id] = u;
    const memberPreviews = memberIds
      .map(id => userMap[id])
      .filter(Boolean)
      .map(u => ({ username: u.username, avatarUrl: u.avatarUrl || null }));

    res.json({
      ok: true,
      invite: {
        // acquisitionInviteEventId（どの招待から来たか）の記録に使う。
        // 招待トークンを持っている相手なので、イベントIDは秘密ではない。
        eventId:   p.id,
        eventName: flat.name,
        seedType:    flat.seedType,
        ownerName:   owner?.username || '不明',
        ownerAvatarUrl: owner?.avatarUrl || null,
        memberCount: (p.members || []).length,
        members:     memberPreviews,   // 先頭8人ぶん。memberCount とは別（全員ではない）
        expiresAt:   inv.expiresAt,
        // ★既存項目は削らないこと（inviteContextForAuth の他の利用箇所が壊れる）
        // 作成フローで入力された「どんなイベントか」を招待相手にも見せる（すべて任意）
        catchphrase:    (flat.catchphrase || '').trim() || null,
        eventType:      flat.eventType || null,
        eventTypeLabel: _EVENT_TYPE_LABELS[flat.eventType] || null,
        motivationTags:  Array.isArray(flat.motivationTags) ? flat.motivationTags : [],
        motivationLabels: (Array.isArray(flat.motivationTags) ? flat.motivationTags : [])
          .map(t => _MOTIVATION_LABELS[t]).filter(Boolean),
        motivationText: (flat.motivationText || '').trim() || null,
        // 🔥 の数（このエンドポイントは未認証でも叩けるので「自分が押したか」は返さない）
        motivationReactionCount: (p.motivationReactions || []).length,
      },
    });
  } catch (e) {
    console.error('GET /api/invites/:token error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ── 意気込みへのリアクション（🔥）────────────────────────────
// ★motivationReactions は CRDT の LWW セルではない（配列全体が Last-Write-Wins に
//   なると、同時に押した2人のうち1人が消えるため）。ここで $push / $pull により
//   MongoDB 側で原子的に更新する。PUT /api/data（applyPatch）はこのフィールドに
//   触らないので、通常保存で上書きされることもない。
//
// 宛先の考え方：招待ページから押されるので「まだメンバーでない人」も押せる必要がある。
// メンバーであるか、そのイベント宛の有効な招待トークンを持っているかのどちらかを要求する。
// ★暫定：既存メンバーのスキル回収（public/js/modals/skillCollectModal.js）専用。
//
//   参加申請フォームが入る前から居るメンバーは skillsGood / skillsWant を持たないため、
//   担当者の「おすすめ」が機能しない。イベントを開いたときにモーダルで聞き、ここで保存する。
//
//   ★通常の参加フローはこのエンドポイントを使わない（accept → approve で引き継がれる）。
//   ★回収が済んだらこのハンドラごと削除すること。
app.post('/api/events/:id/my-skills', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    // 検証・正規化は参加申請フォームと同じ関数を使う（未知のタグを弾く）
    const a = _sanitizeJoinAnswers(req.body);
    // ★「何も選ばずに送信」も回答済みとして記録する。null のままだと毎回聞き直してしまう
    const ok = await eventStore.setMemberJoinAnswers(req.params.id, req.user.id, {
      skillsGood: a.skillsGood,
      skillsWant: a.skillsWant,
      joinedAnswersAt: Date.now(),
    });
    if (!ok) return res.status(404).json({ ok: false, error: 'member not found' });

    logServerEvent(req.params.id, req.user.id, 'skills_collected', {
      good: a.skillsGood.length, want: a.skillsWant.length,
    });
    res.json({ ok: true, skillsGood: a.skillsGood, skillsWant: a.skillsWant });
  } catch (e) {
    console.error('POST /api/events/:id/my-skills error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ── 自分の「参加時の回答」を変更する（イベント設定の「プロフィール設定」）──
// ★恒久機能。上の my-skills（暫定）とは別物。回収が済んで my-skills を消すときも、
//   こちらと eventStore.setMemberJoinAnswers は残すこと。
// 検証は参加申請フォームと同じ _sanitizeJoinAnswers を通す（未知のタグ・長すぎる本文を弾く）。
app.put('/api/events/:id/my-answers', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!eventStore.isMember(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const a = _sanitizeJoinAnswers(req.body);
    const ok = await eventStore.setMemberJoinAnswers(req.params.id, req.user.id, {
      skillsGood:  a.skillsGood,
      skillsWant:  a.skillsWant,
      joinMessage: a.joinMessage,
      // ★全部空にしても「回答した」扱いにする（未回答の null に戻さない）
      joinedAnswersAt: Date.now(),
    });
    if (!ok) return res.status(404).json({ ok: false, error: 'member not found' });

    logServerEvent(req.params.id, req.user.id, 'join_answers_updated', {
      good: a.skillsGood.length, want: a.skillsWant.length, hasMessage: !!a.joinMessage,
    });

    // 他のメンバーの画面（アーカイブの「参加時の回答」・担当者のおすすめ）にも反映する。
    // ★_mergeSubmissions を通すこと。通さずに送ると、受け取った側の clearedData
    //   （提出物の実体は submissions にある）が SSE で空に差し替わる。
    const updated = await eventStore.loadEvent(req.params.id);
    const flat = crdt.crdtToFlat(updated);
    await _mergeSubmissions(req.params.id, flat);
    eventBus.broadcast(req.params.id, 'eventUpdated', {
      eventId: req.params.id, rev: updated.rev, event: flat,
    }, req.get('X-Client-Id') || null);

    res.json({ ok: true, skillsGood: a.skillsGood, skillsWant: a.skillsWant, joinMessage: a.joinMessage });
  } catch (e) {
    console.error('PUT /api/events/:id/my-answers error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ★受け付ける絵文字は決め打ち（任意の文字列を通すと、1人で何件でも足せてイベントの文書が膨らむ。2026-10-28）
const MOTIVATION_EMOJIS = ['🔥'];
const MOTIVATION_REACTIONS_MAX = 500;   // 1イベントあたりの上限（保険）

app.post('/api/events/:id/motivation-reactions', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'not_found' });

    const emoji = String(req.body?.emoji ?? '🔥').trim();
    if (!MOTIVATION_EMOJIS.includes(emoji)) return res.status(400).json({ ok: false, error: '絵文字が不正です' });

    // 権限：メンバー or このイベント宛の有効な招待トークン保持者
    let allowed = eventStore.isMember(p, req.user.id);
    if (!allowed && req.body?.inviteToken) {
      const inv = await inviteStore.loadInvite(String(req.body.inviteToken));
      const now = Date.now();
      allowed = !!inv && inv.eventId === p.id &&
        !(inv.expiresAt && inv.expiresAt < now) &&
        !(inv.maxUses && (inv.usedBy || []).length >= inv.maxUses);
    }
    if (!allowed) return res.status(403).json({ ok: false, error: 'forbidden' });

    const col  = getDb().collection('events');
    const uid  = req.user.id;
    const has  = (p.motivationReactions || []).some(r => r.userId === uid && r.emoji === emoji);

    if (has) {
      await col.updateOne({ _id: p.id }, { $pull: { motivationReactions: { userId: uid, emoji } } });
    } else {
      // 条件付き $push で二重追加を防ぐ（$addToSet は at が異なると重複するため使えない）
      await col.updateOne(
        { _id: p.id, motivationReactions: { $not: { $elemMatch: { userId: uid, emoji } } },
          [`motivationReactions.${MOTIVATION_REACTIONS_MAX - 1}`]: { $exists: false } },
        { $push: { motivationReactions: { userId: uid, emoji, at: Date.now() } } }
      );
    }

    const fresh = await eventStore.loadEvent(p.id);
    const list  = fresh?.motivationReactions || [];
    const count = list.length;
    const mine  = list.some(r => r.userId === uid && r.emoji === emoji);

    // ★通知は必ずまとめる（参加者ごとに1通飛ぶと即座に鬱陶しくなる）。
    //   同じイベントの未読通知があれば件数と時刻を更新し、無ければ1件だけ作る。
    if (!has && count > 0) {
      const admins = (fresh.members || [])
        .map(m => m.userId)
        .filter(id => id !== uid && eventStore.canManage(fresh, id));
      if (admins.length > 0) {
        const people = new Set(list.map(r => r.userId)).size;
        await notifStore.upsertEventNotification(admins, {
          type:    'motivation_reaction',
          eventId: fresh.id,
          message: `${people}人が「${fresh.fields?.name?.v || 'イベント'}」の意気込みに ${emoji} を送りました`,
        });
      }
    }

    res.json({ ok: true, count, mine });
  } catch (e) {
    console.error('motivation-reactions error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// 招待受け入れ
app.post('/api/invites/:token/accept', requireAuth, async (req, res) => {
  try {
    const inv = await inviteStore.loadInvite(req.params.token);
    if (!inv) return res.status(404).json({ ok: false, error: 'invite_not_found' });

    const now = Date.now();
    if (inv.expiresAt && inv.expiresAt < now) return res.status(410).json({ ok: false, error: 'invite_expired' });
    if (inv.maxUses && inv.usedBy.length >= inv.maxUses) return res.status(410).json({ ok: false, error: 'invite_used_up' });

    const p = await eventStore.loadEvent(inv.eventId);
    if (!p) return res.status(404).json({ ok: false, error: 'project_not_found' });

    if (eventStore.isMember(p, req.user.id)) {
      return res.json({ ok: true, eventId: p.id, alreadyMember: true });
    }

    // 既に承認待ちかチェック
    const alreadyPending = (p.pendingMembers || []).some(m => m.userId === req.user.id);
    if (alreadyPending) {
      const eventName = p.fields?.name?.v || 'イベント';
      return res.json({ ok: true, pending: true, eventId: p.id, eventName: eventName });
    }

    // 承認待ちリストに追加（即時参加しない）
    // 参加申請フォームの回答も一緒に載せる。★承認時に members へ引き継ぐこと
    //（approve 側でコピーし忘れると、承認した瞬間に回答が消える）。
    const answers = _sanitizeJoinAnswers(req.body);
    const pendingEntry = {
      userId:      req.user.id,
      username:    req.user.username,
      avatarUrl:   req.user.avatarUrl || null,
      requestedAt: now,
      // ★inviteToken は載せない（pendingMembers はメンバー全員に配られる。2026-10-28）
      ...answers,
    };
    await getDb().collection('events').updateOne(
      { _id: p.id },
      { $push: { pendingMembers: pendingEntry } }
    );

    inv.usedBy.push({ userId: req.user.id, joinedAt: now });
    await inviteStore.saveInvite(inv);

    // 管理者に通知 + SSE ブロードキャスト
    const updatedP  = await eventStore.loadEvent(p.id);
    const flatP     = crdt.crdtToFlat(updatedP);
    const eventName = p.fields?.name?.v || 'イベント';

    const managerIds = (p.members || [])
      .filter(m => eventStore.canManage(p, m.userId))
      .map(m => m.userId);
    if (managerIds.length > 0) {
      // ★通知タイプは既存の member_applied のまま。得意タグを1〜2件だけ添えて、
      //   承認画面を開く前に判断のとっかかりを作る（無回答なら従来どおりの文面）。
      const goodLabels = _skillLabels(answers.skillsGood).slice(0, 2);
      const suffix = goodLabels.length ? `（${goodLabels.join('・')}が得意）` : '';
      await notifStore.notifyAll(managerIds, {
        type:      'member_applied',
        message:   `${req.user.username} さんが「${eventName}」への参加を申請しました${suffix}`,
        eventId: p.id,
        actorId:   req.user.id,
        actorName: req.user.username,
      });
      // ★push は「その都度」送らない。3時間に1回までに絞る（_sendMemberAppliedPush）。
      //   1人ずつ申請が届くたびに全管理者の端末が鳴ると、開催直前の告知後に
      //   一気に申請が来たとき鳴り止まなくなる。
      //   アプリ内通知は上のとおり毎回作るので、件数を取りこぼすことはない。
      _sendMemberAppliedPush(managerIds, p.id, eventName, req.user.username)
        .catch(e => console.error('[push] member_applied error:', e.message));
    }

    eventBus.broadcast(p.id, 'eventUpdated', { eventId: p.id, event: flatP });

    res.json({ ok: true, pending: true, eventId: p.id, eventName: eventName });
  } catch (e) {
    console.error('POST /api/invites/:token/accept error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== 承認待ちメンバー =====

app.post('/api/events/:id/pending-members/:uid/approve', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    const pending = (p.pendingMembers || []).find(m => m.userId === req.params.uid);
    if (!pending) return res.status(404).json({ ok: false, error: 'pending member not found' });

    // すでにメンバーなら重複防止（2回押し対策）
    if (eventStore.isMember(p, req.params.uid)) {
      return res.json({ ok: true });
    }

    // roleIds 配列（新）または roleId 単一（後方互換）を受け付ける
    const roleIds = Array.isArray(req.body?.roleIds) && req.body.roleIds.length > 0
      ? [...new Set(req.body.roleIds.map(String).filter(Boolean))]
      : [String(req.body?.roleId || 'member')];
    // ★ロール変更（PUT …/role(s)）と同じ検査。owner と存在しないロールは付けさせない。
    //   以前は素通しで、管理者が承認時に owner を付けられた（owner はイベントを丸ごと削除できる）。
    if (roleIds.includes('owner')) return res.status(400).json({ ok: false, error: 'owner ロールは割当不可' });
    const allRoles = eventStore.getRoles(p);
    for (const rid of roleIds) {
      if (!allRoles.find(r => r.id === rid)) return res.status(400).json({ ok: false, error: `不明なロール: ${rid}` });
    }
    const now = Date.now();

    // pendingMembers から削除し members に追加。
    // 同時リクエストによる二重追加を防ぐため、members に uid がないことを条件にする
    const result = await getDb().collection('events').updateOne(
      {
        _id: req.params.id,
        'pendingMembers.userId': req.params.uid,
        'members.userId': { $ne: req.params.uid },
      },
      {
        $pull: { pendingMembers: { userId: req.params.uid } },
        // ★参加申請フォームの回答を pendingMembers から members へ引き継ぐ。
        //   ここでコピーし忘れると、承認した瞬間に回答が消える。
        //   回答なしで申請した人（旧経路含む）は空配列・空文字で入る。
        $push: {
          members: {
            userId: req.params.uid,
            role:   roleIds[0],
            roles:  roleIds,
            joinedAt: now,
            skillsGood:      Array.isArray(pending.skillsGood) ? pending.skillsGood : [],
            skillsWant:      Array.isArray(pending.skillsWant) ? pending.skillsWant : [],
            joinMessage:     pending.joinMessage || '',
            joinedAnswersAt: pending.joinedAnswersAt || null,
          },
        },
      }
    );
    if (result.modifiedCount === 0) {
      // すでに承認済み or レースコンディション → 冪等に OK を返す
      return res.json({ ok: true });
    }

    const eventName = p.fields?.name?.v || 'イベント';

    // 承認されたユーザーに通知
    await notifStore.addNotification(req.params.uid, {
      type:      'member_joined',
      message:   `「${eventName}」への参加が承認されました`,
      eventId: p.id,
      actorId:   req.user.id,
      actorName: req.user.username,
    });

    // 既存メンバー全員（承認者・被承認者を除く）に通知
    const memberIds = (p.members || [])
      .map(m => m.userId)
      .filter(id => id !== req.user.id && id !== req.params.uid);
    if (memberIds.length > 0) {
      await notifStore.notifyAll(memberIds, {
        type:      'member_joined',
        message:   `${req.user.username} さんが ${pending.username} さんを「${eventName}」に参加承認しました`,
        eventId: p.id,
        actorId:   req.user.id,
        actorName: req.user.username,
      });
    }

    const updatedP = await eventStore.loadEvent(p.id);
    const flatP    = crdt.crdtToFlat(updatedP);
    eventBus.broadcast(p.id, 'eventUpdated', { eventId: p.id, event: flatP });
    // 新メンバーにリアルタイムで「承認されました」を通知
    eventBus.broadcastToUser(req.params.uid, 'memberApproved', { eventId: p.id });
    logServerEvent(p.id, req.user.id, 'member_approved', { targetUserId: req.params.uid });

    res.json({ ok: true });
  } catch (e) {
    console.error('POST /pending-members/approve error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.delete('/api/events/:id/pending-members/:uid', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p) return res.status(404).json({ ok: false, error: 'not found' });
    if (!eventStore.canManage(p, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    await getDb().collection('events').updateOne(
      { _id: req.params.id },
      { $pull: { pendingMembers: { userId: req.params.uid } } }
    );

    const updatedP = await eventStore.loadEvent(p.id);
    const flatP    = crdt.crdtToFlat(updatedP);
    eventBus.broadcast(p.id, 'eventUpdated', { eventId: p.id, event: flatP });

    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /pending-members error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ===== 行動ログ =====

const LOG_EVENT_RE  = /^[a-z0-9_]{1,64}$/;
const LOG_OBJECT_MAX = 2048;   // props / ctx の JSON の上限（実測の最大は 300 バイト弱）
function _logObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  let json;
  try { json = JSON.stringify(v); } catch (_) { return { truncated: true }; }
  return json.length > LOG_OBJECT_MAX ? { truncated: true } : JSON.parse(json);
}

app.post('/api/log', logLimiter, async (req, res) => {
  // クライアントを崩さないよう常に 200 で即応答し、DB 書き込みは非同期で処理
  res.json({ ok: true });

  (async () => {
    try {
      const events = req.body?.events;
      if (!Array.isArray(events) || events.length === 0) return;

      // セッション Cookie からユーザーを解決（任意）
      let userId = null;
      try {
        const raw = req.signedCookies[SESSION_COOKIE];
        if (raw && typeof raw === 'string' && raw.includes('.')) {
          const [uid, token] = raw.split('.');
          const sess = await sessionStore.findByToken(token);
          if (sess && sess.userId === uid && sess.expiresAt > Date.now()) userId = uid;
        }
      } catch (_) {}

      // ★イベントに紐づけるのは「ログインしていて、そのイベントのメンバー」のときだけ（2026-10-28）。
      //   誰でも任意のイベントの操作履歴（管理者が見る）に偽のログを差し込めていた
      const batch = events.slice(0, 100).filter(e => e && typeof e.event === 'string' && LOG_EVENT_RE.test(e.event));
      const askedIds = [...new Set(batch.map(e => e.projectId || e.eventId).filter(v => typeof v === 'string' && v && v.length <= 64))];
      const memberOf = new Set();
      if (userId && askedIds.length) {
        for (const p of await eventStore.loadEvents(askedIds)) if (eventStore.isMember(p, userId)) memberOf.add(p.id);
      }

      const docs = batch.map(e => {
        const pid = e.projectId || e.eventId;
        const ct  = e.clientTs ? new Date(e.clientTs) : null;
        return {
          event:     e.event,
          ts:        new Date(),
          clientTs:  ct && !isNaN(ct.getTime()) ? ct : new Date(),
          userId,
          sessionId: e.sessionId ? String(e.sessionId).slice(0, 64) : null,
          // クライアント(logger.js)は projectId フィールドで選択中イベントIDを送る（旧 eventId も受ける）
          projectId: typeof pid === 'string' && memberOf.has(pid) ? pid : null,
          props:     _logObject(e.props),
          // ★source はサーバーが決める（クライアントに 'server' を名乗らせない）
          ctx:       { ..._logObject(e.ctx), source: 'client' },
        };
      });

      if (docs.length > 0) await eventLogStore.insertEvents(docs);
    } catch (e) {
      console.error('[api/log]', e.message);
    }
  })();
});

// ===== プロジェクト（フォルダ）=====

// フォルダ一覧（自分が所属するもの、各件にイベント数付き）
app.get('/api/projects', requireAuth, async (req, res) => {
  try {
    const folders = await projectStore.listForUser(req.user.id);
    const foldersWithCount = await Promise.all(folders.map(async (f) => {
      // ★自分がメンバーのイベントだけ数える（抜けたイベントを数えない）
      const count = await getDb().collection('events').countDocuments({ folderId: f.id, 'members.userId': req.user.id });
      return { ...f, eventCount: count };
    }));
    res.json({ ok: true, projects: foldersWithCount });
  } catch (e) {
    console.error('GET /api/projects error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// フォルダ新規作成
app.post('/api/projects', requireAuth, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'プロジェクト名を入力してください' });
    const description = String(req.body?.description || '').trim();
    const project = await projectStore.create({ name, description, ownerId: req.user.id });
    res.json({ ok: true, project });
  } catch (e) {
    console.error('POST /api/projects error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// フォルダ詳細（所属イベント一覧付き）
app.get('/api/projects/:id', requireAuth, async (req, res) => {
  try {
    const project = await projectStore.getById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'not found' });
    if (!projectStore.isMember(project, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });

    // ★N+1 解消。_enrichEventsForClient は members の埋め込みも行うため、
    //   旧実装より members が充実する（欠けるフィールドは無いので互換）。
    const rawEvents = await eventStore.listByFolder(req.params.id, req.user.id);
    const events    = await _enrichEventsForClient(rawEvents);
    res.json({ ok: true, project, events });
  } catch (e) {
    console.error('GET /api/projects/:id error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// フォルダ更新（名前・説明）
app.put('/api/projects/:id', requireAuth, async (req, res) => {
  try {
    const project = await projectStore.getById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'not found' });
    if (project.ownerId !== req.user.id)
      return res.status(403).json({ ok: false, error: 'forbidden' });
    const { name, description } = req.body || {};
    if (name !== undefined && !String(name).trim())
      return res.status(400).json({ ok: false, error: 'プロジェクト名を入力してください' });
    await projectStore.update(req.params.id, { name, description });
    res.json({ ok: true });
  } catch (e) {
    console.error('PUT /api/projects/:id error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// フォルダ削除（所属イベントの folderId は null に戻す）
app.delete('/api/projects/:id', requireAuth, async (req, res) => {
  try {
    const project = await projectStore.getById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'not found' });
    if (project.ownerId !== req.user.id)
      return res.status(403).json({ ok: false, error: 'forbidden' });
    await projectStore.remove(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/projects/:id error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// イベントをフォルダに追加（folderId 設定）
app.post('/api/projects/:id/events/:eventId', requireAuth, async (req, res) => {
  try {
    const project = await projectStore.getById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!projectStore.isMember(project, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });
    const event = await eventStore.loadEvent(req.params.eventId);
    if (!event) return res.status(404).json({ ok: false, error: 'event not found' });
    if (!eventStore.isMember(event, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });
    await eventStore.setFolderId(req.params.eventId, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('POST /api/projects/:id/events/:eventId error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// イベントをフォルダから除外（folderId を null に）
app.delete('/api/projects/:id/events/:eventId', requireAuth, async (req, res) => {
  try {
    const project = await projectStore.getById(req.params.id);
    if (!project) return res.status(404).json({ ok: false, error: 'project not found' });
    if (!projectStore.isMember(project, req.user.id))
      return res.status(403).json({ ok: false, error: 'forbidden' });
    await eventStore.unsetFolderIdIfIn(req.params.eventId, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/projects/:id/events/:eventId error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== SSE =====

app.get('/api/events', requireAuth, async (req, res) => {
  try {
    const eventIdsParam = (req.query.eventIds || '').toString();
    const eventIds  = eventIdsParam.split(',').filter(Boolean);
    const clientId  = (req.query.cid || '').toString() || null;

    // ★購読イベント数ぶん往復していた。モバイルは SSE 再接続が頻繁なので、
    //   接続のたびに N 回の全文ロードが走っていた。1クエリにまとめる。
    // ★loadEvents は旧形式の昇格をしないが、ここは isMember（members 配列のみ参照）に
    //   しか使わないので旧形式でも結果は変わらない。書き込みもしない。
    // ★eventIds の順序は保ったまま、メンバーであるものだけ残す。
    const loaded   = await eventStore.loadEvents(eventIds);
    const memberOf = new Set(
      loaded.filter(p => eventStore.isMember(p, req.user.id)).map(p => p.id),
    );
    const allowed = eventIds.filter(pid => memberOf.has(pid));

    res.set({
      'Content-Type':      'text/event-stream',
      'Cache-Control':     'no-cache, no-transform',
      'Connection':        'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    // ★再接続までの待ち時間をこちらから指示する（SSE 標準の retry フィールド）。
    //   既定は約3秒で、圏外や障害のあいだ EventSource が3秒ごとに接続を試み続ける。
    //   15秒にすると試行回数が 1/5 になり、端末・ルーター・Render の負担が減る。
    //   ★ハートビート（lib/eventBus.js の25秒）とは役割が別。あちらはプロキシの
    //     アイドル切断対策なので、揃えたり片方を消したりしないこと。
    res.write(`retry: ${SSE_RETRY_MS}\n\n`);
    res.write(`event: ready\ndata: ${JSON.stringify({ eventIds: allowed, clientId })}\n\n`);

    res.__clientId = clientId;
    res.__userId   = req.user.id;   // ★脱退・除名で eventBus.revoke が外すため
    // ★ログアウト・パスワード変更などで eventBus.disconnect が閉じるため
    res.__sessionToken = String(req.signedCookies[SESSION_COOKIE] || '').split('.')[1] || null;
    const unsubscribe     = eventBus.subscribe(allowed, res);
    const unsubscribeUser = eventBus.subscribeUser(req.user.id, res);

    // ★接続に寿命を持たせ、定期的に張り直させる。
    //   つなぎっぱなしの接続は、途中で死んでも双方が気づきにくく、ルーターやプロキシに
    //   古い通信路が残り続ける。こちらから切れば EventSource が retry の間隔でつなぎ直すので、
    //   ユーザーから見た挙動は変わらない（クライアントは再接続後に取りこぼしを取り直す）。
    //   ★閉じる直前に bye を1本送る。クライアント（realtime.js）はこれを見て
    //     「計画的な張り直し」と判断し、**バックオフを挟まずに**すぐ繋ぎ直す。
    //     これが無いと、寿命切れが障害と同じ扱いになって待たされる。
    const lifeTimer = setTimeout(() => {
      try { res.write('event: bye\ndata: {}\n\n'); } catch (_) {}
      try { res.end(); } catch (_) {}
    }, SSE_MAX_LIFETIME_MS);

    req.on('close', () => {
      clearTimeout(lifeTimer);
      // ★購読の解除を必ず通すこと。漏れるとブロードキャストのたびに死んだ res へ書き込む
      unsubscribe();
      unsubscribeUser();
      try { res.end(); } catch (_) {}
    });
  } catch (e) {
    console.error('GET /api/events error:', e);
    try { res.end(); } catch (_) {}
  }
});

// ===== 招待リンク受信（Cookie保存）=====

app.get('/invite/:token', (req, res) => {
  const token = req.params.token;
  if (!/^[A-Za-z0-9]+$/.test(token)) return res.redirect('/');
  res.cookie(INVITE_COOKIE, token, {
    httpOnly: false,
    sameSite: 'lax',
    secure:   process.env.NODE_ENV === 'production',
    signed:   false,
    maxAge:   INVITE_COOKIE_MAX_AGE,
    path:     '/',
  });
  res.redirect('/');
});

// ===== パスワードリセット =====

/**
 * メールや外部への投稿に載せる、このアプリの URL の頭（https://〜）。
 * ★リクエストの Host から作らないこと（偽の Host でリセットのリンクを別のドメインに向けられる）。
 *   APP_ORIGIN（独自ドメイン用）→ RENDER_EXTERNAL_URL（Render が自動で入れる）→ ローカルだけ Host
 */
function _publicOrigin(req) {
  const fixed = String(process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  if (fixed) return fixed;
  return `${req.protocol}://${req.get('host')}`;
}

app.post('/api/auth/password-reset/request', strictLimiter, async (req, res) => {
  try {
    const email = String(req.body?.email || '').toLowerCase().trim();
    if (!email) return res.status(400).json({ ok: false, error: 'メールアドレスを入力してください' });

    const user = await userStore.findByEmail(email);
    if (!user) {
      if (IS_DEV) console.log(`[password-reset] 該当ユーザーなし: ${email}`);
      return res.json({ ok: true });
    }
    if (!user.passwordHash) {
      if (IS_DEV) console.log(`[password-reset] Google 専用アカウントのためスキップ: ${email}`);
      return res.json({ ok: true });
    }

    const token = newToken();
    const passwordReset = { token, expiresAt: Date.now() + RESET_TTL_MS, requestedAt: Date.now() };
    await userStore.update(user.id, { passwordReset });

    const origin   = _publicOrigin(req);
    const resetUrl = `${origin}/reset-password/${token}`;
    const mail = await sendPasswordResetEmail(email, resetUrl);

    res.json({ ok: true, devUrl: mail.devUrl, mailError: mail.ok ? null : mail.error });
  } catch (e) {
    console.error('password-reset/request error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.get('/api/auth/password-reset/verify/:token', strictLimiter, async (req, res) => {
  try {
    const token = String(req.params.token || '');
    if (!/^[a-f0-9]{32,}$/.test(token)) return res.status(400).json({ ok: false, error: 'invalid_token' });

    const user = await userStore.findByPasswordResetToken(token);
    if (!user) return res.status(404).json({ ok: false, error: 'token_not_found' });
    if (user.passwordReset.expiresAt < Date.now()) return res.status(410).json({ ok: false, error: 'token_expired' });

    res.json({ ok: true, email: user.emailLower });
  } catch (e) {
    console.error('password-reset/verify error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.post('/api/auth/password-reset/confirm', strictLimiter, async (req, res) => {
  try {
    const token       = String(req.body?.token       || '');
    const newPassword = String(req.body?.newPassword || '');

    if (!/^[a-f0-9]{32,}$/.test(token)) return res.status(400).json({ ok: false, error: 'invalid_token' });
    const pwErr = validatePassword(newPassword);
    if (pwErr) return res.status(400).json({ ok: false, errors: { newPassword: pwErr } });

    const user = await userStore.findByPasswordResetToken(token);
    if (!user) return res.status(404).json({ ok: false, error: 'token_not_found' });
    if (user.passwordReset.expiresAt < Date.now()) return res.status(410).json({ ok: false, error: 'token_expired' });

    const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await sessionStore.deleteAllForUser(user.id);
    eventBus.disconnect(r => r.__userId === user.id);
    await userStore.update(user.id, { passwordHash: newHash, passwordReset: null });

    res.json({ ok: true });
  } catch (e) {
    console.error('password-reset/confirm error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

// ===== 公開 API（外部サイト向け。2026-11-05）=====
// 外部サイト（別リポジトリ・Cloudflare Pages）が「公開」に設定されたイベントを取りに来る。
//   GET /api/public/events      … 一覧（publicBasicInfo が true のイベント）
//   GET /api/public/events/:id  … 詳細（基礎情報＋開催後のナレッジ）
// ★認証は無い。Cookie も req.user も見ない（requireAuth を付けないこと）。
// ★応答は必ず lib/publicData.js の buildPublicEvent / publicListItem を通す。events / submissions を直接返さない。
// ★CORS は PUBLIC_SITE_ORIGINS（カンマ区切り）に一致する Origin だけに許可を返す。GET / OPTIONS だけ・Credentials なし。
//   ★Origin ごとに許可の有無が変わる応答を public でキャッシュさせるので、Vary: Origin を必ず付ける
//   （付けないと途中の CDN が「許可なし」の応答を別のサイトにも返しうる）。
const PUBLIC_SITE_ORIGINS = new Set(
  String(process.env.PUBLIC_SITE_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean)
);
// 外部サイトの本番の URL（GET /api/config が返す）。★localhost・127.0.0.1 は除く（開発用）
function _publicSiteUrl() {
  return [...PUBLIC_SITE_ORIGINS].find(o => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) || null;
}
const PUBLIC_CACHE = 'public, max-age=300';

/** 公開 API：60回 / 分 / IP */
const publicLimiter = rateLimit({
  windowMs:       60 * 1000,
  max:            60,
  standardHeaders: true,
  legacyHeaders:  false,
  skip:           _skipInDev,
  handler: (_req, res) => res.status(429).set('Cache-Control', 'no-store').json({ ok: false, error: 'rate_limited' }),
});

app.use('/api/public', (req, res, next) => {
  res.vary('Origin');
  const origin = req.get('origin');
  if (origin && PUBLIC_SITE_ORIGINS.has(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    if (origin && PUBLIC_SITE_ORIGINS.has(origin)) res.set('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).set('Allow', 'GET, OPTIONS').set('Cache-Control', 'no-store').json({ ok: false, error: 'method_not_allowed' });
  }
  next();
}, publicLimiter);

/** 存在しない・非公開・形が不正は、すべて同じ 404（公開されていないイベントの存在を漏らさない） */
function _publicNotFound(res) {
  return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'not_found' });
}

/** 一覧の並び：開催の最終日が新しい順。日程未設定は最後。同じなら id の降順（作った順の新しいもの） */
function _publicListOrder(a, b) {
  const la = a.dates.at(-1) || '', lb = b.dates.at(-1) || '';
  if (la !== lb) return !la ? 1 : !lb ? -1 : (la < lb ? 1 : -1);
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

app.get('/api/public/events', async (_req, res) => {
  try {
    const flats = (await eventStore.listPublicEvents()).map(crdt.crdtToFlat);
    // ★提出物は公開イベントの分を1回でまとめて読む（概要などの旧データの読み替えと hasKnowledge に使う）
    const subsByEvent = await submissionStore.getSubmissionsForProjects(flats.map(f => f.id));
    const events = flats
      .map(f => publicData.publicListItem(f, subsByEvent[f.id] || {}))
      .filter(Boolean)
      .sort(_publicListOrder);
    res.set('Cache-Control', PUBLIC_CACHE).json({ ok: true, events });
  } catch (e) {
    console.error('GET /api/public/events error:', e);
    res.status(500).set('Cache-Control', 'no-store').json({ ok: false, error: 'server_error' });
  }
});

/**
 * 公開されている全イベントの振り返りを1回で返す（2026-11-08。外部サイトの「つまずいたことの索引」用）。
 * ★値は publicData.publicReflectionItems（＝ buildPublicEvent の knowledge から絞ったもの）だけ。詳細と必ず一致する。
 * ★基礎情報が非公開のイベントは出さない。outcome では絞らない（どれを出すかは外部サイトが決める）。
 * 並び：イベントは一覧と同じ（_publicListOrder）、同じイベントの中は詳細の knowledge[] と同じ。
 * 上限 PUBLIC_REFLECTIONS_MAX 件。超えたらこの並び（新しいイベントが先）で切り、truncated: true
 */
const PUBLIC_REFLECTIONS_MAX = 1000;
app.get('/api/public/reflections', async (_req, res) => {
  try {
    const flats = (await eventStore.listPublicEvents()).map(crdt.crdtToFlat);
    // ★提出物は公開イベントの分を1回でまとめて読む（イベントごとに読まない）
    const subsByEvent = await submissionStore.getSubmissionsForProjects(flats.map(f => f.id));
    const groups = flats
      .map(f => ({ id: String(f.id), items: publicData.publicReflectionItems(f, subsByEvent[f.id] || {}) }))
      .filter(g => g.items.length > 0)
      .map(g => ({ ...g, dates: g.items[0].event.dates }))
      .sort(_publicListOrder);
    const all = groups.flatMap(g => g.items);
    const truncated = all.length > PUBLIC_REFLECTIONS_MAX;
    res.set('Cache-Control', PUBLIC_CACHE).json({ ok: true, items: truncated ? all.slice(0, PUBLIC_REFLECTIONS_MAX) : all, truncated });
  } catch (e) {
    console.error('GET /api/public/reflections error:', e);
    res.status(500).set('Cache-Control', 'no-store').json({ ok: false, error: 'server_error' });
  }
});

// ===== 引き継ぎ（前の代のタスクと記録を受け取る。2026-11-12。指示書D ＋ 返信 docs/app-04_handover_reply_2026-11-12.md）=====
// ★原則1：目的・柱・キャッチコピー・意気込み・開催日・期日は継承しない（取り込むのはタスク名・タグ・前の代の記録だけ）
// ★原則2：タスクは自動で入れない（選んだものだけ。POST handover-import）
// ★原則3：取り込める内容は buildPublicEvent を通したものだけ（shareable かつ solution のある記録）。生の submissions を使わない
// ★鍵は taskKey（publicData.taskKeyOf。HMAC(eventId:missionId)）。個別完了の提出物は1つのタスクにまとめる（records）

const HANDOVER_PICK_MAX     = 30;   // 1回の取り込みの上限
const HANDOVER_RECORDS_MAX  = 10;   // 1タスクに持たせる前の代の記録の上限（個別完了で膨らませない）
const LINEAGE_MAX           = 10;   // 系譜をさかのぼる代の上限

/**
 * 引き継ぎ元として読む。メンバーなら非公開でも（開催日も問わず）、メンバーでなければ公開されているときだけ。
 * @returns {{ raw, flat, pub, member } | null}
 */
async function _loadHandoverSource(sourceId, userId) {
  if (typeof sourceId !== 'string' || !SAFE_ITEM_ID_RE.test(sourceId)) return null;
  const raw = await eventStore.loadEvent(sourceId);
  if (!raw) return null;
  const member = eventStore.isMember(raw, userId);
  if (!member && !(raw.fields?.publicBasicInfo?.v === true)) return null;
  const flat = crdt.crdtToFlat(raw);
  const subs = await submissionStore.getSubmissionsForProject(flat.id);
  // ★メンバーは団体の中の受け渡し：公開フラグと開催日を問わない（返信 §3）。メンバーでなければ公開側と同じ条件
  const pub = member
    ? publicData.buildPublicEvent(flat, subs, undefined, { preview: true, ignoreDates: true })
    : publicData.buildPublicEvent(flat, subs);
  return { raw, flat, pub, member };
}

/** knowledge[]（提出物単位）を taskKey でタスク単位にまとめる。並びは knowledge の順（＝元のタスクの順） */
function _groupHandoverTasks(knowledge) {
  const map = new Map();
  for (const k of knowledge || []) {
    let g = map.get(k.taskKey);
    if (!g) { g = { taskKey: k.taskKey, title: k.title, tags: k.tags, records: [] }; map.set(k.taskKey, g); }
    if (g.records.length < HANDOVER_RECORDS_MAX) {
      g.records.push({ outcome: k.outcome, struggle: k.struggle, solution: k.solution, text: k.text, blocks: k.blocks, images: k.images, files: k.files });
    }
  }
  return [...map.values()];
}

/**
 * 引き継ぎ元の中身（選択画面用）。:id は**引き継ぎ元**のイベント。
 * ★メンバーであることを要求する（非公開のイベントから引き継ぐ経路）。メンバーでなければ 404（存在を漏らさない）。
 *   公開されているイベントは、メンバーでなくても /api/explore/events/:id で読める（そちらは公開側の条件）
 */
app.get('/api/events/:id/handover-source', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const src = await _loadHandoverSource(req.params.id, req.user.id);
    if (!src || !src.member) return res.status(404).json({ ok: false, error: 'not_found' });
    const { flat, pub } = src;
    res.json({
      ok: true, id: String(flat.id), status: publicData.publicStatusOf(flat),
      basic: pub.basic, purpose: pub.purpose, pillars: pub.pillars, knowledge: pub.knowledge,
    });
  } catch (e) {
    console.error('GET handover-source error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/**
 * 前の代のタスクを取り込む。:id は**取り込み先**（canManage 必須）。body { sourceEventId, pick: [taskKey, …] }
 * ★取り込む中身はクライアントから受け取らない。サーバーが元イベントを読み直し、buildPublicEvent の結果から組み立てる
 */
app.post('/api/events/:id/handover-import', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const target = await eventStore.loadEvent(req.params.id);
    if (!target || !eventStore.isMember(target, req.user.id)) return res.status(404).json({ ok: false, error: 'not_found' });
    if (!eventStore.canManage(target, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });

    const sourceId = req.body?.sourceEventId;
    if (typeof sourceId !== 'string' || !SAFE_ITEM_ID_RE.test(sourceId) || sourceId === target.id) {
      return res.status(400).json({ ok: false, error: 'invalid_source' });
    }
    const pick = Array.isArray(req.body?.pick) ? [...new Set(req.body.pick.filter(k => typeof k === 'string' && /^[0-9a-f]{24}$/.test(k)))] : [];
    if (pick.length === 0) return res.status(400).json({ ok: false, error: 'empty_pick' });
    if (pick.length > HANDOVER_PICK_MAX) return res.status(400).json({ ok: false, error: 'too_many', max: HANDOVER_PICK_MAX, count: pick.length });

    const src = await _loadHandoverSource(sourceId, req.user.id);
    if (!src || !Array.isArray(src.pub.knowledge)) return res.status(404).json({ ok: false, error: 'not_found' });

    // すでに取り込んだタスク（inherited.sourceKey）は二度と取り込まない
    const imported = new Set(Object.values(target.missions || {})
      .filter(m => !m.deletedAt && m.fields?.inherited?.v?.sourceKey)
      .map(m => m.fields.inherited.v.sourceKey));
    const groups = new Map(_groupHandoverTasks(src.pub.knowledge).map(g => [g.taskKey, g]));
    // clearFormat は元のタスクから（taskKey → missionId はサーバーだけが逆引きできる）
    const keyToMission = new Map((src.flat.missions || []).map(m => [publicData.taskKeyOf(src.flat.id, m.id), m]));

    const now = Date.now();
    const missions = [];
    let skipped = 0, missing = 0;
    for (const key of pick) {
      const g = groups.get(key);
      if (!g) { missing++; continue; }
      if (imported.has(key)) { skipped++; continue; }
      const orig = keyToMission.get(key);
      const id = `ho_${crypto.randomBytes(6).toString('hex')}`;
      missions.push({
        id, title: g.title.slice(0, 200), tags: g.tags, tag: g.tags[0] || '',
        status: 'yet', dates: [], daysLeft: null, priority: 0,          // ★期日は移植しない（年が違う）
        assignee: null, assignees: [], pillarIds: [],                     // ★柱は継承しない（原則1）
        clearFormat: ['text', 'image', 'link'].includes(orig?.clearFormat) ? orig.clearFormat : 'text',
        checklist: [], description: '', isDeletable: true,
        createdBy: req.user.id, createdAt: now,
        // ★1代分だけ持つ（元の inherited は引き継がない）。表示用に元の名前と日程も保存する（元が非公開になっても出せる）
        inherited: {
          sourceEventId: String(src.flat.id),
          sourceEventTitle: String(src.flat.name || '').slice(0, 200),
          sourceEventDates: (src.flat.dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(),
          sourceKey: key,
          records: g.records,
        },
      });
      imported.add(key);
    }
    if (!missions.length) return res.json({ ok: true, added: [], skipped, missing });

    const patch = { id: target.id, missions };
    const parent = target.fields?.parentEventId?.v;
    if (!parent) patch.parentEventId = String(src.flat.id);   // まだ前の代が無ければ、ここで記録する
    const updated = await eventStore.applyPatch(target.id, patch);
    if (!updated) return res.status(404).json({ ok: false, error: 'not_found' });
    const flat = crdt.crdtToFlat(updated);
    await _mergeSubmissions(target.id, flat);
    eventBus.broadcast(target.id, 'eventUpdated', { eventId: target.id, rev: updated.rev, event: flat }, req.get('X-Client-Id') || null);
    logServerEvent(target.id, req.user.id, 'handover_imported', { sourceEventId: String(src.flat.id), count: missions.length, skipped });
    res.json({ ok: true, added: missions.map(m => m.id), skipped, missing });
  } catch (e) {
    console.error('POST handover-import error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/**
 * 系譜：parentEventId の鎖を上へ最大10代。:id のメンバーであること。
 * ★輪（A → B → A）は見た id を覚えて止める。★閲覧権限のない代（メンバーでも公開でもない）は名前と日程を返さない
 */
app.get('/api/events/:id/lineage', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const self = await eventStore.loadEvent(req.params.id);
    if (!self || !eventStore.isMember(self, req.user.id)) return res.status(404).json({ ok: false, error: 'not_found' });
    const seen = new Set([self.id]);
    const ancestors = [];
    let cur = self;
    while (ancestors.length < LINEAGE_MAX) {
      const pid = cur.fields?.parentEventId?.v;
      if (typeof pid !== 'string' || !SAFE_ITEM_ID_RE.test(pid) || seen.has(pid)) break;
      seen.add(pid);
      const p = await eventStore.loadEvent(pid);
      if (!p) { ancestors.push({ id: null, title: null, dates: [], isPublic: false, canView: false, missing: true }); break; }
      const member = eventStore.isMember(p, req.user.id);
      const isPublic = p.fields?.publicBasicInfo?.v === true;
      const canView = member || isPublic;
      ancestors.push(canView
        ? { id: p.id, title: String(p.fields?.name?.v || ''), dates: (p.fields?.dates?.v || []).slice().sort(), isPublic, canView, member }
        : { id: null, title: null, dates: [], isPublic: false, canView: false, member: false });
      if (!canView) break;   // ★見られない代より上は辿らない（その先の名前も漏らさない）
      cur = p;
    }
    const descendantCount = await eventStore.countChildren(self.id);
    res.json({ ok: true, ancestors, descendantCount });
  } catch (e) {
    console.error('GET lineage error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

// ===== 公開ページ（/explore）の API（2026-11-12。指示書05）=====
// 一覧・告知・ナレッジを本体で見せ、いいね・コメントを付ける。★/api/public/* とは分ける
//   （あちらは外部サイト用で CORS と public キャッシュ。こちらは同じドメイン専用・ログイン状態で中身が変わる）
// ★応答は必ず lib/publicData.js（publicListItem / buildPublicEvent）を通す。events / submissions を直接返さない
// ★Cache-Control: no-store・CORS のヘッダーは付けない
// ★存在しない・非公開・形の不正な id は、すべて同じ 404 { ok:false, error:'not_found' }
// ★オブザーバー（運営の読み取り専用）は、いいね・コメント・削除をすべて 403
// ★応答に userId / voterKey / メールを出さない（コメントの書き手は名前とアイコンだけ）

/** 読み取り：60回 / 分 / IP（publicLimiter と同じ程度） */
const exploreLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, skip: _skipInDev,
  handler: (_req, res) => res.status(429).set('Cache-Control', 'no-store').json({ ok: false, error: 'rate_limited' }),
});
/** いいねの書き込み：10分で30回 / IP。★IP で「1回まで」にはしない（大学の Wi-Fi は大勢が同じ IP）。IP は数えるだけで保存しない */
const exploreLikeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, skip: _skipInDev,
  handler: (_req, res) => res.status(429).set('Cache-Control', 'no-store').json({ ok: false, error: 'rate_limited' }),
});
/** コメントの書き込み：10分で10件 / ユーザー（requireAuth の後ろに置く） */
const exploreCommentLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false, skip: _skipInDev,
  keyGenerator: (req) => `u:${req.user?.id || 'anon'}`,
  handler: (_req, res) => res.status(429).set('Cache-Control', 'no-store').json({ ok: false, error: 'rate_limited' }),
});

app.use('/api/explore', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, exploreLimiter);

function _exploreNotFound(res) {
  return res.status(404).json({ ok: false, error: 'not_found' });
}

/** 基礎情報が公開されているイベントを読む（無い・非公開・形の不正は null） */
async function _loadExploreEvent(id) {
  if (typeof id !== 'string' || !SAFE_ITEM_ID_RE.test(id)) return null;
  const raw = await eventStore.loadPublicEvent(id);
  if (!raw) return null;
  const flat = crdt.crdtToFlat(raw);
  const subs = await submissionStore.getSubmissionsForProject(flat.id);
  const pub  = publicData.buildPublicEvent(flat, subs);
  if (!pub.basic) return null;
  return { raw, flat, pub };
}

/** この閲覧者のいいねの鍵（ログイン中なら u: と、同じブラウザの a: の両方） */
function _exploreVoterKeys(req) {
  const vid = _visitorId(req);
  return [req.user ? `u:${req.user.id}` : null, vid ? `a:${vid}` : null].filter(Boolean);
}

/** コメントを書けるか（ログイン済み・メール認証済み・ナレッジが出ている・オブザーバーでない） */
function _exploreCanComment(req, pub) {
  return !!req.user && req.user.isVerified === true && pub.knowledge !== null && !_isObserver(req);
}

function _exploreCommentOut(row, author, canDelete) {
  return {
    id: row._id,
    body: row.body,
    createdAt: new Date(row.createdAt).getTime(),
    // ★退会などで引けないときは null（クライアントが「退会したユーザー」と出す）。userId は出さない
    author: author ? { username: author.username || '', avatarUrl: author.avatarUrl || null } : null,
    canDelete,
  };
}

/** 一覧：基礎情報が公開されているイベント。publicListItem に likeCount を足しただけ */
app.get('/api/explore/events', async (_req, res) => {
  try {
    const flats = (await eventStore.listPublicEvents()).map(crdt.crdtToFlat);
    const subsByEvent = await submissionStore.getSubmissionsForProjects(flats.map(f => f.id));
    const items = flats
      .map(f => publicData.publicListItem(f, subsByEvent[f.id] || {}))
      .filter(Boolean)
      .sort(_publicListOrder);
    const counts = await exploreStore.countLikesMany(items.map(e => e.id));
    res.json({ ok: true, events: items.map(e => ({ ...e, likeCount: counts[e.id] || 0 })) });
  } catch (e) {
    console.error('GET /api/explore/events error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/** 詳細：buildPublicEvent ＋ id / status / likeCount / liked / viewer */
app.get('/api/explore/events/:id', async (req, res) => {
  try {
    await _optionalUser(req);
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev) return _exploreNotFound(res);
    const { flat, pub } = ev;
    const [likeCount, liked] = await Promise.all([
      exploreStore.countLikes(flat.id),
      exploreStore.hasLiked(flat.id, _exploreVoterKeys(req)),
    ]);
    res.json({
      ok: true, id: String(flat.id), status: publicData.publicStatusOf(flat),
      basic: pub.basic, purpose: pub.purpose, pillars: pub.pillars, knowledge: pub.knowledge,
      // ★本体の画面だけが使う（柱のキャラ・そのイベントの山の背景）。公開 API（/api/public）には出さない
      pillarCats: publicData.publicPillarCats(flat, pub.pillars), clearedCount: publicData.clearedCountOf(flat),
      likeCount, liked,
      viewer: { loggedIn: !!req.user, canComment: _exploreCanComment(req, pub) },
    });
  } catch (e) {
    console.error('GET /api/explore/events/:id error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/** いいねする（アカウントなしで押せる。1つのイベントにつき1人1回） */
app.post('/api/explore/events/:id/like', exploreLikeLimiter, async (req, res) => {
  try {
    await _optionalUser(req);
    if (_isObserver(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev) return _exploreNotFound(res);
    const eventId = String(ev.flat.id);
    if (req.user) {
      // ★同じブラウザの匿名のいいねが残っていれば消して1件にまとめる
      const vid = _visitorId(req);
      if (vid) await exploreStore.removeLike(eventId, `a:${vid}`);
      await exploreStore.addLike(eventId, `u:${req.user.id}`);
    } else {
      await exploreStore.addLike(eventId, `a:${_ensureVisitorId(req, res)}`);
    }
    res.json({ ok: true, liked: true, likeCount: await exploreStore.countLikes(eventId) });
  } catch (e) {
    console.error('POST /api/explore/events/:id/like error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/** いいねを取り消す */
app.delete('/api/explore/events/:id/like', exploreLikeLimiter, async (req, res) => {
  try {
    await _optionalUser(req);
    if (_isObserver(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev) return _exploreNotFound(res);
    const eventId = String(ev.flat.id);
    for (const k of _exploreVoterKeys(req)) await exploreStore.removeLike(eventId, k);
    res.json({ ok: true, liked: false, likeCount: await exploreStore.countLikes(eventId) });
  } catch (e) {
    console.error('DELETE /api/explore/events/:id/like error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/**
 * コメントの一覧（新しい順に30件。?before=<createdAt ミリ秒> で続き）。
 * ★ナレッジが出ている（開催後・タスクも含めて公開）ときだけ。公開を止めたら消さずに見えなくなる（404）
 */
app.get('/api/explore/events/:id/comments', async (req, res) => {
  try {
    await _optionalUser(req);
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev || ev.pub.knowledge === null) return _exploreNotFound(res);
    const before = req.query.before !== undefined ? Number(req.query.before) : null;
    const { rows, hasMore } = await exploreStore.listComments(String(ev.flat.id), Number.isFinite(before) ? before : null);
    const users = await userStore.findManyByIds([...new Set(rows.map(r => r.userId))]);
    const byId = new Map(users.map(u => [u.id, u]));
    const isMgr = !!req.user && eventStore.canManage(ev.raw, req.user.id);
    const observer = _isObserver(req);
    const comments = rows.map(r => _exploreCommentOut(r, byId.get(r.userId),
      !!req.user && !observer && (r.userId === req.user.id || isMgr)));
    res.json({ ok: true, comments, hasMore });
  } catch (e) {
    console.error('GET /api/explore/events/:id/comments error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/** コメントを書く（ログイン済み・メール認証済みだけ。1つのイベントに何回でも） */
app.post('/api/explore/events/:id/comments', requireAuth, exploreCommentLimiter, async (req, res) => {
  try {
    if (_isObserver(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
    if (req.user.isVerified !== true) return res.status(403).json({ ok: false, error: 'verification_required' });
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev || ev.pub.knowledge === null) return _exploreNotFound(res);
    const body = exploreStore.normalizeCommentBody(req.body?.body);
    if (!body) return res.status(400).json({ ok: false, error: 'invalid_body', max: exploreStore.COMMENT_MAX_CHARS });
    const eventId = String(ev.flat.id);
    const row = await exploreStore.addComment(eventId, req.user.id, body);
    res.json({ ok: true, comment: _exploreCommentOut(row, req.user, true) });
    // ★通知：既定でメンバー全員（書いた本人を除く）。イベント設定でオフ（publicCommentNotify === false）にできる。
    //   続けて書かれても積み上がらないよう、未読があれば上書きする（upsertEventNotification）。
    //   ★Push は送らない（チャット chat_message と同じ扱い。アプリを開いたときに通知タブで気づけばよい）。
    //   通知のタップは /explore/<id> を開く（main.js の openNotification）
    if (ev.flat.publicCommentNotify !== false) {
      const ids = [...new Set((ev.raw.members || []).map(m => m.userId))].filter(u => u && u !== req.user.id);
      const name = req.user.username || 'だれか';
      notifStore.upsertEventNotification(ids, {
        type: 'public_comment', eventId,
        message: `${name} さんが公開ページにコメントしました`,
        actorId: req.user.id, actorName: name,
      }).catch(e => console.warn('[explore] コメントの通知に失敗:', e.message));
    }
  } catch (e) {
    console.error('POST /api/explore/events/:id/comments error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

/** コメントを消す（本人か、そのイベントの管理者だけ。それ以外は 403） */
app.delete('/api/explore/events/:id/comments/:cid', requireAuth, async (req, res) => {
  try {
    if (_isObserver(req)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const ev = await _loadExploreEvent(req.params.id);
    if (!ev || ev.pub.knowledge === null) return _exploreNotFound(res);
    const row = await exploreStore.getComment(req.params.cid);
    if (!row || row.eventId !== String(ev.flat.id)) return _exploreNotFound(res);
    if (row.userId !== req.user.id && !eventStore.canManage(ev.raw, req.user.id)) {
      return res.status(403).json({ ok: false, error: 'forbidden' });
    }
    await exploreStore.deleteComment(row._id);
    res.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/explore/events/:id/comments/:cid error:', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

// ===== 公開の確認（管理者だけ。2026-11-07。指示書B §5）=====
// ★/api/public の下に置かないこと（あちらは認証なしの経路）。こちらは requireAuth ＋ canManage。

/** 公開の確認ページの中身：公開したら外に出る姿（公開フラグだけを無視して buildPublicEvent を通す） */
app.get('/api/events/:id/public-preview', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p || !eventStore.isMember(p, req.user.id)) return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'not_found' });
    if (!eventStore.canManage(p, req.user.id)) return res.status(403).set('Cache-Control', 'no-store').json({ ok: false, error: 'forbidden' });
    const flat = crdt.crdtToFlat(p);
    const subs = await submissionStore.getSubmissionsForProject(flat.id);
    const pub  = publicData.buildPublicEvent(flat, subs, undefined, { preview: true });
    res.set('Cache-Control', 'no-store').json({
      ok: true, id: String(flat.id), status: publicData.publicStatusOf(flat), basic: pub.basic, purpose: pub.purpose, pillars: pub.pillars, knowledge: pub.knowledge,
      pillarCats: publicData.publicPillarCats(flat, pub.pillars),
      // 公開の判断に使う数字（確認ページに出す）。★公開できる記録の数は countPublishable（公開の可否の判定と同じ）
      publishable: publicData.countPublishable(subs),
      knowledgeReady: publicData.canPublishKnowledge(flat.dates, subs).ok,
      published: { basic: flat.publicBasicInfo === true, knowledge: flat.publicKnowledge === true },
    });
  } catch (e) {
    console.error('GET public-preview error:', e);
    res.status(500).set('Cache-Control', 'no-store').json({ ok: false, error: 'server_error' });
  }
});

/**
 * 確認ページで3つのチェックを通して公開する。基礎情報は必ず、ナレッジは公開できるとき（開催後・公開できる記録が1件以上）だけ。
 * ★publishCheckedAt を立てるのはここだけ。body.checks は3つとも true でなければ 400
 */
app.post('/api/events/:id/publish', requireAuth, async (req, res) => {
  try {
    const p = await eventStore.loadEvent(req.params.id);
    if (!p || !eventStore.isMember(p, req.user.id)) return res.status(404).json({ ok: false, error: 'not_found' });
    if (!eventStore.canManage(p, req.user.id)) return res.status(403).json({ ok: false, error: 'forbidden' });
    const checks = req.body?.checks;
    if (!Array.isArray(checks) || checks.length !== 3 || !checks.every(x => x === true)) {
      return res.status(400).json({ ok: false, error: '確認の3つにチェックを入れてください' });
    }
    const flat0 = crdt.crdtToFlat(p);
    const subs  = await submissionStore.getSubmissionsForProject(flat0.id);
    const knowledge = publicData.canPublishKnowledge(flat0.dates, subs).ok;
    const wasBasic = flat0.publicBasicInfo === true;
    const wasKnowledge = flat0.publicKnowledge === true;
    const now = Date.now();
    const updated = await eventStore.applyPatch(p.id, {
      id: p.id, publicBasicInfo: true, publishCheckedAt: now, ...(knowledge ? { publicKnowledge: true } : {}),
    });
    const flat = crdt.crdtToFlat(updated);
    await _mergeSubmissions(p.id, flat);
    eventBus.broadcast(p.id, 'eventUpdated', { eventId: p.id, rev: updated.rev, event: flat }, req.get('X-Client-Id') || null);
    logServerEvent(p.id, req.user.id, 'public_published', { knowledge });
    _notifyArchivePublished(updated, req.user, { basic: !wasBasic, knowledge: knowledge && !wasKnowledge });
    res.json({ ok: true, publicBasicInfo: true, publicKnowledge: flat.publicKnowledge === true, publishCheckedAt: now });
  } catch (e) {
    console.error('POST publish error:', e);
    res.status(500).json({ ok: false, error: 'サーバーエラーが発生しました' });
  }
});

app.get('/api/public/events/:id', async (req, res) => {
  try {
    const id = req.params.id;
    if (typeof id !== 'string' || !SAFE_ITEM_ID_RE.test(id)) return _publicNotFound(res);
    const p = await eventStore.loadPublicEvent(id);
    if (!p) return _publicNotFound(res);
    const flat = crdt.crdtToFlat(p);
    const pub  = publicData.buildPublicEvent(flat, await submissionStore.getSubmissionsForProject(flat.id));
    // ★基礎情報が非公開なら、ナレッジだけ公開されていても出さない
    if (!pub.basic) return _publicNotFound(res);
    res.set('Cache-Control', PUBLIC_CACHE).json({
      ok: true, id: String(flat.id), status: publicData.publicStatusOf(flat), basic: pub.basic, purpose: pub.purpose, pillars: pub.pillars, knowledge: pub.knowledge,
    });
  } catch (e) {
    console.error('GET /api/public/events/:id error:', e);
    res.status(500).set('Cache-Control', 'no-store').json({ ok: false, error: 'server_error' });
  }
});

// ===== SPA フォールバック =====

app.get('*', (_req, res) => {
  // エントリ HTML は常に再検証させる（古い HTML が JS の古い参照を読み込むのを防ぐ）。
  // sendFile(send) は既定で Cache-Control を上書きするため cacheControl:false にして自前指定を効かせる。
  res.set('Cache-Control', 'no-cache');
  res.sendFile(require('path').join(__dirname, 'public', 'index.html'), { cacheControl: false });
});

// ===== 起動 =====

const PORT = process.env.PORT || 3000;

async function start() {
  await connectDb();
  // ★引き継ぎの鍵（taskKey）の秘密鍵。COOKIE_SECRET から専用に作る（入れ替えると全部の鍵が変わる）
  publicData.setTaskKeySecret(crypto.createHmac('sha256', COOKIE_SECRET).update('evecre:taskKey:v1').digest('hex'));

  // ★運営の読み取り専用オブザーバー（ゴースト）のメール → userId を解決する（DB 接続後）
  await _resolveObserverIds().catch(e => console.warn('[observer] 解決に失敗:', e?.message));

  const server = app.listen(PORT, () => {
    eventBus.startHeartbeat();
    console.log(`✅ サーバー起動: http://localhost:${PORT}  ${IS_DEV ? '[DEV]' : '[PROD]'}`);
    logTransportStatus();
    if (googleAuthClient) {
      console.log(`🔵 Google サインイン: 有効 (clientId=${process.env.GOOGLE_CLIENT_ID.slice(0, 20)}...)`);
    } else {
      console.log(`🔵 Google サインイン: 無効（GOOGLE_CLIENT_ID 未設定）`);
    }
    // 通知（Web Push）とタイムゾーンの状態。定期通知は JST 前提なので TZ も出す。
    console.log(`🔔 Web Push: ${pushClient.isConfigured() ? '有効' : '無効（VAPID_* 未設定）'}`);
    const _tzOff = new Date().getTimezoneOffset();
    console.log(`🕐 タイムゾーン: ${process.env.TZ || '(TZ 未設定)'} / offset ${_tzOff}分${_tzOff === -540 ? ' [JST]' : ' ★JSTではない'}`);
    // 定期通知（13:00 / 21:45 JST）。起動時キャッチアップも中で行う。
    // ★slot 判定はサーバのローカル時刻なので TZ=Asia/Tokyo が前提。
    pushScheduler.start();
    // 外部連携（Discord / Slack）の締切のまとめ投稿（09:00 JST）。同じく TZ 前提
    webhookScheduler.start();
    if (IS_DEV) console.log(`   開発モード: OTPはサーバーログ＆画面にも表示されます\n`);
  });

  // SIGTERM ハンドラ（Render のデプロイ・スケールダウン時）
  // Render はデフォルト 10 秒待ってから SIGKILL を送る。
  // SSE 接続を先に閉じ、新規接続受付を停止してから DB を切断する。
  process.on('SIGTERM', () => {
    console.log('[SIGTERM] グレースフルシャットダウン開始...');

    // SSE 接続を全部閉じる（クライアントが再接続する）
    eventBus.closeAll?.();

    // 強制終了タイムアウト：8 秒以内に完了しなければ強制終了
    const forceExit = setTimeout(() => {
      console.warn('[SIGTERM] タイムアウト — 強制終了');
      process.exit(1);
    }, 8_000);
    forceExit.unref(); // タイマーだけが残ってもプロセスを維持しない

    server.close(async () => {
      clearTimeout(forceExit);
      try { await closeDb(); } catch (_) {}
      console.log('[SIGTERM] シャットダウン完了');
      process.exit(0);
    });
  });
}

start().catch(e => {
  console.error('[fatal] 起動失敗:', e);
  process.exit(1);
});
