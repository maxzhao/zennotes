import { useCallback, useMemo, useState } from 'react'
import { parseCsv } from '@shared/database-csv'
import { decodeText, readBounded, useAssetData, XLSX_LIMIT, type PreviewProps } from './asset-data'
import { GenericAssetCard } from './GenericAssetCard'

type Sheet = { sheet: string; data: string[][] }
const pageSize = 100
export default function TabularAssetView(props: PreviewProps) {
  const { path, url, asset } = props
  const load = useCallback(async (source: string, signal: AbortSignal): Promise<{ sheets: Sheet[]; truncated: boolean }> => {
    if (/\.xlsx$/i.test(path)) {
      if (asset && asset.size > XLSX_LIMIT) throw new Error('Excel 预览上限为 10 MiB')
      const { bytes, truncated } = await readBounded(source, signal, XLSX_LIMIT)
      if (truncated) throw new Error('Excel 预览上限为 10 MiB')
      const { default: readWorkbook } = await import('read-excel-file/universal-single-thread')
      signal.throwIfAborted()
      const workbook = await readWorkbook(bytes.slice().buffer)
      return { sheets: workbook.map(({ sheet, data }) => ({ sheet,
        data: data.map(row => row.map(value => value instanceof Date ? value.toLocaleString() : String(value ?? '')))
      })), truncated: false }
    }
    const { bytes, truncated } = await readBounded(source, signal)
    return { sheets: [{ sheet: path, data: parseCsv(decodeText(bytes), /\.tsv$/i.test(path) ? '\t' : ',') }], truncated }
  }, [path, asset?.size])
  const { data, error } = useAssetData(url, load)
  const [active, select] = useState(0)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ column: -1, dir: 1 })
  const [page, setPage] = useState(0)
  const rows = data?.sheets[active]?.data
  const result = useMemo(() => {
    const query = search.toLowerCase()
    const matches = rows?.slice(1).filter(row => !query || row.some(cell => cell.toLowerCase().includes(query))) ?? []
    const compare = new Intl.Collator(undefined, { numeric: true }).compare
    if (sort.column >= 0) matches.sort((a,b) => sort.dir * compare(a[sort.column] ?? '', b[sort.column] ?? ''))
    return matches
  }, [rows, search, sort])
  if (error) return <GenericAssetCard {...props} reason={error} />
  if (!data) return <div role="status" className="p-4">正在读取表格…</div>
  const visible = result.slice(page * pageSize, (page + 1) * pageSize)
  const columns = Array.from({ length: Math.min(256, Math.max(rows?.[0]?.length ?? 0, ...visible.map(row => row.length))) }, (_, i) => i)
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col text-xs">
    <div className="flex flex-wrap items-center gap-3 border-b border-paper-300 px-3 py-2">
      {data.sheets.length > 1 && <select aria-label="工作表" value={active} onChange={e => { select(Number(e.target.value)); setPage(0); setSort({ column: -1, dir: 1 }); setSearch('') }}>
        {data.sheets.map(({sheet}, i) => <option key={i} value={i}>{sheet}</option>)}</select>}
      <input aria-label="筛选表格" className="rounded bg-paper-200 px-2 py-1" placeholder="筛选表格" value={search} onChange={e => { setSearch(e.target.value); setPage(0) }} />
      <span>{result.length} 行</span>
      <button disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>{page + 1}
      <button disabled={(page + 1) * pageSize >= result.length} onClick={() => setPage(page + 1)}>下一页</button>
      {data.truncated && <span>仅显示前 512 KiB</span>}{columns.length === 256 && <span>最多显示 256 列</span>}
      <a className="text-accent" href={url} download>下载</a>
    </div>
    <div className="min-h-0 flex-1 overflow-auto"><table className="w-full whitespace-nowrap text-left">
      <thead className="sticky top-0 bg-paper-200"><tr>{columns.map(i => <th key={i} className="px-3 py-2"><button onClick={() => { setPage(0); setSort({ column: i, dir: sort.column === i ? -sort.dir : 1 }) }}>{rows?.[0]?.[i] || i + 1} {sort.column === i ? sort.dir > 0 ? '↑' : '↓' : ''}</button></th>)}</tr></thead>
      <tbody>{visible.map((row, index) => <tr key={index} className="border-b border-paper-300 hover:bg-paper-200">{columns.map(i => <td key={i} title={row[i]} className="max-w-96 truncate px-3 py-2">{row[i]}</td>)}</tr>)}</tbody>
    </table></div>
  </section>
}
