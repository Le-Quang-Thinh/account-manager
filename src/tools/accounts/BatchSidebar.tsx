import { useState } from 'react'
import { S, batchIds, farmCount } from './store'
import { fmtShort } from '../../shared/lib/browser'
import type { BatchFilter } from './types'

interface Props {
  fb: BatchFilter // bộ lọc thực tế (batch đã tick hoặc đang xem) — dùng để tô sáng
  checked: Set<number> // batch được tick ô checkbox (chế độ Chọn nhiều)
  onToggleCheck: (b: number) => void // tick / bỏ tick một batch (gom nhiều)
  onViewBatch: (b: number) => void // chọn xem một batch (chế độ thường)
  onClearBatch: () => void // bỏ mọi lựa chọn, xem tất cả
  batchCount: (b: number) => number
  scopeCount: number
}

export default function BatchSidebar({ fb, checked, onToggleCheck, onViewBatch, onClearBatch, batchCount, scopeCount }: Props) {
  const ids = batchIds()
  // batch còn account Farm (trong Danh sách) = đang hoạt động; hết Farm = cô lập xuống mục riêng
  const active = ids.filter(b => farmCount(b) > 0)
  const done = ids.filter(b => farmCount(b) === 0)
  const [showDone, setShowDone] = useState(true)
  // multi = true: hiện checkbox, tick để gom nhiều batch. false (mặc định): bấm đâu chọn batch đó.
  const [multi, setMulti] = useState(false)
  const allOn = fb.size === 0 // không lọc batch nào = hiện tất cả
  const toggleMulti = () => { onClearBatch(); setMulti(v => !v) }

  const item = (b: number, isDone = false) => {
    const m = S.batchMeta[b]
    const on = fb.has(b) // đang nằm trong bộ lọc (tô sáng)
    // chế độ thường: bấm đang chọn thì bỏ chọn; chế độ nhiều: bấm = tick/bỏ tick
    const onPick = () => (multi ? onToggleCheck(b) : (on ? onClearBatch() : onViewBatch(b)))
    return (
      <div key={b} className={'bt bt-check' + (on ? ' on' : '') + (isDone ? ' bt-done' : '')}
        role="button" tabIndex={0} onClick={onPick}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick() } }}
        title={multi ? 'Tick để gom batch này' : 'Bấm để xem batch này'}>
        {multi && (
          <input type="checkbox" checked={checked.has(b)} aria-label={'Gom Batch ' + b}
            onClick={e => e.stopPropagation()} onChange={() => onToggleCheck(b)} />
        )}
        <span className="bt-body">
          <span className="bt-n">Batch {b}{m?.name ? <> <i>{m.name}</i></> : null}</span>
          <span className="bt-d">{m?.at ? 'nhập ' + fmtShort(m.at) : ''}</span>
        </span>
        <span className="bt-c">{batchCount(b)}</span>
      </div>
    )
  }

  return (
    <aside className="batch-side" aria-label="Lọc theo batch">
      <div className="side-h">
        <span>Batch</span>
        <span className="side-h-r">
          <button type="button" className={'side-tgl' + (multi ? ' on' : '')} aria-pressed={multi}
            title="Bật để tick chọn nhiều batch cùng lúc" onClick={toggleMulti}>Chọn nhiều</button>
          {!allOn && <button type="button" className="side-clear" onClick={onClearBatch}>Bỏ chọn ({fb.size})</button>}
        </span>
      </div>
      <div className={'side-list' + (multi ? ' multi' : '')}>
        <button type="button" className={'bt all ' + (allOn ? 'on' : '')} aria-pressed={allOn} onClick={onClearBatch}>
          <span className="bt-n">Tất cả batch</span><span className="bt-c">{scopeCount}</span>
        </button>
        {active.map(b => item(b))}
      </div>
      {done.length > 0 && (
        <>
          <button type="button" className="side-sec" aria-expanded={showDone} onClick={() => setShowDone(v => !v)}
            title="Các batch không còn account Farm trong Danh sách">
            <span className="side-sec-caret">{showDone ? '▾' : '▸'}</span>
            <span className="side-sec-t">Đã hết Farm</span>
            <span className="side-sec-c">{done.length}</span>
          </button>
          {showDone && <div className={'side-list' + (multi ? ' multi' : '')}>{done.map(b => item(b, true))}</div>}
        </>
      )}
    </aside>
  )
}
