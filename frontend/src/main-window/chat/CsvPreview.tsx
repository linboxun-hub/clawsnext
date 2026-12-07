import React, { useMemo } from 'react'
import { useLanguage } from '../../locales'
import { parseDelimitedText } from './csvParser'

/** CSV / TSV 表格预览：首行按表头，宽表横向滚动，行数列数真实截断。 */
export function CsvPreview({ content, delimiter }: { content: string; delimiter?: string }) {
  const { t } = useLanguage()
  const parsed = useMemo(
    () => parseDelimitedText(content, { delimiter, maxRows: 500, maxColumns: 200 }),
    [content, delimiter],
  )

  if (parsed.totalRows === 0) {
    return <div className="pv-loading">{t('preview.csvEmpty')}</div>
  }

  const headers = parsed.rows[0] ?? []
  const dataRows = parsed.rows.slice(1)
  const shownColumns = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0)

  return (
    <div className="pv-dta pv-csv">
      <div className="pv-dta-meta">
        <span className="pv-dta-count">
          {t(
            'preview.csvMeta',
            parsed.totalRows.toLocaleString(),
            parsed.totalColumns.toLocaleString(),
          )}
        </span>
        <span className="pv-dta-label">{parsed.delimiter === '\t' ? 'TSV' : 'CSV'}</span>
      </div>
      <div className="pv-dta-scroll" role="region" aria-label={t('preview.csvRegion')} tabIndex={0}>
        <table className="pv-dta-table">
          <thead>
            <tr>
              <th className="pv-dta-rownum" scope="col">
                #
              </th>
              {Array.from({ length: shownColumns }, (_, column) => (
                <th key={column} scope="col" title={headers[column] ?? ''}>
                  {headers[column] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dataRows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                <td className="pv-dta-rownum">{rowIndex + 2}</td>
                {Array.from({ length: shownColumns }, (_, column) => (
                  <td key={column} title={row[column] ?? ''}>
                    {row[column] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {parsed.truncated && (
        <div className="pv-dta-more">
          {t(
            'preview.csvTruncated',
            parsed.rows.length.toLocaleString(),
            shownColumns.toLocaleString(),
          )}
        </div>
      )}
    </div>
  )
}
