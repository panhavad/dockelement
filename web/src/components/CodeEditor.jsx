import { useRef } from 'preact/hooks';

export function CodeEditor({ value, onInput, errorLine, placeholder, readOnly, minHeight = 300 }) {
  const gutter = useRef(null);
  const lines = Math.max(1, (value || '').split('\n').length);
  const onKeyDown = (e) => {
    if (e.key !== 'Tab' || readOnly) return;
    e.preventDefault();
    const ta = e.currentTarget;
    const { selectionStart: s, selectionEnd: en } = ta;
    const next = `${ta.value.slice(0, s)}  ${ta.value.slice(en)}`;
    onInput(next);
    requestAnimationFrame(() => {
      ta.selectionStart = ta.selectionEnd = s + 2;
    });
  };
  return (
    <div class="code-editor" style={{ minHeight }}>
      <div class="gutter" ref={gutter} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} class={errorLine === i + 1 ? 'err-line' : ''}>
            {i + 1}
          </div>
        ))}
      </div>
      <textarea
        value={value}
        readOnly={readOnly}
        spellcheck={false}
        placeholder={placeholder}
        style={{ minHeight }}
        onInput={(e) => onInput && onInput(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
        aria-label="Compose file editor"
      />
    </div>
  );
}
