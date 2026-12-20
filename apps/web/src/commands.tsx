import { useEffect, useRef, useState } from 'react';

export type Command = { label: string; group: string; run: () => void };

export function CommandMenu({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState(0);
  const matches = commands
    .filter(({ label, group }) =>
      `${group} ${label}`.toLowerCase().includes(query.trim().toLowerCase())
    )
    .slice(0, 32);

  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selection]);

  function run(command: Command) {
    onClose();
    command.run();
  }

  return (
    <dialog ref={dialog} className="command-dialog" aria-label="Command menu" onCancel={onClose}>
      <header>
        <input
          type="search"
          ref={input}
          aria-label="Find a command or recorded item"
          placeholder="Find a command or recorded item…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelection(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setSelection((index) =>
                Math.max(
                  0,
                  Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))
                )
              );
            } else if (event.key === 'Enter' && matches[selection]) {
              event.preventDefault();
              run(matches[selection]);
            }
          }}
        />
      </header>
      {matches.length ? (
        <ul>
          {matches.map((command, index) => (
            <li key={index}>
              <button aria-current={selection === index} onClick={() => run(command)}>
                {command.label}
                <small>{command.group}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="command-empty">No commands or records match your search.</p>
      )}
      <footer>
        <small>↑ ↓ Navigate · Enter Open · Esc Close</small>
      </footer>
    </dialog>
  );
}
