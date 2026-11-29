import * as React from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
  sublabel?: string;
  badge?: string;
  group?: string;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  direction?: "down" | "up";
  className?: string;
}

export function Select({
  value,
  options,
  onChange,
  placeholder = "اختر...",
  searchable = false,
  searchPlaceholder = "بحث...",
  direction = "down",
  className,
}: SelectProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const rootRef = React.useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const filtered = query.trim()
    ? options.filter(
        (o) =>
          o.label.includes(query.trim()) ||
          (o.sublabel && o.sublabel.includes(query.trim()))
      )
    : options;

  return (
    <div ref={rootRef} className={cn("relative w-full", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-alt)] px-3 text-right text-[0.88rem] font-medium text-[var(--text)] hover:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-soft)] cursor-pointer transition-colors"
      >
        <span className="truncate">
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          className={cn(
            "absolute right-0 left-0 z-50 flex max-h-72 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--popover)] text-[var(--text)] shadow-xl",
            direction === "up" ? "bottom-full mb-1.5" : "top-full mt-1.5"
          )}
        >
          {searchable && (
            <div className="relative border-b border-[var(--border)] p-2">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-alt)] pr-2.5 pl-8 text-[0.84rem] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          <div className="overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <div className="py-4 text-center text-[0.84rem] text-[var(--text-muted)]">
                لا توجد نتائج
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const prevGroup = idx > 0 ? filtered[idx - 1].group : undefined;
                const showGroupHeader = opt.group && opt.group !== prevGroup;
                return (
                  <React.Fragment key={opt.value}>
                    {showGroupHeader && (
                      <div
                        className={cn(
                          "px-2.5 pt-2 pb-1 text-[0.74rem] font-bold text-[var(--accent)]",
                          idx > 0 && "mt-1 border-t border-[var(--border)]"
                        )}
                      >
                        {opt.group}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onChange(opt.value);
                        setOpen(false);
                        setQuery("");
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-[0.86rem] transition-colors cursor-pointer",
                        isSelected
                          ? "bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                          : "text-[var(--text)] hover:bg-[var(--surface-alt)]"
                      )}
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate">{opt.label}</span>
                        {opt.sublabel && (
                          <span className="truncate text-[0.76rem] text-[var(--text-muted)]">
                            {opt.sublabel}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {opt.badge && (
                          <span className="rounded-md bg-[var(--surface-alt)] px-1.5 py-0.5 text-[0.72rem] text-[var(--text-muted)]">
                            {opt.badge}
                          </span>
                        )}
                        {isSelected && (
                          <Check className="h-4 w-4 text-[var(--accent)]" />
                        )}
                      </div>
                    </button>
                  </React.Fragment>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
