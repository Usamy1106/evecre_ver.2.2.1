// scripts/clearInviteExpiry.js — 発行済みの招待リンクから有効期限を外す（2026-12-02）
//
// 招待リンクは以前、発行から7日で期限が切れ、TTL インデックスで自動削除されていた。
// 新しく発行するリンクは期限なし（expiresAt: null）になったので、発行済みのリンクもそろえる。
//
// ★expiresAt を null にする（TTL インデックスは null を消さない）。
// ★既定は「対象を表示するだけ」。--yes を付けたときだけ書き換える（事故防止の作法）。
// ★何度流しても安全（冪等）。
// ★TTL の削除は約60秒ごとに走るので、すでに期限を過ぎたリンクは流す前に消えていることがある（戻せない）。
//
// 使い方:
//   node scripts/clearInviteExpiry.js evecre_dev          # 対象を表示するだけ
//   node scripts/clearInviteExpiry.js evecre_dev --yes    # 書き換える

'use strict';

require('dotenv').config();
if (process.argv[2] && !process.argv[2].startsWith('--')) process.env.MONGODB_DB = process.argv[2];
const APPLY = process.argv.includes('--yes');

const { getDb, connectDb, closeDb } = require('../lib/db');

(async () => {
  await connectDb();
  const db = getDb();
  const invites = db.collection('invites');
  console.log(`\n対象データベース: ${db.databaseName}　${APPLY ? '【書き換える】' : '（表示のみ。書き換えるには --yes）'}`);

  const filter = { expiresAt: { $ne: null } };
  const docs = await invites.find(filter, { projection: { eventId: 1, createdAt: 1, expiresAt: 1 } })
    .sort({ createdAt: 1 }).toArray();
  const now = Date.now();
  for (const d of docs) {
    const exp = d.expiresAt instanceof Date ? d.expiresAt.getTime() : d.expiresAt;
    const left = exp - now;
    const leftText = left > 0 ? `あと${Math.ceil(left / 86400000)}日` : '期限切れ（削除待ち）';
    console.log(`  ${String(d._id).slice(0, 8)}…  event ${d.eventId}  発行 ${new Date(d.createdAt).toISOString().slice(0, 10)}  ${leftText}`);
  }
  const already = await invites.countDocuments({ expiresAt: null });
  console.log(`\n期限を外す対象: ${docs.length}件　／　すでに期限なし: ${already}件`);

  if (APPLY && docs.length > 0) {
    const r = await invites.updateMany(filter, { $set: { expiresAt: null } });
    console.log(`書き換えました: ${r.modifiedCount}件`);
    console.log(`残り（期限つき）: ${await invites.countDocuments(filter)}件`);
  }
  await closeDb();
})().catch(e => { console.error(e); process.exit(1); });
