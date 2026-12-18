import React, { useEffect, useState } from 'react';
import Editor from '@monaco-editor/react';

// Maps the runner's language ids to Monaco language ids.
const MONACO_LANG: Record<string, string> = {
  python: 'python',
  javascript: 'javascript',
  java: 'java',
  cpp: 'cpp',
  c: 'c',
  sql: 'sql',
};

const isDark = () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

/** VS Code-style editor (Monaco): syntax highlighting, line numbers, bracket matching, auto-indent, find, minimap. */
export const CodeEditor: React.FC<{
  value: string;
  onChange: (v: string) => void;
  language?: string;
  readOnly?: boolean;
  height?: number;
  ariaLabel?: string;
}> = ({ value, onChange, language = 'python', readOnly = false, height = 360, ariaLabel }) => {
  const [dark, setDark] = useState(isDark());

  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(isDark()));
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  return (
    <div
      className="overflow-hidden rounded-xl border border-[var(--border-color,#2D2824)]"
      aria-label={ariaLabel}
      style={{ height }}
    >
      <Editor
        height="100%"
        language={MONACO_LANG[language] || 'plaintext'}
        theme={dark ? 'vs-dark' : 'light'}
        value={value}
        onChange={(v) => onChange(v ?? '')}
        loading={<div className="p-4 text-xs text-[var(--text-secondary)]">Loading editor…</div>}
        options={{
          readOnly,
          fontSize: 13,
          fontFamily: "'Cascadia Code', 'Fira Code', Consolas, 'Courier New', monospace",
          fontLigatures: true,
          minimap: { enabled: true },
          lineNumbers: 'on',
          tabSize: 4,
          insertSpaces: true,
          automaticLayout: true,
          scrollBeyondLastLine: false,
          bracketPairColorization: { enabled: true },
          autoClosingBrackets: 'always',
          formatOnPaste: false,
          wordWrap: 'off',
          renderLineHighlight: 'all',
          smoothScrolling: true,
          padding: { top: 10, bottom: 10 },
        }}
      />
    </div>
  );
};
