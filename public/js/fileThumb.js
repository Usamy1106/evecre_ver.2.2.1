// ===== 添付ファイルの1ページ目を絵にする（PDF 以外も。2026-12-03）=====
//
// 完了の編集欄にファイルを置いたとき、置いた人の端末で1回だけ絵を作る（PDF と同じ考え方。pdfThumb.js）。
// 作った絵は提出画像と同じく R2 に送り、カードに出す（見る人の端末ではファイルを開かない）。
//
//   .pdf / .ai … pdf.js で1ページ目（.ai は「PDF 互換ファイル」で保存したものだけ。中身が %PDF で始まる）
//   .psd       … ファイルの中の合成画像（8/16bit の RGB・グレー）。読めなければ中の縮小画像
//   .pptx      … 中の縮小画像（docProps/thumbnail.jpeg）。無ければ1枚目のスライドの文字だけを描く
//   .docx      … 中の縮小画像。無ければ本文の文字だけを白い紙に描く（表・画像・段組みは再現しない）
//   それ以外   … null（種類の札のまま）
//
// ★ライブラリを足さない。ZIP はブラウザの DecompressionStream('deflate-raw') で開く（無い端末は null）。
// ★必要な部分だけ読む（blob.slice）。100MB の動画は対象外なので読まない。
// ★失敗したら null を返す（添付はできる。カードが種類の札になるだけ）。

import { renderPdfThumb } from './pdfThumb.js';
import { attachExt } from './utils.js';

const THUMB_WIDTH   = 800;   // pdfThumb.js と同じ
const THUMB_QUALITY = 0.8;
const PSD_MAX_BYTES = 120 * 1024 * 1024;

/** 絵を作れる形式か（作れない形式はすぐ札にする） */
export function canThumb(name) {
  return ['pdf', 'ai', 'psd', 'docx', 'pptx'].includes(attachExt(name));
}

/**
 * @param {File|Blob} file
 * @param {string} name  ファイル名（拡張子で形式を決める）
 * @returns {Promise<{ dataUrl: string } | null>}
 */
export async function renderFileThumb(file, name) {
  const ext = attachExt(name);
  try {
    if (ext === 'pdf') return await renderPdfThumb(file);
    if (ext === 'ai') {
      const head = new TextDecoder('latin1').decode(await file.slice(0, 5).arrayBuffer());
      return head === '%PDF-' ? await renderPdfThumb(file) : null;
    }
    if (ext === 'psd')  return await _psdThumb(file);
    if (ext === 'docx') return await _officeThumb(file, 'docx');
    if (ext === 'pptx') return await _officeThumb(file, 'pptx');
  } catch (e) {
    console.warn('[fileThumb] 絵を作れませんでした:', name, e?.message || e);
  }
  return null;
}

// ── 共通 ─────────────────────────────────────────────

function _canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);
  return { c, ctx };
}
const _jpeg = (c) => ({ dataUrl: c.toDataURL('image/jpeg', THUMB_QUALITY) });

/** 画像の Blob を JPEG の dataURL に（大きければ THUMB_WIDTH に縮める） */
async function _imageBlobToThumb(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, THUMB_WIDTH / img.width);
    const { c, ctx } = _canvas(img.width * scale, img.height * scale);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return _jpeg(c);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── ZIP（docx / pptx）─────────────────────────────────

/** ZIP の目次を読む。{ name → { offset, csize, method } } */
async function _zipIndex(blob) {
  const tailLen = Math.min(blob.size, 66000);
  const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOff  = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const out = {};
  const dec = new TextDecoder();
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = cd.getUint16(p + 10, true);
    const csize  = cd.getUint32(p + 20, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    const offset = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    out[name] = { offset, csize, method };
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

/** ZIP の中の1ファイルを Blob で取り出す（無圧縮か deflate だけ） */
async function _zipRead(blob, entry) {
  if (!entry) return null;
  const lh = new DataView(await blob.slice(entry.offset, entry.offset + 30).arrayBuffer());
  if (lh.getUint32(0, true) !== 0x04034b50) return null;
  const start = entry.offset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  const raw = blob.slice(start, start + entry.csize);
  if (entry.method === 0) return raw;
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined') return null;
  return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
}

async function _officeThumb(blob, kind) {
  const idx = await _zipIndex(blob);
  if (!idx) return null;
  // 1) 中の縮小画像（PowerPoint は既定で入れる。Word は「縮小版を保存」したときだけ）
  for (const name of ['docProps/thumbnail.jpeg', 'docProps/thumbnail.jpg', 'docProps/thumbnail.png']) {
    if (!idx[name]) continue;
    const img = await _zipRead(blob, idx[name]);
    if (img) {
      const typed = new Blob([img], { type: name.endsWith('png') ? 'image/png' : 'image/jpeg' });
      const t = await _imageBlobToThumb(typed).catch(() => null);
      if (t) return t;
    }
  }
  // 2) 文字だけのページ
  const xmlName = kind === 'docx' ? 'word/document.xml' : 'ppt/slides/slide1.xml';
  const xmlBlob = await _zipRead(blob, idx[xmlName]);
  if (!xmlBlob) return null;
  const doc = new DOMParser().parseFromString(await xmlBlob.text(), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) return null;
  return kind === 'docx' ? _drawDocx(doc) : _drawSlide(doc);
}

// 段落の配列 [{ text, size, bold, center }] を紙に流し込む
function _drawParagraphs(paras, w, h, pad, base) {
  const { c, ctx } = _canvas(w, h);
  ctx.textBaseline = 'top';
  let y = pad;
  const maxW = w - pad * 2;
  for (const para of paras) {
    const size = Math.round(base * para.size);
    ctx.font = `${para.bold ? 'bold ' : ''}${size}px "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif`;
    ctx.fillStyle = '#222222';
    const lh = Math.round(size * 1.5);
    if (!para.text) { y += lh * 0.6; if (y > h - pad) break; continue; }
    // 文字ごとに折り返す（日本語は単語の区切りが無いので）
    let line = '';
    const flush = () => {
      const x = para.center ? (w - ctx.measureText(line).width) / 2 : pad;
      ctx.fillText(line, x, y);
      y += lh;
      line = '';
    };
    for (const ch of para.text) {
      if (ctx.measureText(line + ch).width > maxW && line) { flush(); if (y > h - pad - lh) return _jpeg(c); }
      line += ch;
    }
    if (line) flush();
    y += lh * 0.3;
    if (y > h - pad - lh) break;
  }
  return _jpeg(c);
}

function _textOf(p, tTag) {
  return [...p.getElementsByTagName(tTag)].map(t => t.textContent || '').join('').replace(/\s+/g, ' ').trim();
}

// Word：見出しのスタイル（Heading / Title / 見出し）は大きく太く、全部が太字の段落は太く
function _drawDocx(doc) {
  const paras = [];
  for (const p of doc.getElementsByTagName('w:p')) {
    const style = p.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val') || '';
    const text = _textOf(p, 'w:t');
    const isTitle = /^(Title|表題)/i.test(style);
    const heading = /heading|見出し/i.test(style) || /^[1-9]$/.test(style);
    const runs = [...p.getElementsByTagName('w:r')];
    const allBold = runs.length > 0 && runs.every(r => r.getElementsByTagName('w:b').length > 0);
    const center = p.getElementsByTagName('w:jc')[0]?.getAttribute('w:val') === 'center';
    paras.push({ text, size: isTitle ? 1.6 : heading ? 1.3 : 1, bold: isTitle || heading || allBold, center });
    if (paras.length > 200) break;
  }
  if (!paras.some(x => x.text)) return null;
  // A4 縦（1 : √2）
  return _drawParagraphs(paras, THUMB_WIDTH, Math.round(THUMB_WIDTH * 1.414), 64, 30);   // カードは幅 280px ほど。文字が読める大きさに
}

// PowerPoint：1つ目の段落（たいていタイトル）を大きく、残りを本文として
function _drawSlide(doc) {
  const paras = [];
  for (const sp of doc.getElementsByTagName('p:sp')) {
    const isTitle = [...sp.getElementsByTagName('p:ph')].some(ph => /title/i.test(ph.getAttribute('type') || ''));
    for (const p of sp.getElementsByTagName('a:p')) {
      const text = _textOf(p, 'a:t');
      if (text) paras.push({ text, size: isTitle ? 1.8 : 1, bold: isTitle, center: isTitle, title: isTitle });
    }
  }
  if (!paras.length) return null;
  paras.sort((a, b) => (b.title ? 1 : 0) - (a.title ? 1 : 0));
  // 16 : 9
  return _drawParagraphs(paras, THUMB_WIDTH, Math.round(THUMB_WIDTH * 9 / 16), 48, 32);
}

// ── PSD ───────────────────────────────────────────────

async function _psdThumb(blob) {
  if (blob.size > PSD_MAX_BYTES) return null;
  const buf = await blob.arrayBuffer();
  const dv = new DataView(buf);
  if (dv.getUint32(0) !== 0x38425053 || dv.getUint16(4) !== 1) return null;   // '8BPS'・版1（PSB は扱わない）
  const channels = dv.getUint16(12), height = dv.getUint32(14), width = dv.getUint32(18);
  const depth = dv.getUint16(22), mode = dv.getUint16(24);
  let p = 26;
  p += 4 + dv.getUint32(p);                         // カラーモードのデータ
  const resLen = dv.getUint32(p);
  const resStart = p + 4;
  p = resStart + resLen;                            // 画像リソース
  p += 4 + dv.getUint32(p);                         // レイヤーとマスク
  // 合成画像（RGB=3 / グレー=1。8bit・16bit）
  if ((mode === 3 || mode === 1) && (depth === 8 || depth === 16) && width > 0 && height > 0) {
    const t = _psdComposite(dv, p, { channels, width, height, depth, mode });
    if (t) return t;
  }
  // 読めなければ、中の縮小画像（リソース 1036 / 1033。JPEG）
  return _psdResourceThumb(buf, resStart, resLen);
}

function _psdComposite(dv, p, { channels, width, height, depth, mode }) {
  const comp = dv.getUint16(p); p += 2;
  if (comp !== 0 && comp !== 1) return null;
  const bps = depth / 8;
  const rowBytes = width * bps;
  const scale = Math.min(1, THUMB_WIDTH / width);
  const tw = Math.max(1, Math.round(width * scale)), th = Math.max(1, Math.round(height * scale));
  const use = mode === 3 ? Math.min(3, channels) : 1;
  // RLE のとき：各チャンネル・各行の圧縮データの開始位置（行ごとの長さの表から出す）
  let starts;
  if (comp === 1) {
    const counts = new Uint32Array(channels * height);
    let q = p;
    for (let i = 0; i < counts.length; i++) { counts[i] = dv.getUint16(q); q += 2; }
    starts = new Float64Array(channels * height);
    let off = q;
    for (let i = 0; i < counts.length; i++) { starts[i] = off; off += counts[i]; }
  }
  const { c, ctx } = _canvas(tw, th);
  const img = ctx.createImageData(tw, th);
  const row = new Uint8Array(rowBytes);
  const bytes = new Uint8Array(dv.buffer);
  const srcX = new Uint32Array(tw);
  for (let x = 0; x < tw; x++) srcX[x] = Math.min(width - 1, Math.floor(x / scale)) * bps;
  for (let ch = 0; ch < use; ch++) {
    for (let ty = 0; ty < th; ty++) {
      const sy = Math.min(height - 1, Math.floor(ty / scale));
      if (comp === 0) {
        const off = p + (ch * height + sy) * rowBytes;
        if (off + rowBytes > bytes.length) return null;
        row.set(bytes.subarray(off, off + rowBytes));
      } else if (!_unpackBits(bytes, starts[ch * height + sy], row)) {
        return null;
      }
      for (let tx = 0; tx < tw; tx++) {
        const v = row[srcX[tx]];   // 16bit は上の1バイト（ビッグエンディアン）
        const o = (ty * tw + tx) * 4;
        if (mode === 3) img.data[o + ch] = v;
        else { img.data[o] = img.data[o + 1] = img.data[o + 2] = v; }
        img.data[o + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return _jpeg(c);
}

// PackBits を1行ぶん展開する
function _unpackBits(src, start, out) {
  let i = start, o = 0;
  while (o < out.length) {
    if (i >= src.length) return false;
    const n = (src[i] << 24) >> 24; i++;
    if (n >= 0) {
      const len = n + 1;
      if (i + len > src.length) return false;
      out.set(src.subarray(i, i + Math.min(len, out.length - o)), o);
      i += len; o += len;
    } else if (n !== -128) {
      const len = 1 - n;
      out.fill(src[i], o, Math.min(out.length, o + len));
      i++; o += len;
    }
  }
  return true;
}

async function _psdResourceThumb(buf, start, len) {
  const dv = new DataView(buf);
  let p = start;
  const end = start + len;
  while (p + 12 <= end) {
    if (dv.getUint32(p) !== 0x3842494d) break;   // '8BIM'
    const id = dv.getUint16(p + 4);
    let q = p + 6;
    const nameLen = dv.getUint8(q);
    q += 1 + nameLen; if ((1 + nameLen) % 2) q++;
    const size = dv.getUint32(q); q += 4;
    if ((id === 1036 || id === 1033) && size > 28) {
      const jpeg = new Blob([new Uint8Array(buf, q + 28, size - 28)], { type: 'image/jpeg' });
      return _imageBlobToThumb(jpeg).catch(() => null);
    }
    p = q + size + (size % 2);
  }
  return null;
}
