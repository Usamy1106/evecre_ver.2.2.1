// lib/chatStore.js — ミッションチャットコレクション操作
// MongoDB の `mission_chats` コレクション。
// ミッション詳細ページのチャット（メッセージ + 絵文字リアクション）を永続化する。
// CRDT の missions フィールドには含めない（イベント全体同期の肥大化を避けるため、
// submissions と同じ独立コレクション方式）。
//
// スキーマ:
// {
//   _id:       string,              // メッセージID（c_<hex>）
//   eventId:   string,
//   missionId: string,
//   userId:    string,              // 送信者
//   text:      string,
//   createdAt: number,              // 送信時刻（ms）
//   reactions: { [emoji]: string[] } // 絵文字 → リアクションした userId 配列
//   replyTo:   null | { id, userId, username, text }  // 返信元のスナップショット
//                                   // （元メッセージが削除されても引用表示を保つため送信時に確定）
// }
//
// インデックス（db.js で作成済み）:
//   - { missionId: 1, createdAt: 1 }
//   - { eventId: 1 }

'use strict';

const crypto = require('crypto');
const { getDb } = require('./db');

function col() { return getDb().collection('mission_chats'); }
// ★チャットしたことがある人（2026-12-05）。メッセージを消しても「一度チャットした」は残す（通知の宛先に使う）。
//   { _id: '<eventId>:<missionId>:<userId>', eventId, missionId, userId, at }
function partCol() { return getDb().collection('mission_chat_participants'); }

function _fromDoc(doc) {
  if (!doc) return null;
  return {
    id:        doc._id,
    eventId:   doc.eventId,
    missionId: doc.missionId,
    userId:    doc.userId,
    text:      doc.text ?? '',
    createdAt: doc.createdAt ?? 0,
    reactions: doc.reactions ?? {},
    replyTo:   doc.replyTo ?? null,
  };
}

// ── 読み取り ────────────────────────────────────────────────

/** ミッションのメッセージ一覧（古い順） */
async function listForMission(eventId, missionId, limit = 500) {
  const docs = await col()
    .find({ eventId, missionId })
    .sort({ createdAt: 1 })
    .limit(limit)
    .toArray();
  return docs.map(_fromDoc);
}

/** 1件取得 */
async function getMessage(msgId) {
  const doc = await col().findOne({ _id: msgId });
  return _fromDoc(doc);
}

/** ミッションのチャット参加者（発言者）の userId 一覧（重複なし） */
async function participantIds(eventId, missionId) {
  // ★記録を始める前（2026-12-05 より前）の発言者はメッセージから拾う（両方を合わせる）
  const [fromMsgs, fromParts] = await Promise.all([
    col().distinct('userId', { eventId, missionId }),
    partCol().distinct('userId', { eventId, missionId }),
  ]);
  return [...new Set([...fromMsgs, ...fromParts])];
}

// ── 書き込み ────────────────────────────────────────────────

/** メッセージ追加。追加したメッセージを返す */
async function addMessage(eventId, missionId, userId, text, replyTo = null) {
  const doc = {
    _id:       'c_' + crypto.randomBytes(8).toString('hex'),
    eventId,
    missionId,
    userId,
    text:      String(text ?? ''),
    createdAt: Date.now(),
    reactions: {},
    replyTo:   replyTo || null,
  };
  await col().insertOne(doc);
  // 発言した人を残す（メッセージを消しても通知の宛先から外れないように）。失敗しても送信は止めない
  try {
    await partCol().updateOne(
      { _id: `${eventId}:${missionId}:${userId}` },
      { $setOnInsert: { eventId, missionId, userId, at: doc.createdAt } },
      { upsert: true },
    );
  } catch (e) { console.error('[chat] participant record error:', e.message); }
  return _fromDoc(doc);
}

/** メッセージ削除（物理削除） */
async function deleteMessage(msgId) {
  await col().deleteOne({ _id: msgId });
}

/**
 * リアクションのトグル。付いていなければ追加、付いていれば外す。
 * @returns {object|null} 更新後のメッセージ
 */
/**
 * リアクションのトグル。
 *
 * ★MongoDB 側で原子的に更新すること。以前は findOne → JS で加工 → reactions を丸ごと
 *   $set しており、2人がほぼ同時に押すと後勝ちで片方のリアクションが消えていた
 *   （エラーも出ないので気づけない）。意気込みの🔥（server.js の motivation-reactions）と
 *   同じ方針に揃えてある。
 */
async function toggleReaction(msgId, emoji, userId) {
  // 絵文字をフィールド名に使うので、パスを壊す文字を弾く（'.' はサブフィールド区切り）
  if (typeof emoji !== 'string' || !emoji || emoji.includes('.') || emoji.startsWith('$')) return null;
  const path = `reactions.${emoji}`;

  const doc = await col().findOne({ _id: msgId });
  if (!doc) return null;
  const has = (doc.reactions?.[emoji] || []).includes(userId);

  if (has) {
    // 取り消し。$pull は冪等なので、同時に押されても二重に消えたりしない
    await col().updateOne({ _id: msgId }, { $pull: { [path]: userId } });
    // 誰もいなくなったらキーごと消す（空配列のチップを出さないため）。
    // 条件付きなので、この間に誰かが押していれば消えない
    await col().updateOne({ _id: msgId, [path]: { $size: 0 } }, { $unset: { [path]: '' } });
  } else {
    // $addToSet は userId が素の文字列なので重複しない（＝二度押しでも増えない）
    await col().updateOne({ _id: msgId }, { $addToSet: { [path]: userId } });
  }

  const fresh = await col().findOne({ _id: msgId });
  return _fromDoc(fresh);
}

/** イベントに紐づく全メッセージを削除（イベント削除時） */
async function deleteAllForEvent(eventId) {
  await col().deleteMany({ eventId });
  await partCol().deleteMany({ eventId });
}

/** 退会したユーザーの「チャットしたことがある」の記録を消す（メッセージ本体は従来どおり残る） */
async function forgetParticipant(userId) {
  await partCol().deleteMany({ userId });
}

module.exports = {
  listForMission,
  getMessage,
  participantIds,
  addMessage,
  deleteMessage,
  toggleReaction,
  deleteAllForEvent,
  forgetParticipant,
};
