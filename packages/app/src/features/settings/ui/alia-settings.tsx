import { useDialogControl } from '@oxy.so/bloom/dialog';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { AliaSettingsContext } from './settings-context';

type SettingsDialogComponent = typeof import('./settings-dialog').default;

export function AliaSettingsProvider({ children }: { children: ReactNode }) {
  const control = useDialogControl();
  const [SettingsDialog, setDialog] = useState<SettingsDialogComponent | null>(null);
  const [loadError, setLoadError] = useState<Error | null>(null);
  const [request, setRequest] = useState<{ initialView: 'navigation' | 'page' } | null>(null);
  const [page, setPage] = useState('general');
  const [params, setParams] = useState<Record<string, string>>({});
  const wantsOpen = useRef(false);
  const visible = useRef(false);
  const pending = useRef<(() => void) | null>(null);

  const open = useCallback((next?: string, nextParams: Record<string, string> = {}) => {
    wantsOpen.current = true;
    setPage(next ?? 'general');
    setParams(nextParams);
    setRequest({ initialView: next ? 'page' : 'navigation' });
    // Import on the opening gesture so the first click can show the panel as soon as it loads.
    void import('./settings-dialog').then(
      ({ default: Dialog }) => setDialog(() => Dialog),
      (error: Error) => setLoadError(error),
    );
  }, []);
  const close = useCallback(() => {
    wantsOpen.current = false;
    control.close();
  }, [control]);
  const afterClose = useCallback(
    (action: () => void) => {
      if (!visible.current) {
        close();
        action();
        return;
      }
      pending.current = action;
      close();
    },
    [close],
  );
  const onReadyToOpen = useCallback(() => {
    if (request && wantsOpen.current) {
      visible.current = true;
      control.open();
    }
  }, [request, control]);
  const onClose = useCallback(() => {
    visible.current = false;
    const action = pending.current;
    pending.current = null;
    action?.();
  }, []);
  const value = useMemo(
    () => ({ open, close, afterClose, params }),
    [open, close, afterClose, params],
  );
  if (loadError) throw loadError;
  return (
    <AliaSettingsContext.Provider value={value}>
      {children}
      {request && SettingsDialog && (
        <SettingsDialog
          control={control}
          page={page}
          onPageChange={setPage}
          initialView={request.initialView}
          onReadyToOpen={onReadyToOpen}
          onClose={onClose}
        />
      )}
    </AliaSettingsContext.Provider>
  );
}
