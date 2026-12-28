import type { ReactNode } from 'react'
import { STATUS, type Status } from '@/lib/services/days'

export function Page({ title, back, actions, children, lead }: { title: string; back?: [string, string]; actions?: ReactNode; lead?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head">
        {back && <a className="back screen" href={back[0]}>Back to {back[1]}</a>}
        <div className="page-title"><h1>{title}</h1>{actions && <div className="actions screen">{actions}</div>}</div>
        {lead && <p className="lead">{lead}</p>}
      </header>
      {children}
    </>
  )
}
type FieldProps = { label: string; name: string; value?: string | number | null; hint?: string; type?: string; required?: boolean; max?: number; autoComplete?: string; inputMode?: 'numeric' }
export function Field({ label, name, value, hint, max, type = 'text', ...rest }: FieldProps) {
  return <label className="field"><span>{label}</span><input name={name} type={type} defaultValue={value ?? ''} maxLength={max} {...rest} />{hint && <small>{hint}</small>}</label>
}
export type Option = [string | number, string]
export function Select({ label, name, value, options, blank }: { label: string; name: string; value?: string | number | null; options: Option[]; blank?: string }) {
  return <label className="field"><span>{label}</span><select name={name} defaultValue={value ?? ''}>{blank !== undefined && <option value="">{blank}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
}
export const Said = ({ status }: { status: Status }) => <span className={`s ${status}`}>{STATUS[status]}</span>
export const Figures = ({ items }: { items: [string, ReactNode][] }) => <dl className="figures">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
export const percent = (v: number | null) => (v === null ? 'None yet' : `${v}%`)
export type Search = Promise<Record<string, string | string[] | undefined>>
export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
export const int = (v: string | string[] | undefined) => { const n = Number(first(v)); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : undefined }
export const when = (d: Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Kampala' }).format(d)
