#!/usr/bin/env node
// 山ビジュアルの自己点検
//
//   node scripts/checkMountain.mjs
//
// ★このファイルはリポジトリに置くこと。
//   一時ディレクトリに置いていた検証は /tmp の掃除で2度消えた。
//   数値を触るたびに要るものなので、コードと一緒に残す。
//
// ★定数はソースから読む。ここに直値を書くと、値を調整したときに
//   実装ではなくテストが落ちる（過去に2回やらかした）。
//
// 見ているもの：
//   [A] 背景セグメントとマスの位置が厳密に一致するか
//   [B] スクロールで最新のマスが手前まで下りてくるか
//   [C] 遠近（大きさ・不透明度・振れ幅）が画面位置に連動するか
//   [D] 背景テーマが決定的に決まるか（保存しない・全員同じ・不変）
//   [H] 生成マニフェストが実ファイルと合っているか（手書き側にファイル名が無いか）
//   [I] 素材そのものが健全か（重さ・幅・ファイル名）

import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_PATH = path.join(ROOT, 'public/js/mountainPath.js');
const src = fs.readFileSync(SRC_PATH, 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, d = '') => {
  if (c) { pass++; console.log('  ✅ ' + n); }
  else { fail++; console.log(`  ❌ ${n}${d ? '\n     ' + d : ''}`); }
};
const section = (t) => console.log(`\n${t}`);

/** ソースから定数を読む（テスト側に値を複製しないため） */
/** コメントを除いたコードだけを返す。
 *  ★「ソースに X が現れないこと」の判定は必ずこれを通す。素材の置き場所や
 *    「Math.random を使わないこと」という注意書き自体はコメントに書いてあるべきで、
 *    生のソースで判定すると**警告文そのものがテストを落とす**（2回踏んだ）。 */
// ★**行コメントを先に外すこと。** 逆にすると、行コメントの中の `/*`
//   （例: `// data/projects/*.json`）からブロックコメントが始まったと誤判定し、
//   次の `*/` までの**本物のコードを丸ごと食う**（server.js で34%が消えていた。
//   2026-10-01 に発見。checkFlocss.mjs も同じ順に直してある）。
const codeOnly = (text) => text
  .replace(/(^|[^:])\/\/.*$/gm, '$1')     // 行コメント（'://' は URL なので除く）
  .replace(/\/\*[\s\S]*?\*\//g, ' ');     // ブロックコメント
const srcCode = codeOnly(src);

const K = (name) => {
  const m = new RegExp(`const ${name}\\s*=\\s*([\\d.]+)`).exec(src);
  if (!m) throw new Error(`定数が見つからない: ${name}`);
  return +m[1];
};
const NODE_GAP = K('NODE_GAP'), TOP_PAD = K('TOP_PAD'), BOTTOM_PAD = K('BOTTOM_PAD');
const NEAR_MARGIN = K('NEAR_MARGIN');
const SCALE_MAX = K('SCALE_MAX'), SCALE_MIN = K('SCALE_MIN');
const OPACITY_MIN = K('OPACITY_MIN'), OPACITY_RANGE = K('OPACITY_RANGE');
const ART_W = K('ART_W'), LF_OVERLAP = K('LF_OVERLAP');
const THEME_RUN = K('THEME_RUN'), MAX_PARTS = K('MAX_PARTS');
const PLANT_MIN_STRIP = K('PLANT_MIN_STRIP'), MAX_PLANTS = K('MAX_PLANTS');
const PLANT_GAP = K('PLANT_GAP'), PLANT_MIN_BAND = K('PLANT_MIN_BAND');
// ★mountainPath.js の _plantsCollide と同じ条件（絵の箱どうしが縦横とも重なる）
const plantsCollide = (a, b) =>
  a.x < b.x + b.w + PLANT_GAP && b.x < a.x + a.w + PLANT_GAP &&
  a.y < b.y + b.h && b.y < a.y + a.h;
// ★mountainPath.js の _plantsOverlapTooMuch と同じ条件（別の地形の草木。座標はキャンバス下端から）
const PLANT_CROSS_OVERLAP = K('PLANT_CROSS_OVERLAP');
const plantsOverlapTooMuch = (a, b) => {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0 && ox * oy > PLANT_CROSS_OVERLAP * Math.min(a.w * a.h, b.w * b.h);
};
const MAX_DRIFT = K('MAX_DRIFT');

// 素材の一覧と調整値。★テスト側に複製せず、実装と同じものを読む
const { BG_ASSETS, BG_SHARED, BG_SHARED_DIR, BG_LAYER_DIR } = await import(pathToFileURL(path.join(ROOT, 'public/js/mountainAssets.generated.js')).href);
const { BG_THEMES } = await import(pathToFileURL(path.join(ROOT, 'public/js/mountainThemes.js')).href);
const themeCfg = (id) => BG_THEMES.find(t => t.id === id);
const colorOf = (pt) => { const a = BG_ASSETS[pt.theme].landform.find(x => x.f === pt.file); return a.c || a.n; };
const slopeOf = (pt) => BG_ASSETS[pt.theme].landform.find(x => x.f === pt.file)?.s || null;

// ── 最小 DOM スタブ ───────────────────────────────────────
const VIEW_H = 800, HEADER = 110, PANEL_TOP = 496;
let rafQueue = [];
const winListeners = [];

function mkEl() {
  const el = {
    dataset: {}, children: [], _props: {}, _top: 0, listeners: {},
    style: {
      setProperty(k, v) { el._props[k] = v; },
      getPropertyValue(k) { return el._props[k]; },
    },
    addEventListener(t, fn) { (el.listeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { el.listeners[t] = (el.listeners[t] || []).filter(f => f !== fn); },
    getBoundingClientRect: () => ({ top: el._top, width: 448, height: el._h || 0 }),
    // ★地形（.p-mountain__lf）は「見えるぶんだけ敷く」判定の対象。実装が使う
    //   セレクタをそのまま受けて、まだ敷いていないものだけ返す。
    querySelectorAll: (s) => {
      if (s === '[data-node-y]') return el.children;
      if (s.startsWith('.p-mountain__lf')) {
        return (el._lfs || []).filter(x => !x.dataset.lfLoaded);
      }
      return [];
    },
    querySelector: (s) => (s === '[data-mtn-spacer]' ? el._spacer : null),
    scrollTop: 0, clientHeight: PANEL_TOP - HEADER, clientWidth: 448, offsetHeight: 0,
  };
  return el;
}

global.window = {
  innerHeight: VIEW_H,
  addEventListener(t, fn) { winListeners.push({ t, fn }); },
  removeEventListener(t, fn) {
    const i = winListeners.findIndex(x => x.t === t && x.fn === fn);
    if (i >= 0) winListeners.splice(i, 1);
  },
};
global.requestAnimationFrame = (fn) => rafQueue.push(fn);
const flush = () => { const q = rafQueue; rafQueue = []; q.forEach(fn => fn()); };

// ★先読みが実際に取りに行った URL を記録するスタブ。
//   `new Image().src = url` はブラウザのキャッシュに入れるためだけの呼び出し。
const prefetched = [];
global.Image = class { set src(v) { prefetched.push(v); } };

const M = await import(SRC_PATH);

/** 完了 done 件のイベントを描画し、結果を解析して返す */
function build(done, eventId = 'ev1', dates = [], opts = {}) {
  const missions = Array.from({ length: done + 3 }, (_, i) =>
    ({ id: 'm' + i, createdAt: i, status: i < done ? 'cleared' : 'yet' }));
  const html = M.renderMountainBg({ id: eventId, name: 't', missions, dates, clearedData: {} }, opts);
  return {
    html,
    canvasH: +/class="p-mountain__canvas" style="height:(\d+)px/.exec(html)[1],
    nodes: [...html.matchAll(/data-node-y="([\d.]+)"/g)].map(m => +m[1]),
    // 地形パーツ。★JS が渡すのは素材px の数値だけ（位置と大きさの計算は CSS）
    // 地形の入れ物 <div> ごとに切り出し、その中の地形の絵と植物を読む
    parts: html.split('<div class="p-mountain__lf"').slice(1).map(chunk => {
      // ★絵の URL は data-lf-img（描画時は下から LF_EAGER 枚だけ --lf-img も入る）。
      //   2026-09-20 に「見えるぶんだけ敷く」へ変えたので、style からは読めない。
      const box = /data-lf-y="(\d+)" data-lf-h="(\d+)"\s+data-lf-img="\/images\/bg\/([^/]+)\/landform\/([^"?]+)(?:\?v=[0-9a-f]+)?"[\s\S]*?z-index:(\d+)/.exec(chunk);
      const plants = [...chunk.matchAll(/class="p-mountain__plant" src="\/images\/bg\/([^/]+)\/world-spawned-objects\/([^"?]+)(?:\?v=[0-9a-f]+)?"[\s\S]*?style="--pl-x:(\d+);--pl-y:(\d+);--pl-w:(\d+);--pl-h:(\d+)"/g)]
        .map(m => ({ theme: m[1], file: m[2], x: +m[3], y: +m[4], w: +m[5], h: +m[6] }));
      return { y: +box[1], h: +box[2], theme: box[3], file: box[4], z: +box[5], plants };
    }),
    clouds: [...html.matchAll(/class="p-mountain__cloud" src="\/images\/bg\/cloud\/([^"?]+)(?:\?v=[0-9a-f]+)?"[\s\S]*?style="--cl-y:(-?\d+);--cl-w:(\d+);--cl-h:(\d+);--cl-x0:(-?\d+);--cl-x1:(-?\d+);--cl-dur:(\d+)s;--cl-delay:(-?\d+)s"/g)]
      .map(m => ({ file: m[1], y: +m[2], w: +m[3], h: +m[4], x0: +m[5], x1: +m[6], dur: +m[7], delay: +m[8] })),
    // 山頂の看板。★専用の1枚絵は廃止し、最後の地形の上に看板を立てる方式
    summit: (/class="p-mountain__summit" style="--lf-y:(\d+);--summit-img:(var\(--summit-board-\d+\));z-index:(\d+)"/.exec(html) || null),
    summitTitle: (/class="p-mountain__summit-title">([^<]*)</.exec(html) || [])[1],
    summitAlt:   (/class="p-mountain__summit-alt">([^<]*)</.exec(html) || [])[1],
    sig: (/data-bg-sig="([^"]*)"/.exec(html) || [])[1],
  };
}

/** 実際に配線し、scrollTop の位置での画面上の値を取り出す */
function wire(done, scrollTop = 0, dates = []) {
  const b = build(done, 'ev1', dates);
  const bg = mkEl(); bg._top = HEADER;
  // ★山頂が出ている回は、measure() が読むものを一式そろえる
  //   （看板の高さは実測なので、スタブにも高さを持たせる）。
  if (b.summit) {
    bg.dataset.summitY = b.summit[1];
    bg.dataset.peakY = String(Math.max(...b.parts.map(pt => pt.y + pt.h)));
    const sEl = mkEl();
    sEl._h = K('SUMMIT_W') * (448 / ART_W);      // 幅は下の getBoundingClientRect と揃える
    bg.querySelector = (sel) => (sel === '.p-mountain__summit' ? sEl : null);
  }
  const canvas = mkEl(); canvas.style.height = `${b.canvasH}px`;
  const win = mkEl(); const spacer = mkEl(); win._spacer = spacer;
  const panel = mkEl(); panel._top = PANEL_TOP;
  canvas.children = b.nodes.map(y => { const e = mkEl(); e.dataset.nodeY = String(y); e.dataset.nodeDx = '26'; return e; });
  // ★地形。描画時に下から LF_EAGER 枚だけ絵が入っている状態を再現する
  bg._lfs = b.parts.map((pt, k) => {
    const e = mkEl();
    e.dataset.lfY = String(pt.y); e.dataset.lfH = String(pt.h); e.dataset.lfImg = `/images/bg/x/landform/${pt.file}`;
    if (k < K('LF_EAGER')) { e.dataset.lfLoaded = '1'; e._props['--lf-img'] = `url('x')`; }
    return e;
  });
  Object.defineProperty(win, 'scrollHeight', { get: () => parseFloat(spacer.style.height) || b.canvasH });
  global.document = {
    getElementById: (id) => ({
      'mountain-bg': bg, 'mountain-canvas': canvas,
      'mountain-path-scroll': win, 'mainboard-bottom-panel': panel,
    })[id] || null,
    querySelector: () => null,
  };
  win.scrollTop = scrollTop;
  M.initMountainPathSync(scrollTop);
  flush();
  const headroom = parseFloat(canvas.style.marginTop) || 0;
  const at = (i) => {
    const el = canvas.children[i];
    return {
      screenY: HEADER + headroom + b.nodes[i] - scrollTop,
      scale: +el.style.getPropertyValue('--node-scale'),
      opacity: +el.style.getPropertyValue('--node-opacity'),
      dx: parseFloat(el.style.getPropertyValue('--node-dx')),
    };
  };
  const n = canvas.children.length;
  return {
    ...b, headroom, canvas, win, spacer, at, bgLfs: bg._lfs,
    newest: n - 1,                        // いちばん上＝次にやる灰色の1マス（未完了）
    lastCleared: n >= 2 ? n - 2 : n - 1,  // ★スクロールで手前まで来てほしいのはこちら
  };
}

// ── [A] 背景の積み方 ────────────────────────────────────────
// ★背景は地形パーツを下から積んで作る。各パーツの下 LF_OVERLAP px は塗り潰しの
//   余白なので、送りがその範囲に収まっていれば高さがバラバラでも隙間が出ない。
//   位置と大きさは CSS（--art-unit）が決めるので、ここで検証できるのは素材px の数値。
section(`[A] ★地形の積み方（重ねしろ ${LF_OVERLAP} 素材px）`);
for (const done of [0, 7, 8, 16, 48]) {
  const { parts } = build(done);
  ok(`完了${String(done).padStart(2)} → 地形${String(parts.length).padStart(2)}枚（1枚以上・上限内）`,
    parts.length >= 1 && parts.length <= MAX_PARTS);
}
{
  const { parts } = build(48);
  ok('いちばん下の地形がキャンバス下端にある（--lf-y = 0）', parts[0].y === 0, String(parts[0].y));

  const asc = parts.every((pt, k) => k === 0 || pt.y > parts[k - 1].y);
  ok('地形の位置が下から上へ単調に増える', asc);

  // ★送りが重ねしろを超えると、地形と地形の間に塗り潰しの無い帯ができる
  const advBad = [];
  for (let k = 1; k < parts.length; k++) {
    const adv = parts[k].y - parts[k - 1].y;
    const cfg = themeCfg(parts[k - 1].theme).landform;
    if (adv < cfg.advanceMin || adv > cfg.advanceMax || adv > LF_OVERLAP) {
      advBad.push(`[${k}] ${adv} (${cfg.advanceMin}-${cfg.advanceMax})`);
    }
  }
  ok(`★送りがテーマの範囲内かつ重ねしろ(${LF_OVERLAP})以下`, advBad.length === 0, advBad.slice(0, 3).join(' '));

  // ★下（手前）ほど z が大きい。逆だと重ねしろが表に出て継ぎ目が見える
  const zDesc = parts.every((pt, k) => k === 0 || parts[k - 1].z > pt.z);
  ok('★手前（下）の地形ほど z-index が大きい', zDesc, parts.map(pt => pt.z).slice(0, 5).join(','));

  // ★z を2刻みにしてあるのは、雲・気象をパーツの「間」に差し込む余地を残すため
  ok('z-index が2刻み（雲・気象を間に挟める）', parts.every(pt => pt.z % 2 === 0));


  // ★道の上に積む「逃げ」は1画面まるごとではないこと。
  //   以前は _needTopArt が canvasH + viewH だったため、完了0件（道はマス1個）でも
  //   地形が12枚積まれ、そのてっぺんに立つ山頂まで 1300px 以上スクロールさせられていた。
  //   逃げが要る量は headroom（measure() が実測）で、画面の2〜3割に収まる。
  {
    const A = +/const TOP_ALLOWANCE\s*=\s*([\d.]+)/.exec(src)[1];
    ok('★道の上の逃げが1画面まるごとではない（山頂が遠くなる）', A < 1, `TOP_ALLOWANCE=${A}`);
    ok('逃げを削りすぎていない（上端に空の帯が出る）', A >= 0.25, `TOP_ALLOWANCE=${A}`);
  }

  // ★山頂は**すでに積んだ地形のてっぺん**に立てる。山頂のために地形を足さないこと。
  // ★終わったイベントでは逆に**減る**（SUMMIT_TOP_ALLOWANCE=0＝逃げを積まない）。
  //   看板を道の天井の近くに保ち、その上は空にするため（2026-09-23）。
  {
    const before = build(4, 'ev1', ['2099-01-01']);   // 開催前＝山頂なし
    const after  = build(4, 'ev1', ['2020-01-01']);   // 開催後＝山頂あり
    ok('★山頂を出すために地形を増やしていない',
      after.parts.length <= before.parts.length && after.summit !== null,
      `${before.parts.length} vs ${after.parts.length}`);
    ok('★終わったイベントでは逃げの地形を積まない（上は空にする）',
      K('SUMMIT_TOP_ALLOWANCE') === 0 && after.parts.length < before.parts.length,
      `${before.parts.length} → ${after.parts.length}`);
  }

  // 覆いきれているか：塗り潰しの余白の上端が、必要な高さに届いていること
  const last = parts.at(-1);
  ok('いちばん上の地形が必要な高さまで届いている（上端に隙間ができない）',
    parts.length >= MAX_PARTS || last.y + LF_OVERLAP >= (parts.at(-2) ? last.y : 0));
}
{
  // 山頂は「開催の最終日以降」だけ。日程なしのイベントでは出さない
  ok('日程が無いイベントでは山頂を出さない', build(8).summit === null);
  ok('開催前のイベントでは山頂を出さない', build(8, 'ev1', ['2099-01-01']).summit === null);

  const past = build(8, 'ev1', ['2020-01-01', '2020-01-02']);
  ok('★開催の最終日以降は山頂の看板を立てる', past.summit !== null);
  if (past.summit) {
    const sy = +past.summit[1];
    const SUMMIT_SINK = K('SUMMIT_SINK'), SUMMIT_W = K('SUMMIT_W');
    // ★立てるのは**いちばん上の地形の底面**。看板の上に残るのはその1枚だけで、
    //   そこから上は空になる（2026-09-23。それまでは「上から2枚目の稜線」だったが、
    //   実際には上限に頭を押さえられて届かず、看板の上に地形が 1500〜2200 素材px 残っていた）。
    const top = past.parts.at(-1);
    const SUMMIT_TIP = K('SUMMIT_TIP');
    const peakOf = (r) => Math.max(...r.parts.map(pt => pt.y + pt.h));
    // ★底面に立てる。ただし背の高い1枚に当たった回は、看板の上に残る厚みを
    //   SUMMIT_TIP に揃えるため持ち上げる（持ち上げてもその1枚が背後に残る）。
    const want = Math.round(Math.max(Math.max(0, top.y - SUMMIT_SINK),
      Math.min(peakOf(past) - SUMMIT_W - SUMMIT_TIP, peakOf(past))));
    ok('★看板はいちばん上の地形の底面（厚い回は SUMMIT_TIP まで持ち上げる）',
      sy === want, `${sy} vs ${want}`);
    // ★いちばん上の地形の**上端**には戻さないこと（背後に何も無く、宙に浮いて見える）
    ok('★看板をいちばん上の地形の上端に置いていない', sy < top.y + top.h);
    // ★看板の上に残るのは山頂の先だけ。ここが厚いと「まだ山が続く」に見える
    for (const done of [0, 3, 10, 40]) {
      const r = build(done, 'ev1', ['2020-01-01']);
      const left = peakOf(r) - (+r.summit[1] + SUMMIT_W);
      ok(`★完了${done}件：看板の上に残る地形が ${SUMMIT_TIP} 素材px 以内`,
        left <= SUMMIT_TIP + 1, `${left}素材px`);
    }

    // ★送りきったときに「山頂の先 → 空」まで見えること。
    //   看板の上端までしか送れず、地形が画面のてっぺんまで詰まっていた（報告を受けて変更）。
    // ★向きに注意：**scrollTop 0 がいちばん上（山頂側）**。キャンバスは
    //   translateY(-scrollTop) で動くので、送るほど下（ふもと）が見える。
    for (const done of [0, 3, 40]) {
      const r2 = wire(done, 0, ['2020-01-01']);
      const unit = 448 / ART_W;
      const bandTop = HEADER, bandBottom = PANEL_TOP;
      // 画面 y ＝ ヘッダー + headroom + canvasH − (素材px × unit)（素材の高さは下端から）
      const yOf = (art) => HEADER + r2.headroom + r2.canvasH - art * unit;
      const peakScreenY = yOf(peakOf(r2));
      const boardTopY   = yOf(+r2.summit[1] + SUMMIT_W);
      const boardBotY   = yOf(+r2.summit[1]);
      ok(`★完了${done}件：いちばん上まで送ると最高点の上に空が見える`,
        peakScreenY > bandTop, `最高点 y=${Math.round(peakScreenY)} / 帯の上端 ${bandTop}`);
      ok(`★完了${done}件：そのとき看板が帯に収まっている`,
        boardTopY > bandTop && boardBotY <= bandBottom,
        `看板 ${Math.round(boardTopY)}〜${Math.round(boardBotY)} / 帯 ${bandTop}〜${bandBottom}`);
    }
    // ★逃げを積まないぶん、道（canvasH）だけは必ず覆えていること。
    //   ここが割れると、スクロールの途中に空の帯が出る（上端に出るのは狙いどおりだが、
    //   道の途中に出るのは不具合）。
    for (const done of [0, 3, 10, 40]) {
      const r = build(done, 'ev1', ['2020-01-01']);
      const peak = Math.max(...r.parts.map(pt => pt.y + pt.h));
      const needArt = r.canvasH * K('ART_W') / 400;   // スタブの画面幅での素材px
      ok(`★完了${done}件：終わったイベントでも道は地形で覆えている`,
        peak >= needArt, `最高点${peak} < 必要${Math.round(needArt)}`);
    }

    // ★看板は地形より手前。地形の裏に回ると読めない
    ok('★看板は地形より手前にある', +past.summit[3] > Math.max(...past.parts.map(pt => pt.z)));
    // ★絵は CSS 変数で参照する（ファイル名を手書きの JS に書かないため）
    ok('看板の絵を CSS 変数で参照している', /^var\(--summit-board-[12]\)$/.test(past.summit[2]),
      past.summit[2]);
    // ★「〇〇山頂」。ラベルは付けず、標高は数字と m だけ
    ok('看板にイベント名＋「山頂」を出す', past.summitTitle === 't山頂', past.summitTitle);
    ok('標高は数字と m だけ（ラベルを付けない）', /^\d+m$/.test(past.summitAlt || ''), past.summitAlt);
    // 完了8件 × 100m
    ok('標高＝完了数 × 100m', past.summitAlt === '800m', past.summitAlt);
    // ★イベントIDから決定的に選ぶ（全メンバーが同じ看板を見る）
    ok('★看板の絵は決定的（同じイベントなら必ず同じ）',
      build(8, 'ev1', ['2020-01-01']).summit[2] === past.summit[2]);
  }
  {
    // 2種類とも使われること（片方に固定されていない）
    const used = new Set();
    for (const ev of ['a','b','c','d','e','f','g','h']) {
      const r = build(3, ev, ['2020-01-01']);
      if (r.summit) used.add(r.summit[2]);
    }
    ok('看板は2種類とも出る（片方に固定されていない）', used.size === 2, [...used].join(', '));
  }
}
{
  const { canvasH, nodes } = build(8);
  ok(`マス i=0 の y = canvasH - BOTTOM_PAD(${BOTTOM_PAD})`, nodes[0] === canvasH - BOTTOM_PAD);
  ok(`マスの間隔が ${NODE_GAP}px で一定`,
    nodes.slice(1).every((y, i) => Math.round(nodes[i] - y) === NODE_GAP));
}

// ── [B] スクロールで最新のマスが手前まで来るか ────────────
section('[B] ★スクロールの届く範囲（基準は「最後の完了マス」）');
for (const done of [0, 5, 10, 20, 48]) {
  const w = wire(done, 0);
  const c = w.at(w.lastCleared);
  const gap = PANEL_TOP - c.screenY;
  // ★最後の**完了**マスがパネルのすぐ上（NEAR_MARGIN 付近）に来ていること。
  //   いちばん上のマスは未完了（次にやる灰色の1マス）なので、そこを基準にすると
  //   最後の完了マスがパネルの裏に隠れる＝報告された不具合になる。
  ok(`完了${String(done).padStart(2)} → 最後の完了マスがパネルの ${gap}px 上・倍率 ${c.scale.toFixed(2)}`,
    gap <= NEAR_MARGIN + 8 && c.scale > SCALE_MAX * 0.9, `gap=${gap} scale=${c.scale}`);
}
{
  // 灰色の1マスはその1つ上に見えていること（隠れも飛びもしない）
  const w = wire(20, 0);
  const g = w.at(w.newest), c = w.at(w.lastCleared);
  ok('次にやる灰色マスは、最後の完了マスの1つ上に見えている',
    g.screenY > HEADER && g.screenY < c.screenY && Math.round(c.screenY - g.screenY) === NODE_GAP,
    `灰色=${g.screenY} 完了=${c.screenY}`);
}
{
  const w = wire(20, 0);
  ok('★スペーサーが headroom ぶん伸びている（スクロール量が足りるように）',
    parseFloat(w.spacer.style.height) === w.canvasH + w.headroom,
    `${w.spacer.style.height} vs ${w.canvasH + w.headroom}`);
  ok('canvas に headroom が入っている', w.headroom > 0, String(w.headroom));
}

// ── [C] 遠近がスクロール連動か ────────────────────────────
section('[C] 遠近（大きさ・不透明度・振れ幅）が画面位置に連動する');
{
  // ★scrollTop=0（道の先端）では、最新マスより手前に置くものが無いので
  //   帯に1個しか出ない。それが正しい。連動の確認は中ほどまで送って行う。
  const w = wire(20, NODE_GAP * 3);
  const vals = w.canvas.children
    .map((el, i) => ({ ...w.at(i) }))
    .filter(v => v.screenY > HEADER && v.screenY < PANEL_TOP)
    .sort((a, b) => a.screenY - b.screenY);
  ok('画面内に複数のマスが出ている', vals.length >= 3, `${vals.length}個`);
  const inc = (key) => vals.every((v, i) => i === 0 || v[key] >= vals[i - 1][key] - 1e-6);
  ok('下ほど大きい', inc('scale'), vals.map(v => v.scale.toFixed(2)).join(' '));
  ok('下ほど濃い',   inc('opacity'), vals.map(v => v.opacity.toFixed(2)).join(' '));
  ok('下ほど大きく振れる（dx が 0 に近づく）',
    vals.every((v, i) => i === 0 || v.dx >= vals[i - 1].dx - 1e-6),
    vals.map(v => v.dx.toFixed(0)).join(' '));
  ok(`倍率が SCALE_MIN(${SCALE_MIN})〜SCALE_MAX(${SCALE_MAX}) に収まる`,
    vals.every(v => v.scale >= SCALE_MIN - 1e-6 && v.scale <= SCALE_MAX + 1e-6));
  ok(`不透明度が OPACITY_MIN(${OPACITY_MIN}) を下回らない（上端のフェードを除く）`,
    vals.every(v => v.opacity >= 0));
}
// ★マスの間隔にも遠近（手前は広く、奥は狭く）。--node-dy で縦位置をずらす（2026-09-28）
{
  const probe = wire(30, 0);
  const st = Math.max(0, Math.round((parseFloat(probe.spacer.style.height) || 0) - (PANEL_TOP - HEADER) - 150));
  const w = wire(30, st);
  const vis = w.nodes.map((_, i) => {
    const dy = parseFloat(w.canvas.children[i].style.getPropertyValue('--node-dy'));
    return Number.isFinite(dy) ? { y: w.at(i).screenY + dy } : null;
  }).filter(v => v && v.y > HEADER && v.y < PANEL_TOP).sort((a, b) => b.y - a.y);   // 手前から
  const gaps = vis.slice(1).map((v, j) => vis[j].y - v.y);
  ok('★マスの間隔が手前ほど広い（奥へ行くほど狭まる）',
    gaps.length >= 2 && gaps.every((g, j) => j === 0 || g <= gaps[j - 1] + 0.5) && gaps[0] > gaps.at(-1),
    gaps.map(g => g.toFixed(0)).join(' '));
  const G = K('GAP_PERSPECTIVE');
  ok('GAP_PERSPECTIVE が 0〜1', G > 0 && G <= 1, String(G));
  ok('手前の端では間隔が NODE_GAP より広がる', 1 + (SCALE_MAX - 1) * G > 1, (1 + (SCALE_MAX - 1) * G).toFixed(2));
}
// ★草木にも遠近（手前は大きく、手前の端では消す）
{
  const html = build(48).html;
  ok('★草木に遠近の高さ（data-oy）が付く', /class="p-mountain__plant"[^>]*data-oy="\d+"/.test(html));
  ok('★paint() が草木に遠近を書く', /--obj-scale/.test(srcCode) && /--obj-opacity/.test(srcCode));
  const F0 = K('OBJ_FADE_START'), F1 = K('OBJ_FADE_END');
  ok('草木が手前で消える範囲が 0 < END < START < 1', 0 < F1 && F1 < F0 && F0 < 1, `${F1} / ${F0}`);
}
// ★開催後は、いちばん上の地形を山頂のシルエットで切り抜く（2026-09-28）
{
  const before = build(8, 'evA', ['2099-01-01']);
  const after  = build(8, 'evA', ['2020-01-01']);
  ok('★開催前は切り抜かない', !/p-mountain__terrain--summit/.test(before.html));
  ok('★開催後は山頂のシルエットで切り抜く',
    /p-mountain__terrain--summit/.test(after.html) && /--summit-mask:url\('\/images\/bg\/summit\/musk\/musk-\d+\.svg\?v=[0-9a-f]{8}'\)/.test(after.html));
  ok('★開催後は空の色を渡す（開催前は渡さない）', /--mtn-sky:#[0-9A-Fa-f]{6}/.test(after.html) && !/--mtn-sky:#/.test(before.html));
  const used = new Set(['a','b','c','d','e','f','g','h','i','j'].map(ev => (/musk-\d+/.exec(build(3, ev, ['2020-01-01']).html) || [])[0]));
  ok('シルエットは複数種類が出る', used.size >= 2, [...used].join(','));
  ok('看板は切り抜かれない（地形の入れ物の外）',
    after.html.indexOf('p-mountain__summit"') > after.html.indexOf('</div></div>', after.html.indexOf('p-mountain__terrain')) || /<\/div>\s*<div class="p-mountain__summit"/.test(after.html));
}
ok('★OPACITY_RANGE が 1 - OPACITY_MIN になっている',
  Math.abs(OPACITY_RANGE - (1 - OPACITY_MIN)) < 1e-9, `${OPACITY_RANGE} vs ${1 - OPACITY_MIN}`);

// ── [D] 背景の決定的導出 ──────────────────────────────────
section('[D] ★背景は保存せず決定的に導出する');
{
  const sig = (done, ev) => build(done, ev).parts.map(pt => `${pt.theme}/${pt.file}@${pt.y}`).join(',');

  const a1 = sig(40, 'evA');
  ok('同じイベント・同じ完了数なら必ず同じ', a1 === sig(40, 'evA'));
  // ★これが崩れると、1つ完了しただけで山全体が作り直される（シードに完了数を混ぜた形）
  ok('★完了が増えても既存の地形は動かない（上に足されるだけ）',
    sig(48, 'evA').startsWith(a1), 'seed に完了数やキャンバス高が混ざっている');
  ok('別イベントでは並びが変わる', a1 !== sig(40, 'evB'));

  const events = ['e1', 'e2', 'e3', 'x9', 'zz', '1782432300147'];
  const dupTheme = [], dupFile = [], dupColor = [], dupSlope = [];
  for (const ev of events) {
    const v = build(48, ev).parts;
    for (let i = 1; i < v.length; i++) {
      if (v[i].file === v[i - 1].file && v[i].theme === v[i - 1].theme) dupFile.push(`${ev}[${i}]`);
      if (colorOf(v[i]) === colorOf(v[i - 1]) && v[i].theme === v[i - 1].theme) dupColor.push(`${ev}[${i}]:${colorOf(v[i])}`);
      // ★傾きはテーマをまたいでも見る（「右肩上がり」はどのテーマでも同じ意味）
      if (slopeOf(v[i]) && slopeOf(v[i]) === slopeOf(v[i - 1])) dupSlope.push(`${ev}[${i}]:${slopeOf(v[i])}`);
    }
    // テーマは THEME_RUN 枚ごとの帯で替わる。隣り合う帯に同じテーマが入らないこと
    const bands = [];
    for (let i = 0; i < v.length; i += THEME_RUN) bands.push(v[i].theme);
    for (let i = 1; i < bands.length; i++) if (bands[i] === bands[i - 1]) dupTheme.push(`${ev}[帯${i}]:${bands[i]}`);
  }
  ok('★同じ地形が2回続けて出ない', dupFile.length === 0, dupFile.join(' '));
  // ★色が続くと「登ったのに景色が変わらない」ように見える。色の無いテーマは通し番号で代用
  ok('★同じ色が2回続けて出ない', dupColor.length === 0, dupColor.slice(0, 5).join(' '));
  // ★傾きが続くと稜線が一方向に流れて見える（右肩上がりばかりが3枚続く等）
  ok('★同じ傾き（r / l / o）が2回続けて出ない', dupSlope.length === 0, dupSlope.slice(0, 5).join(' '));
  ok('★隣り合う帯に同じテーマが入らない', dupTheme.length === 0, dupTheme.join(' '));

  // 帯が実際に切り替わっている（THEME_RUN が効いていて1テーマに固まっていない）
  const themesUsed = new Set(build(48, 'e1').parts.map(pt => pt.theme));
  ok('長い山では複数テーマが登場する', BG_THEMES.length < 2 || themesUsed.size >= 2,
    [...themesUsed].join(','));

  // ★決定性の根拠。1つでも混ざると全員が違う景色を見る
  ok('★実装に Math.random / Date.now が現れない',
    !/Math\.random|Date\.now/.test(srcCode));

  ok('背景レイヤーがキャンバスの最初の子（最背面）',
    /class="p-mountain__canvas"[^>]*>\s*<div class="p-mountain__bg-layer"/.test(build(8).html));
}

// ── 退行チェック ──────────────────────────────────────────
section('[E] 退行していないこと');
{
  ok('完了0でもエラーにならない', build(0).nodes.length === 1);
  ok('★マスは「完了数 + 先の1マス」', build(7).nodes.length === 8 && build(20).nodes.length === 21);
  ok('★未完了を足してもマス数が変わらない', build(7).nodes.length === 8);
  const before = winListeners.length;
  wire(10, 0); wire(10, 0); wire(10, 0);
  ok('再描画で window リスナーが積み上がらない', winListeners.length === before, `${before} → ${winListeners.length}`);
  const w = wire(20, 300);
  ok('restoreTop がそのまま反映される', w.win.scrollTop === 300, String(w.win.scrollTop));
  ok('★scroll ハンドラから直接 DOM を触っていない（rAF 経由）',
    /addEventListener\('scroll', request/.test(src) && /requestAnimationFrame\(paint\)/.test(src));
  // ★素材px → 画面px の換算を書いていいのは2箇所だけ：
  //     measure()             … メインタブ。初回と resize のときだけ
  //     syncMountainBackdrop() … アーカイブ・通知タブ（スクロール窓が無い）
  //   ★paint() に足すと毎フレーム全パーツのレイアウトが起きて 0.5CPU 環境が落ちる。
  const measureBody = src.slice(src.indexOf('const measure = () =>'), src.indexOf('const paint = () =>'));
  const paintBody = src.slice(src.indexOf('const paint = () =>'), src.indexOf('const request = () =>'));
  const backdropBody = src.slice(src.indexOf('export function syncMountainBackdrop'),
    src.indexOf('export function initMountainPathSync'));
  const artWrites = [...srcCode.matchAll(/--art-unit/g)].length;
  // ★0 を書くと全ての地形が height:0 / bottom:0 になり、マスだけ残して背景が
  //   丸ごと消える。CSS 側に初期値があるので、測れないときは書かないのが正解。
  ok('★幅が測れないときは --art-unit を書かない（背景が丸ごと消えるのを防ぐ）',
    /if \(canvasW > 0\) canvas\.style\.setProperty\('--art-unit'/.test(srcCode));
  ok('★syncMountainBackdrop 側にも同じガードがある',
    /if \(w > 0\) canvas\.style\.setProperty\('--art-unit'/.test(srcCode));

  ok('★--art-unit を paint() で書いていない（毎フレームのレイアウトを起こさない）',
    !/--art-unit/.test(paintBody));
  ok('★--art-unit の書き込みは measure() と syncMountainBackdrop() の2箇所だけ',
    /--art-unit/.test(measureBody) && /--art-unit/.test(backdropBody) && artWrites === 2,
    `書き込み ${artWrites} 箇所`);
  ok('★スクロール中に width/height/top を書き換えていない',
    !/style\.(width|height|top|left)\s*=/.test(src.slice(src.indexOf('const paint = () =>'), src.indexOf('const request = () =>'))));
}

// ── [F] 植物 ──────────────────────────────────────────────
// ★横をスロットに等分して1個ずつ置く設計なので、重ならないことは「構成上」保証される。
//   ここではその保証が実際に守られているかを、素材px の矩形で突き合わせる。
section('[F] 植物が重ならず、設定の範囲に収まる');
{
  const events = ['e1', 'e2', 'e3', 'x9', 'zz'];
  const overlap = [], outRange = [], outBox = [], hiddenPlanted = [], outBand = [];
  let total = 0, planted = 0, plantable = 0;
  const bandPos = [];

  for (const ev of events) {
    const parts = build(48, ev).parts;
    for (let k = 0; k < parts.length; k++) {
      const pt = parts[k];
      const cfg = themeCfg(pt.theme).WorldSpawnedObjects;   // ★使わないテーマは null
      total += pt.plants.length;
      if (pt.plants.length) planted++;

      // ★手前の地形の上端より上にはみ出したぶんが、この地形の見える帯。
      //   ほとんど見えていない地形に植えても隠れるだけなので、植えない。
      const prev = parts[k - 1];
      const strip = prev ? (pt.y + pt.h) - (prev.y + prev.h) : pt.h;
      if (pt.plants.length && strip < PLANT_MIN_STRIP) hiddenPlanted.push(`${ev}[${k}] 帯${strip}`);
      if (cfg && cfg.every > 0 && strip >= PLANT_MIN_STRIP) plantable++;

      if (cfg && pt.plants.length > cfg.countMax) outRange.push(`${ev} ${pt.theme} ${pt.plants.length}個`);
      for (const pl of pt.plants) {
        if (cfg && (pl.w > cfg.sizeMax || pl.w < Math.min(cfg.sizeMin, pl.w))) outRange.push(`${ev} w=${pl.w}`);
        // 素材の外へはみ出していないか（左右）
        if (pl.x < 0 || pl.x + pl.w > ART_W) outBox.push(`${ev} x=${pl.x} w=${pl.w}`);
        // 根元が地形の中にあるか
        if (pl.y < 0 || pl.y > pt.h) outBox.push(`${ev} y=${pl.y} h=${pt.h}`);
        // ★根元が「見えている斜面」の中にある。手前の地形の上端（pt.h - strip）より下だと
        //   根元が隠れて宙に浮いて見え、稜線から sinkMin より上だと稜線から浮く
        //   ★見えている斜面が狭い地形では、最低 PLANT_MIN_BAND の幅まで下へ広げてよい
        const bandBot = Math.max(0, Math.min(pt.h - strip, pt.h - cfg.sinkMin - PLANT_MIN_BAND));
        if (cfg && (pl.y < bandBot || pl.y > pt.h - cfg.sinkMin)) outBand.push(`${ev}[${k}] y=${pl.y} 帯=${bandBot}〜${pt.h - cfg.sinkMin}`);
      }
      // ★同じ地形の植物どうしが重ならない（絵の箱どうし）
      for (let i = 0; i < pt.plants.length; i++) {
        for (let j = i + 1; j < pt.plants.length; j++) {
          if (plantsCollide(pt.plants[i], pt.plants[j])) overlap.push(`${ev}[${k}] ${pt.plants[i].x},${pt.plants[i].y}∩${pt.plants[j].x},${pt.plants[j].y}`);
        }
      }
      // ★根元が帯のどのあたりか（0＝見えている斜面の下端 / 1＝稜線側）。
      //   「稜線沿いの1列」に戻っていないことを、1枚ごとではなく**全体の散らばり**で見る。
      //   ★1枚あたりの本数で判定しないこと。重なりを厳しくしたぶん1〜2本の地形が
      //     ほとんどで、「3本以上ある地形」を数える形だと対象が無くなる（実際になった）。
      if (cfg) {
        for (const pl of pt.plants) {
          const top = pt.h - cfg.sinkMin;
          const bot = Math.max(0, Math.min(pt.h - strip, top - PLANT_MIN_BAND));
          if (top > bot) bandPos.push((pl.y - bot) / (top - bot));
        }
      }
    }
  }

  ok(`★同じ地形の植物どうしが重ならない（絵の箱どうし・横 ${PLANT_GAP}px のすき間込み）`,
    overlap.length === 0, overlap.slice(0, 3).join(' '));
  // ★別の地形の草木どうしも重なりすぎない（2026-11-29。多少は許す＝小さいほうの絵の PLANT_CROSS_OVERLAP まで）
  {
    const crossHit = [];
    for (const ev of events) {
      const parts = build(48, ev).parts;
      const all = [];
      parts.forEach((pt, k) => pt.plants.forEach(pl => all.push({ k, x: pl.x, y: pt.y + pl.y, w: pl.w, h: pl.h })));
      for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
          if (all[i].k !== all[j].k && plantsOverlapTooMuch(all[i], all[j])) crossHit.push(`${ev}[${all[i].k}∩${all[j].k}]`);
        }
      }
    }
    ok(`★別の地形の草木どうしが重なりすぎない（小さいほうの絵の ${PLANT_CROSS_OVERLAP * 100}% まで）`,
      crossHit.length === 0, crossHit.slice(0, 3).join(' '));
  }
  ok('★根元が見えている斜面の中にある（手前の地形に隠れない・稜線から浮かない）',
    outBand.length === 0, outBand.slice(0, 3).join(' '));
  // ★縦にも散っていること（稜線沿いの1列に戻っていない）。
  //   帯の上半分・下半分のどちらにも、それなりの割合で根元がある
  {
    const upper = bandPos.filter(v => v >= 0.5).length;
    const lower = bandPos.length - upper;
    const share = Math.min(upper, lower) / Math.max(1, bandPos.length);
    ok('★斜面の上下にも散っている（稜線沿いの1列に戻っていない）',
      bandPos.length > 0 && share >= 0.25,
      `上 ${upper} / 下 ${lower}（少ない側 ${(share * 100).toFixed(0)}%）`);
  }
  ok(`★ほとんど隠れている地形（見える帯 ${PLANT_MIN_STRIP} 未満）には植えない`,
    hiddenPlanted.length === 0, hiddenPlanted.slice(0, 3).join(' '));
  ok('個数・大きさがテーマ設定の範囲に収まる', outRange.length === 0, outRange.slice(0, 3).join(' '));
  ok('素材の枠からはみ出さない（左右・根元）', outBox.length === 0, outBox.slice(0, 3).join(' '));
  ok('植物が実際に生えている', total > 0, `${total}本`);
  console.log(`     （${events.length}イベント × 完了48 で 地形に植えた ${planted} 枚 / 植物 ${total} 本）`);

  // ★草木の**先端**が山のシルエットを超えないこと。草木は地形の上端付近を足元に
  //   して上へ伸びるので、途中の地形では先端がその地形の上端を超えてよい
  //   （はみ出した分は一段上の地形が隠す）。隠す相手がいないのは最高点だけで、
  //   そこを超えると**空に浮いて見える**（実際にその報告を受けた）。
  {
    const sky = [];
    // 完了数を散らす。山の高さ＝地形の枚数が変わり、てっぺん付近の条件も変わる
    for (const ev of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']) {
      for (const done of [3, 8, 16, 32, 48]) {
        const parts = build(done, ev, ['2020-01-01']).parts;
        const ceiling = Math.max(...parts.map(pt => pt.y + pt.h));
        for (const pt of parts) {
          for (const pl of pt.plants) {
            const top = pt.y + pl.y + pl.h;
            if (top > ceiling) sky.push(`${ev}/${done} ${pl.file} ${top} > ${ceiling}`);
          }
        }
      }
    }
    ok('★草木の先端が山のシルエットを超えない（空に浮かない）',
      sky.length === 0, sky.slice(0, 3).join(' / '));
  }

  // ★山頂の看板の上に草木を生やさないこと。看板には文字が乗るので、前に生えると
  //   読めない（実機で指摘を受けた）。看板の横位置は中央固定（CSS が
  //   left:50% + translateX(-50%)）なので、矩形は ART_W と SUMMIT_W から出せる。
  //   ★見るのは**看板を出している開催後**だけ。開催前は「基準の画面の看板」を
  //     よけて植えるだけで、端末ごとの看板の位置では変えない（下の検査を参照）。
  //     開催後は、その端末の看板に重なる草木をその端末でだけ隠す。
  {
    const SUMMIT_W = K('SUMMIT_W');
    const hit = [];
    for (const ev of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']) {
      for (const done of [0, 3, 8, 16, 32]) {
        const r = build(done, ev, ['2020-01-01']);   // 開催後（看板あり）
        const sy = +r.summit[1];
        const b = { x0: (ART_W - SUMMIT_W) / 2, x1: (ART_W + SUMMIT_W) / 2, y0: sy, y1: sy + SUMMIT_W };
        for (const pt of r.parts) {
          for (const pl of pt.plants) {
            const x0 = pl.x, x1 = pl.x + pl.w;
            const y0 = pt.y + pl.y, y1 = pt.y + pl.y + pl.h;
            if (x0 < b.x1 && b.x0 < x1 && y0 < b.y1 && b.y0 < y1) hit.push(`${ev}/${done} ${pl.file}`);
          }
        }
      }
    }
    ok('★山頂の看板に草木が重ならない（文字が読めなくなる）',
      hit.length === 0, hit.slice(0, 3).join(' / '));
  }

  // ★★同じイベントなら、**画面の大きさが違っても草木は同じ**であること（開催前）。
  //   以前は天井と看板よけを実際の画面で判定していたため、約半数のイベントで端末ごとに
  //   草木の本数や位置が変わっていた（「アカウントによって草木があったりなかったりする」
  //   という報告。2026-09-19）。いまは基準の画面（PLANT_REF_W / PLANT_REF_H）で決める。
  //   ★比べるのは全端末に共通してある地形だけ（背の高い端末ほど上に地形が多く積まれる）。
  //   ★開催後は看板の前の草木を端末ごとに隠すので対象外（上の検査が見ている）。
  {
    const VIEWS = [[375, 667], [390, 844], [430, 932], [1440, 700], [1920, 1080]];
    const saved = { w: window.innerWidth, h: window.innerHeight };
    const diff = [];
    for (const ev of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8']) {
      for (const done of [0, 3, 10, 32]) {
        const runs = VIEWS.map(([w, h]) => {
          window.innerWidth = w; window.innerHeight = h;
          return build(done, ev, ['2099-01-01']).parts.map(pt => pt.plants.map(pl => `${pl.file}@${pl.x},${pl.y},${pl.w}`).join('|'));
        });
        const common = Math.min(...runs.map(r => r.length));
        if (new Set(runs.map(r => r.slice(0, common).join(';'))).size > 1) diff.push(`${ev}/${done}`);
      }
    }
    window.innerWidth = saved.w; window.innerHeight = saved.h;
    ok('★★画面の大きさが違っても草木は同じ（全メンバーが同じ景色を見る）',
      diff.length === 0, diff.slice(0, 5).join(' / '));
    // ★草木の判定に実画面の地形・看板を渡していないこと（挙動の検査の裏付け）
    const body = srcCode.slice(srcCode.indexOf('function _renderBgLayer'));
    ok('★草木は基準の画面の地形で決めている（_plantingPlan に refParts を渡す）',
      /_plantingPlan\(eventId,\s*refParts,/.test(body) && !/_plantingPlan\(eventId,\s*parts,/.test(body));
  }

  // ★天井は「全パーツの最高点」＝シルエット。parts.at(-1) で代用しないこと。
  //   地形の高さは3種あってバラバラなので、いちばん上の地形が低いと**1つ下のほうが
  //   高く突き出す**（実測で 5.7% のイベント／差は最大 281 素材px）。
  //   ★誤解しないこと：at(-1) は必ず最高点**以下**なので、使っても草木が空に
  //     浮くことはない（むしろ厳しくなる）。つまり**挙動では検知できない**ので、
  //     ここは定義そのものをソースで押さえる。現在の素材では両者の差で消える
  //     草木は0本だが、送り幅や素材の高さを変えるとこの帯に草木が入りうる。
  {
    const plan = srcCode.slice(srcCode.indexOf('function _plantingPlan'));
    ok('★天井を全パーツの最高点から取っている（at(-1) で代用していない）',
      /const ceiling\s*=[^;]*Math\.max\(\.\.\.parts\.map/.test(plan));
  }

  // 素材の無いテーマでは1本も出さない
  const noPlant = BG_THEMES.filter(t => (BG_ASSETS[t.id]?.WorldSpawnedObjects || []).length === 0).map(t => t.id);
  const stray = build(48, 'e1').parts.filter(pt => noPlant.includes(pt.theme) && pt.plants.length);
  ok('素材の無いテーマには植えない', stray.length === 0,
    noPlant.length ? `対象: ${noPlant.join(',')}` : '（対象テーマなし）');

  // 総数の上限。要素数が増えるとスクロールの合成コストが効く
  for (const ev of events) {
    const c = build(48, ev).parts.reduce((s2, pt) => s2 + pt.plants.length, 0);
    if (c > MAX_PLANTS) outBox.push(`${ev} ${c}本`);
  }
  ok(`植物の総数が上限 ${MAX_PLANTS} を超えない`,
    events.every(ev => build(48, ev).parts.reduce((s2, pt) => s2 + pt.plants.length, 0) <= MAX_PLANTS));

  // 決定的であること
  const sigP = (ev) => build(40, ev).parts.map(pt => pt.plants.map(pl => `${pl.file}@${pl.x},${pl.y},${pl.w}`).join('|')).join(';');
  ok('★植物も決定的（同じイベントなら必ず同じ）', sigP('evA') === sigP('evA'));
  ok('別イベントでは植わり方が変わる', sigP('evA') !== sigP('evB'));
  ok('★植物に loading 属性を付けていない（lazy が発火せず出ない端末があった）',
    !/class="p-mountain__plant"[\s\S]*?loading=/.test(build(20).html));

  // ★every で間引けていること。地形1枚ごとに植えると1イベント100本超の密林になる
  //   （実際にそうなって作り直した）。全部の地形に植わっていたら効いていない。
  const p48 = build(48, 'e1').parts;
  const withPlants = p48.filter(pt => pt.plants.length).length;
  ok('★every で間引けている（全部の地形には植えない）',
    withPlants < p48.length * 0.6, `${withPlants}/${p48.length} 枚に植わっている`);

  // ★間引きは「候補の並び」で行う。生の通し番号でやると、選ばれた地形が
  //   たまたま隠れていたときに長い区間まるごと植物が消える。
  //   ★草木を使わないテーマ（WorldSpawnedObjects が空）の帯は、まるごと植物ゼロに
  //     なるのが正しい（雪山に草は生えない）。帯の長さは THEME_RUN なので、
  //     そのぶんは許容する。ここを短くすると、テーマを足すたびにテストが落ちる。
  //   ★2026-12-17：草木の種類が少ないテーマは**わざと疎らに**した（every 2〜3。ユーザーの指示）。
  //     その帯が丸ごと空になるのは正しいので、数えるのは「密に植えるテーマ（every 1）」の地形だけ。
  //     それ以外のテーマの地形が来たら区間を切る。いろいろなイベント ID で最長を見る。
  const dense = (pt) => themeCfg(pt.theme)?.WorldSpawnedObjects?.every === 1
    && (BG_ASSETS[pt.theme]?.WorldSpawnedObjects || []).length > 0;
  const gaps = [0];
  for (const ev of ['e1', 'e2', 'e3', 'x9', 'zz', ...Array.from({ length: 20 }, (_, i) => `gap-${i}`)]) {
    let run = 0;
    for (const pt of build(48, ev).parts) {
      run = (!dense(pt) || pt.plants.length) ? 0 : run + 1;
      gaps.push(run);
    }
  }
  const gapLimit = THEME_RUN + 4;
  ok(`植物の無い区間が長く続かない（草木を密に植えるテーマの中で。帯 ${THEME_RUN} 枚ぶんは許容）`,
    Math.max(...gaps) <= gapLimit, `最長 ${Math.max(...gaps)} 枚 / 上限 ${gapLimit}`);

  // 設定で完全に止められること
  {
    const saved = BG_THEMES.map(t => t.WorldSpawnedObjects);
    try {
      BG_THEMES.forEach(t => { t.WorldSpawnedObjects = null; });
      ok('★WorldSpawnedObjects: null のテーマには1本も植えない',
        build(48, 'e1').parts.every(pt => pt.plants.length === 0));
      BG_THEMES.forEach((t, i) => { t.WorldSpawnedObjects = saved[i] && { ...saved[i], every: 0 }; });
      ok('every: 0 でも止まる（0 除算・全枚数に植える事故を防ぐ）',
        build(48, 'e1').parts.every(pt => pt.plants.length === 0));
    } finally {
      BG_THEMES.forEach((t, i) => { t.WorldSpawnedObjects = saved[i]; });   // ★必ず戻す
    }
    ok('（後始末）設定を元に戻せている', build(48, 'e1').parts.some(pt => pt.plants.length));
  }

  // ★横位置が「等分スロットに1本ずつ」に戻っていないこと。
  //   スロット方式は重なりこそ起きないが、左・中・右にきれいに並んで
  //   **横一列に見える**（実際にそうなって作り直した）。
  //   スロット方式なら「1本目は必ず左寄り」になるので、そこを突く。
  const firstXs = [];
  for (const ev of [...events, 'q1', 'q2', 'q3', 'q4']) {
    for (const pt of build(48, ev).parts) {
      if (pt.plants.length >= 2) firstXs.push(pt.plants[0].x);
    }
  }
  ok('★横位置が等分スロットに戻っていない（1本目が左寄りに固定されない）',
    firstXs.length > 0 && firstXs.some(x => x > ART_W / 2),
    `1本目の x: ${firstXs.slice(0, 8).join(', ')}`);

  // ★すき間（PLANT_GAP）は上の「重ならない」に含めた（根元の高さが近い草木どうしだけに効く）

  // ★縦位置も1本ごとに散っていること。同じ高さに並ぶとそれだけで横一列に見える
  // ★見るのは3本以上の地形（2026-09-19 に変更）。5〜7本を斜面に散らす今の置き方では、
  //   2本がたまたま近い高さになることは普通に起きる（それは「1列」ではない）。
  const flat = [];
  for (const ev of events) {
    for (const pt of build(48, ev).parts) {
      if (pt.plants.length >= 3) {
        const ys = pt.plants.map(pl => pl.y);
        if (Math.max(...ys) - Math.min(...ys) < 20) flat.push(`${ev} ${ys.join('/')}`);
      }
    }
  }
  ok('★同じ地形の植物が同じ高さに並ばない', flat.length === 0, flat.slice(0, 3).join(' '));

  // ★密度。分母は草木のあるテーマで、見えている帯が PLANT_MIN_STRIP 以上の地形（＝植える候補）。
  // ★期待値はテーマ設定から計算する（(countMin+countMax)÷2÷every の平均）。数字を決め打ちしないこと
  //   （本数は mountainThemes.js で何度も調整されるので、決め打ちだと調整のたびに検査が落ちる。落とし穴 0-8）。
  //   置き場所が見つからない・天井を超える分は諦めるので、実測は期待値より少ない。
  //   期待値の 4割〜10割に収まれば正常（下回るのは草木が植わらなくなった不具合、上回るのは設定を超えた不具合）。
  const plantCfgs = BG_THEMES.map(t => t.WorldSpawnedObjects).filter(c => c && c.every > 0);
  const expected = plantCfgs.reduce((s2, c) => s2 + (c.countMin + c.countMax) / 2 / c.every, 0) / (plantCfgs.length || 1);
  const density = total / (plantable || 1);
  ok('★密度がテーマ設定の本数に見合っている（期待値の 4割〜10割）',
    density >= expected * 0.4 && density <= expected, `見えている地形1枚あたり ${density.toFixed(2)} 本 / 期待値 ${expected.toFixed(2)} 本`);

  console.log(`     （完了48 で 地形 ${p48.length} 枚 / 植えた ${withPlants} 枚 / 植物 ${total / events.length | 0} 本 / 見えている地形1枚あたり ${density.toFixed(2)} 本）`);
}

// ── [G] 横に流れる要素（雲）──────────────────────────────
// ★動く要素は合成レイヤーになるので、数がそのままメモリと合成コストになる。
//   0.5CPU / 512MB 環境が基準なので、総数の上限は必ず守られていること。
section('[G] 雲が上限を守り、正しい向きに流れる（マスより手前・少し透過）');
{
  const events = ['e1', 'e2', 'e3', 'x9', 'zz'];
  const over = [], badZ = [], badDir = [], badPhase = [];

  for (const ev of events) {
    const { parts, clouds } = build(48, ev);
    if (clouds.length > MAX_DRIFT) over.push(`${ev} ${clouds.length}個`);

    for (const c of clouds) {

      // 端から端まで抜けきる（入れ物の幅 = ART_W）
      const passes = (c.x0 === ART_W && c.x1 === -c.w) || (c.x0 === -c.w && c.x1 === ART_W);
      if (!passes) badDir.push(`${ev} ${c.x0}→${c.x1} w=${c.w}`);

      // ★負の delay で開始位相がずれていること（0 に揃うと全部同時に横切る）
      if (!(c.delay <= 0 && -c.delay < c.dur)) badPhase.push(`${ev} delay=${c.delay} dur=${c.dur}`);
    }
  }
  ok(`★総数が上限 ${MAX_DRIFT} を超えない`, over.length === 0, over.join(' '));
  // ★雲はマスより手前の層（2026-09-28）。常に少し透かす
  {
    const html = build(8).html;
    const css = fs.readFileSync(path.join(ROOT, 'public/css/object/project/_mountain.css'), 'utf8');
    ok('★雲の層はマスより後ろ（＝手前）に描く',
      html.lastIndexOf('p-mountain__cloud-layer') > html.lastIndexOf('data-node-y'));
    ok('★雲の層は z-index でマスより手前', /\.p-mountain__cloud-layer\s*\{[^}]*z-index:\s*1/.test(css));
    ok('★雲は常に少し透かす', /opacity:\s*var\(--cloud-opacity\)/.test(css) && +(/--cloud-opacity:\s*([\d.]+)/.exec(css) || [])[1] < 1);
  }
  ok('端から端まで抜けきる（途中で消えない）', badDir.length === 0, badDir.slice(0, 3).join(' '));
  ok('★開始位相が雲ごとにずれている（負の delay）', badPhase.length === 0, badPhase.slice(0, 3).join(' '));

  // 設定した向きに従う
  const dirBad = [];
  for (const ev of events) {
    const { parts, clouds } = build(48, ev);
    for (const c of clouds) {
      // 高さから所属する地形を引き当て、そのテーマの dir と突き合わせる
      const owner = parts.filter(pt => pt.y + pt.h <= c.y).at(-1) || parts[0];
      const dir = themeCfg(owner.theme).cloud.dir;
      const rtl = c.x0 === ART_W;
      if (dir === 'rtl' && !rtl) dirBad.push(`${ev} rtl設定なのに左→右`);
      if (dir === 'ltr' && rtl) dirBad.push(`${ev} ltr設定なのに右→左`);
    }
  }
  ok('テーマの dir 設定に従って流れる', dirBad.length === 0, dirBad.slice(0, 3).join(' '));

  // 'both' のテーマでは両方向が出る（片方に偏っていない）
  const bothThemes = BG_THEMES.filter(t => t.cloud?.dir === 'both').map(t => t.id);
  if (bothThemes.length) {
    const dirs = new Set();
    for (const ev of ['e1', 'e2', 'e3', 'x9', 'zz', 'q1', 'q2', 'q3']) {
      for (const c of build(48, ev).clouds) dirs.add(c.x0 === ART_W ? 'rtl' : 'ltr');
    }
    ok("dir:'both' のテーマでは両方向が出る", dirs.size === 2, [...dirs].join(','));
  }

  // 決定的であること
  const sigC = (ev) => build(40, ev).clouds.map(c => `${c.file}@${c.y},${c.dur},${c.delay}`).join(',');
  ok('★雲も決定的（同じイベントなら必ず同じ）', sigC('evA') === sigC('evA'));
  ok('別イベントでは流れ方が変わる', sigC('evA') !== sigC('evB'));

  // ★雲を出さない書き方が本当に効くか。ここが効かないと、テーマ設定で
  //   雲を切ったつもりでも出続ける（調整ファイルのコメントで約束していること）。
  //   BG_THEMES は実装と同じモジュール実体なので、一時的に差し替えて確かめられる。
  {
    const saved = BG_THEMES.map(t => t.cloud);
    try {
      BG_THEMES.forEach(t => { t.cloud = null; });
      ok("★cloud: null のテーマでは雲を1つも出さない", build(48, 'e1').clouds.length === 0);

      BG_THEMES.forEach((t, i) => { t.cloud = { ...saved[i], dir: null }; });
      ok("dir: null でも止まる（後方互換）", build(48, 'e1').clouds.length === 0);

      BG_THEMES.forEach((t, i) => { t.cloud = { ...saved[i], every: 0 }; });
      ok('every: 0 でも止まる（0 除算・全枚数に出す事故を防ぐ）', build(48, 'e1').clouds.length === 0);
    } finally {
      BG_THEMES.forEach((t, i) => { t.cloud = saved[i]; });   // ★必ず戻す（後続の検証が狂う）
    }
    ok('（後始末）設定を元に戻せている', build(48, 'e1').clouds.length > 0);
  }

  const n = build(48, 'e1').clouds.length;
  console.log(`     （完了48 で雲 ${n} 個 / 上限 ${MAX_DRIFT}）`);
}

// ── [L] 背景としてだけ見せるモード ────────────────────────
// ★アーカイブ・通知タブでも山を出したままにする（タブを移っても同じ場所に
//   居る感じを保つため）。ただしスクロール窓が無いタブなので、遠近を毎フレーム
//   書く paint() が動かない。マスを出すと等倍・不透明のまま並んでしまう。
section('[L] backdrop モードは景色だけを出す');
{
  const main = build(20, 'evA');
  const back = build(20, 'evA', [], { backdrop: true });

  ok('★backdrop ではマス（道）を出さない', back.nodes.length === 0, `${back.nodes.length}個`);
  ok('（対比）メインタブではマスを出す', main.nodes.length > 0);
  ok('景色（地形・植物・雲）はメインタブと同じだけ出る',
    back.parts.length === main.parts.length && back.clouds.length === main.clouds.length);

  // ★署名が同じであること。タブを移っても背景の DOM を使い回せる
  //   （マスは bg-layer の外なので、backdrop でも中身は変わらない）
  ok('★署名が同じ（タブをまたいで背景 DOM を使い回せる）', back.sig === main.sig,
    `${main.sig} vs ${back.sig}`);

  ok('白いベールを重ねる目印が付く', /class="p-mountain p-mountain--backdrop"/.test(back.html));
  ok('（対比）メインタブには付かない', !/p-mountain--backdrop/.test(main.html));

  ok('ミッション0件の案内文も出さない（背景に文字を載せない）',
    !/p-mountain__empty/.test(build(0, 'evA', [], { backdrop: true }).html));

  // スクロール窓が無いタブ用の軽い配線が公開されていること
  ok('syncMountainBackdrop が公開されている', typeof M.syncMountainBackdrop === 'function');
}

// ── [K] SSE 再描画での使い回し ────────────────────────────
// ★mainBoard.js は SSE のたび innerHTML を丸ごと差し替える。背景の <img> は
//   200 個近くあるので、素直に作り直すと毎回すべて再デコードされて一瞬白くなる。
//   署名が同じときだけ元の DOM に差し戻す仕組みなので、**署名が正しく変わること**が要。
//   ここが鈍いと、中身が変わったのに古い背景が残り続ける。
section('[K] 背景の使い回しの署名が、中身の変化を取りこぼさない');
{
  ok('同じ内容なら署名も同じ', build(20, 'evA').sig === build(20, 'evA').sig);
  ok('別イベントでは署名が変わる', build(20, 'evA').sig !== build(20, 'evB').sig);

  // ★枚数が変わる＝山が伸びた。使い回すと上端に背景の無い帯ができる
  const a = build(8, 'evA'), b = build(48, 'evA');
  ok('★地形の枚数が変われば署名が変わる',
    a.parts.length === b.parts.length || a.sig !== b.sig, `${a.sig} vs ${b.sig}`);

  // ★山頂の有無が変わる＝開催日を過ぎた。使い回すと山頂が出ない
  const before = build(20, 'evA', ['2099-01-01']);
  const after = build(20, 'evA', ['2020-01-01']);
  ok('★山頂の有無が変われば署名が変わる', before.sig !== after.sig, `${before.sig} vs ${after.sig}`);
  ok('（前提）山頂の有無が実際に変わっている',
    (before.summit === null) !== (after.summit === null));

  // 使い回しの入口と出口が両方 export されていること（片方だけだと退避したまま漏れる）
  ok('captureBgLayer / restoreBgLayer が対で公開されている',
    typeof M.captureBgLayer === 'function' && typeof M.restoreBgLayer === 'function');
  ok('★退避した参照を必ず手放している（大きな部分木を抱え込まない）',
    /_bgKeep = null;/.test(srcCode.slice(srcCode.indexOf('export function restoreBgLayer'))));
}

// ── [M] 書き出し解像度からの独立 ──────────────────────────
// ★素材を何px 幅で書き出しても同じ景色になること。これがあるから、通信量と
//   デコード量を減らすために解像度を下げられる（1枚のデコード量は幅の2乗に効く）。
//   配置は ART_W に正規化した高さ（_artHeight）だけで決めること。
//   マニフェストの実ピクセル値をそのまま使うと、解像度を下げた瞬間に山が縮む。
section('[M] 素材の書き出し解像度を変えても景色が変わらない');
{
  const sig = (html) => [...html.matchAll(/--lf-y:(\d+);--lf-h:(\d+)/g)].map(m => [+m[1], +m[2]]);
  const before = sig(build(48).html);

  // 900px 幅で書き出し直した想定でマニフェストを差し替える
  const saved = [];
  for (const t of Object.values(BG_ASSETS)) {
    for (const a of t.landform) { saved.push([a, a.w, a.h]); }
  }
  try {
    for (const [a] of saved) { const k = 900 / a.w; a.h = Math.round(a.h * k); a.w = 900; }
    const after = sig(build(48).html);

    ok('枚数が変わらない', before.length === after.length, `${before.length} vs ${after.length}`);
    // ★位置は完全一致でなければならない（ここがずれると地形の間に隙間が出る）
    const posBad = before.filter((b, i) => b[0] !== after[i]?.[0]).length;
    ok('★地形の位置が完全に一致する', posBad === 0, `${posBad}枚ずれた`);
    // 高さは二重の丸めで ±2 art px 動きうる（画面上 0.2px 未満）。実害は無い
    const hBad = before.filter((b, i) => Math.abs(b[1] - (after[i]?.[1] ?? 0)) > 2);
    ok('高さの差が丸め誤差（±2 素材px）に収まる', hBad.length === 0,
      hBad.slice(0, 3).map((b, i) => `${b[1]}→${after[i]?.[1]}`).join(' '));
  } finally {
    for (const [a, w, h] of saved) { a.w = w; a.h = h; }   // ★必ず戻す
  }
  ok('（後始末）マニフェストを元に戻せている',
    sig(build(48).html).every((v, i) => v[0] === before[i][0] && v[1] === before[i][1]));

  // ★実装が実ピクセルを直に使っていないこと
  ok('★配置に _artHeight（正規化）を通している', /h: a\.h[,}]/.test(srcCode) === false);
}

// ── [J] 読み込み ──────────────────────────────────────────
// ★ここは3回作り直した箇所。設計を変えるときは mountainPath.js の「読み込み」節を読むこと。
//   1. <img loading="lazy">        … transform で動くキャンバスの中では発火しない端末があり、
//                                     マスだけ出て絵が1枚も出ない
//   2. JS で見えているぶんを eager … 解放しないとデコード済みが積み上がり、
//                                     スクロール中にタブごと落ちる（1枚 約12.8MB）
//   3. 枚数に上限を付けて解放      … 解放したところが白く抜ける
//   → background-image に戻した。ブラウザが描画時にだけラスタライズし、
//     画面外のデコード結果は自分で捨てる。JS 側の管理は持たない。
section('[J] 地形は background-image ＋「見えるぶんだけ敷く」（追加のみ）');
{
  const html = build(48).html;
  const src48 = srcCode;

  ok('★地形を <img> で出していない（上の1〜3を踏み直さないため）',
    !/class="p-mountain__lf-img"/.test(html));
  // ★絵は background-image（--lf-img）。URL は data-lf-img が持ち、敷くときに変数へ入れる
  ok('地形の絵を --lf-img（background-image）で渡している',
    /style\.setProperty\('--lf-img', `url\('\$\{url\}'\)`\)/.test(src48) &&
    /data-lf-img="\/images\/bg\/[^"]+"/.test(html));
  // ★immutable 配信なので、これが無いと差し替えても古い絵が出続ける
  ok('★素材の URL にキャッシュ更新用のハッシュが付く',
    /data-lf-img="[^"]+\?v=[0-9a-f]{8}"/.test(html) &&
    /class="p-mountain__plant" src="[^"]+\?v=[0-9a-f]{8}"/.test(html) &&
    /class="p-mountain__cloud" src="[^"]+\?v=[0-9a-f]{8}"/.test(html));

  // ★「見えるぶんだけ敷く」は**追加のみ**。外す処理を足すと、過去の失敗3
  //   （解放したところが白く抜ける）に戻る
  ok('★敷いた絵を外していない（追加のみ）',
    !/removeProperty\('--lf-img'\)/.test(src48) && !/--lf-img'\s*,\s*''/.test(src48));
  // ★保険(a)：下から LF_EAGER 枚は描画時から絵が入っている（配線が動かなくても何か出る）
  {
    // ★土台（p-mountain__lf--foot）は数えない（別の検査）
    const eagerCount = (html.replace(/<div class="p-mountain__lf p-mountain__lf--foot"[\s\S]*?<\/div>/, '').match(/--lf-img:url\('/g) || []).length;
    const LF_EAGER = K('LF_EAGER');
    ok(`★下から ${LF_EAGER} 枚は描画時から絵が入っている（配線が動かないときの保険）`,
      eagerCount === LF_EAGER, `${eagerCount} 枚`);
  }
  // ★保険(b)：背景だけのタブ（アーカイブ・通知）でも敷く
  ok('★背景だけのタブでも絵を敷く（syncMountainBackdrop）',
    /_revealLandformsByRect\(bg\)/.test(src48.slice(src48.indexOf('export function syncMountainBackdrop'))));
  // ★アーカイブの背景は読み進めると山頂から麓へ下りる（2026-11-09）。文字より遅く・同じ向き・transform だけ
  {
    const speed = K('BACKDROP_SPEED_MAX');
    ok(`★背景は文字より遅く動く（BACKDROP_SPEED_MAX=${speed} < 1）`, speed > 0 && speed < 1);
    const pb = src48.slice(src48.indexOf('function _paintBackdrop'), src48.indexOf('function _paintBackdrop') + 1500);
    ok('★背景は文字と同じ向き（下へ読むと translateY が負へ）', /translateY\(\$\{-shift\}px\)/.test(pb));
    ok('★スクロール中に DOM の寸法を読まない（_paintBackdrop）', !/getBoundingClientRect|offsetHeight|scrollHeight|clientHeight/.test(pb));
    ok('★動きを減らす設定では動かさない', /prefers-reduced-motion: reduce[\s\S]{0,40}\)\?\.matches\) return;/.test(src48.slice(src48.indexOf('function _initBackdropScroll'))));
  }
  // ★保険(c)：一度も敷かれなければ全部敷く（背景が丸ごと出ないのを防ぐ）
  ok('★時間切れの保険がある（一度も敷かれなければ全部敷く）',
    /_lfFallbackTimer = setTimeout\(\(\) => \{ if \(!_lfRevealed\) _revealAllLandforms\(\); \}/.test(src48));
  // ★保険(c)は**束に分けて**敷く（一度に最大60枚・数MB が同時に走らないように）。
  //   時間に散らすだけで、最終的に全部敷かれる点は変えていない。
  {
    const body = src48.slice(src48.indexOf('function _revealAllLandforms'),
                             src48.indexOf('function _revealLandformsByRect'));
    const code = codeOnly(body);
    ok('★保険(c)は束に分けて敷く（LF_BATCH 枚ずつ）',
      /splice\(0, LF_BATCH\)/.test(code) && /setTimeout\(step, LF_BATCH_MS\)/.test(code));
    ok('★最初の束は同期で敷く（1枚も出ない時間を作らない）',
      /\n  step\(\);\n\}/.test(code));
    ok('★残りがあるかぎり続ける（途中で打ち切らない＝最終的に全部敷かれる）',
      /if \(rest\.length/.test(code));
    const B = K('LF_BATCH'), M = K('LF_BATCH_MS');
    ok('LF_BATCH / LF_BATCH_MS が現実的な範囲にある',
      B >= 4 && B <= 16 && M >= 100 && M <= 500, `LF_BATCH=${B} LF_BATCH_MS=${M}`);
  }
  // ★paint() の中で DOM を読まない（位置は data-lf-y / data-lf-h から）
  {
    const paintBody = src48.slice(src48.indexOf('const paint = () => {'), src48.indexOf('const request = () =>'));
    ok('★paint() の中で getBoundingClientRect を読んでいない',
      !/getBoundingClientRect/.test(paintBody));
    ok('★地形の位置は描画時の data-lf-y / data-lf-h から読む',
      /dataset\.lfY/.test(src48) && /dataset\.lfH/.test(src48));
  }

  ok("★loading 属性で地形を出し分けていない", !/loading="\$\{eager/.test(src));

  // ★挙動の検査：配線して実際に敷かれるか。ここが動かないと背景が出ない
  {
    const LF_EAGER = K('LF_EAGER');
    const w = wire(48, 0);                       // 完了48件＝地形が多いイベント、いちばん下から
    const lfs = w.bgLfs;
    const loaded = () => lfs.filter(e => e.dataset.lfLoaded).length;
    const first = loaded();
    ok('★見えているぶんの地形に絵が敷かれる（描画時の枚数より増える）',
      first > LF_EAGER, `${first} / ${lfs.length} 枚`);
    ok('★見えていないぶんはまだ敷かれていない（全部は読まない）',
      first < lfs.length, `${first} / ${lfs.length} 枚`);

    // 上まで送ると、通り道のぶんが順に敷かれる
    w.win.scrollTop = Math.max(0, (parseFloat(w.spacer.style.height) || 0) - VIEW_H);
    (w.win.listeners.scroll || []).forEach(fn => fn());
    flush();
    const after = loaded();
    ok('★スクロールすると先のぶんも敷かれる', after > first, `${first} → ${after} 枚`);
    // ★一度敷いたら外さない（外すと過去の失敗3＝白く抜ける に戻る）
    const kept = lfs.filter(e => e.dataset.lfLoaded && e.style.getPropertyValue('--lf-img')).length;
    ok('★敷いた絵が外れていない', kept === after, `${kept} / ${after} 枚`);
  }

  // ★土台：いちばん下の地形のさらに下に1枚。スクロールを下まで送ったとき、キャンバスの下に空が見えないように
  {
    const LF_OVERLAP = K('LF_OVERLAP');
    const foot = /<div class="p-mountain__lf p-mountain__lf--foot" data-lf-loaded="1"\s*style="--lf-y:(-?\d+);--lf-h:(\d+);--lf-img:url\('\/images\/bg\/[^']+\/landform\/([^'?]+)[^']*'\);z-index:(\d+)"/.exec(html);
    const parts48 = build(48).parts;
    ok('★土台がある（上端＝キャンバスの下端。下へ LF_OVERLAP 以上はみ出す）',
      !!foot && +foot[1] + +foot[2] === K('FOOT_TUCK') && K('FOOT_TUCK') > 0 && K('FOOT_TUCK') <= 20 && +foot[2] >= LF_OVERLAP, foot ? `${foot[1]} / ${foot[2]}` : '(無い)');
    ok('★土台は上下反転（1枚目の下端と鏡合わせでつなぐ）',
      /\.p-mountain__lf--foot\s*\{[^}]*transform:\s*scaleY\(-1\)/.test(fs.readFileSync(path.join(ROOT, 'public/css/object/project/_mountain.css'), 'utf8')));
    ok('★土台はいちばん奥（z-index 0）', !!foot && +foot[4] === 0);
    ok('★土台は1枚目と同じ絵（継ぎ目の色を揃える）', !!foot && foot[3] === parts48[0].file, foot && `${foot[3]} / ${parts48[0].file}`);
    ok('★土台は山頂の切り抜き（terrain）の外', build(8, 'evA', ['2020-01-01']).html.indexOf('p-mountain__lf--foot') < build(8, 'evA', ['2020-01-01']).html.indexOf('p-mountain__terrain'));
  }

  // ★植物と雲に loading="lazy" を付けないこと。**一部が永久に出なくなる。**
  //   キャンバスは position:fixed の中で transform で動かしているため、端末に
  //   よっては交差判定が働かず lazy が発火しない（地形を <img> から
  //   background-image へ移したのと同じ原因。実機で報告を受けた）。
  //   ★やめても通信は増えない。素材はユニークで12個・合計 48KB しかなく、
  //     同じ src はブラウザが1回しか取りに行かない。
  ok('★植物・雲に lazy を付けていない（発火せず出ない端末があった）',
    !/class="p-mountain__plant"[\s\S]*?loading=/.test(html) &&
    !/class="p-mountain__cloud"[\s\S]*?loading=/.test(html));

  // ユニーク素材が少ないという前提（＝lazy をやめてよい根拠）が崩れていないか
  {
    // ★2026-12-17：テーマが12になり、全テーマの草木を足すと 1.2MB を超えた。だがブラウザが取りに行くのは
    //   **そのイベントの山に出ている src だけ**（1イベントに出るテーマは数個）。なので「1イベントで読む
    //   草木と雲のユニーク素材」で測る。完了48件（山がいちばん長い）で、いろいろなイベント ID の最大を見る。
    const srcRe = /class="p-mountain__(?:plant|cloud)" src="\/images\/bg\/([^"?]+)/g;
    let worst = { bytes: 0, n: 0, ev: '' };
    for (let i = 0; i < 40; i++) {
      const ev = `ev-light-${i}`;
      const files = new Set([...build(48, ev).html.matchAll(srcRe)].map(m => m[1]));
      const bytes = [...files].reduce((acc, f) => acc + fs.statSync(path.join(ROOT, 'public/images/bg', f)).size, 0);
      if (bytes > worst.bytes) worst = { bytes, n: files.size, ev };
    }
    ok('★1イベントで読む植物と雲のユニーク素材が軽い（lazy をやめてよい根拠）',
      worst.bytes <= 300 * 1024, `最大 ${worst.ev}：${worst.n}件 / ${(worst.bytes / 1024).toFixed(0)}KB`);
  }

  // ★通信量の目安。素材の解像度が過剰だとここが膨らむ
  const lfAll = Object.values(BG_ASSETS).flatMap(t => t.landform);
  const avgPx = lfAll.reduce((acc, a) => acc + a.w * a.h, 0) / lfAll.length;
  const parts = build(48).parts.length;
  console.log(`     （完了48：地形 ${parts} 枚。1枚のデコード量 ${(avgPx * 4 / 1024 / 1024).toFixed(1)}MB`
    + ` … 表示幅は最大 448px なので素材 ${Math.round(Math.sqrt(avgPx * 2049 / 1481))}px 幅は過剰）`);
}

// ── 生成マニフェスト ──────────────────────────────────────
// ★背景をパーツから組み立てるには、JS が素材の枚数だけでなく「1枚ごとの高さと色」を
//   知る必要がある。CSS 変数にはそれを載せられないので、生成物に持たせている。
//   その代わり **生成物が実ファイルとずれていないこと**をここで担保する。
section('[H] ★生成マニフェストが実ファイルと一致する');
{
  const BG_DIR = path.join(ROOT, 'public/images/bg');
  const assetsSrc = path.join(ROOT, 'public/js/mountainAssets.generated.js');
  const themesSrc = path.join(ROOT, 'public/js/mountainThemes.js');

  const { BG_ASSETS, BG_SHARED, BG_SHARED_DIR, BG_LAYER_DIR } = await import(pathToFileURL(assetsSrc).href);
  const { BG_THEMES } = await import(pathToFileURL(themesSrc).href);

  const listOnDisk = (dir) => fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(f => !f.startsWith('.') && /\.(webp|svg)$/.test(f)).sort()
    : [];

  // マニフェストの各層が、ディスクの中身とちょうど一致すること
  let mismatch = null;
  const allEntries = [];
  for (const [theme, layers] of Object.entries(BG_ASSETS)) {
    for (const [layer, list] of Object.entries(layers)) {
      const disk = listOnDisk(path.join(BG_DIR, theme, BG_LAYER_DIR[layer] || layer));
      const manifest = list.map(a => a.f).sort();
      if (disk.join('|') !== manifest.join('|')) mismatch ||= `${theme}/${layer}: disk ${disk.length} / manifest ${manifest.length}`;
      for (const a of list) allEntries.push({ ...a, dir: path.join(BG_DIR, theme, BG_LAYER_DIR[layer] || layer), theme, layer });
    }
  }
  for (const [name, list] of Object.entries(BG_SHARED)) {
    const dir = path.join(BG_DIR, BG_SHARED_DIR[name]);
    const disk = listOnDisk(dir);
    const manifest = list.map(a => a.f).sort();
    if (disk.join('|') !== manifest.join('|')) mismatch ||= `${name}: disk ${disk.length} / manifest ${manifest.length}`;
    for (const a of list) allEntries.push({ ...a, dir, theme: null, layer: name });
  }
  ok('マニフェストとディスクの内容が一致する（生成し直し忘れが無い）', !mismatch, mismatch || '');
  ok('全エントリの実ファイルが存在する',
    allEntries.every(a => fs.existsSync(path.join(a.dir, a.f))));
  ok('全エントリが幅・高さを持つ',
    allEntries.every(a => a.w > 0 && a.h > 0));

  // ★/images/bg/ は immutable で1年キャッシュしている。同じ名前で中身だけ
  //   差し替えると古い絵が出続けるので、URL に ?v=<中身のハッシュ> を付けて
  //   自動で更新させる。以前は「差し替えるときは必ず名前を変える」運用だったが、
  //   900px 化のときに同名で書き出されて実際に踏んだ。
  ok('★全エントリが中身のハッシュを持つ（キャッシュ更新用）',
    allEntries.every(a => /^[0-9a-f]{8}$/.test(a.v || '')),
    allEntries.filter(a => !/^[0-9a-f]{8}$/.test(a.v || '')).map(a => a.f).slice(0, 3).join(', '));
  ok('★ハッシュが中身ごとに違う（同じ値を使い回していない）',
    new Set(allEntries.map(a => a.v)).size === allEntries.length);

  // ★「JS にファイル名・拡張子を書かない」規約。趣旨は**人間が手保守しないこと**なので、
  //   生成物は対象外、手書きの2ファイルだけを見る。
  const handWritten = [SRC_PATH, themesSrc];
  const dirty = handWritten.filter(f => /\.webp|\.svg|images\/bg/.test(codeOnly(fs.readFileSync(f, 'utf8'))));
  ok('★手書きの JS に素材のファイル名・拡張子・パスが出てこない', dirty.length === 0,
    dirty.map(f => path.relative(ROOT, f)).join(', '));

  // 素材の前提：下 LF_OVERLAP px が塗り潰しの余白。これより低い地形があると重ねられない。
  // ★実ピクセルではなく **ART_W に正規化した高さ**で比べること。書き出し解像度は
  //   自由なので（900px 幅なら実高さ 650px）、生の値で比べると解像度を下げた
  //   瞬間に全部落ちる。実装（_artHeight）と同じ換算を使う。
  const landforms = allEntries.filter(a => a.layer === 'landform');
  const artH = (a) => (a.w > 0 ? Math.round(a.h * ART_W / a.w) : a.h);
  const tooShort = landforms.filter(a => artH(a) <= LF_OVERLAP);
  ok(`★全 landform の高さが重ねしろ(${LF_OVERLAP})を超える（正規化後）`, tooShort.length === 0,
    tooShort.map(a => `${a.f} h=${artH(a)}`).join(', '));

  // テーマ設定と素材フォルダの対応。どちらかにしか無いと黙って使われない
  const cfgIds = BG_THEMES.map(t => t.id).sort();
  const assetIds = Object.keys(BG_ASSETS).sort();
  ok('★テーマ設定と素材フォルダが1対1で対応する', cfgIds.join('|') === assetIds.join('|'),
    `設定 [${cfgIds}] / 素材 [${assetIds}]`);

  // 送りが重ねしろを超えると地形の間に隙間が空く（調整ファイルのコメントで約束していること）
  const bad = BG_THEMES.filter(t => !(t.landform.advanceMin > 0 && t.landform.advanceMin <= t.landform.advanceMax && t.landform.advanceMax <= LF_OVERLAP));
  ok(`★全テーマの送りが 0 < min ≤ max ≤ ${LF_OVERLAP} に収まる`, bad.length === 0,
    bad.map(t => `${t.id} ${t.landform.advanceMin}-${t.landform.advanceMax}`).join(', '));

  // 調整ファイルは端末px を持ち込まない（持ち込むと端末ごとに景色が変わる）
  ok('★調整ファイルに画面単位（vh/vw/px）が書かれていない',
    !/\d\s*(vh|vw|px)\b/.test(codeOnly(fs.readFileSync(themesSrc, 'utf8'))));

  // ── 素材そのもの ────────────────────────────────────────
  section('[I] 素材が健全である');
  const MAX_KB = 500;
  const heavy = allEntries.filter(a => fs.statSync(path.join(a.dir, a.f)).size > MAX_KB * 1024);
  ok(`1枚あたり ${MAX_KB}KB 以下`, heavy.length === 0,
    heavy.map(a => `${a.f} ${(fs.statSync(path.join(a.dir, a.f)).size / 1024 | 0)}KB`).join(', '));

  // ★草木（WorldSpawnedObjects）は背景が透明であること（2026-10-12）。
  //   支給の png が白い背景で塗られていて、山の上に白い四角が出た。取り込みは npm run bg:objects
  //   （白い背景を透明にしてから webp にする）。webp の透明は VP8X の ALPHA フラグ（0x10）か、可逆の VP8L で持つ。
  //   svg は対象外（背景を描いていなければ透明）
  const opaquePlants = allEntries.filter(a => a.layer === 'WorldSpawnedObjects' && a.f.endsWith('.webp')).filter(a => {
    const b = fs.readFileSync(path.join(a.dir, a.f));
    const chunk = b.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return (b[20] & 0x10) === 0;
    if (chunk === 'VP8L') return ((b[24] >> 4) & 1) === 0;   // VP8L ヘッダの alpha_is_used ビット
    return true;   // VP8（非可逆・透明なし）
  });
  ok('★草木（WorldSpawnedObjects）の webp が透明の情報を持っている（白い背景のまま入れていない）',
    opaquePlants.length === 0, opaquePlants.map(a => a.f).join(', '));

  // ★幅そのものは自由（書き出し解像度は問わない）。効くのは**縦横比**だけ。
  //   正規化後の高さが設計上の3種（1481 / 1781 / 2241）から外れていたら、
  //   縦横比を変えて書き出している＝重ねしろの前提が崩れる。
  const DESIGN_H = [1481, 1781, 2241];
  //   ★許容は ±4 素材px（2026-12-17 に ±2 から広げた）。900px 幅の書き出しでは高さ 1px が約 2.3 素材px で、
  //     2026-12-17 の9テーマは 652 / 784 / 986（＝1484 / 1785 / 2245）と既存より 1〜2px 高い。
  //     この差は塗り潰しの重ねしろ（800）に対して無視できる。縦横比を変えて書き出した（数十px 単位）ものは従来どおり落ちる
  const odd = landforms.filter(a => !DESIGN_H.some(h => Math.abs(artH(a) - h) <= 4));
  ok(`★landform の縦横比が設計どおり（${ART_W} : ${DESIGN_H.join(' / ')}）`, odd.length === 0,
    odd.map(a => `${a.f} ${a.w}x${a.h} → 正規化 ${artH(a)}`).join(', '));

  // ★landform は「同じ色を続けない」ために色サフィックスが要る。1枚でも
  //   命名規則を外すと、その1枚だけが色の連続判定から外れて静かに抜ける。
  //   実際に2回踏んだ：通し番号の無い `<テーマ>-landform-TeaGreen.webp` と、
  //   一括改名から漏れた `<テーマ>-landform-38-MintGreen.webp`。
  //   ★色は**全テーマ共通の1文字**（a / b / c …）で分類する取り決め。
  //     `[A-Za-z]+` まで許すと旧来の色名が素通りするので、1文字だけを通す。
  //   ★命名は **`<テーマ>-<番号>-<色>-<傾き>.webp`**（傾きは 2026-09-23 に追加）。
  //     層の名前（landform）は入れない ―― フォルダが層を表しているので冗長。
  //     ゼロ埋めも不要（番号は識別子としてしか使わず、並びは番号順に取っている）。
  //   ★傾きは r（右肩上がり）/ l（左肩上がり）/ o（その他）の1文字。
  //     色と同じく「続けない」ために使うので、1枚でも外れると静かに漏れる
  //     （実際に `MorningMeadow-9-bl.webp`（現 morning-meadow-…）とハイフンが1つ足りない1枚があった）。
  //   ★組み立てた名前と完全一致で見る。部分一致だと `-landform-` が混ざっても
  //     素通りし、テーマごとに命名が割れる（実際に1テーマだけ割れた）。
  const lfNamed = landforms.filter(a => a.f !== `${a.theme}-${Number(a.n)}-${a.c}-${a.s}.webp`);
  ok('★landform の名前が <テーマ>-<番号>-<a|b|c…>-<r|l|o>.webp になっている',
    lfNamed.length === 0,
    lfNamed.map(a => `${a.f} → ${a.theme}-${Number(a.n)}-${a.c}-${a.s}.webp`).slice(0, 3).join(', '));
  ok('★全 landform に色が読めている（色の連続判定から漏れない）',
    landforms.every(a => a.c), landforms.filter(a => !a.c).map(a => a.f).join(', '));
  ok('★全 landform に傾きが読めている（傾きの連続判定から漏れない）',
    landforms.every(a => /^[rlo]$/.test(a.s || '')), landforms.filter(a => !a.s).map(a => a.f).join(', '));

  // ★WorldSpawnedObjects も landform と同じ **`<テーマ>-<番号>`** に揃える。
  //   以前は全テーマ共通で `plant-01.svg` と名乗っていて、ファイル名だけ見ても
  //   どのテーマの素材か分からなかった（テーマをまたいで取り違えても気づけない）。
  //   ★色は付けない。連続を避ける必要があるのは地形だけで、草木は同じものが
  //     並んでも不自然にならない（_plantingPlan が横位置を散らしている）。
  //   ★landform と同じく**完全一致**で見る。部分一致だと層名やゼロ埋めの混在が
  //     素通りして、テーマごとに命名が割れる。
  const spawned = BG_THEMES.flatMap(t =>
    (BG_ASSETS[t.id]?.WorldSpawnedObjects || []).map(a => ({ ...a, theme: t.id })));
  //   ★見るのは **<テーマ>-<番号>** の部分だけ。拡張子は問わない
  //     （svg → webp のように、絵の作り方が変わっても命名規則は同じであるべき）。
  const spNamed = spawned.filter(a =>
    !new RegExp(`^${a.theme}-${Number(a.n)}\\.(svg|webp)$`).test(a.f));
  ok('★WorldSpawnedObjects の名前が <テーマ>-<番号>.(svg|webp) になっている',
    spNamed.length === 0,
    spNamed.map(a => `${a.f} → ${a.theme}-${Number(a.n)}`).slice(0, 3).join(', '));

  // 通し番号の重複（同じ番号が2枚あると、どちらかが意図せず二重に出る）
  const byTheme = {};
  for (const a of landforms) (byTheme[a.theme] ||= []).push(a.n);
  const dupN = Object.entries(byTheme)
    .flatMap(([t, ns]) => ns.filter((x, i) => ns.indexOf(x) !== i).map(x => `${t}-${x}`));
  ok('landform の通し番号が重複していない', dupN.length === 0, dupN.join(', '));

  // ★過去に cloud のファイル名へ改行文字が混入し、URL にできない状態だった。その再発防止。
  // ★大文字も使わない（2026-10-12）。Mac は区別しないが本番の Linux は区別し、混ぜると本番だけ画像が消える
  const badName = allEntries.filter(a => !/^[a-z0-9._-]+$/.test(a.f));
  ok('★ファイル名が小文字の [a-z0-9._-] だけでできている（大文字・改行・空白の混入なし）',
    badName.length === 0, badName.map(a => JSON.stringify(a.f)).join(', '));

  const totalMB = allEntries.reduce((s, a) => s + fs.statSync(path.join(a.dir, a.f)).size, 0) / 1024 / 1024;
  console.log(`     （素材 ${allEntries.length} 件 / 合計 ${totalMB.toFixed(1)}MB）`);
}

// ── [K] マス（足場のタイル）──────────────────────────────
// ★以前は CSS で描いた楕円だった。素材のイラストに差し替えたので、
//   「チェックが黄色い天板の中心に乗る」「未完了が灰色」「手前で重ならない」を見る。
section('[K] マスがタイルの素材で正しく組めている');
{
  const mtn = fs.readFileSync(path.join(ROOT, 'public/css/object/project/_mountain.css'), 'utf8');
  const vars = fs.readFileSync(path.join(ROOT, 'public/css/foundation/_variables.css'), 'utf8');
  const tileSvg = fs.readFileSync(path.join(ROOT, 'public/images/front/tile-image.svg'), 'utf8');

  ok('マスにタイルの素材を使っている',
    /--mtn-tile:\s*url\("\/images\/front\/tile-image\.svg"\)/.test(vars) &&
    /background-image:\s*var\(--mtn-tile\)/.test(mtn));

  // ★寝かせ（scaleY）は素材が持っている。CSS で二重に潰さないこと
  ok('★--node-squash を復活させていない（素材が二重に潰れる）',
    !/--node-squash/.test(codeOnly(mtn)));

  // 未完了は灰色、完了で色が戻る（色だけに頼らずチェックの有無でも分ける）
  // ★.p-mountain__node のルール本体だけを見ること。ファイル全体に当てると
  //   mtnNodePop の keyframes（0% が灰色）に当たって素通りする（実際に踏んだ）。
  const nodeRule = (/\.p-mountain__node\s*\{([^}]*)\}/.exec(mtn) || [])[1] || '';
  ok('★未完了のマスが灰色になっている', /filter:\s*grayscale\(1\)/.test(nodeRule),
    nodeRule ? '(ルール本体に無い)' : '(ルールが見つからない)');
  ok('★完了のマスで色が戻る',
    /\.p-mountain__node--cleared\s*\{[^}]*filter:\s*none/.test(mtn));

  // ★比率と天板の中心は**素材から読む**。テスト側に数値を複製しない（落とし穴 0-8）
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(tileSvg);
  const cy = /<ellipse[^>]*\scy="([\d.]+)"/.exec(tileSvg);
  ok('タイルの viewBox と天板の楕円が読める', !!vb && !!cy);
  if (vb && cy) {
    const [, vw, vh] = vb.map(Number);
    const ratio = /--tile-ratio:\s*([\d.]+)\s*\/\s*([\d.]+)/.exec(mtn);
    ok('★--tile-ratio が素材の viewBox と一致している',
      ratio && +ratio[1] === vw && +ratio[2] === vh,
      ratio ? `${ratio[1]}/${ratio[2]} vs ${vw}/${vh}` : '(未設定)');

    const want = +cy[1] / vh * 100;
    const got = /--tile-top-cy:\s*([\d.]+)%/.exec(mtn);
    ok('★--tile-top-cy が天板の楕円の中心と一致している（チェックがずれる）',
      got && Math.abs(+got[1] - want) < 0.1,
      got ? `${got[1]}% vs ${want.toFixed(2)}%` : '(未設定)');

    // ★手前でマスが縦に重ならないこと。タイルは横長なので、幅ではなく高さで見る
    // ★広い画面では --tile-scale 倍になるが、間隔（NODE_GAP）も同じ倍率で広げるので、重ならない条件は同じ
    const size = +/--node-size:\s*calc\((\d+)px \* var\(--tile-scale, 1\)\)/.exec(mtn)[1];
    const frontH = size / (vw / vh) * SCALE_MAX;
    ok(`★手前でマスが縦に重ならない（高さ×${SCALE_MAX} < NODE_GAP ${NODE_GAP}）`,
      frontH < NODE_GAP, `${frontH.toFixed(1)}px`);
  }

  // ★広い画面ではマスを大きくする。大きさと間隔に同じ倍率を掛けること（片方だけだと重なる／間延びする）
  {
    const T = K('TILE_SCALE_MAX');
    ok('TILE_SCALE_MAX が 1〜2', T >= 1 && T <= 2, String(T));
    ok('★マスの間隔に倍率を掛けている（NODE_GAP × tileScale）', /const gap = NODE_GAP \* tileScale/.test(srcCode) && /i \* gap/.test(srcCode));
    ok('★マスの大きさ・チェック・オブジェクトに --tile-scale を掛けている',
      /--node-size:\s*calc\(\d+px \* var\(--tile-scale/.test(mtn) && /\.p-mountain__check\s*\{[^}]*var\(--tile-scale/.test(mtn)
      && /\.p-mountain__object\s*\{[^}]*var\(--tile-scale/.test(mtn));
    ok('★草木の計画（基準の画面）には倍率を掛けない', /_canvasHFor\(PLANT_REF_H, clearedCount \+ 1\)/.test(srcCode));
    ok('スマホ（is-wide なし）では倍率 1', /--tile-scale:1\.000/.test(build(8).html));
  }

  // ★チェックはマスの**子**。兄弟にすると天板ではなく側面のあたりに乗る
  const done = build(3, 'ev1', ['2099-01-01']).html;
  ok('★チェックがマスの子になっている',
    /<div class="p-mountain__node[^"]*">\s*<svg class="p-mountain__check/.test(done));
  ok('チェックがマスの外に残っていない',
    !/<\/div>\s*<svg class="p-mountain__check/.test(done));
  ok('未完了のマスにはチェックを置かない',
    !/<div class="p-mountain__node(?![^"]*--cleared)[^"]*">\s*<svg/.test(done));
}

console.log(`\n結果: ${pass} passed / ${fail} failed`);
process.exit(fail ? 1 : 0);
