import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X, Inbox, ChevronLeft, ChevronRight } from 'lucide-react';
import { titleCase } from '../services/format.js';

/* ───────── Official logo ─────────
 * Uses frontend/public/omniteckno-logo.png unmodified (copied from references/logo.png).
 * The PNG has generous dark padding; we crop the visible mark with an overflow window so the
 * proportions and colours of the artwork are preserved exactly.
 */
const LOGO = { w: 271, h: 102, cropX: 58, cropY: 24, cropW: 96, cropH: 44 };
export function Logo({ height = 36, className = '' }) {
  const s = height / LOGO.cropH;
  return (
    <span className={`logo ${className}`} style={{ width: LOGO.cropW * s, height }} role="img" aria-label="OmniTeckno">
      <img src="/omniteckno-logo.png" alt="" width={LOGO.w * s} height={LOGO.h * s} style={{ left: -LOGO.cropX * s, top: -LOGO.cropY * s }} />
    </span>
  );
}

export function Button({ variant = 'default', size, icon: Icon, loading, children, className = '', block, ...rest }) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, size && `btn-${size}`, block && 'btn-block', !children && 'btn-icon', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={loading || rest.disabled} aria-busy={loading || undefined} {...rest}>
      {loading ? <Loader2 size={16} className="spin" /> : Icon ? <Icon size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

const STATUS_VARIANT = {
  available: 'success', clean: 'success', confirmed: 'info', checked_in: 'success', in_house: 'success', paid: 'success', completed: 'success', succeeded: 'success', active: 'success',
  pending: 'warning', dirty: 'warning', partially_paid: 'warning', scheduled: 'info', open: 'info', issued: 'warning', in_progress: 'violet', cleaning: 'violet',
  occupied: 'info', maintenance: 'danger', cancelled: 'neutral', no_show: 'danger', void: 'neutral', checked_out: 'neutral', inactive: 'neutral', failed: 'danger', expired: 'neutral',
  high: 'danger', normal: 'info', low: 'neutral',
  guest: 'neutral', receptionist: 'info', housekeeper: 'violet', manager: 'success',
};
const STATUS_LABEL = { checked_in: 'In house', checked_out: 'Checked out', no_show: 'No-show', partially_paid: 'Partially paid', in_progress: 'In progress', dirty: 'Dirty' };
export function StatusBadge({ status, label }) {
  return <span className={`badge badge-${STATUS_VARIANT[status] || 'neutral'}`}>{label || STATUS_LABEL[status] || titleCase(status)}</span>;
}
export function Badge({ variant = 'neutral', children, plain }) {
  return <span className={`badge badge-${variant}${plain ? ' plain' : ''}`}>{children}</span>;
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow" style={{ marginBottom: 6 }}>{eyebrow}</div>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, pad, className = '', bodyClass = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <h3>{title}</h3>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {pad ? <div className={`card-body ${bodyClass}`}>{children}</div> : children}
    </section>
  );
}

export function Kpi({ label, value, hint, icon: Icon, tone }) {
  const toneStyle = tone ? { background: `var(--${tone}-soft)`, color: `var(--${tone})` } : undefined;
  return (
    <div className="card kpi">
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        {Icon && <span className="kpi-icon" style={toneStyle}><Icon size={17} /></span>}
      </div>
      <div className="kpi-value">{value}</div>
      {hint && <div className="kpi-hint">{hint}</div>}
    </div>
  );
}

/* ───────── Form fields ───────── */
export function Field({ label, error, hint, required, children, className = '' }) {
  const id = useId();
  const errId = `${id}-err`;
  const errMsg = Array.isArray(error) ? error[0] : error;
  const child = typeof children === 'function' ? children({ id, 'aria-invalid': errMsg ? 'true' : undefined, 'aria-describedby': errMsg ? errId : undefined }) : children;
  return (
    <div className={`field ${className}`}>
      {label && (
        <label htmlFor={id}>
          {label} {required && <span className="req" aria-hidden="true">*</span>}
        </label>
      )}
      {child}
      {errMsg ? <span className="field-error" id={errId}>{errMsg}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}
export function Input({ label, error, hint, required, className, ...rest }) {
  return <Field label={label} error={error} hint={hint} required={required} className={className}>{(a) => <input className="input" required={required} {...a} {...rest} />}</Field>;
}
export function Select({ label, error, hint, required, options, placeholder, className, ...rest }) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      {(a) => (
        <select className="select" required={required} {...a} {...rest}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>
          ))}
        </select>
      )}
    </Field>
  );
}
export function Textarea({ label, error, hint, required, className, ...rest }) {
  return <Field label={label} error={error} hint={hint} required={required} className={className}>{(a) => <textarea className="textarea" {...a} {...rest} />}</Field>;
}
export function Checkbox({ label, ...rest }) {
  return (
    <label className="check">
      <input type="checkbox" {...rest} /> {label}
    </label>
  );
}
export function FormAlert({ children, kind = 'error' }) {
  if (!children) return null;
  return <div className={`form-alert ${kind === 'error' ? '' : kind}`} role={kind === 'error' ? 'alert' : 'note'}>{children}</div>;
}

/* ───────── Modal ───────── */
const modalStack = [];
export function Modal({ open, title, description, onClose, children, footer, size = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const token = {};
    modalStack.push(token);
    // Only the top-most dialog reacts to Escape (nested dialogs are common: reservation → invoice).
    const onKey = (e) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === token) {
        e.stopPropagation();
        onClose?.();
      }
    };
    document.addEventListener('keydown', onKey);
    const t = setTimeout(() => ref.current?.querySelector('input,select,textarea,button:not([aria-label="Close dialog"])')?.focus(), 30);
    return () => {
      document.removeEventListener('keydown', onKey);
      modalStack.splice(modalStack.indexOf(token), 1);
      clearTimeout(t);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {description && <p>{description}</p>}
          </div>
          <Button variant="ghost" size="sm" icon={X} onClick={onClose} aria-label="Close dialog" />
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', danger, loading, onConfirm, onClose, children }) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Keep as is</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    >
      <p className="muted" style={{ marginBottom: children ? 14 : 0 }}>{message}</p>
      {children}
    </Modal>
  );
}

export function EmptyState({ icon: Icon = Inbox, title, message, action }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon size={24} /></div>
      <h4>{title}</h4>
      {message && <p>{message}</p>}
      {action}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label = 'Views' }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.value} role="tab" type="button" aria-selected={value === t.value} onClick={() => onChange(t.value)}>
          {t.label}
          {t.count !== undefined && <span className="subtle" style={{ marginLeft: 6 }}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ───────── DataTable with search, filters and pagination ───────── */
export function DataTable({
  rows, columns, searchKeys = [], searchPlaceholder = 'Search…', filters = [], pageSize = 10, onRowClick, empty, toolbarExtra, rowKey = (r) => r.id, initialSort,
}) {
  const [q, setQ] = useState('');
  const [fv, setFv] = useState(() => Object.fromEntries(filters.map((f) => [f.key, f.initial ?? ''])));
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState(initialSort || null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (needle && !searchKeys.some((k) => String(typeof k === 'function' ? k(r) : r[k] ?? '').toLowerCase().includes(needle))) return false;
      return filters.every((f) => !fv[f.key] || (f.test ? f.test(r, fv[f.key]) : String(r[f.key]) === fv[f.key]));
    });
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      const get = col?.sortValue || ((r) => r[sort.key]);
      out = [...out].sort((a, b) => {
        const A = get(a);
        const B = get(b);
        const cmp = typeof A === 'number' && typeof B === 'number' ? A - B : String(A ?? '').localeCompare(String(B ?? ''), undefined, { numeric: true });
        return sort.dir === 'asc' ? cmp : -cmp;
      });
    }
    return out;
  }, [rows, q, fv, sort, filters, searchKeys, columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const cur = Math.min(page, pages);
  const slice = filtered.slice((cur - 1) * pageSize, cur * pageSize);
  useEffect(() => setPage(1), [q, fv]);
  const hasFilter = q || Object.values(fv).some(Boolean);

  return (
    <>
      {(searchKeys.length > 0 || filters.length > 0 || toolbarExtra) && (
        <div className="toolbar">
          {searchKeys.length > 0 && (
            <div className="search">
              <Search size={16} />
              <input className="input" type="search" placeholder={searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label={searchPlaceholder} />
            </div>
          )}
          {filters.map((f) => (
            <select key={f.key} className="select" value={fv[f.key]} onChange={(e) => setFv((x) => ({ ...x, [f.key]: e.target.value }))} aria-label={f.label}>
              <option value="">{f.label}: all</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ))}
          {hasFilter && (
            <Button variant="ghost" size="sm" icon={X} onClick={() => { setQ(''); setFv(Object.fromEntries(filters.map((f) => [f.key, '']))); }}>
              Clear
            </Button>
          )}
          {toolbarExtra && <div style={{ marginLeft: 'auto' }} className="row">{toolbarExtra}</div>}
        </div>
      )}
      {filtered.length === 0 ? (
        hasFilter ? <EmptyState icon={Search} title="No matching records" message="Try a different search term or clear the filters." /> : empty || <EmptyState title="Nothing here yet" />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.align === 'right' ? 'text-right' : ''} style={c.width ? { width: c.width } : undefined} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sortable ? (
                      <button type="button" className="btn-ghost" style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', letterSpacing: 'inherit', textTransform: 'inherit' }} onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 'asc' ? 'desc' : 'asc' }))}>
                        {c.label} {sort?.key === c.key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slice.map((r) => (
                <tr key={rowKey(r)} className={onRowClick ? 'clickable' : ''} onClick={onRowClick ? () => onRowClick(r) : undefined} tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.align === 'right' ? 'text-right' : ''} onClick={c.stop ? (e) => e.stopPropagation() : undefined}>
                      {c.render ? c.render(r) : r[c.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 0 && (
        <div className="pager">
          <span>
            Showing {(cur - 1) * pageSize + 1}–{Math.min(cur * pageSize, filtered.length)} of {filtered.length}
            {filtered.length !== rows.length ? ` (filtered from ${rows.length})` : ''}
          </span>
          <div className="row">
            <Button size="sm" variant="ghost" icon={ChevronLeft} disabled={cur <= 1} onClick={() => setPage(cur - 1)} aria-label="Previous page" />
            <span>Page {cur} / {pages}</span>
            <Button size="sm" variant="ghost" icon={ChevronRight} disabled={cur >= pages} onClick={() => setPage(cur + 1)} aria-label="Next page" />
          </div>
        </div>
      )}
    </>
  );
}

/* ───────── Charts (inline SVG, no dependency) ───────── */
export function BarChart({ data, valueKey, labelKey, format = (v) => v, color = 'var(--brand-accent)', height = 220, max, secondaryKey, secondaryColor = 'var(--violet)' }) {
  const [hover, setHover] = useState(null);
  const W = 640;
  const H = height;
  const pad = { l: 44, r: 8, t: 12, b: 26 };
  const top = max ?? Math.max(1, ...data.map((d) => d[valueKey] + (secondaryKey ? d[secondaryKey] : 0)));
  const bw = (W - pad.l - pad.r) / Math.max(1, data.length);
  const y = (v) => H - pad.b - (v / top) * (H - pad.t - pad.b);
  const ticks = [0, 0.5, 1].map((t) => t * top);
  const every = Math.ceil(data.length / 10);
  return (
    <div style={{ position: 'relative' }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Bar chart">
        {ticks.map((t) => (
          <g key={t}>
            <line className="gridline" x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end">{format(t, true)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + i * bw + bw * 0.18;
          const w = bw * 0.64;
          const v1 = d[valueKey];
          const v2 = secondaryKey ? d[secondaryKey] : 0;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.t - pad.b} fill={hover === i ? 'rgba(0,174,255,0.06)' : 'transparent'} />
              <rect x={x} y={y(v1)} width={w} height={Math.max(0, H - pad.b - y(v1))} rx={3} fill={color} />
              {secondaryKey && v2 > 0 && <rect x={x} y={y(v1 + v2)} width={w} height={Math.max(0, y(v1) - y(v1 + v2))} rx={3} fill={secondaryColor} />}
              {i % every === 0 && <text x={x + w / 2} y={H - 8} textAnchor="middle">{d[labelKey]}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="card" style={{ position: 'absolute', top: 0, right: 0, padding: '8px 12px', fontSize: 12, pointerEvents: 'none' }}>
          <strong>{data[hover][labelKey]}</strong>
          <div className="muted">{format(data[hover][valueKey])}{secondaryKey ? ` + ${format(data[hover][secondaryKey])}` : ''}</div>
        </div>
      )}
    </div>
  );
}

export function BarList({ items, format = (v) => v }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <EmptyState title="No data for this period" />;
  return (
    <div className="bar-list">
      {items.map((i) => (
        <div className="bl-row" key={i.key}>
          <span className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.label}</span>
          <div className="bl-track"><div className="bl-fill" style={{ width: `${(i.value / max) * 100}%`, background: i.color }} /></div>
          <strong className="mono" style={{ fontSize: 12 }}>{format(i.value)}</strong>
        </div>
      ))}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%', style }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} />;
}
