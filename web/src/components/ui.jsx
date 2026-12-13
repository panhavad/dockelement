import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  X, Check, CircleAlert, Info, LoaderCircle, Search, Eye, EyeOff, ChevronUp, ChevronDown, ArrowUpDown, TriangleAlert, CircleCheck, Inbox,
} from 'lucide-preact';
import { appStore, useApp } from '../state.js';

export function Spinner({ size = 16 }) {
  return <LoaderCircle size={size} class="spin" />;
}

export function Button({ variant = 'plain', size, icon: Icon, loading, children, class: cls = '', iconSize, ...rest }) {
  return (
    <button type="button" class={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} ${cls}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <Spinner size={iconSize || 15} /> : Icon ? <Icon size={iconSize || 15} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, title, variant = '', size, loading, class: cls = '', ...rest }) {
  return (
    <button type="button" class={`icon-btn ${variant} ${size === 'sm' ? 'sm' : ''} ${cls}`} title={title} aria-label={title} disabled={loading || rest.disabled} {...rest}>
      {loading ? <Spinner size={size === 'sm' ? 14 : 16} /> : <Icon size={size === 'sm' ? 15 : 17} />}
    </button>
  );
}

export function Field({ label, help, error, children, tip, class: cls = '', style, as: Tag = 'label' }) {
  return (
    <Tag class={`field ${cls}`} style={style}>
      {label && (
        <span class="field-label">
          {label}
          {tip && <Info size={12} class="muted" title={tip} />}
        </span>
      )}
      {children}
      {error ? <span class="field-error">{error}</span> : help ? <span class="field-help">{help}</span> : null}
    </Tag>
  );
}

export function Input({ icon: Icon, value, onInput, end, suffix, invalid, size, disabled, class: cls = '', inputRef, ...rest }) {
  return (
    <div class={`input-wrap ${invalid ? 'invalid' : ''} ${size === 'sm' ? 'sm' : ''} ${disabled ? 'disabled' : ''} ${cls}`}>
      {Icon && (
        <span class="adorn">
          <Icon size={15} />
        </span>
      )}
      <input ref={inputRef} value={value ?? ''} disabled={disabled} onInput={(e) => onInput && onInput(e.currentTarget.value)} {...rest} style={Icon ? undefined : { paddingLeft: 10 }} />
      {suffix && <span class="adorn-sep">{suffix}</span>}
      {end && <span class="adorn-end">{end}</span>}
    </div>
  );
}

export function PasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <Input
      {...props}
      type={show ? 'text' : 'password'}
      end={<IconButton size="sm" icon={show ? EyeOff : Eye} title={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)} tabIndex={-1} />}
    />
  );
}

export function SearchInput({ value, onInput, placeholder = 'Search...', ...rest }) {
  return (
    <Input
      icon={Search}
      value={value}
      onInput={onInput}
      placeholder={placeholder}
      end={value ? <IconButton size="sm" icon={X} title="Clear" onClick={() => onInput('')} /> : null}
      {...rest}
    />
  );
}

export function Select({ icon: Icon, value, onChange, options, placeholder, size, disabled, class: cls = '', ...rest }) {
  return (
    <div class={`input-wrap ${size === 'sm' ? 'sm' : ''} ${disabled ? 'disabled' : ''} ${cls}`}>
      {Icon && (
        <span class="adorn">
          <Icon size={15} />
        </span>
      )}
      <select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value)} style={Icon ? undefined : { paddingLeft: 10 }} {...rest}>
        {placeholder !== undefined && (
          <option value="" disabled={!rest.allowEmpty}>
            {placeholder}
          </option>
        )}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled, title }) {
  return (
    <label class={`switch ${disabled ? 'disabled' : ''}`} title={title}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span class="track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Segmented({ value, onChange, options }) {
  return (
    <div class="segmented" role="tablist">
      {options.map((o) => (
        <button type="button" key={o.value} class={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)} disabled={o.disabled}>
          {o.icon && <o.icon size={14} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Card({ title, icon: Icon, actions, hint, children, class: cls = '', bodyClass = 'card-body', noBody, ...rest }) {
  return (
    <section class={`card ${cls}`} {...rest}>
      {(title || actions) && (
        <div class="card-head">
          <h3>
            {Icon && <Icon size={18} />}
            {title}
          </h3>
          <div class="row">
            {hint && <span class="hint">{hint}</span>}
            {actions}
          </div>
        </div>
      )}
      {noBody ? children : <div class={bodyClass}>{children}</div>}
    </section>
  );
}

export function Badge({ color = '', children, plain, title }) {
  return (
    <span class={`badge ${color} ${plain ? 'plain' : ''}`} title={title}>
      {children}
    </span>
  );
}

export function Alert({ type = 'info', children, icon }) {
  const Icon = icon || { info: Info, warning: TriangleAlert, danger: CircleAlert, success: CircleCheck }[type];
  return (
    <div class={`alert ${type}`}>
      <Icon size={17} class="alert-icon" />
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

export function Empty({ icon: Icon = Inbox, title, children }) {
  return (
    <div class="empty">
      <div class="empty-icon">
        <Icon size={22} />
      </div>
      <b>{title}</b>
      {children && <div class="small">{children}</div>}
    </div>
  );
}

export function Tabs({ value, onChange, tabs }) {
  return (
    <div class="tabs">
      {tabs.map((t) => (
        <button type="button" key={t.value} class={value === t.value ? 'on' : ''} onClick={() => onChange(t.value)}>
          {t.icon && <t.icon size={15} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, icon: Icon, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div class="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose && onClose()}>
      <div class={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>
            {Icon && <Icon size={18} />}
            {title}
          </h3>
          {onClose && <IconButton icon={X} title="Close" onClick={onClose} />}
        </div>
        <div class="modal-body">{children}</div>
        {footer && <div class="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- confirm dialog (promise based) ----------
let confirmState = null;
const confirmSubs = new Set();
export function confirmDialog(opts) {
  return new Promise((resolve) => {
    confirmState = { ...opts, resolve };
    confirmSubs.forEach((fn) => fn(confirmState));
  });
}

export function ConfirmHost() {
  const [state, setState] = useState(null);
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    const fn = (s) => {
      setChecked(false);
      setState(s);
    };
    confirmSubs.add(fn);
    return () => confirmSubs.delete(fn);
  }, []);
  if (!state) return null;
  const close = (v) => {
    state.resolve(v ? (state.checkbox ? { checked } : true) : false);
    setState(null);
  };
  const Icon = state.icon || (state.danger ? TriangleAlert : Info);
  return (
    <Modal
      title={state.title || 'Are you sure?'}
      icon={Icon}
      onClose={() => close(false)}
      footer={
        <>
          <Button variant="outline" icon={X} onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant={state.danger ? 'danger-solid' : 'primary'} icon={state.confirmIcon || Check} onClick={() => close(true)}>
            {state.confirmText || 'Confirm'}
          </Button>
        </>
      }
    >
      <div class="text-2">{state.message}</div>
      {state.checkbox && (
        <label class="row small" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} />
          {state.checkbox}
        </label>
      )}
    </Modal>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div class="toasts" aria-live="polite">
      {toasts.map((t) => {
        const Icon = t.type === 'success' ? CircleCheck : t.type === 'error' ? CircleAlert : Info;
        return (
          <div key={t.id} class={`toast ${t.type}`}>
            <Icon size={17} class="t-icon" />
            <div style={{ flex: 1 }}>{t.message}</div>
            <IconButton size="sm" icon={X} title="Dismiss" onClick={() => appStore.set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }))} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Sortable/selectable table. Sorting and filtering happen entirely client side.
 * columns: [{ key, label, render(row), sort: value|fn|false, class }]
 * canSelect(row) disables the checkbox of rows that cannot take bulk actions.
 */
export function DataTable({ columns, rows, rowKey, selectable, selected, onSelect, empty, initialSort, rowClass, canSelect = () => true }) {
  const [sort, setSort] = useState(initialSort || null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;
    const get = typeof col.sort === 'function' ? col.sort : (r) => r[col.key];
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      const r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true });
      return r * sort.dir;
    });
  }, [rows, sort, columns]);
  const pickable = selectable ? rows.filter(canSelect) : [];
  const allSelected = selectable && pickable.length > 0 && pickable.every((r) => selected.has(rowKey(r)));
  const toggleAll = () => onSelect(allSelected ? new Set() : new Set(pickable.map(rowKey)));
  const toggle = (k) => {
    const n = new Set(selected);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    onSelect(n);
  };
  return (
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            {selectable && (
              <th style={{ width: 36 }}>
                <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" />
              </th>
            )}
            {columns.map((c) => {
              const sortable = c.sort !== false && c.label;
              const on = sort && sort.key === c.key;
              return (
                <th
                  key={c.key}
                  class={`${sortable ? 'sortable' : ''} ${c.class || ''}`}
                  onClick={sortable ? () => setSort(on ? { key: c.key, dir: -sort.dir } : { key: c.key, dir: 1 }) : undefined}
                >
                  <span class="row" style={{ gap: 4, flexWrap: 'nowrap', justifyContent: c.class === 'num' ? 'flex-end' : undefined }}>
                    {c.label}
                    {sortable && (on ? sort.dir > 0 ? <ChevronUp size={12} /> : <ChevronDown size={12} /> : <ArrowUpDown size={11} class="muted" />)}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.length === 0 ? (
            <tr>
              <td colSpan={columns.length + (selectable ? 1 : 0)}>{empty || <Empty title="Nothing here yet" />}</td>
            </tr>
          ) : (
            sorted.map((r) => {
              const k = rowKey(r);
              return (
                <tr key={k} class={`${selectable && selected.has(k) ? 'selected' : ''} ${rowClass ? rowClass(r) : ''}`}>
                  {selectable && (
                    <td>
                      <input type="checkbox" checked={selected.has(k)} disabled={!canSelect(r)} onChange={() => toggle(k)} aria-label="Select row" />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.key} class={c.class || ''}>
                      {c.render ? c.render(r) : r[c.key]}
                    </td>
                  ))}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Toolbar segment shown while rows are selected: count, bulk action buttons, clear. */
export function BulkBar({ count, onClear, children }) {
  if (!count) return null;
  return (
    <span class="bulk-bar">
      <b>{count} selected</b>
      {children}
      <Button size="sm" variant="plain" icon={X} onClick={onClear}>Clear</Button>
    </span>
  );
}

export function GitHubIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" class="svg-icon">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

export function GoogleIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" class="svg-icon">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function Logo({ size = 24 }) {
  return <img src="/favicon.svg" width={size} height={size} alt="" />;
}
