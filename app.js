'use strict';
/* ── 우리 장소 ─────────────────────────────────────────────
   카카오맵(일반/스카이뷰) · 장소·주소 검색 · 십자선 저장 · 방향 안내
   가족 공유: Supabase our_places / 내 기기·주차: localStorage
   ──────────────────────────────────────────────────────── */

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SB_URL = 'https://oaunkxraooxlrpqupbdr.supabase.co';
const SB_KEY = 'sb_publishable_-SMmcHjPupcXmUdWQaDtAQ_qxkWN84q';
const LS_LOCAL = 'ourplaces.local.v1';
const LS_PARK = 'ourplaces.parking.v1';
const LS_PENDING = 'ourplaces.pending.v1';

const CATS = [
  { id: '묘소', icon: '🪦' },
  { id: '주차', icon: '🅿️' },
  { id: '맛집', icon: '🍽️' },
  { id: '낚시·캠핑', icon: '🎣' },
  { id: '숙소', icon: '🏨' },
  { id: '기타', icon: '📍' }
];
const ICON = id => (CATS.find(c => c.id === id) || { icon: '📍' }).icon;

/* ── tiny helpers ── */
const LSget = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const LSset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } };
const uid = () => (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const R = 6371000, rad = d => d * Math.PI / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearingDeg(a, b) {
  const φ1 = rad(a.lat), φ2 = rad(b.lat), Δλ = rad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
const DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const dirText = deg => DIRS[Math.round(deg / 45) % 8] + '쪽 ' + Math.round(deg) + '°';
function fmtDist(m) {
  if (m == null || isNaN(m)) return '—';
  if (m < 1000) return Math.round(m) + 'm';
  return (m / 1000).toFixed(m < 10000 ? 1 : 0) + 'km';
}
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

/* ── state ── */
let shared = [];             // Supabase rows
let local = LSget(LS_LOCAL, []);
let parking = LSget(LS_PARK, []);
let pending = LSget(LS_PENDING, []);
let sharedErr = '';
let map = null, overlays = [], pins = [];
let myPos = null;            // {lat,lng,accuracy}
let target = null;           // item selected for bearing
let heading = null;          // device compass heading
let compassOn = false;
let resultMarker = null, resultOverlay = null;
let tab = 'all';
let editorState = { mode: 'new', lat: 0, lng: 0, cat: '기타', store: 'shared', item: null };

/* ── Supabase ── */
async function sb(path, opts = {}) {
  const res = await fetch(SB_URL + '/rest/v1/' + path, {
    ...opts,
    headers: {
      apikey: SB_KEY,
      Authorization: 'Bearer ' + SB_KEY,
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  if (!res.ok) throw new Error('서버 ' + res.status);
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
const q = v => encodeURIComponent(v);
async function loadShared() {
  const rows = await sb('our_places?select=id,name,category,memo,lat,lng,accuracy_m,author,created_at&is_deleted=eq.false&order=created_at.asc');
  shared = (rows || []).map(r => ({ ...r, accuracy: r.accuracy_m, src: 'shared' }));
  sharedErr = '';
}
async function addShared(p) {
  const rows = await sb('our_places', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      name: p.name, category: p.category, memo: p.memo || '',
      lat: p.lat, lng: p.lng, accuracy_m: (p.accuracy == null ? null : Math.round(p.accuracy)), author: '가족'
    })
  });
  return rows && rows[0] ? { ...rows[0], accuracy: rows[0].accuracy_m, src: 'shared' } : null;
}
async function patchShared(id, patch) {
  const rows = await sb('our_places?id=eq.' + q(id), {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() })
  });
  return rows && rows[0] ? { ...rows[0], accuracy: rows[0].accuracy_m, src: 'shared' } : null;
}
async function hideShared(id) {
  await sb('our_places?id=eq.' + q(id), {
    method: 'PATCH',
    body: JSON.stringify({ is_deleted: true, updated_at: new Date().toISOString() })
  });
}

/* ── 데이터 합치기 ── */
function allItems() {
  const out = [];
  shared.forEach(s => out.push(s));
  local.forEach(l => out.push({ ...l, src: 'local' }));
  parking.forEach(p => out.push({ ...p, src: 'parking', category: '주차' }));
  return out;
}
function itemKey(it) { return it.src + '|' + it.id; }
function findItem(key) { return allItems().find(it => itemKey(it) === key) || null; }

/* ── 지도 ── */
function initMap() {
  const center = new kakao.maps.LatLng(36.60487, 128.57303); // 안동 만운리 일대(기존 묘소)
  map = new kakao.maps.Map($('#map'), { center, level: 6 });
  map.setMapTypeId(kakao.maps.MapTypeId.ROADMAP);
  kakao.maps.event.addListener(map, 'idle', layoutPins);
}

function clearOverlays() {
  overlays.forEach(o => o.setMap(null));
  overlays = []; pins = [];
}

function makePin(it) {
  const wrap = document.createElement('div');
  wrap.className = 'pinwrap';
  const leader = document.createElement('div');
  leader.className = 'leader'; leader.style.height = '0px';
  const pin = document.createElement('div');
  pin.className = 'pin cat-' + it.category + (it.src === 'local' ? ' local' : '');
  pin.innerHTML = '<span>' + ICON(it.category) + '</span>';
  if (it.src === 'parking') pin.innerHTML = '<span>P</span>';
  const tag = document.createElement('span');
  tag.className = 'tag'; tag.textContent = it.name; tag.hidden = true;
  pin.appendChild(tag);
  wrap.appendChild(leader); wrap.appendChild(pin);
  pin.addEventListener('click', ev => {
    ev.stopPropagation();
    selectItem(it, { open: true });
  });
  return { wrap, leader, pin, tag };
}

function renderPins() {
  if (!map) return;
  clearOverlays();
  const items = allItems();
  items.forEach(it => {
    const p = makePin(it);
    const ov = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(it.lat, it.lng),
      content: p.wrap, xAnchor: 0.5, yAnchor: 1, clickable: true, zIndex: 3
    });
    ov.setMap(map);
    overlays.push(ov);
    pins.push({ it, ...p, ov, offset: 0 });
  });
  markSelectedPin();
  layoutPins();
}

/* 같은 자리에 겹친 핀을 위로 살짝 쌓아 구분되게 */
function layoutPins() {
  if (!map || !pins.length) return;
  const proj = map.getProjection();
  const placed = [];
  pins.forEach(p => {
    const pt = proj.containerPointFromCoords(p.ov.getPosition());
    let offset = 0;
    for (let guard = 0; guard < 6; guard++) {
      const clash = placed.some(o => Math.abs(o.x - pt.x) < 26 && Math.abs(o.y - (pt.y - offset)) < 30);
      if (!clash) break;
      offset += 32;
    }
    p.offset = offset;
    p.pin.style.bottom = offset + 'px';
    p.leader.style.height = offset + 'px';
    placed.push({ x: pt.x, y: pt.y - offset });
  });
  const anyFan = pins.some(p => p.offset > 0);
  pins.forEach(p => {
    const sel = target && itemKey(p.it) === itemKey(target);
    const fan = anyFan || p.offset > 0;
    p.pin.classList.toggle('fan', fan);
    p.tag.hidden = !(fan || sel);
  });
}

function markSelectedPin() {
  pins.forEach(p => {
    const sel = target && itemKey(p.it) === itemKey(target);
    p.pin.classList.toggle('sel', !!sel);
    p.tag.hidden = !(sel || p.offset > 0);
  });
}

/* ── 내 위치 ── */
function updateGpsLine() {
  const g = $('#gpsLine');
  if (!myPos) { g.textContent = '현위치를 켜려면 오른쪽 🎯 버튼을 누르세요'; return; }
  let t = '현위치: ' + myPos.lat.toFixed(5) + ', ' + myPos.lng.toFixed(5) + ' · 오차 약 ' + Math.round(myPos.accuracy || 0) + 'm';
  if (target) t += ' · ' + target.name + '까지 ' + fmtDist(dist(myPos, target));
  g.textContent = t;
}
function setMyPos(lat, lng, accuracy) {
  myPos = { lat, lng, accuracy: accuracy || 0 };
  if (!map) return;
  if (!window._meOverlay) {
    const el = document.createElement('div'); el.className = 'me';
    window._meOverlay = new kakao.maps.CustomOverlay({
      position: new kakao.maps.LatLng(lat, lng), content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 5
    });
    window._meOverlay.setMap(map);
    window._meCircle = new kakao.maps.Circle({
      center: new kakao.maps.LatLng(lat, lng), radius: Math.max(8, accuracy || 0),
      strokeWeight: 1, strokeColor: '#1e88e5', strokeOpacity: .5, fillColor: '#1e88e5', fillOpacity: .12
    });
    window._meCircle.setMap(map);
  } else {
    const ll = new kakao.maps.LatLng(lat, lng);
    window._meOverlay.setPosition(ll);
    window._meCircle.setCenter(ll);
    window._meCircle.setRadius(Math.max(8, accuracy || 0));
  }
  updateGpsLine();
  updateBearing();
  renderList();
}
function locate(centerMap) {
  if (!navigator.geolocation) { $('#gpsLine').textContent = '이 브라우저에서는 위치 기능을 쓸 수 없습니다.'; return; }
  navigator.geolocation.getCurrentPosition(
    pos => {
      setMyPos(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      if (centerMap) map.setCenter(new kakao.maps.LatLng(pos.coords.latitude, pos.coords.longitude));
      toast('현위치를 확인했습니다 (오차 약 ' + Math.round(pos.coords.accuracy || 0) + 'm)');
    },
    err => {
      const msg = err && err.code === 1 ? '위치 권한이 꺼져 있습니다. 휴대폰 설정에서 이 사이트의 위치 접근을 허용해 주세요.'
        : '위치를 확인하지 못했습니다. 실외에서 잠시 후 다시 눌러 주세요.';
      $('#gpsLine').textContent = msg; toast(msg, 4000);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
  );
  let first = true;
  if (!window._watchId) {
    window._watchId = navigator.geolocation.watchPosition(
      pos => setMyPos(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
      () => { }, { enableHighAccuracy: true, maximumAge: 4000 }
    );
  }
}

/* ── 나침반 방향 안내 ── */
function onOrientation(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
  else if (e.absolute && typeof e.alpha === 'number') h = (360 - e.alpha) % 360;
  if (h == null) return;
  heading = h;
  updateBearing();
}
function startCompass() {
  if (compassOn) return;
  const attach = () => { window.addEventListener('deviceorientationabsolute', onOrientation, true); window.addEventListener('deviceorientation', onOrientation, true); compassOn = true; };
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    DeviceOrientationEvent.requestPermission().then(r => { if (r === 'granted') attach(); }).catch(() => { });
  } else attach();
}
function updateBearing() {
  const bar = $('#bearing');
  if (!target) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#bName').textContent = target.name;
  const info = $('#bInfo');
  const arrow = $('#bearingArrow');
  if (!myPos) {
    info.textContent = '현위치를 켜면 방향·거리를 알려 드립니다 (🎯)';
    arrow.style.transform = 'rotate(0deg)';
    bar.classList.remove('arrived');
    return;
  }
  const d = dist(myPos, target);
  const b = bearingDeg(myPos, target);
  let t = dirText(b) + ' · ' + fmtDist(d);
  if (target.accuracy != null) t += ' · 저장 오차 ±' + Math.round(target.accuracy) + 'm';
  if (heading != null) {
    let rel = (b - heading + 540) % 360 - 180;
    t += ' · 휴대폰 기준 ' + (Math.abs(rel) < 10 ? '정면' : (rel > 0 ? '오른쪽 ' + Math.round(rel) + '°' : '왼쪽 ' + Math.round(-rel) + '°'));
    arrow.style.transform = 'rotate(' + (b - heading) + 'deg)';
  } else {
    arrow.style.transform = 'rotate(' + b + 'deg)';
  }
  if (d <= 30) { bar.classList.add('arrived'); t = '도착했습니다 · ' + t; }
  else bar.classList.remove('arrived');
  info.textContent = t;
}
function setTarget(it, opts = {}) {
  target = it;
  markSelectedPin();
  updateBearing(); updateGpsLine();
  if (it && !myPos) locate(false);
  if (it) startCompass();
}
function clearTarget() { target = null; markSelectedPin(); updateBearing(); updateGpsLine(); }

/* ── 상세 팝업(바텀 시트) ── */
function navUrls(it) {
  const nm = encodeURIComponent(it.name || '우리 장소');
  return {
    kakao: 'https://map.kakao.com/link/to/' + nm + ',' + it.lat + ',' + it.lng,
    naver: 'https://map.naver.com/p/directions/-/' + it.lng + ',' + it.lat + ',' + nm + ',,ADDRESS_POI/-/walk'
  };
}
function openSheet(it) {
  const u = navUrls(it);
  const badge = it.src === 'shared' ? '가족 공유' : (it.src === 'parking' ? '내 기기 · 주차' : '내 기기');
  const memo = it.memo ? '<p class="memo">' + esc(it.memo) + '</p>' : '';
  const acc = (it.accuracy != null && it.accuracy !== '') ? '<span class="tag-ac">저장 오차 ±' + Math.round(it.accuracy) + 'm</span>' : '';
  const created = it.created_at || it.createdAt || '';
  const html = `
    <div class="head">
      <span class="cat">${ICON(it.category)} ${esc(it.category)}</span>
      <h3>${esc(it.name)}</h3>
      <button class="x" data-act="close" aria-label="닫기">✕</button>
    </div>
    ${memo}
    <div class="meta">
      ${acc}
      <span>${it.lat.toFixed(6)}, ${it.lng.toFixed(6)}</span>
      <span>${badge}${created ? ' · ' + String(created).slice(0, 10) : ''}</span>
      ${myPos ? '<span>내 위치에서 ' + fmtDist(dist(myPos, it)) + '</span>' : ''}
    </div>
    <div class="btnrow">
      <a class="btn kakao" href="${u.kakao}" target="_blank" rel="noopener">카카오맵 길찾기</a>
      <a class="btn naver" href="${u.naver}" target="_blank" rel="noopener">네이버지도</a>
      <button class="btn dir" data-act="target">🧭 방향 안내</button>
    </div>
    <div class="btnrow">
      <button class="btn" data-act="center">지도 중심으로</button>
      ${it.src === 'shared'
      ? '<button class="btn" data-act="edit">메모·이름 수정</button><button class="btn danger" data-act="del">삭제</button>'
      : '<button class="btn" data-act="edit">수정</button><button class="btn danger" data-act="del">삭제</button>'}
    </div>`;
  const sh = $('#sheet');
  sh.innerHTML = html; sh.hidden = false;
  sh.querySelector('[data-act="close"]').onclick = closeSheet;
  sh.querySelector('[data-act="target"]').onclick = () => { setTarget(it); closeSheet(); $('#bearing').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
  sh.querySelector('[data-act="center"]').onclick = () => { map.setCenter(new kakao.maps.LatLng(it.lat, it.lng)); map.setLevel(3); closeSheet(); };
  sh.querySelector('[data-act="edit"]').onclick = () => openEditor(it.lat, it.lng, { mode: 'edit', item: it });
  sh.querySelector('[data-act="del"]').onclick = () => removeItem(it);
}
function closeSheet() { const s = $('#sheet'); s.hidden = true; s.innerHTML = ''; }

/* ── 목록 ── */
function filteredItems() {
  const items = allItems();
  if (tab === 'all') return items;
  if (tab === 'local') return items.filter(i => i.src === 'local');
  if (tab === 'parking') return items.filter(i => i.src === 'parking');
  return items.filter(i => i.category === tab);
}
function renderList() {
  const box = $('#list');
  const items = filteredItems().map(it => ({ it, d: myPos ? dist(myPos, it) : null }))
    .sort((a, b) => (a.d == null || b.d == null) ? 0 : a.d - b.d);
  if (!items.length) {
    box.innerHTML = '<div class="emptybox">저장된 장소가 없습니다.<br>지도를 움직여 <b>📍 이 위치 저장</b>을 눌러 보세요.</div>';
    return;
  }
  box.innerHTML = items.map(({ it, d }) => {
    const badge = it.src === 'shared' ? '<span class="badge shared">가족 공유</span>'
      : it.src === 'parking' ? '<span class="badge parking">내 기기 · 주차</span>'
        : '<span class="badge local">' + (it.pending ? '전송 대기' : '내 기기') + '</span>';
    const acc = (it.accuracy != null && it.accuracy !== '') ? ' · 저장 오차 ±' + Math.round(it.accuracy) + 'm' : '';
    return `<article class="card" data-key="${esc(itemKey(it))}">
      <div class="top">
        <div class="ic">${ICON(it.category)}</div>
        <div class="body">
          <b class="nm">${esc(it.name)}${badge}</b>
          <div class="sub">${esc(it.category)}${acc}${d != null ? ' · 내 위치에서 ' + fmtDist(d) : ''}</div>
          ${it.memo ? '<p class="memo">' + esc(it.memo) + '</p>' : ''}
        </div>
      </div>
      <div class="row2">
        <button class="btn" data-act="show">지도에서 보기</button>
        <button class="btn dir" data-act="target">🧭 방향 안내</button>
        <a class="btn kakao" href="${navUrls(it).kakao}" target="_blank" rel="noopener">카카오맵</a>
      </div>
    </article>`;
  }).join('');
}
$('#list').addEventListener('click', ev => {
  const card = ev.target.closest('.card'); if (!card) return;
  const it = findItem(card.dataset.key); if (!it) return;
  const act = ev.target.closest('[data-act]');
  if (!act) { selectItem(it, { open: true }); return; }
  if (act.dataset.act === 'show') selectItem(it, { open: true });
  if (act.dataset.act === 'target') { setTarget(it); $('#bearing').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
});

function selectItem(it, opts = {}) {
  map.panTo(new kakao.maps.LatLng(it.lat, it.lng));
  if (map.getLevel() > 5) map.setLevel(4);
  if (opts.open) { setTarget(it); openSheet(it); }
  markSelectedPin();
}

/* ── 저장 (새 위치 / 수정) ── */
function openEditor(lat, lng, opts = {}) {
  const st = editorState;
  st.mode = opts.mode || 'new';
  st.item = opts.item || null;
  st.lat = lat; st.lng = lng;
  st.cat = st.item ? (st.item.category || '기타') : (opts.cat || '기타');
  st.store = st.item ? (st.item.src === 'shared' ? 'shared' : 'local') : 'shared';
  st.accuracy = opts.accuracy != null ? opts.accuracy : null;

  $('#edTitle').textContent = st.mode === 'edit' ? '장소 수정' : '이 위치 저장';
  $('#edCoords').textContent = lat.toFixed(6) + ', ' + lng.toFixed(6) +
    (st.mode === 'new' && myPos ? ' · 내 위치에서 ' + fmtDist(dist(myPos, { lat, lng })) : '');
  $('#edName').value = st.item ? st.item.name : (opts.name || '');
  $('#edMemo').value = st.item ? (st.item.memo || '') : '';
  $('#edCats').innerHTML = CATS.map(c =>
    `<button type="button" data-cat="${esc(c.id)}" class="${c.id === st.cat ? 'on' : ''}">${c.icon} ${esc(c.id)}</button>`).join('');
  $('#edStore').querySelectorAll('button').forEach(b => {
    b.classList.toggle('on', b.dataset.store === st.store);
    b.disabled = st.mode === 'edit';
  });
  $('#edHint').textContent = st.mode === 'edit'
    ? (st.item.src === 'shared' ? '가족 공유 장소입니다. 이름·메모·종류를 고칠 수 있습니다.' : '내 기기에 저장된 장소입니다.')
    : '가족 공유: 가족 누구나 보고 고칠 수 있습니다. 로그인 없이 바로 저장됩니다.';
  $('#editor').hidden = false;
  if (!st.item) setTimeout(() => $('#edName').focus(), 60);
}
$('#edCats').addEventListener('click', ev => {
  const b = ev.target.closest('[data-cat]'); if (!b) return;
  editorState.cat = b.dataset.cat;
  $('#edCats').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
$('#edStore').addEventListener('click', ev => {
  const b = ev.target.closest('[data-store]'); if (!b || b.disabled) return;
  editorState.store = b.dataset.store;
  $('#edStore').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
$('#edCancel').onclick = () => { $('#editor').hidden = true; };
$('#edSave').onclick = () => saveEditor();

async function saveEditor() {
  const st = editorState;
  const name = $('#edName').value.trim() || (st.cat + ' ' + new Date().toLocaleDateString('ko-KR'));
  const memo = $('#edMemo').value.trim();
  const btn = $('#edSave'); btn.disabled = true; btn.textContent = '저장 중…';
  try {
    if (st.mode === 'edit' && st.item) {
      const it = st.item;
      if (it.src === 'shared') {
        const row = await patchShared(it.id, { name, category: st.cat, memo });
        if (row) Object.assign(it, row);
      } else {
        const arr = it.src === 'parking' ? parking : local;
        const found = arr.find(x => x.id === it.id);
        if (found) { found.name = name; found.category = st.cat; found.memo = memo; }
        LSset(it.src === 'parking' ? LS_PARK : LS_LOCAL, arr);
      }
      toast('수정했습니다');
    } else if (st.store === 'local') {
      local.push({
        id: uid(), name, category: st.cat, memo,
        lat: st.lat, lng: st.lng, accuracy: st.accuracy == null ? null : Math.round(st.accuracy),
        createdAt: new Date().toISOString()
      });
      LSset(LS_LOCAL, local);
      toast('이 기기에 저장했습니다');
    } else {
      try {
        const row = await addShared({ name, category: st.cat, memo, lat: st.lat, lng: st.lng, accuracy: st.accuracy });
        if (row) shared.push(row);
        toast('가족 공유에 저장했습니다');
      } catch (e) {
        const pid = uid();
        local.push({
          id: pid, name, category: st.cat, memo, lat: st.lat, lng: st.lng,
          accuracy: st.accuracy == null ? null : Math.round(st.accuracy),
          createdAt: new Date().toISOString(), pending: true
        });
        pending.push({ id: pid, name, category: st.cat, memo, lat: st.lat, lng: st.lng, accuracy: st.accuracy });
        LSset(LS_LOCAL, local); LSset(LS_PENDING, pending);
        toast('서버에 연결하지 못해 기기에 저장했습니다. 연결되면 자동으로 가족 공유에 올립니다.', 4200);
      }
    }
    $('#editor').hidden = true;
    const saved = st.mode === 'edit' && st.item ? st.item : allItems().filter(x => x.name === name)
      .sort((a, b) => dist(a, { lat: st.lat, lng: st.lng }) - dist(b, { lat: st.lat, lng: st.lng }))[0];
    afterChange(st.lat, st.lng, saved);
  } catch (e) {
    toast('저장하지 못했습니다: ' + (e.message || '알 수 없는 오류'), 4000);
  } finally {
    btn.disabled = false; btn.textContent = '저장';
  }
}

function afterChange(lat, lng, item) {
  renderPins(); renderList();
  map.setCenter(new kakao.maps.LatLng(lat, lng));
  if (map.getLevel() > 4) map.setLevel(3);
  const it = item ? (findItem(itemKey(item)) || item) : null;
  if (it) selectItem(it, { open: true });
}

async function removeItem(it) {
  const label = it.src === 'shared' ? '가족 공유에서 삭제할까요? (가족 모두에게서 사라집니다)' : '이 기기에서 삭제할까요?';
  if (!confirm(label)) return;
  try {
    if (it.src === 'shared') {
      shared = shared.filter(x => x.id !== it.id); // 낙관적 반영
      if (target && itemKey(target) === itemKey(it)) clearTarget();
      renderPins(); renderList(); closeSheet();
      await hideShared(it.id);
      toast('삭제했습니다');
    } else {
      if (it.src === 'parking') { parking = parking.filter(x => x.id !== it.id); LSset(LS_PARK, parking); }
      else { local = local.filter(x => x.id !== it.id); LSset(LS_LOCAL, local); }
      pending = pending.filter(p => p.id !== it.id); LSset(LS_PENDING, pending);
      if (target && itemKey(target) === itemKey(it)) clearTarget();
      renderPins(); renderList(); closeSheet();
      toast('삭제했습니다');
    }
  } catch (e) {
    toast('삭제하지 못했습니다: ' + (e.message || ''), 4000);
    loadShared().then(() => { renderPins(); renderList(); }).catch(() => { });
  }
}

/* ── 주차 1탭 저장 ── */
function saveParking() {
  const c = map.getCenter();
  const cLat = c.getLat(), cLng = c.getLng();
  let lat = cLat, lng = cLng, acc = null;
  if (myPos && dist(myPos, { lat: cLat, lng: cLng }) < 80) { lat = myPos.lat; lng = myPos.lng; acc = myPos.accuracy; }
  const same = parking.filter(p => dist(p, { lat, lng }) < 15);
  if (same.length) {
    const keep = confirm('이 근처에 주차 기록이 이미 있습니다.\n새로 하나 더 저장할까요? (취소하면 기존 기록을 엽니다)');
    if (!keep) { const it = { ...same[0], src: 'parking', category: '주차' }; map.setCenter(new kakao.maps.LatLng(it.lat, it.lng)); openSheet(it); return; }
  }
  const now = new Date();
  const it = {
    id: uid(), name: '주차 ' + now.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
    lat, lng, accuracy: acc == null ? null : Math.round(acc), memo: '',
    createdAt: now.toISOString()
  };
  parking.unshift(it); LSset(LS_PARK, parking);
  renderPins(); renderList();
  map.setCenter(new kakao.maps.LatLng(lat, lng));
  const asItem = { ...it, src: 'parking', category: '주차' };
  setTarget(asItem); openSheet(asItem);
  toast('주차 위치를 이 기기에 저장했습니다. 차 위치는 다른 사람에게 공개되지 않습니다.');
}

/* ── 검색 ── */
let placesSvc = null, geocoder = null;
function showResults(rows, note) {
  const box = $('#searchResults');
  if (!rows.length) {
    box.innerHTML = '<div class="empty">' + esc(note || '검색 결과가 없습니다. 지명을 더 자세히 적어 보세요.') + '</div>';
    box.hidden = false; return;
  }
  box.innerHTML = rows.map((r, i) => `<div class="row" data-i="${i}">
      <div><b>${esc(r.name)}</b><span>${esc(r.addr)}</span></div>
    </div>`).join('');
  box.hidden = false;
  box.querySelectorAll('.row').forEach(el => {
    el.onclick = () => {
      const r = rows[+el.dataset.i];
      box.hidden = true;
      map.setCenter(new kakao.maps.LatLng(r.lat, r.lng));
      map.setLevel(3);
      showResultMarker(r.lat, r.lng);
      toast('‘' + r.name + '’ 위치입니다. 저장하려면 [📍 이 위치 저장]을 누르세요.', 3600);
    };
  });
}
function showResultMarker(lat, lng) {
  if (resultOverlay) { resultOverlay.setMap(null); resultOverlay = null; }
  const el = document.createElement('div'); el.className = 'result-pin';
  resultOverlay = new kakao.maps.CustomOverlay({
    position: new kakao.maps.LatLng(lat, lng), content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 6
  });
  resultOverlay.setMap(map);
}
function doSearch(text) {
  const kw = text.trim(); if (!kw) return;
  if (!placesSvc) { placesSvc = new kakao.maps.services.Places(); geocoder = new kakao.maps.services.Geocoder(); }
  placesSvc.keywordSearch(kw, (data, status) => {
    if (status === kakao.maps.services.Status.OK && data.length) {
      showResults(data.slice(0, 8).map(d => ({
        name: d.place_name,
        addr: (d.road_address_name || d.address_name) + (d.phone ? ' · ' + d.phone : ''),
        lat: +d.y, lng: +d.x
      })));
      return;
    }
    geocoder.addressSearch(kw, (rows, st2) => {
      if (st2 === kakao.maps.services.Status.OK && rows.length) {
        showResults(rows.slice(0, 8).map(r => ({
          name: r.road_address ? r.road_address.address_name : r.address_name,
          addr: r.address ? r.address.address_name : '주소 검색 결과',
          lat: +r.y, lng: +r.x
        })));
      } else {
        showResults([], '‘' + kw + '’에 대한 장소·주소 결과가 없습니다.');
      }
    });
  });
}

/* ── 이벤트 연결 ── */
$('#searchForm').addEventListener('submit', ev => { ev.preventDefault(); doSearch($('#q').value); });
$('#q').addEventListener('input', () => { if (!$('#q').value.trim()) $('#searchResults').hidden = true; });
document.addEventListener('click', ev => {
  if (!ev.target.closest('.searchwrap')) { const r = $('#searchResults'); if (r) r.hidden = true; }
});
$('#locateBtn').onclick = () => locate(true);
$('#zoomIn').onclick = () => map && map.setLevel(Math.max(1, map.getLevel() - 1));
$('#zoomOut').onclick = () => map && map.setLevel(Math.min(14, map.getLevel() + 1));
document.querySelectorAll('.maptype button').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.maptype button').forEach(x => x.classList.toggle('on', x === b));
    if (!map) return;
    map.setMapTypeId(b.dataset.type === 'sky' ? kakao.maps.MapTypeId.SKYVIEW : kakao.maps.MapTypeId.ROADMAP);
    toast(b.dataset.type === 'sky' ? '스카이뷰(항공사진)로 보는 중' : '일반지도로 보는 중', 1500);
  };
});
$('#saveCenterBtn').onclick = () => {
  if (!map) return;
  const c = map.getCenter();
  openEditor(c.getLat(), c.getLng(), { accuracy: myPos ? myPos.accuracy : null });
};
$('#parkBtn').onclick = () => { if (map) saveParking(); };
$('#bClear').onclick = () => clearTarget();
$('#tabs').addEventListener('click', ev => {
  const b = ev.target.closest('[data-tab]'); if (!b) return;
  tab = b.dataset.tab;
  $('#tabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  renderList();
});
$('#refreshBtn').onclick = async () => {
  try { await flushPending(); await loadShared(); renderPins(); renderList(); toast('가족 장소를 새로 불러왔습니다'); }
  catch (e) { toast('서버에 연결하지 못했습니다. 저장된 장소는 그대로 보입니다.', 3600); }
};
$('#editor').addEventListener('click', ev => { if (ev.target.id === 'editor') $('#editor').hidden = true; });

/* ── 전송 대기분 재전송 ── */
async function flushPending() {
  if (!pending.length) return;
  const left = [];
  for (const p of pending) {
    try {
      const row = await addShared(p);
      if (row) {
        shared.push(row);
        local = local.filter(x => x.id !== p.id);
      }
    } catch (e) { left.push(p); }
  }
  pending = left;
  LSset(LS_PENDING, pending); LSset(LS_LOCAL, local);
}

/* ── 시작 ── */
function boot() {
  initMap();
  renderList();
  updateBearing();
  loadShared()
    .then(() => { renderPins(); renderList(); updateGpsLine(); })
    .catch(() => {
      sharedErr = 'offline';
      toast('가족 공유 장소를 불러오지 못했습니다. 내 기기 장소는 그대로 쓸 수 있습니다.', 4200);
      renderPins(); renderList();
    })
    .finally(() => { flushPending().then(() => { renderPins(); renderList(); }).catch(() => { }); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
}
kakao.maps.load(boot);
