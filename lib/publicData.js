const crypto = require('crypto');
// lib/publicData.js — 一般公開の判定と、公開してよいデータだけを組み立てる（読み取り専用の純粋関数）
//
// ■ 公開は二層（指示書 §7-1）
//   基礎情報 … タイトル・ヘッダー画像・概要・場所・期間。events.publicBasicInfo が true のとき。開催前から可（広報用）
//   ナレッジ … 各タスクの内容と振り返り。events.publicKnowledge が true、かつ**開催日を過ぎている**とき
//
// ■ 公開に含めないもの（§7-4）。★ここで落とす。呼び出し側で足さないこと
//   - メンバーの個人名・ユーザー名・アバター・userId（submittedBy も出さない）
//   - チャット・差し戻しの理由・参加申請の回答（そもそも読まない）
//   - shareable が付いていない提出物
//   - solution（次にやるなら／なぜうまくいった？）が空の振り返り（学びが抽出されていない）
//   - 非公開テキスト（本文の {{p}}…{{/p}}）は**中身ごと**消す。その中に置いた画像・PDF も images / files から外す
//     ★印を外すだけ（_MARK_RE）にしないこと。印だけ消えて本文が全部公開される（指示書B §6-4）
//
// ■ 外部サイトが取りに来る経路は server.js の GET /api/public/events（一覧）と /api/public/events/:id（詳細）。
//   ★外部に出す経路は、必ずこの buildPublicEvent（一覧は publicListItem）を通すこと。
//   events / submissions をそのまま返すと、上の除外項目が全部漏れる。

'use strict';

/** 今日（サーバーのローカル時刻。TZ=Asia/Tokyo が前提）を 'YYYY-MM-DD' で */
function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 開催日を過ぎているか（最終日の翌日以降）。★日程未設定は false（いつ終わるか分からない）。
 * クライアントの utils.js の isAfterEventDates と同じ判定に保つこと
 */
function isAfterEventDates(dates, today = todayStr()) {
  if (!Array.isArray(dates) || dates.length === 0) return false;
  const last = [...dates].filter(Boolean).sort().at(-1);
  return !!last && today > last;
}

/**
 * 公開してよい記録か（shareable が付いている）。
 * ★2026-11-14：振り返り（solution）が空でも公開する（タスクの内容＝本文・画像・PDF が記録になる）。
 *   クライアントの utils.js の countPublishableReflections と同じ条件に保つこと
 */
function isPublishableSubmission(sub) {
  return !!sub && sub.shareable === true;
}

/** 公開してよい振り返りの数（ナレッジを公開できるかの判定に使う） */
function countPublishable(submissions) {
  return Object.values(submissions || {}).filter(isPublishableSubmission).length;
}

/**
 * ナレッジを公開にしてよいか。
 * @returns {{ ok: true } | { ok: false, reason: 'not_after_event' | 'no_publishable' }}
 */
function canPublishKnowledge(dates, submissions, today = todayStr()) {
  if (!isAfterEventDates(dates, today)) return { ok: false, reason: 'not_after_event' };
  if (countPublishable(submissions) === 0) return { ok: false, reason: 'no_publishable' };
  return { ok: true };
}

// ★非公開テキストの印（{{p}} … {{/p}}）。中身ごと消す（下の splitPrivate）。
//   ★閉じていない {{p}} は末尾まで非公開（クライアントの utils.js の inlineRuns と同じ。安全側）。
//   対応しない {{/p}} は無視する。入れ子は数える（深さが 0 のところだけ残す）
const _PRIVATE_RE = /\{\{(\/?)p\}\}/g;
// ★画像・PDF の位置の印と、書式の印（太字 b・斜体 i・見出し h・箇条書き l、取り残しの p）を外す。
//   ★必ず splitPrivate で非公開テキストを中身ごと消した**あと**に使うこと（先に使うと本文が全部出る）
// ★{{r}}（画像の横並び。2026-12-05）も外す。公開の形（images の並び）には横並びを持たせていない
const _MARK_RE = /\{\{(image|file):\d+\}\}|\{\{\/?[bihlp]\}\}|\{\{r\}\}/g;
const _EMBED_RE = /\{\{(image|file):(\d+)\}\}/g;

/**
 * 本文を「外に出してよい部分」と「非公開の部分」に分ける。
 * @returns {{ kept: string, hiddenImages: Set<number>, hiddenFiles: Set<number> }}
 *   kept … 非公開の部分を中身ごと消した本文（印はまだ残っている）
 *   hiddenImages / hiddenFiles … 非公開の部分に置かれた画像・PDF の番号（1始まり）
 */
function splitPrivate(text) {
  const src = String(text ?? '');
  let kept = '', depth = 0, last = 0;
  const removed = [];
  const take = (part) => { if (depth === 0) kept += part; else removed.push(part); };
  for (const m of src.matchAll(_PRIVATE_RE)) {
    take(src.slice(last, m.index));
    last = m.index + m[0].length;
    depth = m[1] ? Math.max(0, depth - 1) : depth + 1;
  }
  take(src.slice(last));
  const hiddenImages = new Set(), hiddenFiles = new Set();
  for (const part of removed) {
    for (const e of part.matchAll(_EMBED_RE)) (e[1] === 'image' ? hiddenImages : hiddenFiles).add(Number(e[2]));
  }
  return { kept, hiddenImages, hiddenFiles };
}

/** 外に出してよい文字だけ（非公開テキストを中身ごと消し、そのあと印を外す）。★この順を崩さないこと */
function publicText(text) {
  return splitPrivate(text).kept.replace(_MARK_RE, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 本文の構造（2026-11-08。外部サイトが見出し・箇条書きを描けるように）。
 * ★印の解釈は本体で済ませ、外部サイトには印の仕様を持たせない（本体が印を変えても外部サイトが壊れないように）。
 * ★必ず splitPrivate で非公開を中身ごと消した**あと**の本文から作る（text と同じ確認を通す）。
 * @returns {{ type: 'heading'|'text'|'item', text: string }[]}
 *   heading … {{h}}…{{/h}} の行／item … {{l}}…{{/l}} の行（1行＝1項目）／text … それ以外
 *   - ふつうの行が続くときは1つの text にまとめ、行の区切りは '\n' で残す（段落）
 *   - 空の行（空白だけも）はブロックにせず、段落の区切りにする。中身の無い heading / item / text は出さない
 *   - 太字・斜体・画像・PDF の位置の印は外す（画像・PDF は images / files にある）
 *   - 1行の途中に見出し・箇条書きの印がある崩れた本文も、その行ごとそれとして扱う。閉じていない印は次の行へ続く
 */
const _LINE_MARK_RE = /\{\{(\/?)([hl])\}\}/g;
function publicBlocks(text) {
  const blocks = [];
  const open = { h: 0, l: 0 };
  let para = [];
  const flush = () => {
    const t = para.join('\n').trim();
    if (t) blocks.push({ type: 'text', text: t });
    para = [];
  };
  for (const line of splitPrivate(text).kept.split('\n')) {
    let isH = open.h > 0, isL = open.l > 0;
    for (const m of line.matchAll(_LINE_MARK_RE)) {
      const k = m[2];
      if (m[1]) open[k] = Math.max(0, open[k] - 1);
      else { open[k]++; if (k === 'h') isH = true; else isL = true; }
    }
    const t = line.replace(_MARK_RE, '').trim();
    if (isH || isL) {
      flush();
      if (t) blocks.push({ type: isH ? 'heading' : 'item', text: t });
      continue;
    }
    if (!t) { flush(); continue; }
    para.push(t);
  }
  flush();
  return blocks;
}

/** 提出物の本文（非公開を消し、印を外したもの）。画像だけの旧形式は ''。★クライアントの utils.js の submissionText と同じ読み方 */
function _subText(sub) {
  if (!sub || sub.format === 'image') return '';
  return publicText(sub.content);
}

/** 提出物の画像（images が空なら旧形式の content を1枚目に）。★utils.js の submissionImages と同じ。
 *  ★非公開テキストの中に置いた画像は外す */
function _subImages(sub) {
  if (!sub) return [];
  if (Array.isArray(sub.images) && sub.images.length > 0) {
    const { hiddenImages } = sub.format === 'image' ? { hiddenImages: new Set() } : splitPrivate(sub.content);
    return sub.images.map((u, i) => (hiddenImages.has(i + 1) ? null : u)).filter(Boolean);
  }
  return sub.format === 'image' && sub.content ? [sub.content] : [];
}

/** 提出物の添付 PDF。★非公開テキストの中に置いた PDF は外す */
function _subFiles(sub) {
  if (!sub || !Array.isArray(sub.files)) return [];
  const { hiddenFiles } = sub.format === 'image' ? { hiddenFiles: new Set() } : splitPrivate(sub.content);
  return sub.files.filter((f, i) => f && !hiddenFiles.has(i + 1));
}

// ★外へ出す画像の URL は https のものだけ（dataURL などを一覧に載せない。保存時に R2 以外は捨てているが念のため）
// ── タスク単位の鍵（taskKey）──
// HMAC(秘密鍵, 'eventId:missionId') の先頭24桁。秘密鍵は server.js が起動時に COOKIE_SECRET から作って渡す（setTaskKeySecret）。
// ★COOKIE_SECRET を入れ替えると鍵がすべて変わる（取り込み済みの判定がずれ、同じタスクをもう一度取り込めてしまう）
// ★秘密鍵が無い（検査スクリプトなど）ときは固定の鍵で作る（形だけ同じ）
let _taskKeySecret = 'evecre:taskKey:unset';
function setTaskKeySecret(secret) { if (secret) _taskKeySecret = secret; }
function taskKeyOf(eventId, missionId) {
  return crypto.createHmac('sha256', _taskKeySecret).update(`${eventId}:${missionId}`).digest('hex').slice(0, 24);
}

const _isPublicUrl = (u) => typeof u === 'string' && /^https:\/\//.test(u);

/** 完了した提案由来のタスクの提出物（旧データの読み替え用。p1＝開催場所 / p3＝メインビジュアル） */
function _proposalSub(flat, submissions, proposalId) {
  const m = (flat?.missions || []).find(x => x.originProposalId === proposalId && x.status === 'cleared');
  return m ? submissions?.[m.id] : null;
}

/**
 * 概要・場所・ヘッダー画像。★アプリ側（utils.js の getArchiveSummary / getArchiveVenue / getEventMainVisual）と
 * 同じ読み替えをする。外すと「公開の確認では設定済みと出たのに、外部サイトでは空」になる。
 *   概要   … description。空なら初期タスク def-3 の本文
 *   場所   … venue。一度も書かれていない（undefined）ときだけ旧 archive-venue → p1 由来のタスク
 *   画像   … headerImage。一度も書かれていない（undefined）ときだけ旧 archive-image → p3 由来のタスクの1枚目
 *   ★空文字は「消した」なので旧データに戻さない（typeof で見る）
 */
function _summaryOf(flat, submissions) {
  // ★description はサーバーが def-3 から写すときに非公開を消している（server.js の _summaryTextOf）が、
  //   古いデータや直接書かれた値もあるので、ここでも通す
  const desc = publicText(flat?.description);
  return desc ? desc : _subText(submissions?.['def-3']);
}
function _venueOf(flat, submissions) {
  if (typeof flat?.venue === 'string') return flat.venue;
  const direct = submissions?.['archive-venue']?.content;
  if (typeof direct === 'string' && direct) return direct;
  return _subText(_proposalSub(flat, submissions, 'p1'));
}
function _headerImageOf(flat, submissions) {
  if (typeof flat?.headerImage === 'string') return _isPublicUrl(flat.headerImage) ? flat.headerImage : null;
  const direct = submissions?.['archive-image']?.content;
  if (_isPublicUrl(direct)) return direct;
  const first = _subImages(_proposalSub(flat, submissions, 'p3'))[0];
  return _isPublicUrl(first) ? first : null;
}

const _DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// 目的の初期タスク（public/js/utils.js の GOAL_PURPOSE_ID と同じ）
const PURPOSE_ID = 'def-1';

// 種別（作成フロー STEP 2）。★外へは id だけを出す（ラベルの文言は外部サイトに持たせる）。
//   public/js/constants.js の EVENT_TYPES の id と同じ並び・同じ値に保つこと
const EVENT_TYPE_IDS = ['exhibit', 'festival_market', 'live_performance', 'contest', 'social', 'other'];

/**
 * 最終更新（'YYYY-MM-DD'。無ければ null。2026-11-07。指示書B §4-3・§5-4）。
 * 基礎情報（名前・概要・場所・ヘッダー画像・期間・柱）のセルの更新時刻（crdtToFlat の basicUpdatedAt）と、
 * 提出物の時刻の大きいほう。★公開フラグの切り替えは含めない（basicUpdatedAt がそもそも数えない）。
 * ★クライアントの utils.js の archiveLastUpdated と同じ式に保つこと
 */
function lastUpdatedOf(flat, submissions) {
  const ts = [Number(flat?.basicUpdatedAt) || 0,
    ...Object.values(submissions || {}).map(s => Number(s?.timestamp) || 0)];
  const max = Math.max(0, ...ts);
  return max > 0 ? todayStr(new Date(max)) : null;
}
const _TIME_RE = /^\d{2}:\d{2}$/;

/**
 * 開催日ごとの時刻。★サーバーは保存時に dateTimes を検査していないので、外へ出す前にここで形を決める：
 *   { "YYYY-MM-DD": { start: "HH:MM" | "", end: "HH:MM" | "" } }
 *   キーは dates にある日付だけ。start も end も空の日は出さない
 */
function _publicDateTimes(dateTimes, dates) {
  const out = {};
  if (!dateTimes || typeof dateTimes !== 'object' || Array.isArray(dateTimes)) return out;
  const allowed = new Set(dates);
  for (const [d, v] of Object.entries(dateTimes)) {
    if (!_DATE_RE.test(d) || !allowed.has(d) || !v || typeof v !== 'object') continue;
    const start = typeof v.start === 'string' && _TIME_RE.test(v.start) ? v.start : '';
    const end   = typeof v.end   === 'string' && _TIME_RE.test(v.end)   ? v.end   : '';
    if (start || end) out[d] = { start, end };
  }
  return out;
}

/**
 * 公開してよいデータだけを組み立てる。
 * @param {object} flat          crdtToFlat 済みのイベント
 * @param {object} submissions   submissionStore.getSubmissionsForProject の戻り値
 * @returns {{ basic: object|null, knowledge: object[]|null, purpose: string|null, pillars: string[]|null }}
 */
function buildPublicEvent(flat, submissions, today = todayStr(), opts = {}) {
  // ★opts.preview（公開の確認ページ。GET /api/events/:id/public-preview・管理者だけ）は、
  //   公開フラグ（publicBasicInfo / publicKnowledge）の判定**だけ**を飛ばす。
  //   それ以外の除外（名前・userId・チャット・shareable の無い提出物・solution が空の振り返り・非公開テキスト・開催日）は
  //   すべてそのまま通す＝「公開したら外に出る姿」そのもの
  const preview = opts.preview === true;
  // ★opts.ignoreDates（2026-11-12。指示書D の返信 §3）は、引き継ぎ（handover-source / handover-import）**だけ**が使う。
  //   呼び出し元が元イベントのメンバーで、団体の中の受け渡しなので「開催日を過ぎたか」を問わない。
  //   ★公開側（/api/public/*・/api/explore/*・公開の確認ページ）では渡さないこと（準備中の記録が外に出る）
  const ignoreDates = opts.ignoreDates === true;
  let basic = null;
  if (preview || flat?.publicBasicInfo === true) {
    const dates = Array.isArray(flat.dates) ? flat.dates.filter(d => typeof d === 'string' && _DATE_RE.test(d)).sort() : [];
    basic = {
      title:       String(flat.name || ''),
      headerImage: _headerImageOf(flat, submissions),
      summary:     _summaryOf(flat, submissions),
      venue:       _venueOf(flat, submissions),
      dates,
      dateTimes:   _publicDateTimes(flat.dateTimes, dates),
      eventType:   EVENT_TYPE_IDS.includes(flat.eventType) ? flat.eventType : null,
      lastUpdated: lastUpdatedOf(flat, submissions),
    };
  }

  let knowledge = null;
  if ((preview || flat?.publicKnowledge === true) && (ignoreDates || isAfterEventDates(flat.dates, today))) {
    const missions = Array.isArray(flat.missions) ? flat.missions : [];
    knowledge = [];
    for (const m of missions) {
      if (m.status !== 'cleared') continue;
      // 通常の提出物 ＋ 個別完了の提出物（<mid>_u_<userId>）。★userId は出さない
      const subs = Object.entries(submissions || {})
        .filter(([k]) => k === m.id || k.startsWith(`${m.id}_u_`))
        .map(([, s]) => s)
        .filter(isPublishableSubmission);
      for (const s of subs) {
        knowledge.push({
          // ★タスク単位の鍵（2026-11-12。指示書D の返信 §1）。同じタスクの提出物（個別完了）には同じ値が入る。
          //   入力は eventId:missionId だけ（★提出物のキー <mid>_u_<userId> を入れない＝userId が入力に入らない）
          taskKey:  taskKeyOf(flat.id, m.id),
          title:    String(m.title || ''),
          tags:     Array.isArray(m.tags) && m.tags.length ? m.tags : (m.tag ? [m.tag] : []),
          outcome:  s.outcome || null,
          // ★振り返りの欄も念のため非公開テキストを消してから出す（いまは文字だけの欄で印は入らない）
          struggle: publicText(s.struggle),
          solution: publicText(s.solution),
          // 本文（画像・PDF の位置の印は外す）と、画像・PDF の URL
          text:     _subText(s),
          // ★本文の構造（見出し・本文・箇条書き）。text と同じく非公開を消してから作る。画像だけの旧形式は []
          blocks:   !s || s.format === 'image' ? [] : publicBlocks(s.content),
          images:   _subImages(s).filter(_isPublicUrl),
          files:    _subFiles(s).filter(f => _isPublicUrl(f.url))
                      .map(f => ({ url: f.url, name: String(f.name || ''), size: Number(f.size) || 0, thumb: _isPublicUrl(f.thumb) ? f.thumb : null })),
          // ★submittedBy / timestamp の時刻 / objectId などは出さない
        });
      }
    }
  }
  // 目的（初期タスク def-1 の本文。2026-11-09）。★タスクの記録と一緒に公開する（ナレッジが1件以上出るときだけ）。
  //   アーカイブでは記録の先頭に並ぶ。振り返りは持たないので knowledge[] には入れない（索引・reflections を汚さない）
  // 柱（events.pillars の名前だけ。最大3つ）も目的と同じ条件で出す（2026-11-09）。★id は出さない
  let purpose = null;
  let pillars = null;
  // ★2026-11-12（指示書D の返信 §4）：「公開される記録が1件以上」の条件は外した。目的と柱は振り返りの件数とは独立した情報で、
  //   公開の同意（publicKnowledge・確認ページで目的と柱を見せている）と開催日の条件は knowledge の側に残っている
  if (Array.isArray(knowledge)) {
    const pm = (Array.isArray(flat.missions) ? flat.missions : []).find(m => m.id === PURPOSE_ID);
    if (pm && pm.status === 'cleared') purpose = _subText(submissions?.[PURPOSE_ID]) || null;
    pillars = (Array.isArray(flat.pillars) ? flat.pillars : [])
      .map(x => (x && typeof x.name === 'string' ? x.name.trim() : ''))
      .filter(Boolean).slice(0, 3);
  }
  return { basic, knowledge, purpose, pillars };
}

/** 'archive'（開催日を過ぎた）か 'upcoming'（それ以外。日程未設定を含む） */
function publicStatusOf(flat, today = todayStr()) {
  return isAfterEventDates(flat?.dates, today) ? 'archive' : 'upcoming';
}

/**
 * 一覧（GET /api/public/events）の1件。★buildPublicEvent の basic から作る（独自に項目を足さない）。
 * 基礎情報が非公開なら null。
 * hasKnowledge … publicKnowledge が true・開催後・公開してよい振り返りが1件以上（＝詳細の knowledge が空でない）
 */
function publicListItem(flat, submissions, today = todayStr()) {
  const pub = buildPublicEvent(flat, submissions, today);
  if (!pub.basic) return null;
  return {
    id: String(flat.id),
    ...pub.basic,
    status: publicStatusOf(flat, today),
    hasKnowledge: Array.isArray(pub.knowledge) && pub.knowledge.length > 0,
  };
}

/**
 * 振り返りの一覧（GET /api/public/reflections）の、1イベントぶんの項目（2026-11-08）。
 * ★必ず buildPublicEvent の結果から作る（events / submissions から別の道で振り返りを読まない）。
 *   そうすれば、公開してよいかの判定（公開フラグ・開催後・shareable・solution・非公開テキスト・名前を出さない）が詳細と必ず一致する。
 * ★basic が null（基礎情報が非公開）のイベントは、knowledge があっても出さない。
 * ★text / blocks / images / files は入れない（索引には要らず、応答が重くなる。本文は詳細で読む）。
 * @returns {{ event: {id,title,dates,eventType}, title, tags, outcome, struggle, solution }[]}  詳細の knowledge[] と同じ順
 */
function publicReflectionItems(flat, submissions, today = todayStr()) {
  const pub = buildPublicEvent(flat, submissions, today);
  if (!pub.basic || !Array.isArray(pub.knowledge)) return [];
  const event = { id: String(flat.id), title: pub.basic.title, dates: pub.basic.dates, eventType: pub.basic.eventType };
  return pub.knowledge.map(k => ({
    event, title: k.title, tags: k.tags, outcome: k.outcome, struggle: k.struggle, solution: k.solution,
  }));
}

/**
 * 柱の区分（ops / make / plan / null）。buildPublicEvent の pillars と同じ並び・同じ絞り方で返す（2026-11-18）。
 * ★本体の公開ページ（/explore）と公開の確認ページで、柱をキャラで描くためだけに使う。外部サイト向けの公開 API には出さない
 * @param {object} flat
 * @param {string[]|null} pillars buildPublicEvent が返した pillars（null なら null を返す）
 */
const _PILLAR_CATS = new Set(['ops', 'make', 'plan']);
function publicPillarCats(flat, pillars) {
  if (!Array.isArray(pillars)) return null;
  return (Array.isArray(flat?.pillars) ? flat.pillars : [])
    .filter(x => x && typeof x.name === 'string' && x.name.trim())
    .slice(0, 3)
    .map(x => (_PILLAR_CATS.has(x.cat) ? x.cat : null));
}

/** 完了したタスクの数（本体の公開ページで、そのイベントの山の背景を描くため。2026-11-18） */
function clearedCountOf(flat) {
  return (Array.isArray(flat?.missions) ? flat.missions : []).filter(m => m && m.status === 'cleared').length;
}

module.exports = {
  todayStr, isAfterEventDates, isPublishableSubmission, countPublishable, canPublishKnowledge,
  buildPublicEvent, taskKeyOf, setTaskKeySecret, publicStatusOf, publicListItem, publicReflectionItems, splitPrivate, publicText, publicBlocks, lastUpdatedOf, EVENT_TYPE_IDS,
  publicPillarCats, clearedCountOf,
};
