'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '@/lib/format';
import { errorMessage } from '@/lib/supabase';

type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  description?: string;
}

interface ToastApi {
  success: (title: string, description?: string) => void;
  error: (title: string, err?: unknown) => void;
  info: (title: string, description?: string) => void;
}

const Ctx = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((list) => [...list.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), t.kind === 'error' ? 8000 : 4000);
  }, []);

  const api: ToastApi = {
    success: (title, description) => push({ kind: 'success', title, description }),
    error: (title, err) => push({ kind: 'error', title, description: err ? errorMessage(err) : undefined }),
    info: (title, description) => push({ kind: 'info', title, description }),
  };

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 left-4 z-[60] flex flex-col items-end gap-2 sm:left-auto sm:w-96" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast-in pointer-events-auto flex w-full gap-3 rounded-xl border border-border bg-surface p-3.5 shadow-pop">
            <div className={cn('mt-0.5', t.kind === 'success' ? 'text-success' : t.kind === 'error' ? 'text-danger' : 'text-info')}>
              {t.kind === 'success' ? <CheckCircle2 className="size-4" /> : t.kind === 'error' ? <AlertTriangle className="size-4" /> : <Info className="size-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-fg">{t.title}</div>
              {t.description && <div className="mt-0.5 text-xs break-words text-muted">{t.description}</div>}
            </div>
            <button onClick={() => setToasts((l) => l.filter((x) => x.id !== t.id))} className="text-subtle hover:text-fg" aria-label="Dismiss">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
