/* App quản lý tiến độ làm mẫu: chạy hoàn toàn trên trình duyệt, dữ liệu ở Supabase. */
(function () {
  'use strict';
  const C = window.APP_CONFIG;
  const APP_VERSION = '23/12b';
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY);
  const STAGES = [['rap', 'Rập'], ['cat', 'Cắt'], ['theu', 'Thêu'], ['in', 'In'], ['may', 'May'], ['hoan_thanh', 'Đăng định mức']];
  const STAGE_NAME = Object.fromEntries(STAGES);
  const ROLE_NAME = { admin: 'Quản lý', designer: 'Designer', sale: 'Sale' };
  const REQ_NAME = { unlock: 'Mở khoá công đoạn', points: 'Đổi điểm', start_date: 'Đổi ngày bắt đầu', expected_date: 'Đổi ngày dự kiến trả' };
  const REQ_STATUS = { pending: ['Chờ duyệt', 'warn'], approved: ['Đã duyệt', 'ok'], rejected: ['Không duyệt', 'bad'], cancelled: ['Đã huỷ', ''] };

  const S = { me: null, profiles: [], cats: [], settings: {}, samples: [], stages: {}, requests: [], notifs: [], tab: null,
    filter: { q: '', designer: '', sale: '', state: 'dang_lam', cat: '' }, reportMonth: null };

  // ---------- tiện ích ----------
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VN = 'Asia/Ho_Chi_Minh';
  function vnDate(ts) { // -> yyyy-mm-dd theo giờ Việt Nam
    if (!ts) return '';
    return new Intl.DateTimeFormat('en-CA', { timeZone: VN, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
  }
  const todayVN = () => vnDate(new Date());
  function fmtD(d) { if (!d) return ''; const [y, m, dd] = d.slice(0, 10).split('-'); return `${dd}/${m}/${y}`; }
  function fmtTs(ts) {
    if (!ts) return '';
    return new Intl.DateTimeFormat('vi-VN', { timeZone: VN, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
  }
  const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const num = (v) => (v == null || v === '' ? '' : String(Number(v)));
  const fmtNum = (v) => (Math.round(Number(v || 0) * 100) / 100).toLocaleString('vi-VN');
  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), bad ? 6000 : 3000);
  }
  function errMsg(e) {
    const m = e?.message || String(e);
    if (/Invalid login credentials/i.test(m)) return 'Sai tên đăng nhập hoặc mật khẩu';
    if (/banned/i.test(m)) return 'Tài khoản đã bị khoá. Liên hệ quản lý.';
    return m;
  }
  async function run(p) { const { data, error } = await p; if (error) throw error; return data; }
  // Máy chủ chỉ trả tối đa 1000 dòng mỗi lần, nên đọc từng trang cho tới hết
  async function fetchAll(make) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const d = await run(make().range(from, from + 999));
      out.push(...d);
      if (d.length < 1000) return out;
    }
  }
  // Chặn bấm 2 lần khi đang gửi lên máy chủ
  let busy = false;
  async function once(fn) {
    if (busy) return;
    busy = true;
    try { await fn(); } finally { busy = false; }
  }
  function openModal(html) { $('#modal-box').innerHTML = html; $('#modal').classList.remove('hidden'); }
  function closeModal() { $('#modal').classList.add('hidden'); $('#modal-box').innerHTML = ''; }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  const isAdmin = () => S.me?.role === 'admin';
  const isDesigner = () => S.me?.role === 'designer';
  const userName = (id) => S.profiles.find((p) => p.id === id)?.full_name || '';
  const catOf = (id) => S.cats.find((c) => c.id === id);
  const defaultDed = () => Number(S.settings.late_deduction_default ?? 0.5);

  // ---------- tính toán ----------
  function stagesFor(s) { return STAGES.filter(([k]) => (k !== 'theu' || s.has_theu) && (k !== 'in' || s.has_in)); }
  function daysLeft(s) { if (s.actual_at || !s.expected_date || s.paused) return null; return dayDiff(s.expected_date, todayVN()); }
  function isLate(s) { return !!(s.actual_at && s.expected_date && vnDate(s.actual_at) > s.expected_date); }
  function deduction(s) { return isLate(s) ? Number(s.late_deduction ?? defaultDed()) : 0; }
  function netPoints(s) { return Math.max(0, Number(s.points || 0) - deduction(s)); }
  function stateOf(s) { if (s.actual_at) return 'xong'; if (s.paused) return 'tam_ngung'; return 'dang_lam'; }
  function dueTag(s) {
    if (s.actual_at) return isLate(s) ? '<span class="tag bad">Xong, trễ</span>' : '<span class="tag ok">Đã xong</span>';
    if (s.paused) return '<span class="tag">Tạm ngưng</span>';
    const d = daysLeft(s);
    if (d === null) return '<span class="tag">Chưa có hạn</span>';
    if (d < 0) return `<span class="tag bad">Quá hạn ${-d} ngày</span>`;
    if (d === 0) return '<span class="tag bad">Hạn hôm nay</span>';
    if (d <= 3) return `<span class="tag warn">Còn ${d} ngày</span>`;
    return `<span class="tag info">Còn ${d} ngày</span>`;
  }
  function chips(s) {
    const st = S.stages[s.id] || {};
    return '<div class="chips">' + stagesFor(s).map(([k, n]) => `<span class="chip ${st[k]?.done_at ? 'done' : ''}">${n}</span>`).join('') + '</div>';
  }

  // Dòng gọn cho điện thoại
  const SHORT = { rap: 'Rập', cat: 'Cắt', theu: 'Thêu', in: 'In', may: 'May', hoan_thanh: 'Định mức' };
  const noPhieu = (s) => !s.actual_at && !s.paused && !S.hasPhieu?.has(s.id);
  const phieuTag = (s) => (noPhieu(s) ? ' <span class="tag warn">Chưa có phiếu</span>' : '');
  function mRow(s) {
    const st = S.stages[s.id] || {};
    const cat = catOf(s.category_id)?.name || s.old_category || '';
    const des = !isDesigner() && s.designer_id ? userName(s.designer_id) : '';
    const saleDes = [s.sale_name, des].filter(Boolean).join(' → ');
    const info = [s.customer, saleDes, cat, fmtNum(s.points) + 'đ'].filter(Boolean).map(esc).join(' · ');
    return `<div class="mrow" data-id="${s.id}">
      <div class="l1"><b>${esc(s.product_name)}</b> <span class="muted small">#${s.id}</span>${s.status ? ` <span class="tag">${esc(s.status)}</span>` : ''}${phieuTag(s)}</div>
      <div class="l2">${info}</div>
      <div class="l3">${dueTag(s)}${s.expected_date && !s.actual_at ? ` <span class="muted small">${fmtD(s.expected_date)}</span>` : ''}
        <span class="dots">${stagesFor(s).map(([k]) => `<span class="dot ${st[k]?.done_at ? 'done' : ''}">${SHORT[k]}</span>`).join('')}</span></div></div>`;
  }

  // ---------- tải dữ liệu ----------
  async function loadAll() {
    const [profiles, cats, settings, samples, stages, requests, notifs, sales, phieu] = await Promise.all([
      run(sb.from('profiles').select('*').order('full_name')),
      run(sb.from('categories').select('*').order('sort')),
      run(sb.from('settings').select('*')),
      fetchAll(() => sb.from('samples').select('*').order('id', { ascending: false })),
      fetchAll(() => sb.from('sample_stages').select('*').order('sample_id').order('stage')),
      fetchAll(() => sb.from('requests').select('*').order('requested_at', { ascending: false })),
      run(sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(100)),
      run(sb.from('sales').select('*').order('sort')),
      fetchAll(() => sb.from('sample_files').select('sample_id').eq('stage', 'phieu').order('id')),
    ]);
    S.hasPhieu = new Set(phieu.map((x) => x.sample_id));
    S.sales = sales;
    S.profiles = profiles; S.cats = cats; S.samples = samples; S.requests = requests; S.notifs = notifs;
    S.settings = Object.fromEntries(settings.map((x) => [x.key, x.value]));
    S.stages = {};
    for (const st of stages) (S.stages[st.sample_id] ||= {})[st.stage] = st;
  }
  async function refresh() { try { await loadAll(); render(); } catch (e) { toast(errMsg(e), true); } }

  // ---------- đăng nhập ----------
  async function start() {
    const { data } = await sb.auth.getSession();
    if (!data.session) return showLogin();
    const prof = await sb.from('profiles').select('*').eq('id', data.session.user.id).maybeSingle();
    if (!prof.data || !prof.data.active) { await sb.auth.signOut({ scope: 'local' }); return showLogin('Tài khoản chưa được cấp quyền hoặc đã bị khoá'); }
    S.me = prof.data;
    S.tab = isAdmin() ? 'tong_quan' : isDesigner() ? 'mau' : 'mau';
    await refresh();
    setInterval(pollNotifs, 60000);
    // Tự tải lại dữ liệu khi quay lại app, và mỗi 3 phút nếu đang mở app mà không mở hộp thoại nào
    let last = Date.now();
    const soft = () => {
      if (document.visibilityState !== 'visible' || busy || !$('#modal').classList.contains('hidden')) return;
      if (Date.now() - last < 60000) return;
      last = Date.now(); refresh();
    };
    document.addEventListener('visibilitychange', soft);
    setInterval(() => { if (Date.now() - last >= 180000) soft(); }, 30000);
  }
  async function pollNotifs() {
    try { S.notifs = await run(sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(100)); renderTop(); } catch (_) {}
  }

  async function showLogin(msg) {
    $('#app').innerHTML = `<div class="login">
      <h1>Tiến độ làm mẫu</h1><div class="muted small">Đăng nhập bằng tên và mật khẩu quản lý cấp cho bạn</div>
      <form id="f-login">
        <label>Tên đăng nhập</label><input type="text" id="l-user" autocomplete="username" autocapitalize="none" required>
        <label>Mật khẩu</label><input type="password" id="l-pass" autocomplete="current-password" required>
        <div class="err" id="l-err">${esc(msg || '')}</div>
        <button class="btn primary" style="width:100%;margin-top:6px">Đăng nhập</button>
      </form>
      <div id="bootstrap"></div>
      <div class="muted small" style="text-align:center;margin-top:14px">Phiên bản ${APP_VERSION}</div>
    </div>`;
    $('#f-login').onsubmit = async (e) => {
      e.preventDefault();
      const u = $('#l-user').value.trim().toLowerCase();
      $('#l-err').textContent = 'Đang đăng nhập...';
      const { error } = await sb.auth.signInWithPassword({ email: `${u}@${C.USER_DOMAIN}`, password: $('#l-pass').value });
      if (error) { $('#l-err').textContent = errMsg(error); return; }
      location.reload();
    };
    // Lần đầu: chưa có quản lý nào thì cho tạo tài khoản quản lý
    try {
      const st = await callPublicFn({ action: 'status' });
      if (st.has_admin === false) {
        $('#bootstrap').innerHTML = `<hr style="margin:20px 0;border:none;border-top:1px solid var(--line)">
          <b>Tạo tài khoản quản lý lần đầu</b>
          <div class="muted small">Chưa có tài khoản quản lý nào. Tên đăng nhập sẽ là <b>admin</b>. Bạn tự đặt mật khẩu ở đây.</div>
          <form id="f-boot">
            <label>Họ tên hiển thị</label><input type="text" id="b-name" value="Quản lý">
            <label>Mật khẩu (ít nhất 6 ký tự)</label><input type="password" id="b-pass" autocomplete="new-password" required>
            <label>Nhập lại mật khẩu</label><input type="password" id="b-pass2" autocomplete="new-password" required>
            <div class="err" id="b-err"></div>
            <button class="btn ok" style="width:100%">Tạo tài khoản admin</button>
          </form>`;
        $('#f-boot').onsubmit = async (e) => {
          e.preventDefault();
          if ($('#b-pass').value !== $('#b-pass2').value) { $('#b-err').textContent = 'Hai mật khẩu không giống nhau'; return; }
          const r2 = await callPublicFn({ action: 'bootstrap', full_name: $('#b-name').value, password: $('#b-pass').value });
          if (r2.error) { $('#b-err').textContent = r2.error; return; }
          $('#bootstrap').innerHTML = '<div class="tag ok" style="margin-top:14px">Đã tạo. Đăng nhập với tên admin và mật khẩu vừa đặt.</div>';
          $('#l-user').value = 'admin';
        };
      }
    } catch (_) { /* không sao, chỉ ẩn phần tạo admin */ }
  }
  // Gọi hàm máy chủ khi chưa đăng nhập: chỉ gửi khoá công khai ở header apikey
  async function callPublicFn(body) {
    const r = await fetch(`${C.SUPABASE_URL}/functions/v1/admin-users`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: C.SUPABASE_KEY }, body: JSON.stringify(body),
    });
    let d = {}; try { d = await r.json(); } catch (_) {}
    if (!r.ok && !d.error) d.error = 'Lỗi máy chủ (' + r.status + ')';
    return d;
  }
  async function readFnError(err) {
    try { const b = await err.context.json(); return b.error || err.message; } catch (_) { return err.message; }
  }
  async function callFn(name, body) {
    const r = await sb.functions.invoke(name, { body });
    if (r.error) throw new Error(await readFnError(r.error));
    if (r.data?.error) throw new Error(r.data.error);
    return r.data;
  }
  async function callAdminFn(body) {
    const r = await sb.functions.invoke('admin-users', { body });
    if (r.error) throw new Error(await readFnError(r.error));
    if (r.data?.error) throw new Error(r.data.error);
    return r.data;
  }

  // ---------- khung ----------
  function tabsFor() {
    const pend = S.requests.filter((r) => r.status === 'pending').length;
    if (isAdmin()) return [['tong_quan', 'Tổng quan'], ['mau', 'Danh sách mẫu'], ['canh_bao', 'Cảnh báo hạn'],
      ['yeu_cau', 'Duyệt yêu cầu' + (pend ? ` <span class="count">${pend}</span>` : '')], ['xep_hang', 'Xếp hạng'], ['bao_cao', 'Báo cáo tháng'],
      ['tai_khoan', 'Tài khoản'], ['cai_dat', 'Cài đặt']];
    if (isDesigner()) return [['mau', 'Mẫu của tôi'], ['canh_bao', 'Cảnh báo hạn'], ['yeu_cau', 'Yêu cầu của tôi'], ['xep_hang', 'Xếp hạng'], ['bao_cao', 'Điểm của tôi']];
    return [['mau', 'Danh sách mẫu'], ['canh_bao', 'Cảnh báo hạn'], ['xep_hang', 'Xếp hạng'], ['bao_cao', 'Báo cáo tháng']];
  }
  function renderTop() {
    const unread = S.notifs.filter((n) => !n.read).length;
    const b = $('#bell'); if (b) b.innerHTML = `Thông báo${unread ? ` <span class="count">${unread}</span>` : ''}`;
  }
  function render() {
    $('#app').innerHTML = `
      <div class="top"><div class="top-in">
        <span class="brand">Tiến độ làm mẫu</span>
        <span class="muted small who">${esc(S.me.full_name)} · ${ROLE_NAME[S.me.role]}</span>
        <span class="right"></span>
        <button class="btn sm bell" id="bell"></button>
        <button class="btn sm" id="btn-pass"><span class="hide-m">Đổi mật khẩu</span><span class="show-m">Mật khẩu</span></button>
        <button class="btn sm" id="btn-out">Thoát</button>
      </div>
      <div class="tabs">${tabsFor().map(([k, n]) => `<button class="tab ${S.tab === k ? 'active' : ''}" data-tab="${k}">${n}</button>`).join('')}</div></div>
      <div class="main" id="view"></div>
      <div class="muted small no-print" style="text-align:center;padding:6px 0 14px">Phiên bản ${APP_VERSION}</div>`;
    renderTop();
    const at = document.querySelector('.tab.active'); if (at && at.scrollIntoView) at.scrollIntoView({ inline: 'center', block: 'nearest' });
    $('#btn-out').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); };
    $('#btn-pass').onclick = changeMyPassword;
    $('#bell').onclick = showNotifs;
    document.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; render(); }));
    const v = $('#view');
    ({ tong_quan: viewOverview, mau: viewSamples, canh_bao: viewAlerts, yeu_cau: viewRequests, xep_hang: viewRanking, bao_cao: viewReport,
      tai_khoan: viewAccounts, cai_dat: viewSettings }[S.tab] || viewSamples)(v);
  }

  function changeMyPassword() {
    openModal(`<h3>Đổi mật khẩu của bạn</h3>
      <label>Mật khẩu hiện tại</label><input type="password" id="p0" autocomplete="current-password">
      <label>Mật khẩu mới (ít nhất 6 ký tự)</label><input type="password" id="p1" autocomplete="new-password">
      <label>Nhập lại</label><input type="password" id="p2" autocomplete="new-password">
      <div class="err" id="p-err"></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="p-ok">Lưu</button><button class="btn" id="p-x">Huỷ</button></div>`);
    $('#p-x').onclick = closeModal;
    $('#p-ok').onclick = async () => {
      if ($('#p1').value.length < 6) return ($('#p-err').textContent = 'Mật khẩu cần ít nhất 6 ký tự');
      if ($('#p1').value !== $('#p2').value) return ($('#p-err').textContent = 'Hai mật khẩu không giống nhau');
      if ($('#p1').value === $('#p0').value) return ($('#p-err').textContent = 'Mật khẩu mới phải khác mật khẩu hiện tại');
      $('#p-err').textContent = 'Đang kiểm tra...';
      const chk = await sb.auth.signInWithPassword({ email: `${S.me.username}@${C.USER_DOMAIN}`, password: $('#p0').value });
      if (chk.error) return ($('#p-err').textContent = 'Mật khẩu hiện tại không đúng');
      const { error } = await sb.auth.updateUser({ password: $('#p1').value });
      if (error) return ($('#p-err').textContent = errMsg(error));
      closeModal(); toast('Đã đổi mật khẩu');
    };
  }

  async function showNotifs() {
    openModal(`<div class="row"><h3 class="grow" style="margin:0">Thông báo</h3>
      <button class="btn sm" id="n-read">Đánh dấu đã đọc hết</button><button class="btn sm" id="n-x">Đóng</button></div>
      <div style="margin-top:8px">${S.notifs.length ? S.notifs.map((n) => `<div class="notif ${n.read ? '' : 'unread'}">
        ${esc(n.message)}<div class="muted small">${fmtTs(n.created_at)} ${n.sample_id ? `· <button class="link" data-open="${n.sample_id}">Xem mẫu</button>` : ''}</div></div>`).join('')
        : '<div class="muted">Chưa có thông báo</div>'}</div>`);
    $('#n-x').onclick = closeModal;
    $('#n-read').onclick = async () => { await sb.rpc('mark_all_read'); await pollNotifs(); closeModal(); };
    document.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => openSample(Number(b.dataset.open))));
  }

  // ---------- Tổng quan (quản lý) ----------
  function viewOverview(v) {
    const open = S.samples.filter((s) => stateOf(s) === 'dang_lam');
    const over = open.filter((s) => daysLeft(s) !== null && daysLeft(s) < 0);
    const soon = open.filter((s) => daysLeft(s) !== null && daysLeft(s) >= 0 && daysLeft(s) <= 3);
    const noDue = open.filter((s) => !s.expected_date);
    const pend = S.requests.filter((r) => r.status === 'pending');
    const designers = S.profiles.filter((p) => p.role === 'designer' && p.active);
    const month = S.ovMonth || todayVN().slice(0, 7);
    v.innerHTML = `<div class="stats">
      <div class="stat" data-go="mau"><span class="muted small">Đang làm</span><b>${open.length}</b></div>
      <div class="stat bad" data-go="canh_bao"><span class="muted small">Quá hạn</span><b>${over.length}</b></div>
      <div class="stat warn" data-go="canh_bao"><span class="muted small">Còn 0-3 ngày</span><b>${soon.length}</b></div>
      <div class="stat" data-go="mau"><span class="muted small">Chưa có ngày trả</span><b>${noDue.length}</b></div>
      <div class="stat warn" data-go="yeu_cau"><span class="muted small">Yêu cầu chờ duyệt</span><b>${pend.length}</b></div>
    </div>
    <div class="card"><div class="row"><h2 class="grow" style="margin:0">Theo designer</h2>
      <label style="margin:0">Tháng hoàn thành</label><input type="month" id="ov-month" value="${month}" style="width:auto"></div>
      <div class="scroll" style="margin-top:8px"><table class="tbl"><thead><tr>
      <th>Designer</th><th class="num">Đang làm</th><th class="num">Quá hạn</th><th class="num">Còn 0-3 ngày</th><th class="num">Chưa nhận</th><th class="num">Xong tháng ${month.slice(5)}/${month.slice(0, 4)}</th></tr></thead><tbody>
      ${designers.map((d) => {
        const mine = open.filter((s) => s.designer_id === d.id);
        const doneM = S.samples.filter((s) => s.designer_id === d.id && s.actual_at && vnDate(s.actual_at).startsWith(month)).length;
        return `<tr class="click" data-des="${d.id}"><td>${esc(d.full_name)}</td><td class="num">${mine.length}</td>
          <td class="num">${mine.filter((s) => daysLeft(s) !== null && daysLeft(s) < 0).length}</td>
          <td class="num">${mine.filter((s) => daysLeft(s) !== null && daysLeft(s) >= 0 && daysLeft(s) <= 3).length}</td>
          <td class="num">${mine.filter((s) => !s.accepted_at && s.source !== 'import').length}</td><td class="num">${doneM}</td></tr>`;
      }).join('')}
    </tbody></table></div></div>`;
    $('#ov-month').onchange = (e) => { S.ovMonth = e.target.value || todayVN().slice(0, 7); viewOverview(v); };
    v.querySelectorAll('[data-go]').forEach((x) => (x.onclick = () => { S.tab = x.dataset.go; render(); }));
    v.querySelectorAll('[data-des]').forEach((x) => (x.onclick = () => { S.filter.designer = x.dataset.des; S.filter.state = 'dang_lam'; S.tab = 'mau'; render(); }));
  }

  // ---------- Danh sách mẫu ----------
  function filtered() {
    const f = S.filter, q = f.q.trim().toLowerCase();
    return S.samples.filter((s) => {
      if (f.state === 'chua_phieu') { if (!noPhieu(s)) return false; }
      else if (f.state && f.state !== 'tat_ca' && stateOf(s) !== f.state) return false;
      if (f.designer && s.designer_id !== f.designer) return false;
      if (f.sale && (f.sale === '__none' ? !!s.sale_name : s.sale_name !== f.sale)) return false;
      if (f.cat && String(s.category_id) !== f.cat) return false;
      if (q && ![s.id, s.product_name, s.customer, s.sale_name, s.status, s.old_category].join(' ').toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => {
      const da = daysLeft(a), db = daysLeft(b);
      if (stateOf(a) === 'dang_lam' && stateOf(b) === 'dang_lam') return (da ?? 9999) - (db ?? 9999) || b.id - a.id;
      return b.id - a.id;
    });
  }
  function viewSamples(v) {
    const f = S.filter;
    const designers = S.profiles.filter((p) => p.role === 'designer');
    const saleNames = [...new Set([...S.sales.map((x) => x.name), ...S.samples.map((x) => x.sale_name).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'vi'));
    if (f.sale && f.sale !== '__none' && !saleNames.includes(f.sale)) f.sale = '';
    v.innerHTML = `<div class="card no-print"><div class="row">
       <input type="text" id="f-q" class="grow fq" style="min-width:180px;width:auto" placeholder="Tìm tên sản phẩm, khách, sale, mã..." value="${esc(f.q)}">
      ${!isDesigner() ? `<select id="f-des" class="fsel" style="width:auto"><option value="">Tất cả designer</option>${designers.map((d) => `<option value="${d.id}" ${f.designer === d.id ? 'selected' : ''}>${esc(d.full_name)}</option>`).join('')}</select>` : ''}
      <select id="f-sale" class="fsel" style="width:auto"><option value="">Tất cả sale</option>${saleNames.map((n) => `<option value="${esc(n)}" ${f.sale === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}${S.samples.some((x) => !x.sale_name) ? `<option value="__none" ${f.sale === '__none' ? 'selected' : ''}>(chưa có sale)</option>` : ''}</select>
      <select id="f-state" class="fsel" style="width:auto">${[['dang_lam', 'Đang làm'], ['xong', 'Đã xong'], ['tam_ngung', 'Tạm ngưng'], ['chua_phieu', 'Chưa có phiếu'], ['tat_ca', 'Tất cả']].map(([k, n]) => `<option value="${k}" ${f.state === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <select id="f-cat" class="fsel" style="width:auto"><option value="">Mọi loại mẫu</option>${S.cats.map((c) => `<option value="${c.id}" ${f.cat === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      ${isAdmin() ? '<button class="btn primary" id="btn-new">+ Thêm mẫu</button>' : ''}
      <button class="btn" id="btn-reload">Tải lại</button>
    </div></div>
    <div class="card"><div id="list"></div></div>`;
    const draw = () => {
      const rows = filtered();
      $('#list').innerHTML = `<div class="muted small" style="margin-bottom:6px">${rows.length} mẫu</div>
        <div class="mob">${rows.slice(0, 500).map(mRow).join('')}</div>
        <div class="scroll desk"><table class="tbl cards"><thead><tr><th>Mã</th><th>Tên sản phẩm</th><th>Khách / Sale</th><th>Loại</th>
        ${!isDesigner() ? '<th>Designer</th>' : ''}<th>Bắt đầu làm</th><th>Dự kiến trả</th><th>Hạn</th><th>Công đoạn</th><th class="num">Điểm</th></tr></thead><tbody>
        ${rows.slice(0, 500).map((s) => `<tr class="click" data-id="${s.id}">
          <td data-l="Mã">#${s.id}</td>
          <td data-l="Tên SP" class="full"><b>${esc(s.product_name)}</b>${s.status ? ` <span class="tag">${esc(s.status)}</span>` : ''}${!s.accepted_at && !s.actual_at && s.designer_id && s.source !== 'import' ? ' <span class="tag info">Chưa nhận</span>' : ''}${phieuTag(s)}</td>
          <td data-l="Khách / Sale">${esc(s.customer)}${s.sale_name ? `<div class="muted small">${esc(s.sale_name)}</div>` : ''}</td>
          <td data-l="Loại">${esc(catOf(s.category_id)?.name || s.old_category || '')}</td>
          ${!isDesigner() ? `<td data-l="Designer">${esc(userName(s.designer_id))}</td>` : ''}
          <td data-l="Bắt đầu làm">${fmtD(s.start_date) || '<span class="muted">—</span>'}</td>
          <td data-l="Dự kiến trả">${fmtD(s.expected_date)}</td>
          <td data-l="Hạn">${dueTag(s)}</td>
          <td data-l="Công đoạn" class="full">${chips(s)}</td>
          <td data-l="Điểm" class="num">${fmtNum(s.points)}</td></tr>`).join('')}
        </tbody></table></div>${rows.length > 500 ? '<div class="muted small">Đang hiện 500 mẫu đầu, hãy lọc thêm.</div>' : ''}`;
      $('#list').querySelectorAll('[data-id]').forEach((r) => (r.onclick = () => openSample(Number(r.dataset.id))));
    };
    draw();
    $('#f-q').oninput = (e) => { f.q = e.target.value; draw(); };
    if ($('#f-des')) $('#f-des').onchange = (e) => { f.designer = e.target.value; draw(); };
    $('#f-sale').onchange = (e) => { f.sale = e.target.value; draw(); };
    $('#f-state').onchange = (e) => { f.state = e.target.value; draw(); };
    $('#f-cat').onchange = (e) => { f.cat = e.target.value; draw(); };
    $('#btn-reload').onclick = refresh;
    if ($('#btn-new')) $('#btn-new').onclick = () => editSample(null);
  }

  // ---------- Đăng định mức ----------
  const DM_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
  const dmMime = (f) => (Object.values(DM_MIME).includes(f.type) ? f.type : DM_MIME[(f.name.split('.').pop() || '').toLowerCase()] || '');
  const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  function readB64(f) {
    return new Promise((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1] || '');
      r.onerror = () => fail(new Error('Không đọc được file ' + f.name));
      r.readAsDataURL(f);
    });
  }
  function dmCheck(files) {
    if (!files.length) return 'Chọn ít nhất 1 file định mức';
    if (files.length > 3) return 'Tối đa 3 file mỗi lần';
    for (const f of files) {
      if (!dmMime(f)) return `File "${f.name}" không phải hình JPG, PNG hoặc PDF`;
      if (f.size > 10 * 1048576) return `File "${f.name}" lớn hơn 10 MB`;
      if (!f.size) return `File "${f.name}" trống`;
    }
    return '';
  }
  const PH_MIME = { ...DM_MIME, xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword' };
  const phMime = (f) => (Object.values(PH_MIME).includes(f.type) ? f.type : PH_MIME[(f.name.split('.').pop() || '').toLowerCase()] || '');
  async function sendToDrive(kind, s, files, mimeOf) {
    const t = await callFn('dinh-muc', { action: 'ticket', kind, sample_id: s.id });
    const data = await Promise.all(files.map(readB64));
    const r = await fetch(t.url, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ticket: t.ticket, files: files.map((f, i) => ({ name: f.name, mime: mimeOf(f), data: data[i] })) }),
    });
    let d = null;
    try { d = await r.json(); } catch (_) {}
    if (!d) throw new Error('Google Drive không trả lời đúng. Báo quản lý kiểm tra phần cài đặt lưu file lên Drive.');
    if (d.error) throw new Error(d.error);
    return d;
  }
  const driveErr = (e) => (errMsg(e) === 'Failed to fetch' ? 'Không gửi được file. Kiểm tra mạng hoặc báo quản lý kiểm tra phần cài đặt lưu file lên Drive.' : errMsg(e));
  function uploadPhieu(s) {
    openModal(`<h3>Phiếu yêu cầu · #${s.id} ${esc(s.product_name)}</h3>
      <div class="small">Chọn 1 đến 3 file: hình, PDF, Excel hoặc Word, mỗi file tối đa 10 MB. File được lưu vào thư mục phiếu yêu cầu trên Google Drive, designer của mẫu sẽ nhận thông báo.</div>
      <input type="file" id="ph-files" accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf,.xlsx,.xls,.docx,.doc" multiple style="margin-top:12px">
      <div id="ph-list" style="margin-top:6px"></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="ph-ok">Tải phiếu lên</button><button class="btn" id="ph-x">Huỷ</button></div>`);
    const check = (files) => {
      if (!files.length) return 'Chọn ít nhất 1 file phiếu';
      if (files.length > 3) return 'Tối đa 3 file mỗi lần';
      for (const f of files) {
        if (!phMime(f)) return `File "${f.name}" không phải hình, PDF, Excel hoặc Word`;
        if (f.size > 10 * 1048576) return `File "${f.name}" lớn hơn 10 MB`;
        if (!f.size) return `File "${f.name}" trống`;
      }
      return '';
    };
    $('#ph-x').onclick = () => openSample(s.id);
    $('#ph-files').onchange = () => {
      const files = [...$('#ph-files').files]; const bad = check(files);
      $('#ph-list').innerHTML = files.map((f) => `<div class="small">${esc(f.name)} <span class="muted">· ${fmtSize(f.size)}</span></div>`).join('') +
        (bad && files.length ? `<div class="small" style="color:var(--bad,#c0392b)">${esc(bad)}</div>` : '');
    };
    $('#ph-ok').onclick = () => once(async () => {
      const files = [...$('#ph-files').files]; const bad = check(files);
      if (bad) return toast(bad, true);
      const btn = $('#ph-ok'); btn.disabled = true; btn.textContent = 'Đang tải lên...';
      try {
        await sendToDrive('phieu', s, files, phMime);
        toast('Đã tải phiếu yêu cầu');
        await loadAll(); render(); openSample(s.id);
      } catch (e) {
        toast(driveErr(e), true);
        if ($('#ph-ok')) { btn.disabled = false; btn.textContent = 'Tải phiếu lên'; }
      }
    });
  }
  function uploadDinhMuc(s) {
    const st = S.stages[s.id] || {};
    const missing = stagesFor(s).filter(([x]) => x !== 'hoan_thanh' && !st[x]?.done_at).map(([, n]) => n);
    openModal(`<h3>Đăng định mức · #${s.id} ${esc(s.product_name)}</h3>
      <div class="small">Chọn 1 đến 3 file: hình JPG, PNG hoặc PDF, mỗi file tối đa 10 MB. File được lưu vào Google Drive của quản lý.</div>
      <div class="small" style="margin-top:6px"><b>Đăng xong là mẫu tính hoàn thành và công đoạn bị khoá.</b> Gửi sai thì bấm "Xin mở khoá" để gửi lại.</div>
      ${missing.length ? `<div style="margin-top:8px"><span class="tag warn">Lưu ý: chưa cập nhật ${esc(missing.join(', '))}</span></div>` : ''}
      <input type="file" id="dm-files" accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf" multiple style="margin-top:12px">
      <div id="dm-list" style="margin-top:6px"></div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="dm-ok">Đăng định mức</button><button class="btn" id="dm-x">Huỷ</button></div>`);
    $('#dm-x').onclick = () => openSample(s.id);
    $('#dm-files').onchange = () => {
      const files = [...$('#dm-files').files];
      const bad = dmCheck(files);
      $('#dm-list').innerHTML = files.map((f) => `<div class="small">${esc(f.name)} <span class="muted">· ${fmtSize(f.size)}</span></div>`).join('') +
        (bad && files.length ? `<div class="small" style="color:var(--bad,#c0392b)">${esc(bad)}</div>` : '');
    };
    $('#dm-ok').onclick = () => once(async () => {
      const files = [...$('#dm-files').files];
      const bad = dmCheck(files);
      if (bad) return toast(bad, true);
      if (!confirm(`Đăng ${files.length} file định mức cho mẫu #${s.id}?\nĐăng xong mẫu tính hoàn thành và công đoạn bị khoá.` +
        (missing.length ? `\n\nLưu ý: chưa cập nhật ${missing.join(', ')}.` : ''))) return;
      const btn = $('#dm-ok'); btn.disabled = true; btn.textContent = 'Đang tải lên...';
      try {
        await sendToDrive('dinh_muc', s, files, dmMime);
        toast('Đã đăng định mức, mẫu đã hoàn thành');
        await loadAll(); render(); openSample(s.id);
      } catch (e) {
        toast(driveErr(e), true);
        if ($('#dm-ok')) { btn.disabled = false; btn.textContent = 'Đăng định mức'; }
      }
    });
  }

  // ---------- Chi tiết mẫu ----------
  async function openSample(id) {
    const s = S.samples.find((x) => x.id === id);
    if (!s) return toast('Không tìm thấy mẫu', true);
    const st = S.stages[id] || {};
    const mine = s.designer_id === S.me.id;
    const reqs = S.requests.filter((r) => r.sample_id === id);
    const pendingUnlock = (stage) => reqs.some((r) => r.kind === 'unlock' && r.stage === stage && r.status === 'pending');
    const pointsUsed = reqs.filter((r) => r.kind === 'points' && r.status !== 'cancelled').length;
    const cat = catOf(s.category_id);
    let files = [];
    try { files = await run(sb.from('sample_files').select('*').eq('sample_id', id).order('uploaded_at')); } catch (_) {}
    const linksOf = (stage) => files.filter((f) => f.stage === stage && /^https:\/\/drive\.google\.com\//.test(f.url)).map((f) =>
      `<div class="small"><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a> <span class="muted">· lần ${f.attempt} · ${esc(userName(f.uploaded_by) || '')} · ${fmtTs(f.uploaded_at)}</span></div>`).join('');
    const fileLinks = linksOf('hoan_thanh');
    const phieuLinks = linksOf('phieu');
    const canPhieu = (S.me.role === 'sale' || isAdmin());

    const stageRows = stagesFor(s).map(([k, n]) => {
      const x = st[k];
      let right = '';
      const dm = k === 'hoan_thanh';
      if (x?.done_at && x.locked) {
        right = '<span class="tag">Đã khoá</span>';
        if (mine && !s.paused) right += pendingUnlock(k) ? ' <span class="tag warn">Đang xin mở khoá</span>' : ` <button class="btn sm" data-unlockreq="${k}">Xin mở khoá</button>`;
        if (isAdmin()) right += ` <button class="btn sm danger" data-unlock="${k}">Mở khoá</button>`;
      } else if (x?.done_at && !x.locked) {
        right = '<span class="tag warn">Đã mở khoá, được cập nhật lại 1 lần</span>';
        if (mine && !s.paused) right += dm ? ` <button class="btn sm ok" data-dm="1">Đăng lại định mức</button>` : ` <button class="btn sm ok" data-submit="${k}">Cập nhật lại</button>`;
      } else if (mine && !s.paused) {
        right = dm ? `<button class="btn sm ok" data-dm="1">Đăng định mức</button>` : `<button class="btn sm ok" data-submit="${k}">Cập nhật xong</button>`;
      } else right = '<span class="muted small">Chưa xong</span>';
      return `<div class="stage"><span class="name">${n}</span>
        <span class="when">${x?.done_at ? `${fmtTs(x.done_at)}${x.unlock_count ? ` <span class="muted small">(đã mở khoá ${x.unlock_count} lần)</span>` : ''}` : '<span class="muted">—</span>'}</span>
        <span>${right}</span></div>${dm && fileLinks ? `<div class="dm-files">${fileLinks}</div>` : ''}`;
    }).join('');

    openModal(`<div class="row"><h3 class="grow" style="margin:0">#${s.id} · ${esc(s.product_name)}</h3>
        ${isAdmin() ? '<button class="btn sm" id="d-edit">Sửa</button>' : ''}<button class="btn sm" id="d-x">Đóng</button></div>
      <div style="margin:8px 0">${dueTag(s)} ${s.status ? `<span class="tag">${esc(s.status)}</span>` : ''} ${s.paused ? `<span class="tag">Tạm ngưng${s.paused_reason ? ': ' + esc(s.paused_reason) : ''}</span>` : ''}</div>
      <div class="info">
        <div>Khách hàng</div><div>${esc(s.customer)}</div>
        <div>Sale</div><div>${esc(s.sale_name)}</div>
        <div>Loại mẫu</div><div>${esc(cat?.name || '')}${s.old_category ? ` <span class="muted small">(file cũ: ${esc(s.old_category)})</span>` : ''}</div>
        <div>Designer</div><div>${esc(userName(s.designer_id)) || '<span class="muted">Chưa giao</span>'}</div>
        <div>Ngày yêu cầu</div><div>${fmtD(s.request_date)}</div>
        <div>Ngày cần mẫu</div><div>${fmtD(s.need_date)}</div>
        <div>Ngày bắt đầu</div><div>${fmtD(s.start_date)}</div>
        <div>Ngày dự kiến trả</div><div><b>${fmtD(s.expected_date) || '—'}</b></div>
        <div>Nhận mẫu lúc</div><div>${s.accepted_at ? fmtTs(s.accepted_at) : (mine && !s.actual_at ? '<button class="btn sm primary" id="d-accept">Nhận mẫu</button>' : '—')}</div>
        <div>Hoàn thành lúc</div><div>${fmtTs(s.actual_at) || '—'}${isLate(s) ? ' <span class="tag bad">Trễ</span>' : ''}</div>
        <div>Điểm</div><div><b>${fmtNum(s.points)}</b>${s.actual_at ? ` · thực nhận <b>${fmtNum(netPoints(s))}</b>${deduction(s) ? ` (trừ ${fmtNum(deduction(s))} vì trễ)` : ''}` : ''}</div>
      </div>
      ${mine ? `<div class="row" style="margin-top:12px">
        <button class="btn sm" id="d-points" ${pointsUsed >= 2 ? 'disabled' : ''}>Đề xuất đổi điểm (còn ${Math.max(0, 2 - pointsUsed)} lần)</button>
        <button class="btn sm" id="d-date">Đề xuất đổi ngày</button></div>` : ''}
      <h4 style="margin:16px 0 4px">Phiếu yêu cầu</h4>
      ${phieuLinks ? `<div class="dm-files">${phieuLinks}</div>` : '<div class="muted small">Chưa có phiếu yêu cầu.</div>'}
      ${canPhieu ? `<button class="btn sm" id="d-phieu" style="margin-top:6px">${phieuLinks ? 'Tải thêm phiếu' : 'Tải phiếu yêu cầu'}</button>` : ''}
      <h4 style="margin:16px 0 4px">Công đoạn</h4>
      <div class="muted small">Bấm "Cập nhật xong" thì hệ thống ghi giờ và khoá công đoạn đó. Cập nhật sai thì bấm "Xin mở khoá" để quản lý mở lại 1 lần. Công đoạn cuối: đăng hình hoặc PDF định mức là mẫu hoàn thành.</div>
      ${stageRows}
      <div class="grid2" style="margin-top:10px">
        <div><label>NVL yêu cầu</label><textarea id="d-nvl" ${mine || isAdmin() ? '' : 'disabled'}>${esc(s.nvl)}</textarea></div>
        <div><label>Ghi chú</label><textarea id="d-note" ${mine || isAdmin() ? '' : 'disabled'}>${esc(s.note)}</textarea></div>
      </div>
      ${mine || isAdmin() ? '<button class="btn sm" id="d-save" style="margin-top:6px">Lưu NVL và ghi chú</button>' : ''}
      ${reqs.length ? `<h4 style="margin:16px 0 4px">Yêu cầu</h4>${reqs.map(reqLine).join('')}` : ''}
      <h4 style="margin:16px 0 4px"><button class="link" id="d-hist">Xem lịch sử thay đổi</button></h4><div id="d-histbox"></div>`);

    $('#d-x').onclick = closeModal;
    if ($('#d-edit')) $('#d-edit').onclick = () => editSample(s);
    if ($('#d-accept')) $('#d-accept').onclick = async () => {
      if (!confirm('Nhận mẫu này? Ngày bắt đầu làm mẫu sẽ được đặt là hôm nay.')) return;
      await once(async () => { try { await run(sb.rpc('accept_sample', { p_sample: id })); toast('Đã nhận mẫu, ngày bắt đầu là hôm nay'); await loadAll(); render(); openSample(id); } catch (e) { toast(errMsg(e), true); } });
    };
    document.querySelectorAll('[data-dm]').forEach((b) => (b.onclick = () => uploadDinhMuc(s)));
    if ($('#d-phieu')) $('#d-phieu').onclick = () => uploadPhieu(s);
    document.querySelectorAll('[data-submit]').forEach((b) => (b.onclick = async () => {
      const k = b.dataset.submit;
      const missing = k === 'hoan_thanh' ? stagesFor(s).filter(([x]) => x !== 'hoan_thanh' && !st[x]?.done_at).map(([, n]) => n) : [];
      if (!confirm(`Xác nhận đã xong công đoạn ${STAGE_NAME[k]}?\nSau khi cập nhật, công đoạn sẽ bị khoá và không sửa được.` +
        (missing.length ? `\n\nLưu ý: chưa cập nhật ${missing.join(', ')}.` : ''))) return;
      await once(async () => {
        try { await run(sb.rpc('submit_stage', { p_sample: id, p_stage: k })); toast(`Đã ghi nhận ${STAGE_NAME[k]}`); await loadAll(); render(); openSample(id); }
        catch (e) { toast(errMsg(e), true); }
      });
    }));
    document.querySelectorAll('[data-unlockreq]').forEach((b) => (b.onclick = () => requestForm(s, 'unlock', b.dataset.unlockreq)));
    document.querySelectorAll('[data-unlock]').forEach((b) => (b.onclick = async () => {
      const note = prompt(`Mở khoá công đoạn ${STAGE_NAME[b.dataset.unlock]} cho designer cập nhật lại 1 lần. Ghi chú (không bắt buộc):`, '');
      if (note === null) return;
      try { await run(sb.rpc('admin_unlock_stage', { p_sample: id, p_stage: b.dataset.unlock, p_note: note })); toast('Đã mở khoá'); await loadAll(); render(); openSample(id); }
      catch (e) { toast(errMsg(e), true); }
    }));
    if ($('#d-points')) $('#d-points').onclick = () => requestForm(s, 'points');
    if ($('#d-date')) $('#d-date').onclick = () => requestForm(s, 'date');
    if ($('#d-save')) $('#d-save').onclick = async () => {
      try { await run(sb.rpc('update_notes', { p_sample: id, p_nvl: $('#d-nvl').value, p_note: $('#d-note').value })); toast('Đã lưu'); await loadAll(); }
      catch (e) { toast(errMsg(e), true); }
    };
    bindReqButtons(() => openSample(id));
    $('#d-hist').onclick = async () => {
      const h = await run(sb.from('history').select('*').eq('sample_id', id).order('at', { ascending: false }).limit(200));
      $('#d-histbox').innerHTML = h.length ? h.map(histLine).join('') : '<div class="muted small">Chưa có</div>';
    };
  }

  const FIELD_NAME = { product_name: 'Tên SP', customer: 'Khách hàng', sale_name: 'Sale', status: 'Tình trạng', category_id: 'Loại mẫu',
    designer_id: 'Designer', request_date: 'Ngày yêu cầu', need_date: 'Ngày cần mẫu', start_date: 'Ngày bắt đầu', expected_date: 'Ngày dự kiến trả',
    has_theu: 'Có thêu', has_in: 'Có in', points: 'Điểm', late_deduction: 'Mức trừ trễ', paused: 'Tạm ngưng', paused_reason: 'Lý do tạm ngưng',
    nvl: 'NVL', note: 'Ghi chú', actual_at: 'Hoàn thành lúc', accepted_at: 'Nhận mẫu lúc', old_category: 'Loại cũ' };
  function showVal(k, v) {
    if (v == null || v === '') return '(trống)';
    if (k === 'designer_id') return userName(v) || v;
    if (k === 'category_id') return catOf(v)?.name || v;
    if (/_date$/.test(k)) return fmtD(v);
    if (/_at$/.test(k)) return fmtTs(v);
    if (typeof v === 'boolean') return v ? 'Có' : 'Không';
    return v;
  }
  function histLine(h) {
    const d = h.detail || {};
    let text = '';
    if (h.action === 'tao_mau') text = 'Tạo mẫu';
    else if (h.action === 'nhan_mau') text = 'Nhận mẫu' + (d.ngay_bat_dau ? `, ngày bắt đầu đặt thành ${fmtD(d.ngay_bat_dau)}${d.ngay_bat_dau_cu ? ` (trước đó ${fmtD(d.ngay_bat_dau_cu)})` : ''}` : '');
    else if (h.action === 'cap_nhat_cong_doan') text = `Cập nhật ${STAGE_NAME[d.cong_doan] || d.cong_doan}${d.lan_truoc ? ` (lần trước: ${fmtTs(d.lan_truoc)})` : ''}`;
    else if (h.action === 'gui_yeu_cau') text = `Gửi yêu cầu ${REQ_NAME[d.loai] || d.loai}${d.cong_doan ? ' ' + (STAGE_NAME[d.cong_doan] || '') : ''}${d.gia_tri ? ': ' + d.gia_tri : ''}. Lý do: ${d.ly_do || ''}`;
    else if (h.action === 'duyet_yeu_cau' || h.action === 'tu_choi_yeu_cau') text = `${h.action === 'duyet_yeu_cau' ? 'Duyệt' : 'Không duyệt'} yêu cầu ${REQ_NAME[d.loai] || d.loai}${d.ghi_chu ? '. Ghi chú: ' + d.ghi_chu : ''}`;
    else if (h.action === 'tai_phieu') text = `Tải ${d.so_file || ''} file phiếu yêu cầu (lần ${d.lan || 1})`;
    else if (h.action === 'mo_khoa') text = `Mở khoá ${STAGE_NAME[d.cong_doan] || d.cong_doan}${d.ghi_chu ? '. Ghi chú: ' + d.ghi_chu : ''}`;
    else if (h.action === 'sua_mau') text = 'Sửa: ' + Object.entries(d).map(([k, x]) => `${FIELD_NAME[k] || k}: ${showVal(k, x.cu)} → ${showVal(k, x.moi)}`).join('; ');
    else text = h.action;
    return `<div class="notif small"><span class="muted">${fmtTs(h.at)} · ${esc(h.actor_name)}</span><br>${esc(text)}</div>`;
  }

  function reqLine(r) {
    const s = S.samples.find((x) => x.id === r.sample_id);
    const [stName, cls] = REQ_STATUS[r.status];
    let what = REQ_NAME[r.kind];
    if (r.kind === 'unlock') what += ' ' + STAGE_NAME[r.stage];
    if (r.kind === 'points') what += `: ${num(r.old_value)} → ${num(r.new_value)}${r.phase ? ` (lúc ${r.phase === 'nhan' ? 'nhận mẫu' : 'xong mẫu'})` : ''}`;
    if (r.kind === 'start_date' || r.kind === 'expected_date') what += `: ${fmtD(r.old_value) || '(trống)'} → ${fmtD(r.new_value)}`;
    const actions = r.status === 'pending'
      ? (isAdmin() ? `<button class="btn sm ok" data-approve="${r.id}">Duyệt</button> <button class="btn sm danger" data-reject="${r.id}">Không duyệt</button>`
        : r.requested_by === S.me.id ? `<button class="btn sm" data-cancel="${r.id}">Huỷ</button>` : '') : '';
    return `<div class="notif"><div class="row"><span class="grow"><b>${esc(what)}</b> <span class="tag ${cls}">${stName}</span></span>${actions}</div>
      <div class="small">${s ? `<button class="link" data-open="${s.id}">#${s.id} ${esc(s.product_name)}</button> · ` : ''}${esc(userName(r.requested_by))} · ${fmtTs(r.requested_at)}</div>
      <div class="small">Lý do: ${esc(r.reason)}</div>
      ${r.decision_note ? `<div class="small muted">Quản lý ghi: ${esc(r.decision_note)}</div>` : ''}</div>`;
  }
  function bindReqButtons(after) {
    document.querySelectorAll('[data-approve]').forEach((b) => (b.onclick = () => decide(Number(b.dataset.approve), true, after)));
    document.querySelectorAll('[data-reject]').forEach((b) => (b.onclick = () => decide(Number(b.dataset.reject), false, after)));
    document.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = async () => {
      try { await run(sb.rpc('cancel_request', { p_id: Number(b.dataset.cancel) })); toast('Đã huỷ yêu cầu'); await loadAll(); render(); after && after(); }
      catch (e) { toast(errMsg(e), true); }
    }));
    document.querySelectorAll('#modal [data-open], #view [data-open]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openSample(Number(b.dataset.open)); }));
  }
  async function decide(id, approve, after) {
    const r = S.requests.find((x) => x.id === id);
    let value = null;
    if (approve && r.kind === 'points') {
      value = prompt('Số điểm duyệt (có thể sửa lại):', num(r.new_value));
      if (value === null) return;
    }
    const note = prompt(approve ? 'Ghi chú khi duyệt (không bắt buộc):' : 'Lý do không duyệt (không bắt buộc):', '');
    if (note === null) return;
    await once(async () => {
      try { await run(sb.rpc('decide_request', { p_id: id, p_approve: approve, p_note: note, p_value: value })); toast(approve ? 'Đã duyệt' : 'Đã từ chối'); }
      catch (e) { toast(errMsg(e), true); }
      await loadAll(); render(); after && after();
    });
  }

  function requestForm(s, kind, stage) {
    let body = '';
    if (kind === 'unlock') body = `<div>Xin mở khoá công đoạn <b>${STAGE_NAME[stage]}</b> để cập nhật lại.</div>`;
    if (kind === 'points') body = `<label>Số điểm đề xuất (hiện tại ${fmtNum(s.points)})</label><input type="number" step="0.05" min="0" id="r-val">`;
    if (kind === 'date') body = `<label>Đổi ngày nào</label><select id="r-kind"><option value="expected_date">Ngày dự kiến trả (hiện ${fmtD(s.expected_date) || 'trống'})</option>
      <option value="start_date">Ngày bắt đầu (hiện ${fmtD(s.start_date) || 'trống'})</option></select>
      <label>Ngày mới</label><input type="date" id="r-val">`;
    openModal(`<h3>Gửi yêu cầu cho quản lý</h3><div class="muted small">#${s.id} · ${esc(s.product_name)}</div>
      ${body}<label>Lý do</label><textarea id="r-reason" placeholder="Bắt buộc"></textarea><div class="err" id="r-err"></div>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="r-ok">Gửi</button><button class="btn" id="r-x">Quay lại</button></div>`);
    $('#r-x').onclick = () => openSample(s.id);
    $('#r-ok').onclick = async () => {
      const k = kind === 'date' ? $('#r-kind').value : kind;
      const val = $('#r-val') ? $('#r-val').value : null;
      if (kind !== 'unlock' && !val) return ($('#r-err').textContent = 'Vui lòng nhập giá trị');
      if (!$('#r-reason').value.trim()) return ($('#r-err').textContent = 'Vui lòng ghi lý do');
      try {
        await run(sb.rpc('create_request', { p_sample: s.id, p_kind: k, p_stage: stage || null, p_new: val, p_reason: $('#r-reason').value }));
        toast('Đã gửi yêu cầu, chờ quản lý duyệt'); await loadAll(); render(); openSample(s.id);
      } catch (e) { $('#r-err').textContent = errMsg(e); }
    };
  }

  // ---------- Thêm / sửa mẫu (quản lý) ----------
  function editSample(s) {
    const isNew = !s;
    s = s || { status: 'Mới', has_theu: true, has_in: true, points: '', paused: false };
    const designers = S.profiles.filter((p) => p.role === 'designer' && (p.active || p.id === s.designer_id));
    const statuses = S.settings.status_options || ['Mới'];
    const dateIn = (id, v) => `<input type="date" id="${id}" value="${esc(v || '')}">`;
    openModal(`<h3>${isNew ? 'Thêm mẫu mới' : `Sửa mẫu #${s.id}`}</h3>
      <label>Tên sản phẩm *</label><input type="text" id="e-name" value="${esc(s.product_name)}">
      <div class="grid3">
        <div><label>Khách hàng</label><input type="text" id="e-cus" value="${esc(s.customer)}"></div>
        <div><label>Sale</label><select id="e-sale"><option value="">-- chọn --</option>${[...new Set(S.sales.map((x) => x.name).concat(s.sale_name ? [s.sale_name] : []))].map((n) => `<option value="${esc(n)}" ${n === s.sale_name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        <div><label>Tình trạng</label><input type="text" id="e-status" value="${esc(s.status)}" list="status-list"></div>
      </div>
      <datalist id="status-list">${statuses.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="grid3">
        <div><label>Loại mẫu</label><select id="e-cat"><option value="">-- chọn --</option>${S.cats.filter((c) => c.active || c.id === s.category_id).map((c) => `<option value="${c.id}" ${c.id === s.category_id ? 'selected' : ''}>${esc(c.name)} (${num(c.default_points)}${c.max_points ? '-' + num(c.max_points) : ''} điểm)</option>`).join('')}</select></div>
        <div><label>Điểm</label><input type="number" step="0.05" min="0" id="e-points" value="${esc(num(s.points))}"><div class="muted small" id="e-hint"></div></div>
        <div><label>Designer phụ trách</label><select id="e-des"><option value="">-- chưa giao --</option>${designers.map((d) => `<option value="${d.id}" ${d.id === s.designer_id ? 'selected' : ''}>${esc(d.full_name)}</option>`).join('')}</select></div>
      </div>
      <div class="grid2">
        <div><label>Ngày yêu cầu</label>${dateIn('e-req', s.request_date)}</div>
        <div><label>Ngày cần mẫu</label>${dateIn('e-need', s.need_date)}</div>
        <div><label>Ngày bắt đầu</label>${dateIn('e-start', s.start_date)}</div>
        <div><label>Ngày dự kiến trả</label>${dateIn('e-exp', s.expected_date)}</div>
      </div>
      <div class="row" style="margin-top:12px">
        <label class="row" style="margin:0;color:var(--text)"><input type="checkbox" id="e-theu" ${s.has_theu ? 'checked' : ''}> Có công đoạn Thêu</label>
        <label class="row" style="margin:0;color:var(--text)"><input type="checkbox" id="e-in" ${s.has_in ? 'checked' : ''}> Có công đoạn In</label>
        <label class="row" style="margin:0;color:var(--text)"><input type="checkbox" id="e-paused" ${s.paused ? 'checked' : ''}> Tạm ngưng</label>
      </div>
      <div class="grid2">
        <div><label>Lý do tạm ngưng</label><input type="text" id="e-preason" value="${esc(s.paused_reason)}"></div>
        <div><label>Mức trừ khi trễ (để trống = mặc định ${fmtNum(defaultDed())})</label><input type="number" step="0.05" min="0" id="e-ded" value="${esc(num(s.late_deduction))}"></div>
      </div>
      <div class="grid2">
        <div><label>NVL yêu cầu</label><textarea id="e-nvl">${esc(s.nvl)}</textarea></div>
        <div><label>Ghi chú</label><textarea id="e-note">${esc(s.note)}</textarea></div>
      </div>
      <div class="err" id="e-err"></div>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="e-ok">${isNew ? 'Tạo mẫu' : 'Lưu'}</button>
        <button class="btn" id="e-x">Huỷ</button>${!isNew ? '<button class="btn danger right" id="e-del">Xoá mẫu</button>' : ''}</div>`);
    const hint = () => {
      const c = catOf(Number($('#e-cat').value));
      $('#e-hint').textContent = c ? `Mặc định ${num(c.default_points)}${c.min_points != null && c.max_points != null ? `, khoảng ${num(c.min_points)}-${num(c.max_points)}` : ''}` : '';
    };
    hint();
    $('#e-cat').onchange = () => { const c = catOf(Number($('#e-cat').value)); if (c) $('#e-points').value = num(c.default_points); hint(); };
    $('#e-x').onclick = () => (isNew ? closeModal() : openSample(s.id));
    $('#e-ok').onclick = async () => {
      const rec = {
        product_name: $('#e-name').value.trim(), customer: $('#e-cus').value.trim() || null, sale_name: $('#e-sale').value.trim() || null,
        status: $('#e-status').value.trim() || null, category_id: Number($('#e-cat').value) || null,
        points: Number($('#e-points').value || 0), designer_id: $('#e-des').value || null,
        request_date: $('#e-req').value || null, need_date: $('#e-need').value || null, start_date: $('#e-start').value || null,
        expected_date: $('#e-exp').value || null, has_theu: $('#e-theu').checked, has_in: $('#e-in').checked,
        paused: $('#e-paused').checked, paused_reason: $('#e-preason').value.trim() || null,
        late_deduction: $('#e-ded').value === '' ? null : Number($('#e-ded').value),
        nvl: $('#e-nvl').value || null, note: $('#e-note').value || null,
      };
      if (!rec.product_name) return ($('#e-err').textContent = 'Vui lòng nhập tên sản phẩm');
      try {
        let id = s.id;
        if (isNew) id = (await run(sb.from('samples').insert(rec).select('id').single())).id;
        else await run(sb.from('samples').update(rec).eq('id', s.id));
        toast(isNew ? 'Đã tạo mẫu' : 'Đã lưu'); await loadAll(); render(); openSample(id);
      } catch (e) { $('#e-err').textContent = errMsg(e); }
    };
    if ($('#e-del')) $('#e-del').onclick = async () => {
      if (!confirm(`Xoá hẳn mẫu #${s.id} "${s.product_name}"? Lịch sử công đoạn của mẫu này cũng bị xoá.`)) return;
      try { await run(sb.from('samples').delete().eq('id', s.id)); toast('Đã xoá mẫu'); closeModal(); await loadAll(); render(); }
      catch (e) { $('#e-err').textContent = errMsg(e); }
    };
  }

  // ---------- Cảnh báo hạn ----------
  function viewAlerts(v) {
    const open = S.samples.filter((s) => stateOf(s) === 'dang_lam' && daysLeft(s) !== null && daysLeft(s) <= 3);
    const groups = [['Quá hạn', (d) => d < 0, 'bad'], ['Hạn hôm nay', (d) => d === 0, 'bad'], ['Còn 1 ngày', (d) => d === 1, 'warn'],
      ['Còn 2 ngày', (d) => d === 2, 'warn'], ['Còn 3 ngày', (d) => d === 3, 'warn']];
    v.innerHTML = `<div class="muted small" style="margin-bottom:8px">Tính theo ngày dự kiến trả, đếm cả thứ Bảy, Chủ nhật và ngày lễ. Mẫu tạm ngưng không hiện ở đây.</div>` +
      groups.map(([name, fn, cls]) => {
        const list = open.filter((s) => fn(daysLeft(s))).sort((a, b) => daysLeft(a) - daysLeft(b));
        return `<div class="card"><h2>${name} <span class="tag ${cls}">${list.length}</span></h2>
          ${list.length ? `<div class="mob">${list.map(mRow).join('')}</div><div class="scroll desk"><table class="tbl cards"><tbody>${list.map((s) => `<tr class="click" data-id="${s.id}">
            <td data-l="Mã">#${s.id}</td><td data-l="Tên SP" class="full"><b>${esc(s.product_name)}</b></td>
            ${!isDesigner() ? `<td data-l="Designer">${esc(userName(s.designer_id))}</td>` : ''}
            <td data-l="Dự kiến trả">${fmtD(s.expected_date)}</td><td data-l="Hạn">${dueTag(s)}</td><td data-l="Công đoạn" class="full">${chips(s)}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="muted small">Không có</div>'}</div>`;
      }).join('');
    v.querySelectorAll('[data-id]').forEach((r) => (r.onclick = () => openSample(Number(r.dataset.id))));
  }

  // ---------- Yêu cầu ----------
  function viewRequests(v) {
    const list = isAdmin() ? S.requests : S.requests.filter((r) => r.requested_by === S.me.id);
    const pend = list.filter((r) => r.status === 'pending');
    const done = list.filter((r) => r.status !== 'pending').slice(0, 100);
    v.innerHTML = `<div class="card"><h2>Đang chờ duyệt (${pend.length})</h2>${pend.length ? pend.map(reqLine).join('') : '<div class="muted small">Không có yêu cầu nào</div>'}</div>
      <div class="card"><h2>Đã xử lý gần đây</h2>${done.length ? done.map(reqLine).join('') : '<div class="muted small">Chưa có</div>'}</div>`;
    bindReqButtons(null);
  }

  // ---------- Bảng xếp hạng (mọi người đều xem được) ----------
  async function viewRanking(v) {
    const month = S.rankMonth || todayVN().slice(0, 7);
    const [y, m] = month.split('-');
    v.innerHTML = `<div class="card no-print"><div class="row"><label style="margin:0">Tháng</label>
      <input type="month" id="k-month" value="${month}" style="width:auto">
      <span class="muted small">Xếp theo điểm thực nhận (đã trừ điểm trễ) của các mẫu hoàn thành trong tháng.</span></div></div>
      <div class="card"><h2>Bảng xếp hạng tháng ${m}/${y}</h2><div id="k-list" class="muted">Đang tải...</div></div>`;
    $('#k-month').onchange = (e) => { S.rankMonth = e.target.value; viewRanking(v); };
    let rows;
    try { rows = await run(sb.rpc('leaderboard', { p_month: month })); }
    catch (e) { $('#k-list').textContent = errMsg(e); return; }
    const medal = { 1: ['Top 1', '#fde68a', '#92400e'], 2: ['Top 2', '#e5e7eb', '#374151'], 3: ['Top 3', '#fed7aa', '#9a3412'] };
    $('#k-list').className = '';
    $('#k-list').innerHTML = rows.length ? `<div class="mob">${rows.map((r) => {
        const net = Number(r.diem_thuc); const md = net > 0 ? medal[r.hang] : null; const me = r.designer_id === S.me.id;
        return `<div class="mrow rk" style="${md ? `background:${md[1]}40` : ''}${me ? ';border-color:var(--primary)' : ''}">
          <span class="rk-b" style="${md ? `background:${md[1]};color:${md[2]}` : ''}">${md ? md[0] : (net > 0 ? '#' + r.hang : '—')}</span>
          <div class="grow"><b>${esc(r.full_name)}</b>${me ? ' <span class="tag info">Bạn</span>' : ''}
            <div class="l2">${r.so_mau} mẫu xong · ${r.so_tre} trễ${Number(r.diem_tru) ? ` · trừ ${fmtNum(r.diem_tru)}` : ''}</div></div>
          <div class="rk-p">${fmtNum(net)}<span>điểm</span></div></div>`;
      }).join('')}</div>
      <div class="scroll desk"><table class="tbl cards"><thead><tr><th>Hạng</th><th>Designer</th>
      <th class="num">Số mẫu xong</th><th class="num">Tổng điểm</th><th class="num">Mẫu trễ</th><th class="num">Điểm trừ</th><th class="num">Điểm thực nhận</th></tr></thead><tbody>
      ${rows.map((r) => {
        const md = Number(r.diem_thuc) > 0 ? medal[r.hang] : null;
        const me = r.designer_id === S.me.id;
        return `<tr style="${md ? `background:${md[1]}33` : ''}${me ? ';outline:2px solid var(--primary)' : ''}">
          <td data-l="Hạng">${md ? `<span class="tag" style="background:${md[1]};color:${md[2]};font-weight:700">${md[0]}</span>` : (Number(r.diem_thuc) > 0 ? r.hang : '<span class="muted">—</span>')}</td>
          <td data-l="Designer"><b>${esc(r.full_name)}</b>${me ? ' <span class="tag info">Bạn</span>' : ''}</td>
          <td data-l="Số mẫu xong" class="num">${r.so_mau}</td><td data-l="Tổng điểm" class="num">${fmtNum(r.tong_diem)}</td>
          <td data-l="Mẫu trễ" class="num">${r.so_tre}</td><td data-l="Điểm trừ" class="num">${fmtNum(r.diem_tru)}</td>
          <td data-l="Điểm thực nhận" class="num"><b>${fmtNum(r.diem_thuc)}</b></td></tr>`;
      }).join('')}</tbody></table></div>` : '<div class="muted">Chưa có designer nào</div>';
  }

  // ---------- Báo cáo tháng ----------
  function reportData(month) {
    let rows = S.samples.filter((s) => s.actual_at && vnDate(s.actual_at).startsWith(month));
    if (isDesigner()) rows = rows.filter((s) => s.designer_id === S.me.id);
    const byDes = new Map();
    for (const s of rows) {
      const k = s.designer_id || '';
      const d = byDes.get(k) || { name: userName(k) || '(chưa giao)', count: 0, points: 0, late: 0, ded: 0, net: 0, cats: {} };
      d.count++; d.points += Number(s.points || 0); d.ded += deduction(s); d.net += netPoints(s); if (isLate(s)) d.late++;
      const cn = catOf(s.category_id)?.name || 'Chưa phân loại';
      const c = d.cats[cn] || (d.cats[cn] = { count: 0, net: 0 }); c.count++; c.net += netPoints(s);
      byDes.set(k, d);
    }
    const desList = [...byDes.values()].sort((a, b) => b.net - a.net);
    const catNames = [...new Set(desList.flatMap((d) => Object.keys(d.cats)))];
    return { rows, desList, catNames };
  }
  function viewReport(v) {
    const month = S.reportMonth || todayVN().slice(0, 7);
    const { rows, desList, catNames } = reportData(month);
    const [y, m] = month.split('-');
    const tot = desList.reduce((a, d) => ({ count: a.count + d.count, points: a.points + d.points, late: a.late + d.late, ded: a.ded + d.ded, net: a.net + d.net }), { count: 0, points: 0, late: 0, ded: 0, net: 0 });
    v.innerHTML = `<div class="card no-print"><div class="row">
        <label style="margin:0">Tháng</label><input type="month" id="r-month" value="${month}" style="width:auto">
        <button class="btn" id="r-xlsx">Xuất Excel</button><button class="btn" id="r-pdf">In / lưu PDF (A4)</button>
        <span class="muted small">Tính theo ngày hoàn thành thực tế. Mẫu trễ bị trừ theo mức của từng mẫu (mặc định ${fmtNum(defaultDed())}).</span></div></div>
      <div class="print-only"><h2>BÁO CÁO ĐIỂM LÀM MẪU THÁNG ${m}/${y}</h2><div class="small">In lúc ${fmtTs(new Date().toISOString())}</div></div>
      <div class="card"><h2>Tổng hợp theo designer, tháng ${m}/${y}</h2><div class="scroll"><table class="tbl"><thead><tr>
        <th>Designer</th><th class="num">Số mẫu</th><th class="num">Tổng điểm</th><th class="num">Mẫu trễ</th><th class="num">Điểm trừ</th><th class="num">Điểm thực nhận</th></tr></thead><tbody>
        ${desList.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${d.count}</td><td class="num">${fmtNum(d.points)}</td><td class="num">${d.late}</td><td class="num">${fmtNum(d.ded)}</td><td class="num"><b>${fmtNum(d.net)}</b></td></tr>`).join('')}
        <tr><td><b>Tổng</b></td><td class="num"><b>${tot.count}</b></td><td class="num"><b>${fmtNum(tot.points)}</b></td><td class="num"><b>${tot.late}</b></td><td class="num"><b>${fmtNum(tot.ded)}</b></td><td class="num"><b>${fmtNum(tot.net)}</b></td></tr>
      </tbody></table></div></div>
      <div class="card"><h2>Theo loại mẫu (số mẫu / điểm thực nhận)</h2><div class="scroll"><table class="tbl"><thead><tr><th>Designer</th>
        ${catNames.map((c) => `<th class="num">${esc(c)}</th>`).join('')}</tr></thead><tbody>
        ${desList.map((d) => `<tr><td>${esc(d.name)}</td>${catNames.map((c) => `<td class="num">${d.cats[c] ? `${d.cats[c].count} / ${fmtNum(d.cats[c].net)}` : ''}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div></div>
      <div class="card"><h2>Chi tiết ${rows.length} mẫu</h2><div class="scroll"><table class="tbl"><thead><tr><th>Mã</th><th>Tên sản phẩm</th><th>Designer</th><th>Loại</th>
        <th>Dự kiến trả</th><th>Hoàn thành</th><th class="num">Điểm</th><th class="num">Trừ</th><th class="num">Thực nhận</th></tr></thead><tbody>
        ${rows.sort((a, b) => (userName(a.designer_id) + a.actual_at).localeCompare(userName(b.designer_id) + b.actual_at)).map((s) => `<tr>
          <td>#${s.id}</td><td>${esc(s.product_name)}</td><td>${esc(userName(s.designer_id))}</td><td>${esc(catOf(s.category_id)?.name || '')}</td>
          <td>${fmtD(s.expected_date)}</td><td>${fmtTs(s.actual_at)}${isLate(s) ? ' <span class="tag bad">Trễ</span>' : ''}</td>
          <td class="num">${fmtNum(s.points)}</td><td class="num">${deduction(s) ? fmtNum(deduction(s)) : ''}</td><td class="num">${fmtNum(netPoints(s))}</td></tr>`).join('')}
      </tbody></table></div></div>`;
    $('#r-month').onchange = (e) => { S.reportMonth = e.target.value; render(); };
    $('#r-pdf').onclick = () => window.print();
    $('#r-xlsx').onclick = async () => {
      if (!window.XLSX) {
        toast('Đang chuẩn bị file Excel...');
        try { await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'); }
        catch (_) { return toast('Không tải được thư viện Excel, kiểm tra mạng rồi thử lại', true); }
      }
      const wb = XLSX.utils.book_new();
      const sum = [['Designer', 'Số mẫu', 'Tổng điểm', 'Mẫu trễ', 'Điểm trừ', 'Điểm thực nhận']]
        .concat(desList.map((d) => [d.name, d.count, r2(d.points), d.late, r2(d.ded), r2(d.net)]))
        .concat([['Tổng', tot.count, r2(tot.points), tot.late, r2(tot.ded), r2(tot.net)]]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), 'Tổng hợp');
      const byCat = [['Designer'].concat(catNames.flatMap((c) => [c + ' (số mẫu)', c + ' (điểm)']))]
        .concat(desList.map((d) => [d.name].concat(catNames.flatMap((c) => [d.cats[c]?.count || 0, r2(d.cats[c]?.net || 0)]))));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(byCat), 'Theo loại mẫu');
      const det = [['Mã', 'Tên sản phẩm', 'Khách hàng', 'Sale', 'Designer', 'Loại', 'Ngày dự kiến trả', 'Hoàn thành lúc', 'Trễ', 'Điểm', 'Điểm trừ', 'Điểm thực nhận']]
        .concat(rows.map((s) => [s.id, s.product_name, s.customer || '', s.sale_name || '', userName(s.designer_id), catOf(s.category_id)?.name || '',
          fmtD(s.expected_date), fmtTs(s.actual_at), isLate(s) ? 'TRỄ' : '', r2(s.points), r2(deduction(s)), r2(netPoints(s))]));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(det), 'Chi tiết');
      XLSX.writeFile(wb, `bao-cao-diem-${month}.xlsx`);
    };
  }
  const r2 = (x) => Math.round(Number(x || 0) * 100) / 100;
  function loadScript(src) {
    return new Promise((ok, fail) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = fail; document.head.appendChild(el); });
  }

  // ---------- Tài khoản (quản lý) ----------
  const accSorted = () => [...S.profiles].sort((a, b) => (b.active - a.active) || (a.role > b.role ? 1 : a.role < b.role ? -1 : 0) || a.full_name.localeCompare(b.full_name));
  function viewAccounts(v) {
    v.innerHTML = `<div class="card"><div class="row"><h2 class="grow" style="margin:0">Tài khoản</h2><button class="btn primary" id="a-new">+ Tạo tài khoản</button></div>
      <div class="muted small" style="margin:6px 0">Người dùng đăng nhập bằng tên đăng nhập và mật khẩu, không cần email. Quên mật khẩu thì bấm "Đặt lại mật khẩu".
      Bớt designer: bấm "Ngừng hoạt động". Người đó không đăng nhập được, không hiện khi giao mẫu, nhưng mẫu và điểm cũ vẫn giữ trong báo cáo.</div>
      <div class="mob">${accSorted().map((p) => {
        const openN = S.samples.filter((s) => s.designer_id === p.id && !s.actual_at).length;
        return `<div class="mrow"><div class="row" style="flex-wrap:nowrap"><div class="grow" style="min-width:0">
          <div class="l1"><b>${esc(p.full_name)}</b> <span class="tag">${ROLE_NAME[p.role]}</span>${p.active ? '' : ` <span class="tag bad">${p.role === 'designer' ? 'Đã nghỉ' : 'Đã khoá'}</span>`}</div>
          <div class="l2">${esc(p.username)}${p.role === 'designer' ? ` · ${openN} mẫu đang làm` : ''}</div></div>
          <button class="btn sm" data-more="${p.id}" aria-label="Thao tác">⋯</button></div></div>`;
      }).join('')}</div>
      <div class="scroll desk"><table class="tbl cards"><thead><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Vai trò</th><th>Trạng thái</th><th class="num">Mẫu đang làm</th><th></th></tr></thead><tbody>
      ${accSorted().map((p) => {
        const isDes = p.role === 'designer';
        const openN = S.samples.filter((s) => s.designer_id === p.id && !s.actual_at).length;
        const off = isDes ? ['Ngừng hoạt động', 'Cho hoạt động lại', 'Đã nghỉ'] : ['Khoá', 'Mở lại', 'Đã khoá'];
        return `<tr><td data-l="Họ tên" class="full"><b>${esc(p.full_name)}</b></td><td data-l="Đăng nhập">${esc(p.username)}</td><td data-l="Vai trò">${ROLE_NAME[p.role]}</td>
        <td data-l="Trạng thái">${p.active ? '<span class="tag ok">Đang dùng</span>' : `<span class="tag bad">${off[2]}</span>`}</td>
        <td data-l="Mẫu đang làm" class="num">${isDes ? openN : ''}</td>
        <td data-l="" class="full"><div class="row"><button class="btn sm" data-pw="${p.id}">Đặt lại mật khẩu</button><button class="btn sm" data-ed="${p.id}">Sửa</button>
        ${p.id !== S.me.id ? `<button class="btn sm ${p.active ? 'danger' : ''}" data-act="${p.id}">${p.active ? off[0] : off[1]}</button>` : ''}</div></td></tr>`;
      }).join('')}
      </tbody></table></div></div>`;
    $('#a-new').onclick = () => accountForm(null);
    bindAcc(v);
    v.querySelectorAll('[data-more]').forEach((b) => (b.onclick = () => {
      const p = S.profiles.find((x) => x.id === b.dataset.more);
      const off = p.role === 'designer' ? ['Ngừng hoạt động', 'Cho hoạt động lại'] : ['Khoá', 'Mở lại'];
      openModal(`<h3>${esc(p.full_name)}</h3><div class="muted small" style="margin-bottom:10px">${esc(p.username)} · ${ROLE_NAME[p.role]}</div>
        <div style="display:grid;gap:8px"><button class="btn" data-pw="${p.id}">Đặt lại mật khẩu</button><button class="btn" data-ed="${p.id}">Sửa tên, tên đăng nhập, vai trò</button>
        ${p.id !== S.me.id ? `<button class="btn ${p.active ? 'danger' : ''}" data-act="${p.id}">${p.active ? off[0] : off[1]}</button>` : ''}
        <button class="btn" id="mm-x">Đóng</button></div>`);
      $('#mm-x').onclick = closeModal;
      bindAcc($('#modal-box'));
    }));
  }
  function bindAcc(v) {
    v.querySelectorAll('[data-ed]').forEach((b) => (b.onclick = () => accountForm(S.profiles.find((p) => p.id === b.dataset.ed))));
    v.querySelectorAll('[data-pw]').forEach((b) => (b.onclick = () => {
      const p = S.profiles.find((x) => x.id === b.dataset.pw);
      openModal(`<h3>Đặt lại mật khẩu cho ${esc(p.full_name)}</h3>
        <label>Mật khẩu mới (ít nhất 6 ký tự)</label><input type="text" id="pw" autocomplete="off">
        <div class="muted small">Đặt xong bạn báo mật khẩu mới cho ${esc(p.full_name)}; họ có thể tự đổi lại sau khi đăng nhập.</div>
        <div class="err" id="pw-err"></div><div class="row" style="margin-top:10px"><button class="btn primary" id="pw-ok">Lưu</button><button class="btn" id="pw-x">Huỷ</button></div>`);
      $('#pw-x').onclick = closeModal;
      $('#pw-ok').onclick = async () => {
        try { await callAdminFn({ action: 'reset_password', user_id: p.id, password: $('#pw').value }); closeModal(); toast('Đã đặt lại mật khẩu'); }
        catch (e) { $('#pw-err').textContent = errMsg(e); }
      };
    }));
    v.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async () => {
      const p = S.profiles.find((x) => x.id === b.dataset.act);
      const openN = S.samples.filter((s) => s.designer_id === p.id && !s.actual_at).length;
      if (p.role === 'designer' && p.active) return deactivateDesigner(p, openN);
      if (!confirm(`${p.active ? 'Khoá' : 'Mở lại'} tài khoản ${p.full_name}?`)) return;
      try { await callAdminFn({ action: 'update', user_id: p.id, active: !p.active }); toast('Đã cập nhật'); await refresh(); } catch (e) { toast(errMsg(e), true); }
    }));
  }
  function deactivateDesigner(p, openN) {
    const others = S.profiles.filter((x) => x.role === 'designer' && x.active && x.id !== p.id);
    openModal(`<h3>Ngừng hoạt động: ${esc(p.full_name)}</h3>
      <div>${esc(p.full_name)} sẽ không đăng nhập được và không hiện trong danh sách giao mẫu. Mẫu đã xong và điểm cũ vẫn giữ trong báo cáo.</div>
      ${openN ? `<div class="tag warn" style="margin:10px 0;display:inline-block">Còn ${openN} mẫu đang làm</div>
        <label>Chuyển ${openN} mẫu đang làm cho</label><select id="dz-to"><option value="">Để nguyên, tôi chuyển sau</option>
        ${others.map((x) => `<option value="${x.id}">${esc(x.full_name)}</option>`).join('')}</select>` : ''}
      <div class="err" id="dz-err"></div>
      <div class="row" style="margin-top:12px"><button class="btn danger" id="dz-ok">Ngừng hoạt động</button><button class="btn" id="dz-x">Huỷ</button></div>`);
    $('#dz-x').onclick = closeModal;
    $('#dz-ok').onclick = async () => {
      try {
        const to = $('#dz-to') ? $('#dz-to').value : '';
        if (to) await run(sb.from('samples').update({ designer_id: to }).eq('designer_id', p.id).is('actual_at', null));
        await callAdminFn({ action: 'update', user_id: p.id, active: false });
        closeModal(); toast(to ? `Đã chuyển ${openN} mẫu và ngừng hoạt động ${p.full_name}` : `Đã ngừng hoạt động ${p.full_name}`); await refresh();
      } catch (e) { $('#dz-err').textContent = errMsg(e); }
    };
  }
  function accountForm(p, presetRole) {
    const isNew = !p;
    openModal(`<h3>${isNew ? (presetRole === 'designer' ? 'Thêm designer' : 'Tạo tài khoản') : 'Sửa tài khoản ' + esc(p.username)}</h3>
      <label>Họ tên hiển thị</label><input type="text" id="u-name" value="${esc(p?.full_name)}">
      <label>Tên đăng nhập (chữ thường không dấu, ví dụ: tam, nguyen, sale.hung)</label><input type="text" id="u-user" autocapitalize="none" value="${esc(p?.username)}">
      ${isNew ? '' : '<div class="muted small">Đổi tên đăng nhập thì mật khẩu giữ nguyên. Nhớ báo người đó dùng tên mới.</div>'}
      <label>Vai trò</label><select id="u-role">${Object.entries(ROLE_NAME).map(([k, n]) => `<option value="${k}" ${(p?.role || presetRole || 'designer') === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      ${isNew ? '<label>Mật khẩu ban đầu (ít nhất 6 ký tự)</label><input type="text" id="u-pass" autocomplete="off">' : ''}
      <div class="err" id="u-err"></div><div class="row" style="margin-top:10px"><button class="btn primary" id="u-ok">${isNew ? 'Tạo' : 'Lưu'}</button><button class="btn" id="u-x">Huỷ</button></div>`);
    $('#u-x').onclick = closeModal;
    $('#u-ok').onclick = async () => {
      try {
        if (isNew) await callAdminFn({ action: 'create', username: $('#u-user').value, full_name: $('#u-name').value, role: $('#u-role').value, password: $('#u-pass').value });
        else {
          const nu = $('#u-user').value.trim().toLowerCase();
          if (nu !== p.username && !confirm(`Đổi tên đăng nhập từ "${p.username}" thành "${nu}"?\nNgười này sẽ phải đăng nhập bằng tên mới, mật khẩu giữ nguyên.`)) return;
          await callAdminFn({ action: 'update', user_id: p.id, full_name: $('#u-name').value, role: $('#u-role').value, ...(nu !== p.username ? { username: nu } : {}) });
        }
        closeModal(); toast(isNew ? 'Đã tạo tài khoản' : 'Đã lưu'); await refresh();
      } catch (e) { $('#u-err').textContent = errMsg(e); }
    };
  }

  // ---------- Cài đặt (quản lý) ----------
  async function viewSettings(v) {
    v.innerHTML = `<div class="card"><div class="row"><h2 class="grow" style="margin:0">Phân loại mẫu và điểm mặc định</h2><button class="btn primary" id="c-new">+ Thêm loại</button></div>
      <div class="mob" style="margin-top:8px">${S.cats.map((c) => `<div class="mrow" data-cat="${c.id}">
        <div class="row" style="flex-wrap:nowrap"><b class="grow">${esc(c.name)}</b>${c.active ? '' : '<span class="tag">Đã ẩn</span>'}
        <b>${num(c.default_points)}${c.min_points != null && c.max_points != null ? `-${num(c.max_points)}` : ''}đ</b></div>
        ${c.description ? `<div class="l2">${esc(c.description)}</div>` : ''}</div>`).join('')}</div>
      <div class="scroll desk" style="margin-top:8px"><table class="tbl cards"><thead><tr><th>Tên loại</th><th class="num">Điểm mặc định</th><th class="num">Tối thiểu</th><th class="num">Tối đa</th><th>Mô tả</th><th>Đang dùng</th><th></th></tr></thead><tbody>
      ${S.cats.map((c) => `<tr><td data-l="Tên" class="full"><b>${esc(c.name)}</b></td><td data-l="Mặc định" class="num">${num(c.default_points)}</td><td data-l="Tối thiểu" class="num">${num(c.min_points)}</td>
        <td data-l="Tối đa" class="num">${num(c.max_points)}</td><td data-l="Mô tả" class="small full">${esc(c.description)}</td><td data-l="Đang dùng">${c.active ? 'Có' : 'Không'}</td>
        <td data-l="" class="full"><button class="btn sm" data-cat="${c.id}">Sửa</button></td></tr>`).join('')}</tbody></table></div></div>
      <div class="card"><h2>Danh sách sale</h2>
        <div class="muted small" style="margin-bottom:8px">Danh sách này hiện trong ô Sale khi thêm hoặc sửa mẫu. Bỏ một sale khỏi danh sách thì các mẫu cũ vẫn giữ tên sale đó.</div>
        <div class="row" id="sale-chips">${S.sales.map((x) => `<span class="tag" style="font-size:14px;padding:4px 10px">${esc(x.name)} <button class="link" style="color:var(--bad);margin-left:4px" data-delsale="${x.id}" title="Bỏ khỏi danh sách">✕</button></span>`).join('') || '<span class="muted small">Chưa có sale nào</span>'}</div>
        <div class="row" style="margin-top:10px"><input type="text" id="sale-new" placeholder="Tên sale mới" style="width:auto;flex:1;max-width:280px"><button class="btn primary" id="sale-add">Thêm sale</button></div></div>
      <div class="card"><h2>Trừ điểm khi trễ</h2>
        <div class="row"><label style="margin:0">Mức trừ mặc định cho mỗi mẫu trễ</label><input type="number" step="0.05" min="0" id="s-ded" style="width:110px" value="${num(defaultDed())}">
        <button class="btn" id="s-ded-ok">Lưu</button></div>
        <div class="muted small">Mỗi mẫu có thể đặt mức riêng trong ô "Mức trừ khi trễ" của mẫu đó (hoặc cột "Mức trừ trễ" trên Google Sheet).</div></div>
      <div class="card"><h2>Lưu file lên Google Drive</h2>
        <div class="small">Designer đăng định mức và sale tải phiếu yêu cầu, file được lưu vào các thư mục Drive dưới đây, chia theo tháng. Cách lấy URL ứng dụng web có trong hướng dẫn (file DinhMuc.gs).</div>
        <label>URL ứng dụng web (kết thúc bằng /exec)</label><input id="s-dm-url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(S.settings.drive_webapp_url || '')}">
        <label>Thư mục định mức (dán link hoặc mã thư mục)</label><input id="s-dm-folder" value="${esc(S.settings.drive_root_folder || '')}">
        <label>Thư mục phiếu yêu cầu (dán link hoặc mã thư mục)</label><input id="s-ph-folder" value="${esc(S.settings.drive_phieu_folder || '')}">
        <div class="row" style="margin-top:8px"><button class="btn" id="s-dm-ok">Lưu</button>
          ${S.settings.drive_root_folder ? `<a class="small" href="https://drive.google.com/drive/folders/${encodeURIComponent(S.settings.drive_root_folder)}" target="_blank" rel="noopener">Mở thư mục định mức</a>` : ''}
          ${S.settings.drive_phieu_folder ? `<a class="small" href="https://drive.google.com/drive/folders/${encodeURIComponent(S.settings.drive_phieu_folder)}" target="_blank" rel="noopener">Mở thư mục phiếu</a>` : ''}</div></div>
      <div class="card"><h2>Đồng bộ Google Sheet</h2>
        <div class="small">Trong file Google Sheet, bấm menu <b>Đồng bộ app &gt; Nhập mã đồng bộ</b> và dán mã dưới đây. Mã này cho phép đọc và sửa toàn bộ dữ liệu, chỉ đưa cho người quản lý file Sheet.</div>
        <div class="row" style="margin-top:8px"><input type="password" id="s-token" readonly style="width:auto;flex:1" value="">
          <button class="btn" id="s-show">Hiện</button><button class="btn" id="s-copy">Sao chép</button><button class="btn danger" id="s-rot">Đổi mã mới</button></div>
        <div class="muted small" style="margin-top:6px">Mã nguồn Apps Script và hướng dẫn cài nằm trong thư mục google-sheet của bộ mã app.</div></div>`;
    v.querySelectorAll('[data-cat]').forEach((b) => (b.onclick = () => catForm(S.cats.find((c) => c.id === Number(b.dataset.cat)))));
    $('#c-new').onclick = () => catForm(null);
    $('#sale-add').onclick = async () => {
      const name = $('#sale-new').value.trim().replace(/\s+/g, ' ');
      if (!name) return toast('Nhập tên sale', true);
      if (S.sales.some((x) => x.name.toLowerCase() === name.toLowerCase())) return toast('Sale này đã có trong danh sách', true);
      try { await run(sb.from('sales').insert({ name, sort: Math.max(0, ...S.sales.map((x) => x.sort)) + 1 })); toast('Đã thêm ' + name); await refresh(); }
      catch (e) { toast(errMsg(e), true); }
    };
    $('#sale-new').onkeydown = (e) => { if (e.key === 'Enter') $('#sale-add').click(); };
    v.querySelectorAll('[data-delsale]').forEach((b) => (b.onclick = async () => {
      const x = S.sales.find((y) => y.id === Number(b.dataset.delsale));
      if (!confirm(`Bỏ sale "${x.name}" khỏi danh sách? Các mẫu cũ vẫn giữ tên này.`)) return;
      try { await run(sb.from('sales').delete().eq('id', x.id)); toast('Đã bỏ ' + x.name); await refresh(); }
      catch (e) { toast(errMsg(e), true); }
    }));
    $('#s-dm-ok').onclick = async () => {
      const url = $('#s-dm-url').value.trim();
      const idOf = (raw) => (raw.match(/\/folders\/([\w-]+)/) || [])[1] || (/^[\w-]{10,}$/.test(raw) ? raw : '');
      const raw = $('#s-dm-folder').value.trim(), rawPh = $('#s-ph-folder').value.trim();
      const folder = idOf(raw), folderPh = idOf(rawPh);
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return toast('URL ứng dụng web phải có dạng https://script.google.com/macros/s/.../exec', true);
      if ((raw && !folder) || (rawPh && !folderPh)) return toast('Không đọc được mã thư mục từ link này', true);
      try {
        await run(sb.from('settings').upsert([{ key: 'drive_webapp_url', value: url }, { key: 'drive_root_folder', value: folder }, { key: 'drive_phieu_folder', value: folderPh }]));
        toast('Đã lưu'); await refresh();
      } catch (e) { toast(errMsg(e), true); }
    };
    $('#s-ded-ok').onclick = async () => {
      try { await run(sb.from('settings').update({ value: Number($('#s-ded').value || 0) }).eq('key', 'late_deduction_default')); toast('Đã lưu'); await refresh(); }
      catch (e) { toast(errMsg(e), true); }
    };
    try {
      const t = await run(sb.from('app_secrets').select('value').eq('key', 'sheet_sync_token').single());
      $('#s-token').value = t.value;
    } catch (_) {}
    $('#s-show').onclick = () => { const i = $('#s-token'); i.type = i.type === 'password' ? 'text' : 'password'; };
    $('#s-copy').onclick = async () => { try { await navigator.clipboard.writeText($('#s-token').value); toast('Đã sao chép mã'); } catch (_) { toast('Không sao chép được, hãy bấm Hiện rồi chép tay', true); } };
    $('#s-rot').onclick = async () => {
      if (!confirm('Đổi mã mới? File Sheet sẽ không đồng bộ được cho tới khi bạn nhập mã mới vào Sheet.')) return;
      try { await run(sb.rpc('rotate_sync_token')); toast('Đã đổi mã'); viewSettings(v); } catch (e) { toast(errMsg(e), true); }
    };
  }
  function catForm(c) {
    const isNew = !c;
    openModal(`<h3>${isNew ? 'Thêm loại mẫu' : 'Sửa loại ' + esc(c.name)}</h3>
      <label>Tên loại</label><input type="text" id="k-name" value="${esc(c?.name)}">
      <div class="grid3"><div><label>Điểm mặc định</label><input type="number" step="0.05" id="k-def" value="${esc(num(c?.default_points))}"></div>
        <div><label>Tối thiểu (không bắt buộc)</label><input type="number" step="0.05" id="k-min" value="${esc(num(c?.min_points))}"></div>
        <div><label>Tối đa (không bắt buộc)</label><input type="number" step="0.05" id="k-max" value="${esc(num(c?.max_points))}"></div></div>
      <label>Mô tả</label><textarea id="k-desc">${esc(c?.description)}</textarea>
      <label class="row" style="color:var(--text)"><input type="checkbox" id="k-act" ${!c || c.active ? 'checked' : ''}> Đang dùng (bỏ chọn để ẩn khỏi danh sách khi tạo mẫu)</label>
      <div class="err" id="k-err"></div><div class="row" style="margin-top:10px"><button class="btn primary" id="k-ok">Lưu</button><button class="btn" id="k-x">Huỷ</button>
      ${!isNew ? '<button class="btn danger right" id="k-del">Xoá loại</button>' : ''}</div>`);
    $('#k-x').onclick = closeModal;
    $('#k-ok').onclick = async () => {
      const rec = { name: $('#k-name').value.trim(), default_points: Number($('#k-def').value || 0),
        min_points: $('#k-min').value === '' ? null : Number($('#k-min').value), max_points: $('#k-max').value === '' ? null : Number($('#k-max').value),
        description: $('#k-desc').value.trim() || null, active: $('#k-act').checked };
      if (!rec.name) return ($('#k-err').textContent = 'Vui lòng nhập tên loại');
      if (isNew) rec.sort = (Math.max(0, ...S.cats.map((x) => x.sort)) + 1);
      try {
        if (isNew) await run(sb.from('categories').insert(rec)); else await run(sb.from('categories').update(rec).eq('id', c.id));
        closeModal(); toast('Đã lưu'); await refresh();
      } catch (e) { $('#k-err').textContent = /duplicate/i.test(e.message) ? 'Tên loại này đã có' : errMsg(e); }
    };
    if ($('#k-del')) $('#k-del').onclick = async () => {
      if (S.samples.some((s) => s.category_id === c.id)) return ($('#k-err').textContent = 'Loại này đang có mẫu dùng. Hãy bỏ chọn "Đang dùng" để ẩn thay vì xoá.');
      if (!confirm(`Xoá loại "${c.name}"?`)) return;
      try { await run(sb.from('categories').delete().eq('id', c.id)); closeModal(); toast('Đã xoá'); await refresh(); } catch (e) { $('#k-err').textContent = errMsg(e); }
    };
  }

  start().catch((e) => { $('#app').innerHTML = `<div class="center">Không kết nối được máy chủ: ${esc(errMsg(e))}</div>`; });
})();
