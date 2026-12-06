// ===== 定数定義 =====

// ★中身は id だけ。表示には一切使っていない。
//   かつては種の絵（/images/plants/）を出す機能があり path / name / plantPrefix を
//   持っていたが、山ビジュアルをパーツ組み立て方式に作り替えたときに絵ごと廃止した。
//   フォルダも消えているので、それらは**存在しないファイルを指す死に参照**だった。
//   ★配列そのものは消せない：`seedType` は作成時にここから1つ抽選して
//     イベントに保存され、`FLAT_EVENT_FIELDS` で CRDT 同期される。既存イベントが
//     値を持っているので、データ後方互換のために id は残す（state.js が使う）。
export const SEED_TYPES = [
  { id: 'jack' },
  { id: 'baribari' },
  { id: 'lucky' },
];

export const MISSION_DESCRIPTIONS = {
  'def-1': "なぜこのイベントをやる？ 「誰に・何を・どうしてもらうため」で書いてみましょう。迷ったときに戻ってくる旗印になります。",
  'def-2': "タイトルは参加者が最初に触れる、イベントの「第一印象」そのものです。一目で期待感が高まる名前を決定しましょう。\n\nポイント\n・言葉からイメージができるか？\n・リズムが良くキャッチーで、SNSなどでつぶやきやすいか？\n・決めた「目的」と乖離していないか？",
  'def-3': "今思い描いているイベントを、ざっくり書いてみましょう。いつ・どこで・誰と・何をするか、思いつくところからでOK。ここに書いた内容が、アーカイブの「概要」になり、招待ページや宣伝にも使われます。",
  'p1': "イベントをどこで行うか決めましょう。オンラインの場合はツール名を、対面の場合は施設名を入力します。",
  'p2': "イベントの顔となる画像を作成します。テーマカラーやロゴを含めると効果的です。",
  'p4': "イベントの成功を測るための指標を設定します。来場者数、満足度、SNSのシェア数など、具体的に記述しましょう。",
  'p5': "限られたリソースをどこに集中させるか決めます。会場費、広報費、制作費などの概算を出し、優先順位をつけましょう。",
  'p6': "SNSで拡散されやすい独自のタグを決めましょう。イベント名を含めると効果的です。",
  'p7': "当日の流れを時間単位で書き出し、運営メンバーの動きを可視化しましょう。",
  'p8': "配信機材、音響、PC、備品など、当日必要なものをリストアップしましょう。",
};

// クライアント側フォールバック候補。
// ★固定枠（p1/p2）は廃止済み。提案3枠はすべて AI 生成（失敗時は lib/proposalEngine のテンプレ）で
//   埋まる。このプールは「生成APIの呼び出し自体が失敗したとき」の最終フォールバックにのみ使う
//   （state.js の _refreshProposals の catch 節）。p1/p2 も他と同じ普通の候補として扱う。
// （p3「広報リンクを挿入する」は廃止済み。ただし components.js の getEventMainVisual() が
//   originProposalId === 'p3' の完了タスクを旧データ用フォールバックとして参照しているので、
//   その参照は消さないこと）
export const PROPOSAL_POOL = [
  { id: 'p1', title: '開催場所を決める',         tag: '企画', format: 'text',  priority: 5,
    description: 'イベントをどこで行うか決めましょう。オンラインの場合はツール名を、対面の場合は施設名を入力します。' },
  { id: 'p2', title: 'メインビジュアルを作成する', tag: '制作', format: 'image', priority: 5,
    description: 'イベントの顔となる画像を作成します。テーマカラーやロゴを含めると効果的です。' },
  { id: 'p4', title: '数値目標（KPI）を設定する', tag: '企画', format: 'text', priority: 5,
    description: 'イベントの成功を測るための指標を設定します。来場者数・満足度・SNSシェア数など具体的に記述しましょう。' },
  { id: 'p5', title: '予算配分を決める',          tag: '運営', format: 'text',  priority: 5,
    description: '限られたリソースをどこに集中させるか決めます。会場費・広報費・制作費などの概算を出し優先順位をつけましょう。' },
  { id: 'p6', title: 'SNSハッシュタグを決定する', tag: '広報', format: 'text',  priority: 5,
    description: 'SNSで拡散されやすい独自のタグを決めましょう。イベント名を含めると効果的です。' },
  { id: 'p7', title: '当日のタイムスケジュールを作る', tag: '運営', format: 'text', priority: 5,
    description: '当日の流れを時間単位で書き出し、運営メンバーの動きを可視化しましょう。' },
  { id: 'p8', title: '必要な機材リストを作成する', tag: '制作', format: 'text', priority: 5,
    description: '配信機材・音響・PC・備品など、当日必要なものをリストアップしましょう。' },
];

// ===== イベント作成フローの選択肢 =====
// eventType はタスク提案のカテゴリ判定に直結する（サーバー側 lib/proposalEngine.js の
// EVENT_TYPE_TO_CATEGORY で music/exhibit/sports/business/party/general に写す）。
// ★ここに選択肢を足すときは EVENT_TYPE_TO_CATEGORY にも必ず対応を足すこと。
// 未定義だと general にフォールバックし、カテゴリ固有のテンプレが選ばれなくなる。
// ===== 外部連携（Discord / Slack の Incoming Webhook）=====
// ★URL の形は lib/webhookClient.js の DISCORD_RE / SLACK_RE と同じ値に保つこと
//   （サーバーが最終的に検証する。ここは入力中にボタンを押せるかどうかの判定だけ）
export const WEBHOOK_URL_PATTERNS = {
  discord: /^https:\/\/(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d+\/[\w-]+$/,
  slack:   /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+$/,
};
// 作成フローの STEP 7 とイベント設定の「外部連携」で共用する（文言を2か所に書かない）
export const WEBHOOK_SERVICES = [
  {
    id: 'discord', label: 'Discord',
    placeholder: 'https://discord.com/api/webhooks/…',
    steps: [
      'サーバー設定 →「連携サービス」→「ウェブフック」を開く',
      '「新しいウェブフック」を作り、投稿するチャンネルを選ぶ',
      '「ウェブフック URL をコピー」を押して、ここに貼り付ける',
    ],
  },
  {
    id: 'slack', label: 'Slack',
    placeholder: 'https://hooks.slack.com/services/…',
    steps: [
      'Slack アプリ「Incoming Webhooks」をワークスペースに追加する',
      '投稿するチャンネルを選ぶ',
      '表示された Webhook URL をコピーして、ここに貼り付ける',
    ],
  },
];

/** URL の形からサービスを判定する（合わなければ null） */
export function detectWebhookKind(url) {
  const s = String(url || '').trim();
  for (const [kind, re] of Object.entries(WEBHOOK_URL_PATTERNS)) if (re.test(s)) return kind;
  return null;
}

export const EVENT_TYPES = [
  { id: 'exhibit',          label: '作品展示会・展覧会',   hint: 'アート・デザイン・制作物の展示' },
  { id: 'festival_market',  label: 'フェス・マーケット',   hint: '物販・飲食の出店がある' },
  { id: 'live_performance', label: 'ライブ・公演',         hint: '音楽・演劇・パフォーマンス' },
  { id: 'contest',          label: '大会・コンテスト',     hint: 'スポーツ・競技・コンペ' },
  { id: 'social',           label: '交流会・パーティー',   hint: '懇親会・打ち上げ・歓迎会' },
  { id: 'other',            label: 'その他',               hint: 'シークレットな企み' },
];

// 「規模感は？」ではなく「どのくらいの人に来てほしい？」と聞く。
// 規模は結果だが、来てほしい人数は意志なので、何も決まっていない段階でも答えられる。
export const EXPECTED_SCALES = [
  { id: 'small',  label: '身内だけで楽しむ',   hint: '5〜30人' },
  { id: 'medium', label: '学校全体を巻き込む', hint: '100〜500人' },
  { id: 'large',  label: '地域や一般客も呼ぶ', hint: '1,000人〜' },
];

// リーダーの意気込み（複数選択可）。カード0件でも作成を完了できる。
// ★「なぜこのイベントをやりたいか」ではなく「リーダーとしてどう臨むか」を聞く。
//   参加が承認された直後にメンバーへ見せ、🔥で応援してもらうための言葉なので、
//   イベントの動機ではなく“この人がどういう姿勢でやるか”が伝わる文にしている。
// ★server.js の _MOTIVATION_LABELS と1対1で対応させること（id を変えたら両方直す）。
export const MOTIVATION_CARDS = [
  { id: 'lead',      label: 'みんなを引っ張っていく' },
  { id: 'listen',    label: '一人ひとりの声を聞く' },
  { id: 'enjoy',     label: 'みんなで楽しむ' },
  { id: 'finish',    label: '最後までやりきる' },
  { id: 'challenge', label: '新しいことに挑戦する' },
];

// ===== 参加申請フォームのスキルタグ =====
// ★保存は英数キー（id）のみ。表示名は必ずこのマスタから引くこと。
//   日本語ラベルを直接保存すると、あとで文言を変えられなくなる。
// ★server.js の _SKILL_LABELS と1対1で対応させること（通知の文面で使う）。
// 状態は「得意」「やってみたい」の2つだけ。「苦手」「まかせたい」に相当する
// 選択肢は置かない（消極的な宣言を強いないため。選ばれなかったタグ＝未選択で
// 同じ情報が取れる）。
export const SKILL_TAGS = [
  { id: 'design',      label: 'デザイン' },
  { id: 'planning',    label: '企画' },
  { id: 'pr',          label: '広報・SNS' },
  { id: 'writing',     label: '文章' },
  { id: 'finance',     label: 'お金の管理' },
  { id: 'negotiation', label: '交渉・外部対応' },
  { id: 'mc',          label: '司会・人前' },
  { id: 'photo',       label: '写真・映像' },
  { id: 'equipment',   label: '機材・設営' },
  { id: 'admin',       label: '事務作業' },
  { id: 'onsite',      label: '当日運営' },
  { id: 'physical',    label: '力仕事' },
];

// タスクのラベル → 参加申請フォームのスキルタグ（担当者の「おすすめ」に使う）
// ★キーは LABEL_CONFIG のビルトイン4種と一致させること。
//   カスタムタグはここに無いので、名前が SKILL_TAGS のラベルと一致すれば拾う
//   （utils.js の suggestAssignees を参照）。
// ★並び順に意味は無い（一致した数で採点する）。増やしすぎると誰でも当たって
//   おすすめが機能しなくなるので、その担当が実際に手を動かすものだけを入れる。
export const TAG_SKILL_HINTS = {
  '企画': ['planning', 'writing', 'negotiation'],
  '運営': ['onsite', 'admin', 'equipment', 'physical', 'finance', 'mc'],
  '制作': ['design', 'photo', 'equipment', 'writing'],
  '広報': ['pr', 'writing', 'design', 'photo'],
};

// 参加時の「ひとこと（意気込み）」の上限。参加申請フォームとイベント設定のプロフィール設定で共用。
// ★server.js の JOIN_MESSAGE_MAX と必ず同じ値にすること（超えた分はサーバーで切られる）
export const JOIN_MESSAGE_MAX = 50;

// 目的を支える「柱」の上限と名前の長さ（2026-10-02）。
// ★server.js の PILLARS_MAX / PILLAR_NAME_MAX と同じ値に保つこと（片方だけ変えると保存で黙って切られる）
export const PILLARS_MAX = 3;
export const PILLAR_NAME_MAX = 20;

// 柱の区分と候補（2026-11-14。以前は区分の無い固定の10個 PILLAR_CANDIDATES）。
// ★区分ごとに見出しを付けて並べ、選んだ柱は区分のキャラで描く（運営・進行＝mizu／制作＝mori／企画＝iwa。ラベルの色と同じ対応）。
//   同じ区分の柱が複数あってもよい（同じキャラが並ぶ）。
// ★自由記述の柱は、名前を書いたあとに区分を必ず選ぶ（views/pillarEdit.js。選ぶまで保存できない）。
// ★id（ops / make / plan）はイベントの pillars[].cat に保存する。★server.js の PILLAR_CATS と同じ値に保つこと
// ★空欄から3つ書かせないための候補。選んだあとで名前は自由に直せる。
// ★作業ではなく「何を大事にするか」を書く（「ポスターを作る」はタスク、「魅力を伝える」は柱）。
// ★PILLAR_NAME_MAX（20字）以内
export const PILLAR_CATEGORIES = [
  { id: 'ops',  label: '運営・進行', char: 'mizu', items: ['居心地をよくする', '安全に運営する', '挑戦する', '誰も抱え込ませない'] },
  { id: 'make', label: '制作',       char: 'mori', items: ['コンテンツの質を磨く', '魅力を伝える', 'わかりやすく', '世界観をそろえる'] },
  { id: 'plan', label: '企画',       char: 'iwa',  items: ['思い出に残る体験', 'ワクワクさせる', '学びがある', '人と人をつなぐ'] },
];

// 参加申請フォームの意気込み欄のプレースホルダー（順に切り替えて書き出しを促す）
export const JOIN_MESSAGE_EXAMPLES = [
  'みんなで最高の一日にしたい',
  'はじめてだけど頑張ります',
  '得意なことで力になれたら',
  '楽しみにしています！',
];

// ★bg / border / text（Tailwind のクラス文字列）は 2026-08-17 に削除した。
//   全参照箇所（components.js / mainBoard.js / mission.js / eventCalendarSheet.js）が
//   読んでいたのは color だけで、この3つはどこからも使われていなかった。
//   ★color は消さないこと。カスタムタグのカラーパレットと突き合わせて
//     「そのタグ色が既にビルトインで使われていないか」を判定している。
//   タグの見た目は public/css/object/component/_tag.css（色は --tag-color で渡す）。
// ★色は提案キャラクター（PROPOSAL_CHARACTERS）の体の色と対応させてある。
//   運営=青(mizu) / 企画=黄(iwa) / 制作=緑(mori)。
//   ★広報だけは対応する体色のキャラが居ないため、緑の mori が制作と兼任する
//     （赤い体のキャラが無い。色の不一致は許容と判断済み）。
//   ここを変えるときは PROPOSAL_CHARACTERS の domains も一緒に見直すこと。
export const LABEL_CONFIG = {
  '企画': { color: '#f9b900' },
  '運営': { color: '#009fe5' },
  '制作': { color: '#28AB3D' },
  '広報': { color: '#EE3E12' },
};

// ===== 完了時の入力欄のプレースホルダー =====
// タスク完了時の入力欄に、タグごとに「何を書けばいいか」を具体例で示す。
//
// ★中身の無い提出が大半だったため追加した（2026-09。本番の text 提出 48件のうち
//   **35件が8文字以下**で、"OK" / "あ" / "了解しました" / 氏名だけ、という状態だった）。
//   原因は動機ではなく**問いの立て方**。空欄は最も答えにくい問いなので、
//   完了ボタンを押すための最小の文字列で通過されていた。
// ★**必須化やバリデーションで弾かないこと。** 摩擦を増やすと完了率が落ちる。
//   「完了しました」を弾く実装を足さない。**示すだけ**にする。
// ★**例文には具体的な数字・固有名詞を入れること。** 伝えたいのは「ちゃんと書く」
//   ではなく「この粒度で書く」。抽象的な指示文にすると効かない。
// ★キーは LABEL_CONFIG のビルトイン4種と一致させること。
//   **DEFAULT を必ず持たせる**。カスタムタグ（ユーザーが自由に作る）とタグ未設定は
//   ここに落ちる。本番では全タスクの約1/4がカスタムタグなので、
//   DEFAULT が undefined になると影響が大きい。
// 初期タスク（目的 def-1・概要 def-3）の入力欄の例文（2026-11-09）。★ラベル（企画）の例文より先に見る（utils.js の placeholderFor）
export const INITIAL_TASK_PLACEHOLDERS = {
  'def-1': '例：新入生に、先輩の作品を見てもらって、学科の雰囲気を知ってもらうため',
  'def-3': '例：11月に〇〇大学の中庭で、学生の作品30点を展示する2日間の展示会。来場者が作者と話せるコーナーも作ります',
};

export const SUBMISSION_PLACEHOLDERS = {
  '企画': '例：タイムテーブル確定。リハは前日17時から。司会は2人体制',
  '運営': '例：備品リスト作成。長机が2台足りないので追加手配が必要',
  '制作': '例：ポスター初稿。Canvaのリンクを添付。文字サイズは要検討',
  '広報': '例：Instagramに投稿。リーチ320・保存12件。#○○ が伸びた',
  DEFAULT: '例：何をどこまでやったか、次の代が見て分かるように',
};

// 振り返り「困ったこと」。タグごとに粒度を例で示す。
// ★DEFAULT は従来ハードコードされていた例文をそのまま使う（挙動を変えないため）。
export const REFLECT_STRUGGLE_PLACEHOLDERS = {
  '企画': '例：出演者の返事が遅く、タイムテーブルが2週間決まらなかった',
  '運営': '例：会場担当者が不在で、備品の確認に3日かかった',
  '制作': '例：入稿データの規定を見落として、印刷所に差し戻された',
  '広報': '例：投稿が伸びず、リーチが想定の半分だった',
  DEFAULT: '例：会場担当者が不在で確認に3日かかった',
};

// 振り返り「どう乗り越えた？」。★DEFAULT は従来の例文のまま。
export const REFLECT_SOLUTION_PLACEHOLDERS = {
  '企画': '例：仮の枠で先に進め、確定後に差し替える形にした',
  '運営': '例：事前に担当者名と直通番号を聞いておくべきだった',
  '制作': '例：入稿前に規定を1回チェックする手順を足した',
  '広報': '例：投稿時間を夜に変えたら反応が増えた',
  DEFAULT: '例：事前に担当者名と直通番号を聞いておくべきだった',
};

// 完了しても振り返りページを出さないタスク（views/missionReflect.js）。
// ★イベント作成時に自動で入る「目的」「概要」は**決める作業**で、成否（うまくいった／
//   つまずいた）を問う対象ではない。決めた内容そのものが成果で、失敗事例として
//   他団体に共有する種類のものでもない。最初に触るタスクなので、ここで2画面続くと
//   「完了のたびに何か聞かれる」という第一印象になってしまう。
// ★def-1 は目的リマインドの引用元。def-3（企画の整理）はアーカイブの概要とは切り離した（2026-09-26）。
export const REFLECT_SKIP_MISSION_IDS = ['def-1', 'def-3'];

// 1つの提出に添えられる画像の枚数。★server.js の SUBMISSION_MAX_IMAGES と揃えること
// 提出内容の本文の上限（印を外した文字数。2026-11-07 に 1,000 字、2026-11-14 に 4,000 字。★server.js の SUBMISSION_TEXT_MAX と同じ値に保つこと）。
// ★安全網であって、書く量の目安ではない。目安（300字前後）はプレースホルダーで示し、書き始めたら消える
export const SUBMISSION_TEXT_MAX = 4000;
export const SUBMISSION_TEXT_COUNT_FROM = 3200;   // 上限の8割。これを超えたら「あと N 字」を出す
export const SUBMISSION_TEXT_HINT = '目安は300字前後';
export const SUBMISSION_MAX_IMAGES = 10;

// 添付ファイル（PDF・Office・動画・音声・ZIP・.ai・.psd）。画像とは別に数える（2026-12-02 に 3 → 10・10MB → 100MB）。
// ★server.js の SUBMISSION_MAX_FILES / SUBMISSION_FILE_MAX_BYTES と揃えること。
// ★ファイルはブラウザから R2 へ直接送る（署名付き URL）。サーバーのメモリを通さないので 100MB まで上げられた。
//   R2 バケットの CORS（このアプリのオリジンからの PUT）が要る。無いときは PDF 10MB までだけサーバー経由で送れる
export const SUBMISSION_MAX_FILES      = 10;
export const SUBMISSION_FILE_MAX_BYTES = 100 * 1024 * 1024;

// 添付できるファイルの形式（拡張子 → 表示名・Content-Type）。★server.js の ATTACH_TYPES と同じ中身に保つこと
//   （check:flocss が比べる）。画像（jpg / png / gif など）はここに入れない＝画像として本文に挟む。
// ★.psd は type が image/… のことがあるので、画像より先にここで判定する（clearEditor.js の _attachExt）
export const ATTACH_TYPES = {
  pdf:  { label: 'PDF',  mime: 'application/pdf' },
  doc:  { label: 'Word', mime: 'application/msword' },
  docx: { label: 'Word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ppt:  { label: 'PowerPoint', mime: 'application/vnd.ms-powerpoint' },
  pptx: { label: 'PowerPoint', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  xls:  { label: 'Excel', mime: 'application/vnd.ms-excel' },
  xlsx: { label: 'Excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  txt:  { label: 'テキスト', mime: 'text/plain; charset=utf-8' },
  csv:  { label: 'CSV',  mime: 'text/csv; charset=utf-8' },
  mp4:  { label: '動画', mime: 'video/mp4' },
  mov:  { label: '動画', mime: 'video/quicktime' },
  mp3:  { label: '音声', mime: 'audio/mpeg' },
  m4a:  { label: '音声', mime: 'audio/mp4' },
  wav:  { label: '音声', mime: 'audio/wav' },
  zip:  { label: 'ZIP',  mime: 'application/zip' },
  ai:   { label: 'Illustrator', mime: 'application/postscript' },
  psd:  { label: 'Photoshop',   mime: 'image/vnd.adobe.photoshop' },
};
// ファイルを選ぶ画面に出す形式（画像＋上の添付）
export const ATTACH_ACCEPT = ['image/*', ...Object.keys(ATTACH_TYPES).map(e => '.' + e)].join(',');

// ===== 完了後の振り返り：成否の選択肢 =====
// ★絵（art）はここ1箇所だけに置く。モジュール側・CSS の content に直書きしないこと。
//   2026-10-14 に絵文字（🎉 / 🤔）からイラスト（images/illustration/illustration-good / -bad）へ差し替えた。
//   art は HTML としてそのまま埋め込む（完了後の振り返りページとアーカイブの編集モードで使う）。
// ★枠は 48〜56px・正方形で確保してある（object/project/_mission-reflect.css）。
//   イラストに替えてもレイアウトが崩れないようにするため、絵の寸法に合わせた枠にしないこと。
// ★演出は動き（scale / opacity / 位置）だけで作る。「絵が A から B に変わる」形にしないこと
//   （差し替える素材が増え、イラスト化のときに破綻する）。
export const OUTCOME_CHOICES = {
  success:  { id: 'success',  label: 'うまくいった', art: '<img src="/images/illustration/illustration-good.webp" alt="" decoding="async">' },
  struggle: { id: 'struggle', label: 'つまずいた',   art: '<img src="/images/illustration/illustration-bad.webp" alt="" decoding="async">' },
};

// 選んだ直後に返す一言。
// ★つまずいた側は「失敗の報告こそ価値がある」と明言する。ここが弱いと、
//   実態と違っても「うまくいった」が押され、集めたい失敗事例が集まらない。
// ★茶化す・かわいそうがる表現は使わないこと。
// ★うまくいった側は褒めて終わらせず、書くことへつなぐ（引き継ぎに使える記録を残してもらう。2026-11-05）
// ★2026-12-06：この一言は吹き出し（REFLECT_BUBBLES）に移した。押した瞬間の一言（旧 OUTCOME_REPLIES・#reflect-reply）は廃止（同じ文を2か所に出さない）

// 振り返りの見出し。成否で問いを変える（保存先は struggle / solution のまま）。
// ★「どう乗り越えた？」だけだと、乗り越えられなかった人が書けない問いになる。
// ★★うまくいった側は欄を1つにした（2026-11-05。「効いたこと」「なぜうまくいった？」の2つはくどかった）。
//   保存先は solution（公開してよい振り返りは solution が空でないもの＝ isPublishableSubmission）。
//   struggle の「効いたこと」は、以前に書かれた振り返り（文字があるとき）だけ見出しとして出す（utils.js の reflectShowsStruggle）
export const REFLECT_LABELS = {
  success:  { struggle: '効いたこと',   solution: '何をしたら、うまくいった？' },
  struggle: { struggle: '困ったこと',   solution: '次にやるなら' },
};

// 「効いたこと」（うまくいった側）。★2026-11-05 から新しくは聞かない（以前に書かれたものを直すときだけ使う）
export const REFLECT_EFFECT_PLACEHOLDERS = {
  '企画': '例：候補日を3つに絞って聞いたら、返事が2日で揃った',
  '運営': '例：搬入の担当を2人に分けたら、受け取りが止まらなかった',
  '制作': '例：ラフを先に共有して、直しが1回で済んだ',
  '広報': '例：投稿を21時に変えたら、保存数が3倍になった',
  DEFAULT: '例：先に候補を3つ出したら、決まるのが早かった',
};

// 「何をしたら、うまくいった？」（うまくいった側の1つの欄。2026-11-05）。
// ★例文は「したこと → どうなった → なぜ」の順に書く。この粒度で書けば、次にやる人がそのまま真似できる
export const REFLECT_WHY_PLACEHOLDERS = {
  '企画': '例：候補日を3つに絞って聞いたら、返事が2日でそろった。選ぶだけで答えられたから',
  '運営': '例：搬入の担当を2人に分けたら、受け取りが止まらなかった。片方が案内に回れたから',
  '制作': '例：ラフを先に共有したら、直しが1回で済んだ。方向のずれを早く見つけられたから',
  '広報': '例：投稿を21時に変えたら、保存数が3倍になった。見る人が多い時間に合わせたから',
  DEFAULT: '例：先に候補を3つ出したら、すぐ決まった。比べるだけで済んだから',
};

// 完了後の振り返りの吹き出し（2026-11-07。指示書B §7-1）。入力欄のすぐ上に、入力中も残す。
// ★2026-12-06：セリフは受け止めの一言（旧 OUTCOME_REPLIES）に、キャラは成否で決める（REFLECT_BUBBLE_CHARACTER）。
//   書き方の順（したこと → どうなった → なぜ など）は欄の上の3語のラベル（REFLECT_STEPS）が見せる
// ★書き方の構造をプレースホルダーに置かない（書き始めた瞬間に消える）。構造は下の REFLECT_STEPS で欄の上に残す
export const REFLECT_BUBBLES = {
  success:  'いいね！何が効いたのか、次の人のノウハウを残そう！',
  struggle: 'よく報告してくれました。次の人がいちばん知りたいことです',
};

// 吹き出しを話すキャラ（PROPOSAL_CHARACTERS の id）。うまくいった＝森、つまずいた＝水（2026-12-06）
export const REFLECT_BUBBLE_CHARACTER = { success: 'mori', struggle: 'mizu' };

// 各入力欄のすぐ上に並べる3語のラベル（入力中も消さない）。キーは保存先の欄（struggle / solution）。
// ★真ん中の「どうなった」は成否の両側で共通。例文（REFLECT_*_PLACEHOLDERS）はすでにこの順になっている
export const REFLECT_STEPS = {
  success:  { solution: ['したこと', 'どうなった', 'なぜ'] },
  struggle: { struggle: ['なにが起きた', 'どうなった'], solution: ['次はどうする'] },
};

// 入力欄の下の一言（うまくいった側だけ）。★何をどこまで書けばいいかを示す。指示・説教にしない
// ★2026-11-07：完了後の振り返り（missionReflect.js）では吹き出し（REFLECT_BUBBLES）に置き換えた。振り返りの編集モーダルだけが使う
export const REFLECT_HINTS = {
  success: 'したこと・結果・理由まで書くと、次にやる人がそのまま真似できます',
};

// ===== 提案キャラクター =====
// 提案ボックスは常に3体を左から mizu → mori → iwa の順で並べる（位置固定）。
// ★body / iris ともファイル名は id と一致させてある（以前 body だけ kusa / ishi
//   だったが 2026-08-26 にリネーム済み）。素材を差し替えるときも命名を崩さないこと。
//   体の色：mizu=青 #209DDB / mori=緑 #28AB3D / iwa=黄 #F5B600
// ★domains は「その枠に出したい提案のタグ」（先頭ほど優先）。水＝運営／森＝制作（無ければ広報）／岩＝企画（2026-11-29）。
//   AI プロンプト（lib/aiProposalClient.js）・サーバーの枠の振り分け（server.js の PROPOSAL_SLOT_TAGS）・
//   表示の枠（views/mainBoard.js の proposalSlots）がこの順に依存している。変えるときは3か所そろえること。
export const PROPOSAL_CHARACTERS = [
  { id: 'mizu', body: 'character-mizu-body.svg', iris: 'character-mizu-iris.svg', domains: ['運営'] },
  { id: 'mori', body: 'character-mori-body.svg', iris: 'character-mori-iris.svg', domains: ['制作', '広報'] },
  { id: 'iwa',  body: 'character-iwa-body.svg',  iris: 'character-iwa-iris.svg',  domains: ['企画'] },
];

// ===== 規約への同意 =====
// アカウント作成の STEP 0 で同意を取った時点の版数を users.consentVersion に記録する。
// ★public/legal/*.md を実質的に改訂したら、この値も上げること
//   （上げないと「どの版に同意したユーザーか」が追えなくなる。誤字修正では上げなくてよい）。
export const CONSENT_VERSION = 'v1.1';

