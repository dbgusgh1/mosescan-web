/* 화면 흐름: 첫 화면 → (촬영·사진첩·동영상) → 모서리 맞추기 → 결과 확인 → 저장 → 문서 */
'use strict';

const FILTERS = [['PERFECT', '완벽 그잡채'], ['SHARP', '선명하게'], ['ORIGINAL', '원본'], ['COLOR', '음영 제거']];
const PENS = [['노랑', 'rgba(255,214,0,.4)'], ['초록', 'rgba(57,217,138,.33)'], ['분홍', 'rgba(255,111,168,.33)'], ['회색', 'rgba(112,119,128,.33)']];
const TSIZE = [['작게', 0.025], ['보통', 0.036], ['크게', 0.055]], TCOLOR = [['검정', '#15191D'], ['빨강', '#D32F2F'], ['파랑', '#1E5BD8']];
const FULLQ = [0, 0, 1, 0, 1, 1, 0, 1];
const root = $('#app');
let view = null, folderId = null, urls = [];

const tile = (ic, label, onclick, o = {}) => h('button', { class: 'tile' + (o.dark ? ' dark' : '') + (o.on ? ' on' : '') + (o.size ? ' ' + o.size : ''), onclick, 'aria-pressed': o.on === undefined ? null : String(!!o.on), ...(o.attr || {}) }, h('span', { class: 'box' }, icon(ic)), h('span', { class: 'lb' }, label), o.sub && h('small', {}, o.sub));
const iconBtn = (ic, label, onclick) => h('button', { class: 'ib', 'aria-label': label, onclick }, icon(ic, 24));
function show(name, el, leave) { if (view && view.leave) view.leave(); urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; view = { name, leave }; root.replaceChildren(el); root.dataset.view = name; scrollTo(0, 0); }
function blobImg(key, alt) { const im = h('img', { alt, draggable: 'false' }); Store.file(key).then((b) => { if (!b) return; const u = URL.createObjectURL(b); urls.push(u); im.src = u; }); return im; }
function longPress(el, fn) {
  let t = 0, fired = false; const stop = () => clearTimeout(t);
  el.addEventListener('pointerdown', () => { fired = false; t = setTimeout(() => { fired = true; fn(); }, 520); });
  ['pointerup', 'pointerleave', 'pointercancel', 'pointermove'].forEach((n) => el.addEventListener(n, (e) => { if (n !== 'pointermove' || Math.abs(e.movementX) + Math.abs(e.movementY) > 6) stop(); }));
  el.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); } }, true); el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!fired) { stop(); fired = true; fn(); } });
}
/** 어떤 일이든 실패하면 이유를 보여 준다 */
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e && e.name === 'QuotaExceededError' ? `${ENV.dev} 저장 공간이 모자라요. 안 쓰는 문서를 지우거나 내보낸 뒤 다시 해 주세요` : (e && e.message) || '잘 안 됐어요. 다시 해 주세요'); return undefined; } };

// ---------- 사진·동영상 받아오기 ----------
function pick(accept, { multiple, capture } = {}) {
  return new Promise((ok) => { const i = h('input', { type: 'file', accept, multiple, capture, class: 'hide' }); i.addEventListener('change', () => { ok([...i.files]); i.remove(); }); i.addEventListener('cancel', () => { ok([]); i.remove(); }); document.body.append(i); i.click(); });
}
const DOWN = [`${ENV.dev}에 저장: 「파일로 내려받기」를 누르면 다운로드 폴더에 들어가요`, '보내기: 공유 창에서 카카오톡·메일 고르기'];
const takePhoto = () => pick('image/*', { capture: 'environment' });
const pickPhotos = () => pick('image/*', { multiple: true });

// ======================= 첫 화면 =======================
function home() {
  const body = h('main', { class: 'home' });
  const draw = () => {
    const docs = Store.docsIn(folderId), f = folderId && Store.folder(folderId), left = Store.docs.filter((d) => !d.exported || d.exported < d.updated).length;
    body.replaceChildren(
      h('header', {}, h('h1', {}, '모세스캔'), h('p', {}, `스캔은 이 ${ENV.dev} 안에만 저장돼요`)),
      banner(left) || '',
      h('h2', { class: 'sec' }, '스캔하기'),
      h('div', { class: 'grid' },
        tile('camera_w', '촬영', guard(async () => start(await takePhoto())), { dark: true }),
        tile('pages', '여러 장', guard(async () => start(await camera()))),
        tile('photo', '사진첩', guard(async () => start(await pickPhotos()))),
        tile('video', '동영상', guard(videoStart))),
      h('h2', { class: 'sec' }, '폴더', h('small', {}, '길게 누르면 이름 바꾸기')),
      h('div', { class: 'grid' },
        tile('f_all', '전체', () => { folderId = null; draw(); }, { on: !folderId, sub: Store.docs.length + '개' }),
        Store.folders.map((x) => { const t = tile({ 학교: 'f_school', 보험: 'f_ins' }[x.name] || 'f_etc', x.name, () => { folderId = folderId === x.id ? null : x.id; draw(); }, { on: folderId === x.id, sub: Store.docs.filter((d) => d.folderId === x.id).length + '개' }); longPress(t, guard(() => folderMenu(x, draw))); return t; }),
        tile('f_new', '새 폴더', guard(async () => { const n = await askText('새 폴더 이름', ''); if (n) { Store.folders.push({ id: newId(), name: n }); await Store.saveFolders(); draw(); } }))),
      h('h2', { class: 'sec' }, f ? `${f.name} 문서` : '최근 문서', f && h('button', { class: 'link', onclick: guard(() => folderMenu(f, draw)) }, '폴더 관리')),
      docs.length ? h('div', { class: 'docs' }, docs.map((d) => docRow(d, draw))) : h('p', { class: 'empty' }, '아직 스캔이 없어요.', h('br'), '위의 촬영이나 사진첩을 눌러 시작하세요.'),
      h('footer', {}, h('button', { class: 'link', onclick: about }, '저장과 기능 안내')));
  };
  show('home', body); draw(); history.replaceState({ v: 'home' }, '');
}
let installer = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; });
function banner(left) {
  if (ENV.inApp) return h('div', { class: 'banner' }, h('p', {}, h('b', {}, `${ENV.web}에서 열어 주세요. `), '지금은 다른 앱 안의 화면이라 저장한 스캔이 사라질 수 있어요.'));
  if (ENV.ios && !ENV.installed) return h('div', { class: 'banner' }, h('p', {}, h('b', {}, '먼저 홈 화면에 추가해 주세요. '), '사파리 안에서만 쓰면 7일 동안 안 열었을 때 스캔이 지워질 수 있어요.'), h('button', { class: 'btn main', onclick: installHelp }, '추가하는 방법'));
  if (left) return h('div', { class: 'banner soft' }, h('p', {}, `아직 내보내지 않은 문서가 ${left}개 있어요. 중요한 서류는 PDF로도 보관해 주세요.`));
  if (ENV.android && !ENV.installed) return h('div', { class: 'banner soft' }, h('p', {}, '홈 화면에 추가하면 앱처럼 바로 열 수 있어요.'), h('button', { class: 'btn', onclick: installHelp }, '추가하는 방법'));
  return null;
}
const installHelp = () => sheet('홈 화면에 추가하기', (close) => (ENV.ios
  ? [h('ol', { class: 'steps' }, h('li', {}, '사파리 아래쪽의 ', h('b', {}, '공유'), ' 버튼을 눌러요. 안 보이면 페이지 메뉴(•••) 안에 있어요.'), h('li', {}, '아래로 내려서 ', h('b', {}, '홈 화면에 추가'), '를 눌러요.'), h('li', {}, '「웹 앱으로 열기」가 보이면 켜고 ', h('b', {}, '추가'), '를 눌러요.'), h('li', {}, '이제부터 홈 화면의 모세스캔으로 열어요.')), h('p', { class: 'note' }, '사파리에서 만든 스캔은 홈 화면 앱으로 옮겨 가지 않아요. 추가한 뒤에 스캔을 시작해 주세요.'), h('button', { class: 'btn main wide', onclick: () => close() }, '알겠어요')]
  : [h('ol', { class: 'steps' }, h('li', {}, '크롬으로 이 화면을 열어요. 화면 왼쪽 위에 ✕가 보이면 오른쪽 위 메뉴(⋮)에서 크롬으로 열 수 있어요.'), h('li', {}, '주소창 오른쪽의 ', h('b', {}, '더보기(⋮)'), '를 눌러요.'), h('li', {}, h('b', {}, '설치 및 바로가기 만들기'), '나 ', h('b', {}, '홈 화면에 추가'), '를 눌러요.'), h('li', {}, h('b', {}, '설치'), '를 눌러요.')), h('div', { class: 'btns' }, h('button', { class: 'btn' + (installer ? '' : ' main'), onclick: () => close() }, '닫기'), installer && h('button', { class: 'btn main', onclick: () => { const e = installer; installer = null; close(); e.prompt(); } }, '지금 설치하기'))]));
const about = () => sheet('저장과 기능 안내', (close) => [h('ul', { class: 'tips' },
  [`사진 보정과 글자 읽기는 모두 이 ${ENV.dev} 안에서 해요. 사진을 인터넷으로 보내지 않아요.`, ENV.ios ? '홈 화면의 모세스캔을 지우거나 사파리 기록·웹사이트 데이터를 지우면 스캔도 함께 지워져요. 중요한 서류는 PDF나 사진으로 내보내 주세요.' : `${ENV.web}의 사이트 데이터를 지우면 스캔도 함께 지워져요. 중요한 서류는 PDF나 사진으로 내보내 주세요.`, `앱 안에서 저장한 스캔은 ${ENV.album}에 자동으로 들어가지 않아요. 문서에서 「사진으로 저장」을 눌러 주세요.`, '글자 추출은 안드로이드 앱과 다른 방식이라 틀린 글자가 더 나올 수 있어요. 숫자와 이름은 꼭 확인해 주세요.'].map((t) => h('li', {}, t))),
  h('p', { class: 'note', id: 'offline' }, navigator.serviceWorker && navigator.serviceWorker.controller ? '인터넷이 없어도 열 수 있게 준비됐어요.' : '인터넷 없이 쓰기는 아직 준비 중이에요.'), h('p', { class: 'note' }, `버전 ${APP_VERSION} · `, h('a', { href: 'licenses/README.md', target: '_blank', rel: 'noopener' }, '오픈소스 라이선스')), h('button', { class: 'btn main wide', onclick: () => close() }, '닫기')]);
async function folderMenu(f, draw) {
  const k = await choose(`폴더 '${f.name}'`, ['이름 바꾸기', '폴더 지우기']);
  if (k === 0) { const n = await askText('폴더 이름 바꾸기', f.name); if (n) { f.name = n; await Store.saveFolders(); draw(); } }
  if (k === 1) {
    if (Store.folders.length <= 1) { toast('폴더가 하나뿐이라 지울 수 없어요'); return; }
    const n = Store.docs.filter((d) => d.folderId === f.id).length, to = Store.folders.filter((x) => x !== f).find((x) => x.name === '기타') || Store.folders.find((x) => x !== f);
    if (await confirmSheet('폴더 지우기', n ? `안에 있는 문서 ${n}개는 '${to.name}' 폴더로 옮겨져요.` : '빈 폴더를 지울까요?', '지우기', true)) { await Store.removeFolder(f); folderId = null; draw(); }
  }
}
function docRow(d, draw) {
  const r = h('button', { class: 'doc', onclick: () => openDoc(d.id) }, h('span', { class: 'th' }, d.pages[0] && blobImg(d.pages[0].thumb, '')), h('span', { class: 'tx' }, h('b', {}, d.name), h('small', {}, `${(Store.folder(d.folderId) || {}).name || ''} · ${d.pages.length}장 · ${when(d.updated)}`)), icon('chev', 18));
  longPress(r, guard(async () => { const k = await choose(d.name, ['이름 바꾸기', '다른 폴더로 옮기기', '지우기']); if (await docAction(d, k)) draw(); })); return r;
}
async function docAction(d, k) {
  if (k === 0) { const n = await askText('이름 바꾸기', d.name); if (!n) return false; d.name = n; await Store.touch(d, false); return true; }
  if (k === 1) { const i = await choose('옮길 폴더', Store.folders.map((f) => f.name)); if (i === null) return false; d.folderId = Store.folders[i].id; await Store.touch(d, false); toast(`'${Store.folders[i].name}' 폴더로 옮겼어요`); return true; }
  if (k === 2 && await confirmSheet('문서 지우기', `'${d.name}'을(를) 지울까요? 되돌릴 수 없어요.`, '지우기', true)) { await Store.removeDoc(d); return 'gone'; }
  return false;
}

// ======================= 문서 화면 =======================
function openDoc(id, push = true) {
  const d = Store.doc(id); if (!d) { home(); return; }
  const title = h('b'), info = h('small'), grid = h('div', { class: 'pages' });
  const draw = () => { title.textContent = d.name; info.textContent = `${(Store.folder(d.folderId) || {}).name || ''} · ${d.pages.length}장 · ${when(d.updated)}`; grid.replaceChildren(...d.pages.map((p, i) => h('button', { class: 'pg', 'aria-label': `${i + 1}번째 장 편집`, onclick: () => edit({ doc: d, start: i }) }, blobImg(p.out, ''), h('i', {}, String(i + 1))))); };
  const sent = async (ok) => { if (ok) { d.exported = Date.now(); await Store.touch(d, false); } };
  const pdf = guard(async () => { const k = await choose('PDF 크기', PDF_SIZES.map((s) => s.label)); if (k === null) return; const f = await busy('PDF 만드는 중…', (t) => buildPdf(d, PDF_SIZES[k], t)); await sent(await handOver('PDF 준비됐어요', [f], ENV.ios ? [`${ENV.dev}에 저장: 공유 창에서 「파일에 저장」`, '보내기: 카카오톡·메일 고르기'] : DOWN)); });
  const jpg = guard(async () => { const f = await docJpgs(d); await sent(await handOver('사진 준비됐어요', f, ENV.ios ? ['사진 앱에 저장: 공유 창에서 「이미지 저장」', '보내기: 카카오톡·메일 고르기'] : DOWN)); });
  show('doc', h('main', { class: 'docv' },
    h('header', { class: 'bar' }, iconBtn('back', '뒤로', () => history.back()), h('div', { class: 'tt' }, title, info), iconBtn('more', '더 보기', guard(async () => { const r = await docAction(d, await choose(d.name, ['이름 바꾸기', '다른 폴더로 옮기기', '문서 지우기'])); if (r === 'gone') home(); else if (r) draw(); }))),
    grid,
    h('div', { class: 'dock' }, h('div', { class: 'grid' },
      tile('share', '공유', guard(async () => { const k = await choose('공유하기', ['사진(JPG)으로 공유', 'PDF로 공유']); if (k === 0) await jpg(); if (k === 1) await pdf(); }), { size: 'mid' }),
      tile('edit', '편집', () => edit({ doc: d }), { size: 'mid' }), tile('move', '폴더 이동', guard(async () => { if (await docAction(d, 1)) draw(); }), { size: 'mid' }),
      tile('add', '장 추가', guard(async () => { const b = await askAdd(); if (b.length) await edit({ doc: d, blobs: b, start: d.pages.length }); }), { size: 'mid' })),
    h('div', { class: 'btns' }, h('button', { class: 'btn main big', onclick: pdf }, icon('pdf_w', 20), 'PDF로 저장'), h('button', { class: 'btn big', onclick: jpg }, icon('photo', 20), '사진으로 저장')))));
  draw(); if (push) history.pushState({ v: 'doc', id }, ''); else history.replaceState({ v: 'doc', id }, '');
}
async function askAdd() { const k = await choose('장 추가하기', ['카메라로 한 장', '카메라로 여러 장', '사진첩에서 고르기']); return k === 0 ? takePhoto() : k === 1 ? camera() : k === 2 ? pickPhotos() : []; }
const start = (blobs, o = {}) => (blobs && blobs.length ? edit({ blobs, ...o }) : undefined);

// ======================= 편집: 모서리 맞추기 → 결과 확인 =======================
const newPage = (blob) => ({ blob, old: null, quadN: null, curved: false, auto: null, filter: 'SHARP', shadow: true, rotation: 0, angle: 0, straighten: true, bold: false, clean: true, masks: [], strokes: [], notes: [], mosaics: [], hist: [], rot0: 0, ang0: 0 });
const oldPage = (p) => ({ ...newPage(null), ...structuredClone({ quadN: p.quadN, curved: p.curved, filter: p.filter, shadow: p.shadow, rotation: p.rotation, angle: p.angle, straighten: p.straighten, bold: p.bold, clean: p.clean, masks: p.masks, strokes: p.strokes, notes: p.notes, mosaics: p.mosaics }), old: p, rot0: p.rotation, ang0: p.angle });
const opts = (ep) => ({ filter: ep.filter, shadow: ep.shadow, rotation: ep.rotation, angle: ep.angle, straighten: ep.straighten, bold: ep.bold, clean: ep.clean });

async function edit({ doc = null, blobs = [], start: at = 0, fromVideo = false, draft = true }) {
  const picked = blobs.length; if (picked) blobs = await readPhotos(blobs); if (picked && !blobs.length) { if (!draft) await Store.clearDraft(); return; }
  const pages = [...(doc ? doc.pages.map(oldPage) : []), ...blobs.map(newPage)]; if (!pages.length) return;
  if (blobs.length && !doc && draft) Store.addDraft(blobs).catch(() => {});
  let idx = 0, res = false, gen = 0, dirty = blobs.length > 0, touched = false, thumbKey = '', need = true, loading = false, disp = null, twist0 = null, nav = 0, sliding = false, opening = Promise.resolve(); const keeps = [];
  const ep = () => pages[idx];
  const title = h('b'), sub = h('small'), act = h('button', { class: 'btn main', id: 'next' }), hint = h('p', { class: 'hint' });
  const corner = new CornerView((q) => { const e = ep(); e.quadN = ordered(q); e.curved = false; need = touched = dirty = true; clearMarks(); corner.set(disp, e.quadN); }, (dx, how, v) => swipe(dx, how, v));
  const rv = new ResultView({
    added: (k, o) => { ep().hist.push([['add', k, o]]); dirty = true; }, erased: (g) => { ep().hist.push(g.map(([k, o]) => ['del', k, o])); dirty = true; }, baked: () => render({ instant: true }), swipe: (dx, how, v) => swipe(dx, how, v),
    noteTap: (n) => note(n), textAt: (x, y) => note(null, x, y),
    twist: (d, end) => { if (twist0 === null) twist0 = ep().angle; const a = lim(Math.round((twist0 + d) * 10) / 10, -45, 45); ruler.set(a); ang.textContent = a.toFixed(1) + '°'; rv.prev = a - ep().angle; rv.redraw(); if (end) { twist0 = null; setAngle(a); } },
  });
  function ordered(q) { const p = [0, 1, 2, 3].map((i) => [q[i * 2], q[i * 2 + 1]]), cx = p.reduce((a, v) => a + v[0], 0) / 4, cy = p.reduce((a, v) => a + v[1], 0) / 4; p.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx)); const w = disp ? disp.width : 1, ht = disp ? disp.height : 1; let s = 0; p.forEach((v, i) => { if (v[0] * w + v[1] * ht < p[s][0] * w + p[s][1] * ht) s = i; }); return [0, 1, 2, 3].flatMap((i) => p[(s + i) % 4]); }

  // 도구 줄
  const chip = (label, key) => { const b = h('button', { class: 'chip', 'aria-pressed': 'false', onclick: () => { ep()[key] = !ep()[key]; dirty = true; toggles(); render(); } }, label); b.sync = () => b.setAttribute('aria-pressed', String(ep()[key])); return b; };
  const chips = [chip('반듯하게', 'straighten'), chip('글자 진하게', 'bold'), chip('정리하기', 'clean')], toggles = () => chips.forEach((c) => c.sync());
  const fbtn = FILTERS.map(([k, label]) => { const cv = h('span', { class: 'fp' }); const b = h('button', { class: 'flt', 'aria-pressed': 'false', onclick: () => { if (ep().filter === k) return; ep().filter = k; ep().shadow = true; dirty = true; filters(); render(); } }, cv, h('span', {}, label)); b.k = k; b.box = cv; return b; });
  const filters = () => fbtn.forEach((b) => b.setAttribute('aria-pressed', String(b.k === ep().filter)));
  const ang = h('output', {}, '0.0°');
  const ruler = new AngleRuler((a, end) => { ang.textContent = a.toFixed(1) + '°'; rv.prev = a - ep().angle; rv.redraw(); if (end) setAngle(a); });
  const rotp = h('div', { class: 'rot', hidden: true }, iconBtn('rotate', '90도 돌리기', () => { ep().rotation = (ep().rotation + 1) % 4; dirty = need = true; clearMarks(); render(); }), ruler.el, ang, h('button', { class: 'btn', onclick: () => { const e = ep(); ruler.set(e.ang0); ang.textContent = e.ang0.toFixed(1) + '°'; if (e.rotation === e.rot0 && e.angle === e.ang0) { rv.prev = 0; rv.redraw(); toast('이미 처음 상태예요'); return; } e.rotation = e.rot0; e.angle = e.ang0; need = true; clearMarks(); render(); toast('회전하기 전으로 돌렸어요'); } }, '처음'));
  const tools = {}; const tool = (k, ic, label, fn) => { const t = tile(ic, label, fn, { size: 'sm', on: k ? false : undefined }); if (k) tools[k] = t; return t; };
  const setTool = (t) => { rv.setTool(rv.tool === t ? 'none' : t); syncTools(); const m = { mask: '가릴 곳을 끌어서 상자를 그리세요. 한 번 더 누르면 모자이크 펜을 고를 수 있어요', pen: '손가락으로 칠하면 형광펜이 생겨요. 한 번 더 누르면 색을 바꿔요', text: '글자를 넣을 곳을 누르세요. 모서리 점이나 두 손가락으로 크기를 바꿔요', clean: '넣은 형광펜·모자이크·가리기·글자를 문지르면 지워져요. 한 번 더 누르면 지우개 크기를 바꿔요' }[rv.tool]; if (m) toast(m); };
  const syncTools = () => Object.entries(tools).forEach(([k, t]) => { const on = rv.tool === k || (k === 'mask' && rv.tool === 'mosaic'); t.classList.toggle('sel', on); t.setAttribute('aria-pressed', String(on)); });
  const bar = h('div', { class: 'tools' },
    tool(null, 'crop', '자르기', () => mode(false)),
    tool('rot', 'rotate', '회전', () => { rotp.hidden = !rotp.hidden; rv.twist = !rotp.hidden; tools.rot.classList.toggle('sel', !rotp.hidden); if (!rotp.hidden) { ruler.set(ep().angle); ang.textContent = ep().angle.toFixed(1) + '°'; toast('눈금을 끌거나, 사진을 두 손가락으로 돌려서 기울기를 맞춰요'); } }),
    tool(null, 'ocr', '글자 추출', guard(extract)),
    tool('mask', 'mask', '가리기', guard(async () => { if (rv.tool !== 'mask' && rv.tool !== 'mosaic') { setTool('mask'); return; } const k = await choose('가리기 방법', ['검정 네모', '모자이크 펜 (가늘게)', '모자이크 펜 (보통)', '모자이크 펜 (굵게)', '가리기 끝내기']); if (k === null) return; if (k === 4) rv.setTool('none'); else if (k === 0) rv.setTool('mask'); else { rv.mosW = [0.03, 0.05, 0.08][k - 1]; rv.setTool('mosaic'); toast('손가락으로 그은 곳이 모자이크로 가려져요'); } syncTools(); })),
    tool('pen', 'pen', '형광펜', guard(async () => { if (rv.tool !== 'pen') { setTool('pen'); return; } const k = await choose('형광펜 색', [...PENS.map((p) => p[0]), '형광펜 끝내기']); if (k === null) return; if (k === PENS.length) setTool('pen'); else rv.penC = PENS[k][1]; })),
    tool('text', 'text', '글자 넣기', () => setTool('text')),
    tool('clean', 'clean', '깨끗하게', guard(async () => { if (rv.tool !== 'clean') { setTool('clean'); return; } const s = [['가늘게', 0.035], ['보통', 0.06], ['굵게', 0.1], ['아주 굵게', 0.16]], k = await choose('지우개 크기', [...s.map((x) => x[0]), '지우개 끝내기']); if (k === null) return; if (k === s.length) setTool('clean'); else rv.erW = s[k][1]; })),
    tool(null, 'undo', '되돌리기', undo),
    tool(null, 'all', '모든 장에', () => { const e = ep(); pages.forEach((o) => Object.assign(o, { filter: e.filter, shadow: e.shadow, straighten: e.straighten, bold: e.bold, clean: e.clean })); dirty = true; toast(`모든 장을 '${FILTERS.find((f) => f[0] === e.filter)[1]}'로 맞췄어요`); }));
  const cropBar = h('div', { class: 'pan' }, h('div', { class: 'grid five' },
    tile('auto', '자동 찾기', guard(async () => { const i = idx; if (loading) await opening.catch(() => {}); const r = await busy('테두리 찾는 중…', () => Engine.call('detect')); if (!r || i !== idx) return; const e = ep(); e.auto = e.quadN = r.quadN; e.curved = r.curved; need = dirty = true; clearMarks(); corner.set(disp, e.quadN); if (!r.found) toast('테두리를 못 찾았어요. 모서리를 직접 맞춰 주세요'); }), { size: 'mid' }),
    tile('full', '사진 전체', () => { const e = ep(); e.quadN = FULLQ.slice(); e.curved = false; need = dirty = true; clearMarks(); corner.set(disp, e.quadN); }, { size: 'mid' }),
    tile('all', '모든 장에', () => toAll(), { size: 'mid' }),
    tile('add', '장 추가', guard(async () => { const b = await readPhotos(await askAdd()); if (!b.length) return; if (!doc) Store.addDraft(b).catch(() => {}); const n = pages.length; pages.push(...b.map(newPage)); dirty = true; await go(n); }), { size: 'mid' }),
    tile('trash', '이 장 빼기', guard(async () => { if (pages.length <= 1) { toast('마지막 한 장은 뺄 수 없어요. 뒤로 가기를 누르세요'); return; } if (await confirmSheet('이 장 빼기', `${idx + 1}번째 장을 이 문서에서 뺄까요?`, '빼기', true)) { pages.splice(idx, 1); dirty = true; await go(Math.min(idx, pages.length - 1)); } }), { size: 'mid' })));
  const resBar = h('div', { class: 'pan' }, h('div', { class: 'chips' }, chips), h('div', { class: 'flts' }, fbtn), rotp, bar);
  const prevB = iconBtn('prev', '앞 장', guard(() => idx > 0 && go(idx - 1))), nextB = iconBtn('next', '다음 장', guard(() => idx < pages.length - 1 && go(idx + 1)));
  const stage = h('div', { class: 'stage' }, corner.el, rv.el);
  show('edit', h('main', { class: 'edit' }, h('header', { class: 'bar' }, iconBtn('back', '뒤로', () => { if (res) mode(false); else history.back(); }), h('div', { class: 'tt' }, title, sub), prevB, nextB, act), stage, hint, cropBar, resBar), () => { rv.stop(); [corner, rv, ruler].forEach((b) => b.destroy()); dropCanvas(disp); gen++; nav++; keeps.forEach((e) => { if (e.view) dropCanvas(e.view.c); }); Engine.call('close').catch(() => {}); });
  history.pushState({ v: 'edit' }, '');
  view.back = guard(async () => { if (res) { history.pushState({ v: 'edit' }, ''); mode(false); return; } if (dirty) { history.pushState({ v: 'edit' }, ''); if (!await confirmSheet('나가기', '저장하지 않은 것은 사라져요. 나갈까요?', '나가기', true)) return; if (!doc) await Store.clearDraft(); dirty = false; view.back = null; history.back(); return; } if (doc) openDoc(doc.id, false); else home(); });
  act.onclick = guard(async () => {
    if (loading) await opening.catch(() => {}); if (res) { await save(); return; } if (!disp) { toast('사진이 아직 안 열렸어요'); return; }
    if (fromVideo && touched && pages.length > 1) { touched = false; const k = await confirmSheet('모든 장에 적용할까요?', `같은 영상에서 뽑은 다른 ${pages.length - 1}장에도 지금 맞춘 모서리를 똑같이 적용할까요?`, '모두 적용'); if (k) toAll(); }
    mode(true);
  });

  function toAll() { if (pages.length <= 1) { toast('한 장뿐이에요'); return; } const q = ep().quadN; if (!q) return; pages.forEach((o) => { if (o === ep()) return; Object.assign(o, { quadN: q.slice(), curved: false, masks: [], strokes: [], notes: [], mosaics: [], hist: [] }); }); touched = false; dirty = true; toast(`다른 ${pages.length - 1}장에도 같은 모서리를 적용했어요`); }
  function clearMarks() { const e = ep(); if (e.masks.length + e.strokes.length + e.notes.length + e.mosaics.length === 0) { e.hist = []; return; } Object.assign(e, { masks: [], strokes: [], notes: [], mosaics: [], hist: [] }); rv.sel = null; rv.redraw(); toast('모양이 바뀌어서 가리기·형광펜·글자를 지웠어요. 다시 넣어 주세요'); }
  function setAngle(a) { if (a === ep().angle) { rv.prev = 0; rv.redraw(); return; } ep().angle = a; dirty = true; need = false; clearMarks(); render({ hold: true }); }
  function undo() { const e = ep(), last = e.hist.pop(); if (!last) { toast('되돌릴 게 없어요'); return; } let baked = false; last.forEach(([t, k, o]) => { if (t === 'add') e[k] = e[k].filter((x) => x !== o); else e[k].push(o); if (k === 'mosaics') baked = true; }); rv.sel = null; rv.redraw(); if (baked) render({ instant: true }); }
  function mode(r) { res = r; stage.dataset.mode = r ? 'res' : 'crop'; corner.el.hidden = r; rv.el.hidden = !r; cropBar.hidden = hint.hidden = r; resBar.hidden = !r; title.textContent = r ? '결과 확인' : '모서리 맞추기'; act.textContent = r ? '저장' : '다음'; if (!r) { rv.setTool('none'); syncTools(); corner.fitSize(); } else { rv.fitSize(); if (!loading && kept(ep())) { gen++; showKept(ep()); } else render(); } }

  const blobOf = async (e) => { const b = e.blob || await Store.file(e.old.src); if (!b) throw new Error('원본 사진이 없어요'); return b; };
  /** 작업자에 사진을 열고(처음이면 종이 찾기) 모서리를 채운다 */
  async function load(e, stale) {
    const c = await decode(await blobOf(e), 3200); if (stale && stale()) { dropCanvas(c); return {}; } const p = pixels(c), q = e.quadN, r = await Engine.call('open', { ...p, quadN: q, curved: e.curved }, [p.data]);
    if (q === null) e.auto = r.quadN; if (e.quadN === q) { e.quadN = r.quadN; e.curved = r.curved; } return { c, r };
  }
  async function go(i) {
    if (i !== idx) touched = false; idx = i; gen++; const my = ++nav, e = ep(), seen = () => my === nav; need = true; loading = true; thumbKey = ''; sub.textContent = `${i + 1} / ${pages.length}장`; prevB.disabled = i === 0; nextB.disabled = i === pages.length - 1; toggles(); filters(); ruler.set(e.angle); ang.textContent = e.angle.toFixed(1) + '°'; rv.ep = e; rv.setTool('none'); syncTools(); rv.clear(); corner.set(null, null); dropCanvas(disp); disp = null; hint.textContent = ''; fbtn.forEach((b) => b.box.replaceChildren());
    const hit = res && kept(e); if (hit) showKept(e);
    const work = async () => { const { c, r } = await load(e, () => !seen()); if (!c) return; if (!seen()) { dropCanvas(c); return; } disp = c.width > 1400 || c.height > 1400 ? await scaled(c, 1400) : c; if (disp !== c) dropCanvas(c); corner.set(disp, e.quadN); hint.textContent = r.found ? '종이를 자동으로 찾았어요. 동그라미를 끌어서 고칠 수 있어요' : '테두리를 못 찾았어요. 동그라미를 끌어서 맞춰 주세요'; };
    // 이미 본 장은 결과를 바로 보여 주고, 원본은 뒤에서 연다
    opening = hit ? work() : busy('사진 살펴보는 중…', work);
    try { await opening; } catch (err) {
      if (!seen()) return; loading = false; if (!err.photo || e.old) { hint.textContent = '사진을 살펴보지 못했어요. 뒤로 갔다가 다시 해 주세요'; throw err; }
      pages.splice(i, 1); await tellBad([[`${i + 1}번째 사진`, 'broken']], pages.length); if (pages.length) { await go(Math.min(i, pages.length - 1)); return; }
      dirty = false; if (!doc) await Store.clearDraft(); view.back = null; history.back(); return;
    } finally { if (seen()) loading = false; }
    if (!res || !seen()) return; if (!hit) render({ instant: !!e.view }); else if (e.view && !e.view.th) { const g = gen; thumbs(e, () => g !== gen).catch(() => {}); }
  }

  // ---------- 이미 본 장의 결과 그림 (메모리를 아끼려고 몇 장만 들고 있는다) ----------
  const viewKey = (e) => JSON.stringify([e.quadN, e.curved, opts(e), e.mosaics]), kept = (e) => !!(e.view && e.view.c && e.view.key === viewKey(e));
  function keep(e, c, key) { const i = keeps.indexOf(e); if (i >= 0) keeps.splice(i, 1); keeps.push(e); e.view = { c, key, th: null }; while (keeps.length > 5) { const o = keeps.shift(); dropCanvas(o.view.c); if (o.view.th) Object.values(o.view.th).forEach(dropCanvas); o.view.c = o.view.th = null; } }
  function showKept(e) { need = false; rv.showNow(e.view.c); if (e.view.th) { thumbKey = thKey(e); putThumbs(e.view.th); } }
  const thKey = (e) => JSON.stringify([idx, e.quadN, { ...opts(e), filter: 0 }]), putThumbs = (t) => fbtn.forEach((b) => b.box.replaceChildren(t[b.k]));

  // ---------- 옆으로 밀어서 장 넘기기 ----------
  function swipe(dx, how, v) {
    if (sliding || pages.length < 2) return; const el = (res ? rv : corner).el, W = stage.clientWidth, to = idx + (dx < 0 ? 1 : -1), can = to >= 0 && to < pages.length, set = (x, ms) => { el.style.transition = ms ? `transform ${ms}ms ease-out` : 'none'; el.style.transform = x ? `translateX(${x}px)` : ''; };
    if (how === 'move') { set(can ? dx : dx * 0.25); return; }
    if (how !== 'end' || !can || !(Math.abs(dx) > W * 0.22 || (Math.abs(v) > 0.45 && Math.abs(dx) > 24 && v * dx > 0))) { set(0, REDUCE.matches ? 0 : 180); return; }
    const d = dx < 0 ? -1 : 1, quick = REDUCE.matches; sliding = true; set(d * W, quick ? 0 : 150);
    setTimeout(() => { guard(go)(to); set(quick ? 0 : -d * W * 0.3); el.getBoundingClientRect(); set(0, quick ? 0 : 200); sliding = false; }, quick ? 0 : 150);
  }
  async function scaled(c, side) { const k = side / Math.max(c.width, c.height), t = newCanvas(Math.round(c.width * k), Math.round(c.height * k)), g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, t.width, t.height); return t; }

  /** instant: 띠 효과 없이 바로 바꿔 보여 준다 (펜으로 그리거나 지운 뒤, 이미 본 장) */
  const render = guard(async ({ hold = false, instant = false } = {}) => {
    if (!res || !ep().quadN) return; if (!hold) rv.prev = 0; const my = ++gen, e = ep(), stale = () => my !== gen; if (loading) { await opening.catch(() => {}); if (stale()) return; }
    const base = { quadN: e.quadN, curved: e.curved, o: opts(e) }, key = viewKey(e), scan = !instant && (need || !rv.img); need = false;
    if (scan) Engine.call('render', { ...base, which: 'flat' }, [], stale).then((r) => { if (r && !stale()) rv.scanning(toCanvas(r)); }).catch(() => {});
    const r = await Engine.call('render', { ...base, which: 'small', mosaics: e.mosaics }, [], stale); if (!r || stale()) return; const c = toCanvas(r), old = e.view; if (instant) rv.showNow(c); else rv.reveal(c); keep(e, c, key);
    if (thKey(e) === thumbKey) { if (old) e.view.th = old.th; return; } await thumbs(e, stale);
  });
  /** 필터 단추의 작은 그림 */
  async function thumbs(e, stale) { const v = e.view, t = await Engine.call('thumbs', { quadN: e.quadN, curved: e.curved, o: opts(e), filters: FILTERS.map((f) => f[0]) }, [], stale); if (!t || stale()) return; thumbKey = thKey(e); const th = Object.fromEntries(FILTERS.map(([k]) => [k, toCanvas(t[k])])); if (v && v.c) v.th = th; putThumbs(th); }

  async function note(n, x, y) {
    let s = n ? n.s : TSIZE[1][1], c = n ? n.c : TCOLOR[0][1];
    const r = await sheet(n ? '글자 고치기' : '글자 넣기', (close) => {
      const ta = h('textarea', { rows: 2, placeholder: '넣을 글자', 'aria-label': '넣을 글자' }); ta.value = n ? n.t : ''; setTimeout(() => ta.focus(), 60);
      const seg = (items, get, set) => { const bs = items.map(([l, v]) => h('button', { class: 'chip', 'aria-pressed': String(get() === v), onclick: () => { set(v); bs.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i][1] === v))); } }, l)); return h('div', { class: 'chips' }, bs); };
      return [ta, h('p', { class: 'lab' }, '크기'), seg(TSIZE, () => s, (v) => { s = v; }), h('p', { class: 'lab' }, '색'), seg(TCOLOR, () => c, (v) => { c = v; }), h('div', { class: 'btns' }, n ? h('button', { class: 'btn danger', onclick: () => close('del') }, '지우기') : h('button', { class: 'btn', onclick: () => close(null) }, '취소'), h('button', { class: 'btn main', onclick: () => close({ t: ta.value.trim() }) }, '확인'))];
    });
    if (!r) return; const e = ep(); dirty = true;
    if (n && (r === 'del' || !r.t)) { e.notes = e.notes.filter((k) => k !== n); e.hist.push([['del', 'notes', n]]); rv.sel = null; } else if (r.t && n) Object.assign(n, { t: r.t, s, c }); else if (r.t) { const k = { x, y, t: r.t, s, c }; e.notes.push(k); e.hist.push([['add', 'notes', k]]); rv.sel = k; }
    rv.redraw();
  }
  async function extract() {
    if (!rv.img) { toast('결과가 나온 뒤에 눌러 주세요'); return; }
    const e = ep(), text = await busy('글자 읽는 중…', async (tell) => { if (loading) await opening.catch(() => {}); const r = await Engine.call('render', { quadN: e.quadN, curved: e.curved, which: 'full', mosaics: e.mosaics, o: { ...opts(e), filter: e.filter === 'ORIGINAL' ? 'SHARP' : e.filter } }), c = toCanvas(r), g = c.getContext('2d'); g.fillStyle = '#000'; e.masks.forEach((m) => g.fillRect(m.l * c.width, m.t * c.height, (m.r - m.l) * c.width, (m.b - m.t) * c.height)); try { return await Ocr.read(c, tell); } finally { dropCanvas(c); } });
    if (!text) { toast('읽을 글자를 찾지 못했어요'); return; }
    await sheet('읽은 글자', (close) => { const ta = h('textarea', { rows: 12, 'aria-label': '읽은 글자' }); ta.value = text; return [ta, h('p', { class: 'note' }, '틀린 글자가 있을 수 있어요. 숫자와 이름은 꼭 확인해 주세요.' + (ENV.ios ? ` 사진 앱에 저장한 뒤 글자를 길게 눌러 ${ENV.dev}이 직접 읽게 하는 방법도 있어요.`.replace('아이패드이', '아이패드가') : '')), h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close() }, '닫기'), navigator.share && h('button', { class: 'btn', onclick: () => navigator.share({ text: ta.value }).catch(() => {}) }, '공유'), h('button', { class: 'btn main', onclick: async () => { try { await navigator.clipboard.writeText(ta.value); } catch (_) { ta.select(); document.execCommand('copy'); } toast('복사했어요'); } }, '복사'))]; });
  }
  async function save() {
    let name = doc && doc.name, fid = doc && doc.folderId;
    if (!doc) {
      const r = await sheet(`저장하기 (${pages.length}장)`, (close) => {
        const i = h('input', { type: 'text', value: defaultName(), 'aria-label': '문서 이름', maxlength: 80 }); let f = (Store.folder(folderId) || Store.fallback()).id;
        const bs = Store.folders.map((x) => h('button', { class: 'chip', 'aria-pressed': String(x.id === f), onclick: () => { f = x.id; bs.forEach((b, k) => b.setAttribute('aria-pressed', String(Store.folders[k].id === f))); } }, x.name));
        return [h('p', { class: 'lab' }, '이름'), i, h('p', { class: 'lab' }, '넣을 폴더'), h('div', { class: 'chips wrap' }, bs), h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => close(null) }, '취소'), h('button', { class: 'btn main', id: 'save-ok', onclick: () => close({ name: i.value.trim() || defaultName(), f }) }, '저장'))];
      }); if (!r) return; name = r.name; fid = r.f;
    }
    gen++; const now = Date.now(), d = { id: doc ? doc.id : newId(), name, folderId: fid, created: doc ? doc.created : now, updated: now, exported: doc ? doc.exported : 0, pages: [] }, files = [], remove = [];
    await busy('보정해서 저장하는 중…', async (tell) => {
      for (const [k, e] of pages.entries()) {
        tell(`보정해서 저장하는 중… (${k + 1}/${pages.length})`); const { c } = await load(e), id = e.old ? e.old.id : newId(), p = { id, src: e.old ? e.old.src : `src_${id}`, out: `out_${id}_${now}`, thumb: `th_${id}_${now}`, ...structuredClone({ quadN: e.quadN, curved: e.curved, ...opts(e), masks: e.masks, strokes: e.strokes, notes: e.notes, mosaics: e.mosaics }) };
        if (!e.old) files.push([p.src, await toJpeg(c, 0.95)]); dropCanvas(c);
        const r = toCanvas(await Engine.call('render', { quadN: e.quadN, curved: e.curved, which: 'full', mosaics: e.mosaics, o: opts(e) })); Marks.draw(r.getContext('2d'), { x: 0, y: 0, w: r.width, h: r.height }, e); files.push([p.out, await toJpeg(r, 0.92)], [p.thumb, await shrink(r, 260, 0.8)]); dropCanvas(r);
        if (e.old) remove.push(e.old.out, e.old.thumb); d.pages.push(p);
      }
      if (doc) doc.pages.filter((o) => !d.pages.some((p) => p.id === o.id)).forEach((o) => remove.push(o.src, o.out, o.thumb));
      await Store.commit(d, files, remove);
    });
    dirty = false; if (!doc) await Store.clearDraft(); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (doc) { view.back = null; history.back(); } else openDoc(d.id, false); toast('저장했어요');
  }
  view.rv = rv; mode(false); await guard(go)(lim(at, 0, pages.length - 1));
}

/** 장면을 견줄 만한 크기(긴 변 1920 이하)로 꺼낸다 */
function grab(v) { const w = v.videoWidth || v.width, ht = v.videoHeight || v.height, k = Math.min(1, 1920 / Math.max(w, ht)), c = newCanvas(Math.round(w * k), Math.round(ht * k)); c.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, c.width, c.height); const p = pixels(c); dropCanvas(c); return p; }

// ======================= 여러 장 이어 찍기 (앱 안 카메라) =======================
async function camera() {
  let stream;
  try { if (!navigator.mediaDevices) throw new Error('no camera'); stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } }); } catch (e) {
    const k = await choose('앱 안 카메라를 열 수 없어요', ['기본 카메라로 한 장 찍기', '사진첩에서 여러 장 고르기'], '카메라를 허용하면 이어서 찍을 수 있어요. 카메라 앱으로 먼저 여러 장 찍은 뒤 사진첩에서 한꺼번에 골라도 돼요.'); return k === 0 ? takePhoto() : k === 1 ? pickPhotos() : [];
  }
  return new Promise((done) => {
    const shots = [], v = h('video', { playsinline: true, muted: true, autoplay: true }), lay = h('canvas'), info = h('p', {}, '종이 전체가 보이게 비춰 주세요'), cnt = h('button', { class: 'btn main', onclick: () => end(shots) }, '취소'), small = newCanvas(1, 1), last = h('span', { class: 'last' });
    let on = true, auto = true, steady = 0, q = null, shooting = false, other = true, moved = false, tries = 0, rest = 0, next = 0; v.muted = true; v.srcObject = stream;
    const end = (r) => { if (!on) return; on = false; stream.getTracks().forEach((t) => t.stop()); v.srcObject = null; box.remove(); done(r); };
    const shot = guard(async () => {
      if (shooting || !v.videoWidth) return; shooting = true; steady = 0; box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 180);
      try { const c = newCanvas(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0); const p = grab(c), b = await toJpeg(c, 0.95); dropCanvas(c); shots.push(b); await Engine.call('liveShot', p, [p.data]); other = moved = false; tries = rest = 0; cnt.textContent = `${shots.length}장 완료`; last.textContent = String(shots.length); info.textContent = '다음 장으로 넘겨 주세요'; } finally { shooting = false; }
    });
    const ab = h('button', { class: 'chip', 'aria-pressed': 'true', onclick: () => { auto = !auto; steady = 0; ab.setAttribute('aria-pressed', String(auto)); } }, '자동 촬영');
    const box = h('div', { class: 'cam', role: 'dialog', 'aria-label': '여러 장 촬영' }, h('div', { class: 'vf' }, v, lay), h('div', { class: 'ctop' }, ab, info), h('div', { class: 'cbot' }, last, h('button', { class: 'shut', 'aria-label': '찍기', onclick: shot }), cnt));
    document.body.append(box); v.play().catch(() => {}); Engine.call('liveStart').catch(() => {});
    const paint = () => { const r = v.getBoundingClientRect(), g = lay.getContext('2d'); lay.width = r.width; lay.height = r.height; if (!q || !v.videoWidth) return; const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight), w = v.videoWidth * s, ht = v.videoHeight * s, x = (r.width - w) / 2, y = (r.height - ht) / 2; g.beginPath(); for (let i = 0; i < 4; i++) g.lineTo(x + q[i * 2] * w, y + q[i * 2 + 1] * ht); g.closePath(); g.fillStyle = 'rgba(47,163,160,.18)'; g.fill(); g.strokeStyle = C.accent; g.lineWidth = 3; g.stroke(); };
    (async () => {
      while (on) {
        await wait(160); if (!on || !v.videoWidth || shooting || document.hidden) continue;
        const k = 640 / Math.max(v.videoWidth, v.videoHeight); small.width = Math.round(v.videoWidth * k); small.height = Math.round(v.videoHeight * k); small.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, small.width, small.height); const p = pixels(small);
        const r = await Engine.call('live', p, [p.data]).catch(() => null); if (!r || !on) continue; const pq = q; q = r.found ? r.quadN : null; paint();
        const still = q && pq && r.motion < 3 && q.every((a, i) => Math.abs(a - pq[i]) < 0.02); rest = still ? rest + 1 : 0;
        // 한 장 찍은 뒤에는 종이가 바뀌었는지 글자까지 견줘 보고, 다른 종이일 때만 또 찍는다
        if (r.motion >= 3 && shots.length) { moved = true; other = false; tries = 0; }
        if (auto && !other && !shooting && rest >= 2 && (moved || !r.again) && tries < 3 && Date.now() > next) { const p2 = grab(v); tries++; const d = await Engine.call('liveOther', p2, [p2.data]).catch(() => null); next = Date.now() + 1200; if (!on || shooting) continue; other = d === null ? !r.again : d; if (other || tries > 2) moved = false; }
        steady = still && other ? steady + 1 : 0;
        if (other && auto) info.textContent = steady >= 2 ? '그대로 잠깐 멈춰 주세요' : '종이 전체가 보이게 비춰 주세요'; if (auto && steady >= 5) await shot();
      }
    })();
  });
}

// ======================= 동영상에서 페이지 뽑기 =======================
async function videoStart() {
  const k = await choose('동영상으로 스캔', ['지금 촬영', '영상 고르기'], '종이를 비추고 한 장마다 1~2초씩 가만히 멈춰 주세요. 넘기는 장면은 건너뛰고, 멈춘 장면마다 가장 선명한 한 장을 뽑아요. 카메라 설정에서 4K로 해 두면 글씨가 더 또렷해요.');
  if (k === null) return; const [f] = await pick('video/*', k === 0 ? { capture: 'environment' } : {}); if (!f) return;
  const found = await busy('영상 살펴보는 중…', (t) => framesOf(f, t)); if (!found.length) { toast('멈춘 장면을 찾지 못했어요. 한 장마다 1~2초씩 가만히 멈춰서 다시 찍어 주세요'); return; }
  const keep = await sheet('동영상에서 찾은 페이지', (close) => { const on = found.map(() => true), us = found.map((b) => URL.createObjectURL(b)), go = h('button', { class: 'btn main wide', onclick: () => { us.forEach((u) => URL.revokeObjectURL(u)); close(found.filter((_, i) => on[i])); } }), sync = () => { const n = on.filter(Boolean).length; go.textContent = `${n}장 보정하러 가기`; go.disabled = !n; }; sync(); return [h('p', { class: 'note' }, `멈춘 장면 ${found.length}곳을 찾았어요. 필요 없는 장은 눌러서 빼세요.`), h('div', { class: 'vgrid' }, us.map((u, i) => h('button', { 'aria-pressed': 'true', onclick: (e) => { on[i] = !on[i]; e.currentTarget.setAttribute('aria-pressed', String(on[i])); sync(); } }, h('img', { src: u, alt: `${i + 1}번째 장면` })))), go]; });
  if (keep && keep.length) await edit({ blobs: keep, fromVideo: true });
}
/** 동영상 열기. 가끔 첫 장면이 안 나올 때가 있어서 새로 만들어 몇 번 더 해 본다 */
async function openVideo(url) {
  let err = new Error('이 동영상을 열지 못했어요');
  for (const ms of [5000, 8000, 15000]) {
    const v = h('video', { playsinline: true, muted: true, preload: 'auto', class: 'hide' }); v.muted = true; document.body.append(v);
    try { const ready = once(v, 'loadeddata', ms); v.src = url; v.load(); v.play().then(() => v.pause()).catch(() => {}); await ready; v.pause(); return v; } catch (e) { err = e; closeVideo(v); }
  }
  throw err;
}
const closeVideo = (v) => { v.removeAttribute('src'); v.load(); v.remove(); };
const once = (v, n, ms) => new Promise((ok, no) => {
  const end = (f) => { clearTimeout(t); v.removeEventListener(n, good); v.removeEventListener('error', bad); f(); }, good = () => end(ok), bad = () => end(() => no(new Error('이 동영상을 열지 못했어요'))), t = setTimeout(() => end(() => no(new Error('이 동영상을 읽지 못했어요'))), ms);
  v.addEventListener(n, good); v.addEventListener('error', bad);
});
async function framesOf(file, tell) {
  const url = URL.createObjectURL(file); let v = null;
  try {
    v = await openVideo(url);
    const dur = Math.min(Number.isFinite(v.duration) ? v.duration : 0, 600); if (dur <= 0) throw new Error('영상 길이를 알 수 없어요'); const step = dur > 300 ? 0.5 : 0.25, k = 480 / Math.max(v.videoWidth, v.videoHeight), c = newCanvas(Math.round(v.videoWidth * k), Math.round(v.videoHeight * k)), g = c.getContext('2d', { willReadFrequently: true });
    // 사파리는 「이동했음」을 알린 뒤에도 잠깐 앞 장면을 보여 줄 때가 있다. 새 장면이 그려졌다는 신호를 기다리고, 꺼낼 때는 살펴본 장면과 같은지 한 번 더 본다.
    let miss = v.requestVideoFrameCallback ? 0 : 3; const seen = new Map();
    const seek = async (t) => {
      if (Math.abs(v.currentTime - t) < 0.001) return; const s = once(v, 'seeked', 15000), fresh = miss < 3 && new Promise((ok) => { const id = v.requestVideoFrameCallback(() => { clearTimeout(k); miss = 0; ok(); }), k = setTimeout(() => { v.cancelVideoFrameCallback(id); miss++; ok(); }, 400); });
      v.currentTime = t; await s; await fresh;
    };
    const mini = newCanvas(24, 24), mg = mini.getContext('2d', { willReadFrequently: true }), sign = () => { mg.drawImage(v, 0, 0, 24, 24); return mg.getImageData(0, 0, 24, 24).data; }, gap = (a, b) => { let d = 0; for (let n = 0; n < a.length; n++) d += Math.abs(a[n] - b[n]); return d / a.length; };
    await Engine.call('videoStart'); for (let t = 0; t < dur; t += step) { await seek(t); g.drawImage(v, 0, 0, c.width, c.height); seen.set(Math.round(t * 1000), sign()); const p = pixels(c); await Engine.call('videoAdd', { ...p, t: t * 1000 }, [p.data]); tell(`영상 살펴보는 중… ${Math.round(t / dur * 100)}%`); }
    // 되감으면 옛 장면이 그대로 남는 일이 있어서, 새로 열고 앞으로만 가며 꺼낸다
    const ts = await Engine.call('videoEnd'), out = []; // 멈춘 곳마다 꺼내 앞 장과 견주고, 같은 종이면 더 또렷한 쪽만 남긴다
    closeVideo(v); v = null; if (ts.length) v = await openVideo(url);
    for (const [n, t] of ts.entries()) {
      tell(`페이지 꺼내는 중… ${n + 1}/${ts.length}`); await seek(t / 1000); const want = seen.get(Math.round(t)); for (let k = 0; k < 15 && want && gap(sign(), want) > 4; k++) await wait(100);
      const f = newCanvas(v.videoWidth, v.videoHeight); f.getContext('2d').drawImage(v, 0, 0); const p = grab(f), r = await Engine.call('videoPage', p, [p.data]); if (r === 'better') out.pop(); if (r !== 'same') out.push(await toJpeg(f, 0.95)); dropCanvas(f);
    }
    dropCanvas(c); dropCanvas(mini); return out;
  } finally { if (v) closeVideo(v); URL.revokeObjectURL(url); Engine.call('videoDone').catch(() => {}); }
}

// ======================= 글자 읽기 (Tesseract, 폰 안에서) =======================
const Ocr = {
  w: null,
  async read(canvas, tell) {
    if (!self.Tesseract) await new Promise((ok, no) => document.head.append(h('script', { src: 'vendor/tesseract/tesseract.min.js', onload: ok, onerror: () => no(new Error('글자 읽기 기능을 불러오지 못했어요. 인터넷에 연결하고 다시 해 주세요')) })));
    const at = (p) => new URL(p, location.href).href;
    this.tell = tell;
    if (!this.w) { tell('글자 읽기 준비하는 중…'); this.w = await Tesseract.createWorker(['kor', 'eng'], 1, { workerPath: at('vendor/tesseract/worker.min.js'), corePath: at('vendor/tesseract'), langPath: at('vendor/tesseract/lang'), workerBlobURL: false, cacheMethod: 'none', logger: (m) => { if (m.status === 'recognizing text' && this.tell) this.tell(`글자 읽는 중… ${Math.round(m.progress * 100)}%`); } }); await this.w.setParameters({ preserve_interword_spaces: '1' }); }
    const r = await this.w.recognize(canvas); return tidy(r.data.text);
  },
};
function tidy(t) { return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ ]{2,}/g, ' ').trim(); }

// ======================= 시작 =======================
addEventListener('popstate', (e) => { if (view && view.back) { view.back(); return; } const s = e.state; if (s && s.v === 'doc' && Store.doc(s.id)) openDoc(s.id, false); else home(); });
addEventListener('unhandledrejection', (e) => console.error(e.reason));
document.addEventListener('gesturestart', (e) => e.preventDefault());
(async () => {
  try { await Store.open(); } catch (e) { root.replaceChildren(h('main', { class: 'home' }, h('h1', {}, '모세스캔'), h('p', { class: 'empty' }, '이 브라우저에서는 저장 공간을 쓸 수 없어요. 개인정보 보호 창이면 일반 창에서 열어 주세요.'))); return; }
  home(); Engine.start(); Engine.call('hello').catch((e) => toast(e.message));
  // 새 판을 다 받으면, 첫 화면에서 쉬고 있을 때만 바로 새 판으로 바꿔 연다
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) { let once1 = true; navigator.serviceWorker.addEventListener('controllerchange', () => { if (once1 && view.name === 'home' && !document.querySelector('.sheetbg, .busy, .cam')) { once1 = false; location.reload(); } }); }
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch((e) => console.warn(e));
  const d = await Store.drafts().catch(() => []); if (d.length) { const k = await confirmSheet('이어서 할까요?', `저장하지 않은 사진 ${d.length}장이 남아 있어요.`, '이어서 하기', false, '버리기'); if (k) await edit({ blobs: d, draft: false }); else if (k === false) await Store.clearDraft(); }
})();
