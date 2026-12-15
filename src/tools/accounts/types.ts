export type Status = 'farm' | 'special' | 'sold'
export type Tab = 'list' | 'farm' | 'special' | 'sold' | 'banned' | 'tools'
export type BatchFilter = Set<number> // tập batch đang chọn; rỗng = tất cả batch
export type StatusFilter = 'all' | Status
export type SpecialBanFilter = 'all' | 'special' | 'ban' // lọc theo cờ ban trong tab Special: tất cả / chỉ chưa ban / chỉ bị ban

export interface Account {
  id: number
  raw: string
  user: string
  batch: number
  status: Status
  inList: boolean
  note: string
  event?: string // event của special (vd "dynamax"); rỗng/thiếu = special thường
  sale: string
  soldAt: number | null
  prev: Status
  addedAt: number
  banned?: boolean // cờ bị ban: giữ nguyên trạng thái / ghi chú / thông tin bán, nhưng bị loại khỏi Farm (như Special)
  minor?: boolean // Special phụ: account Farm có đồ nhưng không ưu tiên, VẪN ở Farm (ghi chú nằm ở note). Thành Special thật thì bỏ cờ
}

export interface Settings {
  chunk: number
  group: number
  crlf: boolean
  view: 'table' | 'text'
}

export interface BatchMeta { at: number; name: string }

export interface Store {
  v: number
  settings: Settings
  accounts: Account[]
  seq: number
  batchSeq: number
  batchMeta: Record<number, BatchMeta>
  tags: string[]
  hiddenTags: string[] // tag đã ẩn: không hiện trong ô chọn / nút gắn tag, nhưng vẫn lọc và sắp xếp được
  events: string[] // danh sách event special đã lưu (vd "dynamax") để gợi ý và dùng lại
}

export interface Ctx {
  tab: Tab
  goTab: (t: Tab) => void
  sel: Set<number>
  setSel: (s: Set<number>) => void
  limit: number
  setLimit: (n: number) => void
  q: string
  setQ: (q: string) => void
  fb: BatchFilter
  setFb: (b: BatchFilter) => void
  fs: StatusFilter
  setFs: (s: StatusFilter) => void
  fbn: StatusFilter // lọc trạng thái trong tab Bị ban (theo status gốc của account)
  setFbn: (s: StatusFilter) => void
  fsp: SpecialBanFilter // lọc cờ ban trong tab Special
  setFsp: (s: SpecialBanFilter) => void
  fn: Set<string>
  setFn: (s: Set<string>) => void
  fe: string | null // lọc theo event (tab Special / Đã bán); null = tất cả, '' = không event
  setFe: (e: string | null) => void
  fm: boolean // tab Farm: chỉ hiện account Special phụ
  setFm: (on: boolean) => void
  visible: Account[]
  ordered: Account[]
  isNoteTab: boolean
  farmLock: Set<number> | null
  setFarmLock: (s: Set<number> | null) => void
  commit: () => void
  toast: (m: string) => void
}
