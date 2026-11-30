// ===== インタラクション・アニメーションの共通部品（2026-11-30）=====
//
// ・ローディングボタン … setButtonBusy → showButtonDone（チェック）→ 次へ。失敗は resetButton（震える）
// ・シェイク           … shake(el)。入力の欄（c-input / c-otp）は is-error を付けて描くだけで CSS が1回揺らす
// ・スタッガー         … staggerClass(slot, key)。一覧を「開いたとき」だけ順に出す（描き直しでは出さない）
// ・長押し             … pressStart / pressCancel / liftUntilClosed（押している間に縮み、成立で浮く）
//
// ★動かすのは transform と opacity だけ（幅・位置は動かさない。ics.media 221208 の 13）。
// ★「視差効果を減らす」の設定では動かさない（CSS 側でも止めている。ここでは待ち時間を縮める）。
// ★@keyframes は foundation/_animation.css、クラスは object/utility/_transition.css と c-spinner（チェック）にある。

const _reduce = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const _esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------------------
// ローディングボタン
// ---------------------------------------------------------------------------
// チェックを見せておく時間。★短すぎると見えない・長すぎると待たされる
const DONE_HOLD_MS = 600;
const _orig = new WeakMap();   // ボタン → 押す前の中身と幅

/**
 * ボタンを「送信中」にする（くるくる＋文言）。★ボタンの幅は押す前のまま（文字が変わっても周りが動かない）
 * ★くるくるもチェックも文字の色で描く（塗りのボタンでは白、白いボタンでは文字の色）
 * @param {HTMLButtonElement[]|HTMLButtonElement} btns
 * @param {string} text
 */
export function setButtonBusy(btns, text) {
  for (const b of [].concat(btns).filter(Boolean)) {
    if (!_orig.has(b)) {
      _orig.set(b, { html: b.innerHTML, minWidth: b.style.minWidth });
      b.style.minWidth = `${Math.ceil(b.getBoundingClientRect().width)}px`;
    }
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    b.innerHTML = `<span class="c-spinner__inline"><span class="c-spinner c-spinner--xs c-spinner--current" aria-hidden="true"></span>${_esc(text)}</span>`;
  }
}

/**
 * くるくるをチェックに変えて、少し見せてから resolve する。押せないまま（次の画面へ移る前提）
 * @returns {Promise<void>}
 */
export function showButtonDone(btns, text = '完了しました') {
  const list = [].concat(btns).filter(b => b && b.isConnected);
  for (const b of list) {
    b.removeAttribute('aria-busy');
    b.innerHTML = `<span class="c-spinner__inline"><span class="c-spinner__check" aria-hidden="true"></span>${_esc(text)}</span>`;
  }
  if (!list.length) return Promise.resolve();
  return new Promise(r => setTimeout(r, _reduce() ? 200 : DONE_HOLD_MS));
}

/**
 * 押す前の状態に戻す。失敗したときは { shake: true } で横に震わせる（エラーの合図）
 */
export function resetButton(btns, { shake: doShake = false } = {}) {
  for (const b of [].concat(btns).filter(Boolean)) {
    const o = _orig.get(b);
    if (o) { b.innerHTML = o.html; b.style.minWidth = o.minWidth; _orig.delete(b); }
    b.disabled = false;
    b.removeAttribute('aria-busy');
    if (doShake) shake(b);
  }
}

// ---------------------------------------------------------------------------
// シェイク
// ---------------------------------------------------------------------------
/**
 * 要素を横に1回震わせる（0.4秒）。何度呼んでもその都度揺れる。
 * ★入力欄は、is-error を付けて描くだけで CSS（c-input.is-error / c-otp）が揺らす。これは描き直さない場面用
 */
export function shake(el) {
  if (!el || _reduce()) return;
  el.classList.remove('u-shake');
  void el.offsetWidth;          // ★付け直しで最初から再生させる
  el.classList.add('u-shake');
  el.addEventListener('animationend', () => el.classList.remove('u-shake'), { once: true });
}

// ---------------------------------------------------------------------------
// スタッガー
// ---------------------------------------------------------------------------
// ★この画面は SSE などで innerHTML ごと描き直すので、何もしないと更新のたびに一覧が波打つ。
//   「前回の描画にも同じ一覧（slot と key が同じ）が出ていたら、もう出さない」で判定する。
//   別の画面へ移って戻る・絞り込みを変える（key が変わる）と、もう一度順に出る。
let _renderSeq = 0;
const _seen = new Map();   // slot → { key, seq }

/** state.render() の最初に1回呼ぶ（描画の通し番号を進める） */
export function markRender() { _renderSeq++; }

/**
 * 一覧の入れ物に付けるクラス。順に出すべきときだけ ' u-stagger' を返す
 * @param {string} slot 一覧の場所（'home-events' など）
 * @param {string} key  中身を決めるもの（タブ・絞り込み・イベントID など）
 */
export function staggerClass(slot, key) {
  const prev = _seen.get(slot);
  _seen.set(slot, { key, seq: _renderSeq });
  const continuing = prev && prev.key === key && prev.seq >= _renderSeq - 1;
  return continuing ? '' : ' u-stagger';
}

// ---------------------------------------------------------------------------
// 長押し
// ---------------------------------------------------------------------------
/** 押し始め：成立までの時間をかけて少しだけ縮む（あとどれくらいかの合図） */
export function pressStart(el) {
  if (!el) return;
  el.classList.add('u-press-lift');
  el.classList.remove('is-lifted');
  el.classList.add('is-pressing');
}

/** 押すのをやめた・動いた：元の大きさに戻す */
export function pressCancel(el) {
  el?.classList.remove('is-pressing');
}

/**
 * 長押しが成立：浮かせる。menu（body 直下に出したメニュー・シート）が閉じたら戻す。
 * ★menu が無いときは少しして戻す
 */
export function liftUntilClosed(el, menu) {
  if (!el) return;
  el.classList.remove('is-pressing');
  el.classList.add('u-press-lift', 'is-lifted');
  if (navigator.vibrate) { try { navigator.vibrate(10); } catch (_) {} }
  const drop = () => el.classList.remove('is-lifted');
  if (!menu) { setTimeout(drop, 400); return; }
  const mo = new MutationObserver(() => {
    if (!menu.isConnected) { mo.disconnect(); drop(); }
  });
  mo.observe(document.body, { childList: true });
}
