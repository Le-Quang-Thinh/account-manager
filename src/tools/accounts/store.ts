import type { Account, BatchMeta, Settings, Status, StatusFilter, Store } from './types'
import type { ZipFile } from '../../shared/lib/zip'
import type { OutFile } from '../../shared/lib/fs'

export const PAGE = 400 // số dòng hiện mỗi lần
const API = './api/store'

export function defSettings(): Settings { return { chunk: 100, group: 20, crlf: true, view: 'table' } }
export function fresh(): Store { return { v: 3, settings: defSettings(), accounts: [], seq: 1, batchSeq: 0, batchMeta: {}, tags: [], hiddenTags: [], events: ['dynamax'] } }

// Chuẩn hoá dữ liệu đọc từ file hoặc file sao lưu (có thể là bản cũ). Trả về null nếu không đúng dạng.
export function normalize(raw: unknown): Store | null {
  // dữ liệu bên ngoài chưa rõ kiểu, được chuẩn hoá bên dưới
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j: any = raw
  if (!j || !Array.isArray(j.accounts)) return null
  const ver = j.v || 1
  j.settings = Object.assign(defSettings(), j.settings || {})
  if (ver < 3) { j.settings.group = 20; j.settings.chunk = 100 } // bản cũ: nhóm hiển thị 20, file zip mặc định 100
  j.v = 3
  j.seq = j.seq || (Math.max(0, ...j.accounts.map((a: Account) => a.id)) + 1)
  j.batchMeta = j.batchMeta || {}
  j.tags = Array.isArray(j.tags) ? j.tags.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()) : []
  j.hiddenTags = Array.isArray(j.hiddenTags) ? j.hiddenTags.filter((x: unknown) => typeof x === 'string' && j.tags.includes(x)) : []
  j.events = Array.isArray(j.events) ? j.events.filter((x: unknown) => typeof x === 'string' && x.trim()).map((x: string) => x.trim()) : ['dynamax']
  let legacy = false
  for (const a of j.accounts as Account[]) {
    if (!a.batch) { a.batch = 1; legacy = true } // dữ liệu bản cũ -> Batch 1
    if (a.inList === undefined) a.inList = true // mặc định account nằm trong tab Danh sách
  }
  j.batchSeq = Math.max(j.batchSeq || 0, 0, ...j.accounts.map((a: Account) => a.batch))
  if (legacy && !j.batchMeta[1]) j.batchMeta[1] = { at: Math.min(...j.accounts.map((a: Account) => a.addedAt || Date.now())), name: '' }
  return j as Store
}

// S là một object dùng chung, sửa trực tiếp rồi gọi save(). Được nạp từ file JSON bởi initStore() trước khi giao diện chạy.
export const S: Store = fresh()
export function replaceS(n: Store) {
  for (const k of Object.keys(S)) delete (S as unknown as Record<string, unknown>)[k]
  Object.assign(S, n)
}

// ----- lưu ra file JSON qua API (data/accounts.json) -----
// Mỗi lần save() gửi bản mới nhất; nếu đang gửi dở thì gộp lại và gửi tiếp ngay khi xong.
let storage: 'file' | 'local' = 'local'
let inflight = false
let dirty = false
let warned = false
export const isFileStorage = () => storage === 'file' || syncing

function warnOnce(msg: string) {
  if (warned) return
  warned = true
  alert(msg)
}

async function pump() {
  if (inflight || !dirty) return
  inflight = true
  dirty = false
  try {
    const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S) })
    if (r.status === 401) { alert('Phiên đăng nhập đã hết hạn, trang sẽ tải lại để đăng nhập.'); location.reload(); return }
    if (!r.ok) throw new Error('HTTP ' + r.status)
    warned = false
  } catch (e) {
    dirty = true // thử lại ở lần lưu kế tiếp
    warnOnce('Không lưu được dữ liệu vào file trên máy chủ. Hãy kiểm tra server còn chạy không, và tải file sao lưu ngay!')
  }
  inflight = false
  if (dirty && !warned) pump()
}

// Dự phòng khi không có server: mỗi user một key localStorage riêng (theo id) nên không lẫn dữ liệu giữa các tài khoản
let localKey = ''
const keyFor = (userKey: string) => 'accmgr_store_v1:' + userKey
const readLocal = () => {
  try { return normalize(JSON.parse(localStorage.getItem(localKey) || 'null')) } catch (e) { return null }
}

// Luôn ghi bản sao vào localStorage (của đúng user) để lần mở sau hiện ngay
const writeLocal = () => {
  try { localStorage.setItem(localKey, JSON.stringify(S)); return true } catch (e) { return false }
}

export function save() {
  const ok = writeLocal()
  if (syncing) return ok // chưa đồng bộ xong với server: không đẩy bản localStorage (có thể cũ) lên đè DB
  if (storage === 'local') {
    if (!ok) warnOnce('Không lưu được vào trình duyệt (đầy bộ nhớ?). Hãy tải file sao lưu ngay!')
    return ok
  }
  dirty = true
  pump()
  return true
}

// Giao diện đăng ký để biết khi nào đang đồng bộ / khi nào dữ liệu bị thay bằng bản từ server
let syncing = false
let dataVersion = 0
const listeners = new Set<() => void>()
export const subscribeStore = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const isSyncing = () => syncing
export const storeVersion = () => dataVersion
const emit = () => listeners.forEach(l => l())

// Mở app: hiện ngay dữ liệu trong localStorage của user này (userKey = id user, hoặc 'offline'),
// đồng thời gọi server (DB); xong thì thay bằng bản từ server (user mới chưa có dữ liệu thì store trống).
export function initStore(userKey: string) {
  localKey = keyFor(userKey)
  replaceS(readLocal() ?? fresh())
  syncing = true
  fetch(API, { cache: 'no-store' })
    .then(async r => {
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const data = normalize(await r.json()) ?? fresh()
      storage = 'file'
      replaceS(data)
      writeLocal()
      dataVersion++
    })
    .catch(() => { storage = 'local' }) // không gọi được server: giữ bản localStorage đang hiện
    .finally(() => { syncing = false; emit() })
}

// Cảnh báo khi đóng tab lúc còn dữ liệu chưa ghi xong
window.addEventListener('beforeunload', e => { if (inflight || dirty) e.preventDefault() })

export function addTags(text: string) { // mỗi dòng (hoặc dấu phẩy) một tag; bỏ trùng không phân biệt hoa thường
  let n = 0
  for (const t0 of String(text || '').split(/[\n,;]+/)) {
    const t = t0.trim()
    if (!t) continue
    if (S.tags.some(x => x.toLowerCase() === t.toLowerCase())) continue
    S.tags.push(t); n++
  }
  return n
}
export function removeTag(t: string) {
  const i = S.tags.indexOf(t)
  if (i >= 0) S.tags.splice(i, 1)
  S.hiddenTags = S.hiddenTags.filter(x => x !== t)
  return i >= 0
}
// Ẩn / hiện lại một tag trong ô chọn ghi chú (account đã gắn vẫn giữ nguyên, bộ lọc vẫn thấy)
export function toggleHiddenTag(t: string) {
  if (S.hiddenTags.includes(t)) S.hiddenTags = S.hiddenTags.filter(x => x !== t)
  else S.hiddenTags.push(t)
}
export const pickTags = () => S.tags.filter(t => !S.hiddenTags.includes(t)) // tag còn dùng để chọn

// Event special đã lưu để gợi ý và dùng lại. Bỏ trùng không phân biệt hoa thường.
export function addEvent(name: string) {
  const t = String(name || '').trim()
  if (!t) return false
  if (S.events.some(x => x.toLowerCase() === t.toLowerCase())) return false
  S.events.push(t)
  return true
}
export function removeEvent(name: string) {
  const i = S.events.findIndex(x => x.toLowerCase() === String(name).toLowerCase())
  if (i >= 0) S.events.splice(i, 1)
  return i >= 0
}

export const NL = () => S.settings.crlf ? '\r\n' : '\n'
export const parseUser = (r: string) => (r.trim().split(/[|:;,\t ]+/)[0]) || r
// Farm thực sự = trạng thái farm và KHÔNG bị ban (account bị ban bị loại khỏi Farm giống như Special)
export const isFarm = (a: Account) => a.status === 'farm' && !a.banned
// Khớp bộ lọc trạng thái ở tab Danh sách ('farm' = farm chưa bị ban)
export const matchStatus = (a: Account, fs: StatusFilter) =>
  fs === 'all' ? true : fs === 'farm' ? isFarm(a) : a.status === fs
export const byStatus = (s: Status) => S.accounts.filter(a => s === 'farm' ? isFarm(a) : a.status === s)
export const inListAccounts = () => S.accounts.filter(a => a.inList !== false)
export function batchIds() {
  const set = new Set(S.accounts.map(a => a.batch))
  return [...set].sort((x, y) => x - y)
}
export function batchLabel(b: number) {
  const m: Partial<BatchMeta> = S.batchMeta[b] || {}
  let d = ''
  if (m.at) { const x = new Date(m.at), p = (n: number) => String(n).padStart(2, '0'); d = ` · ${p(x.getDate())}/${p(x.getMonth() + 1)}` }
  return `Batch ${b}` + (m.name ? ` · ${m.name}` : '') + d
}

// Mỗi lần nhập tạo 1 batch mới, tất cả account vào Farm. Trùng tên tài khoản (ở mọi batch) thì bỏ qua.
export function importLines(text: string, name?: string): { add: number; dup: number; batch: number | null } {
  const seen = new Set(S.accounts.map(a => a.user.toLowerCase()))
  const items: { raw: string; user: string }[] = []
  let dup = 0
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const u = parseUser(line), k = u.toLowerCase()
    if (seen.has(k)) { dup++; continue }
    seen.add(k); items.push({ raw: line, user: u })
  }
  if (!items.length) return { add: 0, dup, batch: null }
  const b = ++S.batchSeq
  S.batchMeta[b] = { at: Date.now(), name: (name || '').trim() }
  for (const x of items) S.accounts.push({ id: S.seq++, raw: x.raw, user: x.user, batch: b, status: 'farm', inList: true, note: '', sale: '', soldAt: null, prev: 'special', addedAt: Date.now() })
  return { add: items.length, dup, batch: b }
}
// Số account Farm đang nằm trong Danh sách của từng batch (để biết batch nào bị lẻ)
export function farmCount(b: number) { return S.accounts.filter(a => a.batch === b && a.inList !== false && isFarm(a)).length }
// Thêm account vào batch có sẵn (b = 0 hoặc batch không tồn tại thì tạo batch mới). Trùng tên ở mọi batch thì bỏ qua.
// Dòng trùng với account Farm đang ở batch khác thì chuyển account đó sang batch này (không tạo bản sao).
// pos: 'end' (mặc định) xếp account mới ở cuối batch, 'start' xếp ở đầu batch (thứ tự trong batch = thứ tự trong S.accounts).
export function addToBatch(text: string, b: number, pos: 'start' | 'end' = 'end'): { add: number; moved: number; dup: number; batch: number | null } {
  if (!b || !S.batchMeta[b]) return { ...importLines(text), moved: 0 }
  const byUser = new Map(S.accounts.map(a => [a.user.toLowerCase(), a]))
  const seen = new Set(byUser.keys())
  const fresh: typeof S.accounts = []
  let add = 0, dup = 0, moved = 0
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const u = parseUser(line), k = u.toLowerCase()
    if (seen.has(k)) {
      const ex = byUser.get(k)
      if (ex && ex.batch !== b && isFarm(ex) && ex.inList !== false) { ex.batch = b; byUser.delete(k); fresh.push(ex); moved++ } else dup++
      continue
    }
    seen.add(k)
    fresh.push({ id: S.seq++, raw: line, user: u, batch: b, status: 'farm', inList: true, note: '', sale: '', soldAt: null, prev: 'special', addedAt: Date.now() })
    add++
  }
  if (fresh.length) {
    const set = new Set(fresh)
    const rest = S.accounts.filter(a => !set.has(a))
    const at = pos === 'start' ? rest.findIndex(a => a.batch === b) : -1
    if (at < 0) rest.push(...fresh); else rest.splice(at, 0, ...fresh)
    S.accounts.length = 0
    S.accounts.push(...rest)
  }
  return { add, moved, dup, batch: add || moved ? b : null }
}
// Sửa nội dung một dòng account. Trả về lỗi (chuỗi) nếu rỗng hoặc tên tài khoản trùng account khác.
export function editRaw(id: number, text: string): string | null {
  const a = S.accounts.find(x => x.id === id)
  const raw = text.trim()
  if (!a) return 'Không tìm thấy account.'
  if (!raw) return 'Nội dung không được để trống.'
  const u = parseUser(raw)
  if (S.accounts.some(x => x.id !== id && x.user.toLowerCase() === u.toLowerCase())) return `Tài khoản "${u}" đã tồn tại.`
  a.raw = raw; a.user = u
  return null
}
// Chuyển account sang batch khác (b = 0 tạo batch mới)
export function moveBatch(ids: number[], b: number) {
  const set = new Set(ids)
  const list = S.accounts.filter(a => set.has(a.id))
  if (!list.length) return { n: 0, batch: null as number | null }
  if (!b || !S.batchMeta[b]) { b = ++S.batchSeq; S.batchMeta[b] = { at: Date.now(), name: '' } }
  let n = 0
  for (const a of list) if (a.batch !== b) { a.batch = b; n++ }
  return { n, batch: b }
}
// Gộp nhiều batch vào một batch đích. Giữ nguyên account (chỉ đổi batch của chúng về đích),
// thứ tự gốc trong S.accounts được bảo toàn. Batch nguồn trống sau khi gộp sẽ bị gỡ khỏi batchMeta.
// dedupe = true: bỏ account trùng tên tài khoản (không phân biệt hoa/thường) trong batch đích sau khi gộp.
// Khi trùng thì GIỮ BẢN NHIỀU THÔNG TIN NHẤT (Đã bán > Special > Farm, rồi ưu tiên bản có ghi chú / thông tin bán)
// để không mất dấu Special khi hai batch đánh dấu khác nhau. Dữ liệu bình thường vốn đã duy nhất tên tài khoản
// nên thường không có dòng nào bị bỏ; lọc trùng chỉ có tác dụng với dữ liệu bất thường (file khôi phục cũ, trộn tay).
// target = 0 hoặc batch không tồn tại thì tạo batch đích mới.
export function mergeBatches(bs: number[], target: number, dedupe: boolean, name?: string): { sources: number; moved: number; removed: number; target: number | null } {
  const sources = bs.filter(b => S.batchMeta[b] || S.accounts.some(a => a.batch === b))
  if (!sources.length) return { sources: 0, moved: 0, removed: 0, target: null }
  let t = target
  if (!t || !S.batchMeta[t]) { t = ++S.batchSeq; S.batchMeta[t] = { at: Date.now(), name: (name || '').trim() } }
  else if (name != null && name.trim()) S.batchMeta[t].name = name.trim()
  const srcSet = new Set(sources)
  srcSet.delete(t) // batch đích giữ nguyên, chỉ dồn các batch nguồn vào
  let moved = 0
  for (const a of S.accounts) if (srcSet.has(a.batch)) { a.batch = t; moved++ }
  let removed = 0
  if (dedupe) {
    // Điểm ưu tiên: Đã bán > Special > Farm (×4), cộng thêm nếu có ghi chú / thông tin bán.
    const rank = (a: Account) => (a.status === 'sold' ? 2 : a.status === 'special' ? 1 : 0) * 4
      + ((a.note || '').trim() ? 2 : 0) + ((a.sale || '').trim() ? 1 : 0)
    const best = new Map<string, Account>()
    for (const a of S.accounts) {
      if (a.batch !== t) continue
      const k = a.user.toLowerCase()
      const cur = best.get(k)
      if (!cur || rank(a) > rank(cur)) best.set(k, a)
    }
    const keep = new Set(best.values())
    S.accounts = S.accounts.filter(a => {
      if (a.batch !== t || keep.has(a)) return true
      removed++; return false
    })
  }
  for (const b of srcSet) if (!S.accounts.some(a => a.batch === b)) delete S.batchMeta[b]
  return { sources: sources.length, moved, removed, target: t }
}
// Xoá hẳn các batch: mọi account thuộc batch (ở mọi tab) và thông tin batch. Số batch không dùng lại.
export function deleteBatches(bs: number[]) {
  const set = new Set(bs)
  const before = S.accounts.length
  S.accounts = S.accounts.filter(a => !set.has(a.batch))
  for (const b of set) delete S.batchMeta[b]
  return before - S.accounts.length
}
export function setSpecial(ids: number[], note?: string | null) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) {
    if (!set.has(a.id) || a.status === 'sold') continue
    a.status = 'special'
    delete a.minor // thành Special thật: bỏ cờ Special phụ; không có ghi chú mới thì giữ ghi chú cũ
    if (note != null && note !== '') a.note = note
    n++
  }
  return n
}
export function setFarm(ids: number[]) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) if (set.has(a.id) && a.status === 'special') { a.status = 'farm'; a.inList = true; n++ }
  return n
}
// Chỉ account đang ở Special mới bán được
export function sell(ids: number[], sale?: string) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) {
    if (!set.has(a.id) || a.status !== 'special') continue
    a.prev = 'special'; a.status = 'sold'; a.sale = sale || ''; a.soldAt = Date.now(); n++
  }
  return n
}
export function unsell(id: number) {
  const a = S.accounts.find(x => x.id === id)
  if (!a || a.status !== 'sold') return false
  a.status = a.prev || 'special'; a.sale = ''; a.soldAt = null
  return true
}
export function setNote(ids: number[], note?: string) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) if (set.has(a.id)) { a.note = (note || '').trim(); n++ }
  return n
}
// Chuẩn hoá log copy từ Google Sheet (cột cách nhau bằng tab) thành "username:pass # pokemon_name[_size]".
// Size chỉ gắn khi là XXS/XXL. Dòng không có username bị bỏ qua. Trả null nếu text không phải dạng log.
const LOG_COLS = { user: 3, name: 7, size: 25 } // vị trí cột khi copy không kèm dòng header
// Costume "Specialbackground2025Global" (vd. "Lc Specialbackground2025Global Gofest Dd001") thuộc event dynamax:
// gắn hậu tố "@dynamax" vào dòng, tên pokemon vẫn nằm ở ghi chú để gom nhóm trong tab Special.
const DYNAMAX_MARK = /specialbackground2025global/i
export const DYNAMAX_EVENT = 'dynamax'
// Hậu tố "@event" ở cuối dòng để xếp account vào một event (vd "user:pass # Pidove @dynamax").
const EVENT_SUFFIX = /\s+@([\w-]+)\s*$/
export function logToSpecial(text: string, pass: string) {
  const rows = text.split(/\r?\n/).filter(l => l.trim()).map(l => l.split('\t'))
  if (!rows.length) return null
  const head = rows[0].map(h => h.trim().toLowerCase())
  let col = LOG_COLS
  if (head.includes('username') && head.includes('pokemon_name')) {
    col = { user: head.indexOf('username'), name: head.indexOf('pokemon_name'), size: head.indexOf('size') }
    rows.shift()
  } else if (!rows.every(r => r.length > LOG_COLS.size)) return null
  // Một account xuất hiện nhiều dòng thì gộp ghi chú: "pkm1_pkm2". Dòng có costume dynamax gắn hậu tố @dynamax.
  const byUser = new Map<string, { user: string, notes: string[], dyn: boolean }>()
  let skipped = 0
  for (const r of rows) {
    const user = (r[col.user] || '').trim(), name = (r[col.name] || '').trim()
    if (!user) { skipped++; continue }
    const size = col.size >= 0 ? (r[col.size] || '').trim().toUpperCase() : ''
    const note = name + (size === 'XXS' || size === 'XXL' ? '_' + size : '')
    const k = user.toLowerCase()
    let e = byUser.get(k)
    if (!e) byUser.set(k, e = { user, notes: [], dyn: false })
    if (note) e.notes.push(note)
    if (r.some(c => DYNAMAX_MARK.test(c))) e.dyn = true
  }
  const lines = [...byUser.values()].map(e =>
    `${e.user}:${pass}` + (e.notes.length ? ' # ' + e.notes.join('_') : '') + (e.dyn ? ' @' + DYNAMAX_EVENT : ''))
  const dyn = [...byUser.values()].filter(e => e.dyn).length
  return { lines, skipped, dyn }
}

// Dán danh sách special: mỗi dòng "account:password # ghi chú" (hoặc chỉ tên tài khoản).
// Account không có ở batch nào thì tạo mới vào batch "unknown" (dùng lại nếu đã có) ở trạng thái Special.
// miss: chỉ còn các dòng trùng account đã bán (không đụng tới).
export const UNKNOWN_BATCH = 'unknown'
// defaultEvent: event gắn cho mọi dòng không có hậu tố "@event" riêng. Rỗng = không đổi event của account cũ
// (account mới tạo sẽ là special thường). Chỉ ghi đè event khi thực sự có event mới -> không xoá nhầm event đã gắn trước đó.
export function bulkSpecial(text: string, defaultEvent = '') {
  const idx = new Map<string, Account>()
  for (const a of S.accounts) idx.set(a.user.toLowerCase(), a)
  const defEv = defaultEvent.trim()
  let n = 0, created = 0, batch: number | null = null
  const miss: string[] = []
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const em = line.match(EVENT_SUFFIX) // tách hậu tố "@event" (nếu có)
    const event = (em ? em[1] : defEv).trim()
    if (em) line = line.slice(0, em.index).trimEnd()
    const p = line.indexOf('#')
    const acc = (p >= 0 ? line.slice(0, p) : line).trim(), note = p >= 0 ? line.slice(p + 1).trim() : ''
    const u = parseUser(acc), k = u.toLowerCase()
    if (!u) continue
    const a = idx.get(k)
    if (a?.status === 'sold') { miss.push(line); continue }
    if (a) { a.status = 'special'; delete a.minor; if (note) a.note = note; if (event) a.event = event; n++; continue }
    if (batch == null) batch = unknownBatch()
    const x: Account = { id: S.seq++, raw: acc, user: u, batch, status: 'special', inList: true, note, event, sale: '', soldAt: null, prev: 'special', addedAt: Date.now() }
    S.accounts.push(x)
    idx.set(k, x)
    created++
  }
  return { n, created, batch, miss }
}
// Dán danh sách để bán hàng loạt: mỗi dòng là tên account (hoặc "account # ghi chú", hoặc "account:password # ghi chú").
// Chỉ account đang ở Special mới được bán. sale = thông tin bán gắn cho cả đợt; note = ghi chú gắn cho cả đợt
// (ghi chú riêng sau dấu # của từng dòng được ưu tiên hơn note chung). Nếu note để trống thì giữ nguyên ghi chú cũ.
// miss: các dòng không bán được (không tìm thấy, đang Farm, hoặc đã bán rồi) được trả lại để giữ trong ô.
export function bulkSell(text: string, sale = '', note = '') {
  const idx = new Map<string, Account>()
  for (const a of S.accounts) idx.set(a.user.toLowerCase(), a)
  const sl = sale.trim(), nt = note.trim()
  let n = 0
  const miss: string[] = []
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const p = line.indexOf('#')
    const acc = (p >= 0 ? line.slice(0, p) : line).trim(), lineNote = p >= 0 ? line.slice(p + 1).trim() : ''
    const u = parseUser(acc), k = u.toLowerCase()
    if (!u) continue
    const a = idx.get(k)
    if (!a || a.status !== 'special') { miss.push(line); continue } // không bán được: để lại trong ô
    a.prev = 'special'; a.status = 'sold'; a.sale = sl; a.soldAt = Date.now()
    const noteVal = lineNote || nt
    if (noteVal) a.note = noteVal
    n++
  }
  return { n, miss }
}
function unknownBatch() {
  const b = Object.keys(S.batchMeta).map(Number).find(b => S.batchMeta[b]?.name === UNKNOWN_BATCH)
  if (b) return b
  const nb = ++S.batchSeq
  S.batchMeta[nb] = { at: Date.now(), name: UNKNOWN_BATCH }
  return nb
}
// Đánh dấu / bỏ đánh dấu bị ban theo danh sách username (mỗi dòng một account, chấp nhận "user:pass # ghi chú").
// Chỉ bật/tắt cờ banned: trạng thái, ghi chú, event, thông tin bán giữ nguyên.
// n: số account đổi cờ; same: đã ở đúng trạng thái sẵn; miss: các dòng không tìm thấy (trả lại để giữ trong ô).
export function setBannedList(text: string, on: boolean) {
  const idx = new Map<string, Account>()
  for (const a of S.accounts) idx.set(a.user.toLowerCase(), a)
  let n = 0, same = 0
  const miss: string[] = [], seen = new Set<string>()
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const p = line.indexOf('#')
    const u = parseUser((p >= 0 ? line.slice(0, p) : line).trim()), k = u.toLowerCase()
    if (!u || seen.has(k)) continue
    seen.add(k)
    const a = idx.get(k)
    if (!a) { miss.push(line); continue }
    if (!!a.banned === on) { same++; continue }
    if (on) a.banned = true; else delete a.banned
    n++
  }
  return { n, same, miss }
}
export function setBanned(ids: number[], on: boolean) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) {
    if (!set.has(a.id) || !!a.banned === on) continue
    if (on) a.banned = true; else delete a.banned
    n++
  }
  return n
}
export const bannedAccounts = () => S.accounts.filter(a => a.banned)

// Special phụ: account Farm có đồ nhưng không ưu tiên. Chỉ bật/tắt cờ minor, account VẪN ở Farm
// (isFarm không xét cờ này: vẫn hiện ở Farm, vẫn tính số Farm của batch, vẫn có trong file xuất Farm, Xác nhận không loại).
// Mỗi dòng "user", "user:pass" hoặc "user # ghi chú"; ghi chú (nếu có) ghi vào note. Bỏ đánh dấu giữ nguyên ghi chú.
// Chỉ account đang Farm mới đánh dấu được; dòng không tìm thấy / không phải Farm trả lại trong miss (không tạo account mới).
// n: số account đổi cờ (hoặc được cập nhật ghi chú); same: đã ở đúng trạng thái sẵn; notFarm: số dòng bỏ qua vì không phải Farm.
export function setMinorList(text: string, on: boolean) {
  const idx = new Map<string, Account>()
  for (const a of S.accounts) idx.set(a.user.toLowerCase(), a)
  let n = 0, same = 0, notFarm = 0
  const miss: string[] = [], seen = new Set<string>()
  for (let line of text.split(/\r?\n/)) {
    line = line.trim()
    if (!line) continue
    const p = line.indexOf('#')
    const u = parseUser((p >= 0 ? line.slice(0, p) : line).trim()), k = u.toLowerCase()
    const note = p >= 0 ? line.slice(p + 1).trim() : ''
    if (!u || seen.has(k)) continue
    seen.add(k)
    const a = idx.get(k)
    if (!a) { miss.push(line); continue }
    if (!on) { if (a.minor) { delete a.minor; n++ } else same++; continue }
    if (a.status !== 'farm') { miss.push(line); notFarm++; continue }
    const noteChanged = !!note && a.note !== note
    if (noteChanged) a.note = note
    if (a.minor && !noteChanged) { same++; continue }
    a.minor = true
    n++
  }
  return { n, same, notFarm, miss }
}
export function setMinor(ids: number[], on: boolean) {
  const set = new Set(ids)
  let n = 0
  for (const a of S.accounts) {
    if (!set.has(a.id) || !!a.minor === on) continue
    if (on && a.status !== 'farm') continue
    if (on) a.minor = true; else delete a.minor
    n++
  }
  return n
}
export const minorAccounts = () => S.accounts.filter(a => a.minor && a.status === 'farm')

// XÁC NHẬN: loại Special, Đã bán và account bị ban khỏi tab Danh sách, chỉ để lại Farm.
// Dữ liệu không mất: Special/Đã bán vẫn còn nguyên ở tab riêng của chúng, cờ ban vẫn giữ.
export const inListFarm = () => S.accounts.filter(a => a.inList !== false && isFarm(a))
export function confirmList() {
  let special = 0, sold = 0, banned = 0, kept = 0
  for (const a of S.accounts) {
    if (a.inList === false) continue
    if (a.status === 'special') { a.inList = false; special++ }
    else if (a.status === 'sold') { a.inList = false; sold++ }
    else if (a.banned) { a.inList = false; banned++ }
    else kept++
  }
  return { special, sold, banned, kept }
}
// Chia file theo từng batch, mỗi file `size` dòng (file cuối của batch có thể ít hơn)
export function chunkByBatch(list: Account[], size: number, kind: string) {
  const groups = new Map<number, Account[]>()
  for (const a of list) {
    const g = groups.get(a.batch)
    if (g) g.push(a); else groups.set(a.batch, [a])
  }
  const files: ZipFile[] = []
  ;[...groups.keys()].sort((x, y) => x - y).forEach(b => {
    const arr = groups.get(b)!
    let n = 0
    for (let i = 0; i < arr.length; i += size) {
      n++
      files.push({ name: `batch${b}-${kind}-${String(n).padStart(2, '0')}.txt`, text: arr.slice(i, i + size).map(a => a.raw).join(NL()) })
    }
  })
  return files
}
// Gom nhóm theo ghi chú giống hệt nhau (===, đã bỏ khoảng trắng 2 đầu). Nhóm không ghi chú xếp cuối.
export function noteGroups(list: Account[]) {
  const m = new Map<string, Account[]>()
  for (const a of list) {
    const k = (a.note || '').trim()
    const g = m.get(k)
    if (g) g.push(a); else m.set(k, [a])
  }
  return [...m.entries()]
    .sort((x, y) => ((x[0] === '' ? 1 : 0) - (y[0] === '' ? 1 : 0)) || x[0].localeCompare(y[0], 'vi'))
    .map(([note, items]) => ({ note, items }))
}
export const noteOrder = (list: Account[]) => noteGroups(list).flatMap(g => g.items)
export function noteSlug(n: string) { return (n || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) }
// Mỗi ghi chú 1 file; nhóm quá `size` dòng thì chia thêm -p01, -p02…
export function chunkByNote(list: Account[], size: number, kind: string) {
  const files: ZipFile[] = []
  noteGroups(list).forEach((g, gi) => {
    const base = `${kind}-${String(gi + 1).padStart(2, '0')}-${noteSlug(g.note) || 'khong-ghi-chu'}`
    const parts = Math.ceil(g.items.length / size)
    for (let p = 0; p < parts; p++) {
      files.push({ name: parts > 1 ? `${base}-p${String(p + 1).padStart(2, '0')}.txt` : `${base}.txt`, text: g.items.slice(p * size, (p + 1) * size).map(a => a.raw).join(NL()) })
    }
  })
  return files
}
// Nhóm hiển thị / copy: nhóm thứ g (từ 0) của batch b trong danh sách đang hiện
export function groupSlice(list: Account[], b: number, g: number, G: number) { return list.filter(a => a.batch === b).slice(g * G, (g + 1) * G) }
export const rawText = (list: Account[]) => list.map(a => a.raw).join(NL())
// Copy gom nhóm theo ghi chú: mỗi nhóm 1 dòng tiêu đề "=== ghi chú (N) ===" rồi tới các account.
export const rawTextNote = (list: Account[]) => {
  const nl = NL()
  return noteGroups(list)
    .map(g => `=== ${g.note || '(không ghi chú)'} (${g.items.length}) ===${nl}${g.items.map(a => a.raw).join(nl)}`)
    .join(nl + nl)
}

// --- Xuất thẳng vào thư mục người dùng chọn (File System Access) ---
// Mỗi batch 1 file: <prefix>-<tên-batch>.txt (vd farm-batchname.txt)
export function batchFiles(list: Account[], prefix: string): OutFile[] {
  const groups = new Map<number, Account[]>()
  for (const a of list) { const g = groups.get(a.batch); if (g) g.push(a); else groups.set(a.batch, [a]) }
  return [...groups.keys()].sort((x, y) => x - y).map(b => {
    const name = noteSlug(S.batchMeta[b]?.name || '') || `batch${b}`
    return { path: `${prefix}-${name}.txt`, text: groups.get(b)!.map(a => a.raw).join(NL()) }
  })
}
// Mỗi ghi chú 1 file: <prefix>-<ghi-chú>.txt (vd special-namespecial.txt)
export function noteFiles(list: Account[], prefix: string): OutFile[] {
  return noteGroups(list).map(g => ({
    path: `${prefix}-${noteSlug(g.note) || 'khong-ghi-chu'}.txt`,
    text: g.items.map(a => a.raw).join(NL()),
  }))
}
export function csvCell(v: unknown) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"' }
export const STL: Record<Status, string> = { farm: 'Farm', special: 'Special', sold: 'Đã bán' }
export function fmtDate(t: number | null) {
  if (!t) return ''
  const d = new Date(t), p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
export function toCSV(list: Account[]) {
  const head = ['STT', 'Batch', 'Tài khoản (nguyên dòng)', 'Trạng thái', 'Bị ban', 'Special phụ', 'Event', 'Ghi chú / Special', 'Thông tin bán', 'Ngày bán']
  const rows = list.map((a, i) => [i + 1, batchLabel(a.batch), a.raw, STL[a.status], a.banned ? 'Có' : '', a.minor ? 'Có' : '', a.event || '', a.note, a.sale, fmtDate(a.soldAt)])
  return '﻿' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n')
}
// Gắn ghi chú (tag): account Farm thì chuyển sang Special kèm ghi chú, còn lại chỉ đổi ghi chú
export function applyTag(ids: number[], tag: string) {
  let n = 0
  const f = ids.filter(i => { const a = S.accounts.find(x => x.id === i); return a && a.status === 'farm' }), o = ids.filter(i => !f.includes(i))
  if (f.length) n += setSpecial(f, tag)
  if (o.length) n += setNote(o, tag)
  return n
}
