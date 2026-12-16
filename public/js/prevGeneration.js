// ===== 前の代のイベント（引き継ぎ元）の目的・概要・柱 =====
//
// 柱の設定ページ（views/pillarEdit.js）と、初期タスクの概要（def-3）・目的（def-1）のタスク詳細（views/missionDetail.js）で、
// 前の代のものを「読むだけ」で見せる（2026-12-16）。★取るのはイベントごとに1回（画面を開いている間だけ覚える）。
// ★原則：前の代の目的・柱は継承しない（読ませるだけ。CLAUDE.md「引き継ぎ」）。ここから今回のイベントへ書き写さないこと。
//
// 取り方：前の代のメンバーなら GET /api/events/:id/handover-source（非公開でも読める）、
//         そうでなければ公開ページの API（/api/explore/events/:id。公開されていなければ取れない＝何も出さない）。

import { state } from './state.js';
import { api } from './api.js';

const _cache = new Map();   // sourceId → { loading, title, purpose, summary, pillars }

/**
 * 前の代の中身。まだ取っていなければ取りに行き、取れたら onLoad を1回呼ぶ（描き直しは呼ぶ側が決める）。
 * @returns {{loading:boolean, title:string, purpose:string|null, summary:string|null, pillars:string[]|null}}
 */
export function prevGeneration(sourceId, onLoad) {
  const c = _cache.get(sourceId);
  if (c) return c;
  const entry = { loading: true, title: '', purpose: null, summary: null, pillars: null };
  _cache.set(sourceId, entry);
  const member = state.events.some(e => e.id === sourceId);
  (member ? api.handoverSource(sourceId) : api.exploreEvent(sourceId)).then(r => {
    entry.loading = false;
    if (!r?.ok) return;
    const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    entry.title   = String(r.basic?.title || '');
    entry.purpose = text(r.purpose);
    entry.summary = text(r.basic?.summary);
    entry.pillars = Array.isArray(r.pillars) && r.pillars.length ? r.pillars.filter(Boolean) : null;
    try { onLoad?.(); } catch (_) {}
  }).catch(() => { entry.loading = false; });
  return entry;
}

/**
 * 前の代の〇〇の箱（読むだけ）。kind: 'purpose' | 'summary' | 'pillars'。出すものが無ければ空文字。
 * ★見た目は c-prev-gen（object/component/_prev-gen.css）
 */
export function prevGenerationHtml(c, kind) {
  if (!c) return '';
  const LABELS = { purpose: '目的', summary: '概要', pillars: '柱' };
  let body = '';
  if (kind === 'pillars') {
    if (!c.pillars) return '';
    body = `<ul class="c-prev-gen__list">${c.pillars.map(n => `<li>${_esc(n)}</li>`).join('')}</ul>`;
  } else {
    const v = kind === 'purpose' ? c.purpose : c.summary;
    if (!v) return '';
    body = `<p class="c-prev-gen__text">${_esc(v)}</p>`;
  }
  return `
    <div class="c-prev-gen">
      <p class="c-prev-gen__label">前の代${c.title ? `「${_esc(c.title)}」` : ''}の${LABELS[kind]}</p>
      ${body}
    </div>`;
}

function _esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
