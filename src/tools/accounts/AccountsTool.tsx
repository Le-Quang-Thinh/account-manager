import { useCallback, useDeferredValue, useMemo, useReducer, useState } from 'react'
import { S, save, noteOrder, isFarm, matchStatus, PAGE } from './store'
import ListPage from './ListPage'
import ImportExport from './ImportExport'
import BatchSidebar from './BatchSidebar'
import { SubTabs } from '../../shared/components/Layout'
import type { SubTabItem } from '../../shared/components/Layout'
import type { Account, BatchFilter, Ctx, SpecialBanFilter, StatusFilter, Tab } from './types'

export default function AccountsTool({ toast }: { toast: (m: string) => void }) {
  const [, bump] = useReducer((x: number) => x + 1, 0)
  const [tab, setTab] = useState<Tab>('farm')
  const [sel, setSel] = useState<Set<number>>(() => new Set())
  const [limit, setLimit] = useState(PAGE)
  const [q, setQ] = useState('')
  // Lọc batch có hai trạng thái độc lập:
  //  - checked: các batch được TICK ô checkbox (gom nhiều batch xem chung)
  //  - viewB: một batch được bấm vào thân dòng để "xem riêng" (không tick)
  const [checked, setChecked] = useState<Set<number>>(() => new Set())
  const [viewB, setViewB] = useState<number | null>(null)
  // Bộ lọc thực tế (ListPage dùng): ưu tiên các ô đã tick; nếu không có thì là batch đang xem riêng.
  const fb: BatchFilter = checked.size > 0 ? checked : (viewB != null ? new Set([viewB]) : new Set())
  // setFb (clear / khôi phục): xoá cả hai trạng thái (ListPage chỉ gọi để bỏ lọc)
  const setFb = (s: BatchFilter) => { setChecked(s); setViewB(null) }
  const toggleCheck = (b: number) => { const n = new Set(checked); if (n.has(b)) n.delete(b); else n.add(b); setChecked(n); setViewB(null); setLimit(PAGE) }
  const viewBatch = (b: number) => { setViewB(b); setChecked(new Set()); setLimit(PAGE) }
  const clearBatch = () => { setChecked(new Set()); setViewB(null); setLimit(PAGE) }
  const [fs, setFs] = useState<StatusFilter>('all') // lọc trạng thái (tab Danh sách)
  const [fbn, setFbn] = useState<StatusFilter>('all') // lọc trạng thái (tab Bị ban)
  const [fsp, setFsp] = useState<SpecialBanFilter>('all') // lọc cờ ban (tab Special): tất cả / chưa ban / bị ban
  const [fn, setFn] = useState<Set<string>>(() => new Set()) // lọc ghi chú (tab Special / Đã bán), rỗng = tất cả
  const [fe, setFe] = useState<string | null>(null) // lọc event (tab Special / Đã bán); null = tất cả
  const [fm, setFm] = useState(false) // tab Farm: chỉ hiện account Special phụ

  // dữ liệu nằm trong S (store.ts, thay đổi trực tiếp); commit = lưu + vẽ lại
  const commit = useCallback(() => { save(); bump() }, [])

  // khóa trạng thái (tab Farm, luôn bật): account Farm lúc vào tab vẫn nằm lại khi đổi sang Special, cho tới khi xác nhận
  const snapFarm = () => new Set(S.accounts.filter(isFarm).map(a => a.id))
  const [farmLock, setFarmLock] = useState<Set<number> | null>(snapFarm)

  // account bị ban bị loại khỏi Farm (như Special); tab Bị ban gom mọi account có cờ ban (mọi trạng thái);
  // ở tab Special / Đã bán / Danh sách vẫn hiện kèm nhãn BAN
  const inScope = (a: Account) => tab === 'list'
    ? (a.inList !== false && matchStatus(a, fs))
    : tab === 'farm'
      ? (isFarm(a) || (a.status === 'special' && !!farmLock?.has(a.id)))
      : tab === 'banned'
        ? (!!a.banned && (fbn === 'all' || a.status === fbn))
        : a.status === tab

  const isNoteTab = tab === 'special' || tab === 'sold'
  const dq = useDeferredValue(q) // gõ tìm kiếm không làm khựng ô nhập khi danh sách dài
  const s = dq.trim().toLowerCase()
  // sắp theo batch (ổn định) để account thêm/chuyển vào batch cũ vẫn nằm đúng nhóm
  const visible = S.accounts.filter(a =>
    inScope(a) && (fb.size === 0 || fb.has(a.batch)) &&
    (!isNoteTab || fn.size === 0 || fn.has((a.note || '').trim())) &&
    (!isNoteTab || fe === null || (a.event || '') === fe) &&
    (tab !== 'special' || fsp === 'all' || (fsp === 'ban' ? !!a.banned : !a.banned)) &&
    (tab !== 'farm' || !fm || (!!a.minor && a.status === 'farm')) &&
    (!s || a.raw.toLowerCase().includes(s) || (a.note || '').toLowerCase().includes(s)))
    .sort((x, y) => x.batch - y.batch)
  const ordered = isNoteTab ? noteOrder(visible) : visible

  // lựa chọn luôn là tập con của danh sách đang hiện
  const effSel = useMemo(() => {
    const visIds = new Set(visible.map(a => a.id))
    let changed = false
    const n = new Set<number>()
    sel.forEach(id => { if (visIds.has(id)) n.add(id); else changed = true })
    return changed ? n : sel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, tab, q, checked, viewB, fs, fbn, fsp, fn, fe, fm, S.accounts.length, visible.length])

  const goTab = (t: Tab) => { if (t === 'farm' && tab !== 'farm') setFarmLock(snapFarm()); setTab(t); setLimit(PAGE); setSel(new Set()); setQ(''); setFn(new Set()); setFe(null); setFbn('all'); setFsp('all'); setFm(false); window.scrollTo(0, 0) }

  const counts = { list: 0, farm: 0, special: 0, sold: 0, banned: 0 }
  const perBatch = new Map<number, number>() // số account từng batch trong phạm vi tab hiện tại (một lượt duyệt)
  let scopeCount = 0
  for (const a of S.accounts) {
    if (a.inList !== false) counts.list++
    if (a.status !== 'farm' || !a.banned) counts[a.status]++
    if (a.banned) counts.banned++
    if (inScope(a)) { scopeCount++; perBatch.set(a.batch, (perBatch.get(a.batch) || 0) + 1) }
  }
  const batchCount = (b: number) => perBatch.get(b) || 0

  const ctx: Ctx = {
    tab, goTab, sel: effSel, setSel, limit, setLimit, q, setQ, fb, setFb, fs, setFs, fbn, setFbn, fsp, setFsp, fn, setFn, fe, setFe, fm, setFm,
    visible, ordered, isNoteTab, farmLock, setFarmLock, commit, toast,
  }

  const items: SubTabItem<Tab>[] = [
    { id: 'list', label: 'Danh sách', count: counts.list },
    { id: 'farm', label: 'Farm', count: counts.farm },
    { id: 'special', label: 'Special', count: counts.special },
    { id: 'sold', label: 'Đã bán', count: counts.sold },
    { id: 'banned', label: 'Bị ban', count: counts.banned },
    { id: 'tools', label: 'Nhập và xuất' },
  ]

  return (
    <>
      <SubTabs items={items} value={tab} onChange={goTab} label="Khu vực quản lý account" />
      <div className={'acc-layout' + (tab === 'tools' ? ' solo' : '')}>
        {tab !== 'tools' && (
          <BatchSidebar fb={fb} checked={checked} onToggleCheck={toggleCheck} onViewBatch={viewBatch} onClearBatch={clearBatch} batchCount={batchCount} scopeCount={scopeCount} />
        )}
        <div className="acc-main">
          {tab === 'tools'
            ? <ImportExport ctx={ctx} onRestored={() => { setSel(new Set()); setFb(new Set()); setFs('all') }} />
            : <ListPage ctx={ctx} />}
        </div>
      </div>
    </>
  )
}
