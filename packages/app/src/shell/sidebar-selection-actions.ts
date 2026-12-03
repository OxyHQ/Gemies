import { useTranslation } from '@/shared/i18n/use-translation';
import { confirm } from '@oxy.so/bloom/surfaces';
import { toast } from '@oxy.so/bloom/toast';
import { useRef } from 'react';
import { type SidebarSession, useSidebarField } from './sidebar-session';

export interface SidebarSelectionDeleteTarget {
  key: string;
  label: string;
  kind: 'chat' | 'gemie' | 'space' | 'project' | 'folder';
  run: () => Promise<void>;
}

export interface SidebarSelectionPinTarget {
  key: string;
  pinned: boolean;
  run: (pinned: boolean) => Promise<void>;
}

export type SidebarSelectionActions = (keys: readonly string[]) => {
  delete: readonly SidebarSelectionDeleteTarget[];
  pin?: readonly SidebarSelectionPinTarget[];
};

type SelectionTarget = SidebarSelectionDeleteTarget & { pin?: SidebarSelectionPinTarget };

/** Build the permission index on the first batch action, then reuse it until its inputs change. */
export function sidebarSelectionActions(
  buildTargets: () => ReadonlyMap<string, SelectionTarget>,
): SidebarSelectionActions {
  let index: ReadonlyMap<string, SelectionTarget> | undefined;
  return (keys) => {
    index ??= buildTargets();
    const targets: SidebarSelectionDeleteTarget[] = [];
    const pins: SidebarSelectionPinTarget[] = [];
    for (const key of keys) {
      const target = index.get(key);
      if (target) {
        targets.push(target);
        if (target.pin) pins.push(target.pin);
      }
    }
    return { delete: targets, pin: pins };
  };
}

interface SelectedItem {
  key: string;
  label: string;
}

function selectionTargets<T extends { key: string }>(
  items: readonly SelectedItem[],
  available: readonly T[] | undefined,
) {
  const byKey = new Map(available?.map((target) => [target.key, target]));
  return items.flatMap(({ key, label }) => {
    const target = byKey.get(key);
    return target ? [{ ...target, label }] : [];
  });
}

async function applyToSelection<T extends { key: string }>(
  targets: readonly T[],
  apply: (target: T) => Promise<boolean>,
) {
  const completed = new Set<string>();
  for (const target of targets) {
    // Collection operations replace the same account snapshot, so settle one before the next.
    try {
      if (await apply(target)) completed.add(target.key);
    } catch {
      // Continue with the other items and leave this row selected.
    }
  }
  return completed;
}

export function useSidebarSelectionBatch(
  session: SidebarSession,
  selected: readonly SelectedItem[],
  actions: SidebarSelectionActions | undefined,
  onCompleted: (keys: ReadonlySet<string>) => void,
) {
  const { t } = useTranslation();
  const pending = useSidebarField(session, 'pendingBatch');
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const available = selected.length > 1 ? actions?.(selected.map(({ key }) => key)) : undefined;
  const targets = selectionTargets(selected, available?.delete);
  const pins = selectionTargets(selected, available?.pin);
  const canPin = pins.length > 1 && pins.length === selected.length;
  const pin = !pins.every(({ pinned }) => pinned);

  async function run(action: () => Promise<void>) {
    if (session.getState().pendingBatch) return;
    session.setState({ pendingBatch: true });
    try {
      await action();
    } finally {
      session.setState({ pendingBatch: false });
    }
  }

  const askDelete = () => {
    if (targets.length === 0) return;
    return run(async () => {
      const effects = targets.map(({ kind, label }) =>
        t(`sidebar.selection.deleteEffect.${kind}`, { label }),
      );
      const ok = await confirm({
        title: t('sidebar.selection.deleteTitle', { count: targets.length }),
        description: [...effects, '', t('sidebar.selection.deleteIrreversible')].join('\n'),
        confirmLabel: t('common.delete'),
        cancelLabel: t('common.cancel'),
        destructive: true,
      });
      if (!ok) return;

      const deleted = await applyToSelection(targets, async (target) => {
        // Permissions may change while the confirmation or a previous item is pending.
        const current = latestActions
          .current?.([target.key])
          .delete.find(({ key }) => key === target.key);
        if (current?.kind !== target.kind) return false;
        await current.run();
        return true;
      });
      onCompleted(deleted);
      const failed = targets.length - deleted.size;
      if (failed === 0) toast.success(t('sidebar.selection.deleted', { count: deleted.size }));
      else if (deleted.size === 0)
        toast.error(t('sidebar.selection.deleteFailed', { count: failed }));
      else toast.error(t('sidebar.selection.deletePartial', { deleted: deleted.size, failed }));
    });
  };

  const setPinned = () => {
    if (!canPin) return;
    return run(async () => {
      const completed = await applyToSelection(pins, async (target) => {
        const current = latestActions
          .current?.([target.key])
          .pin?.find(({ key }) => key === target.key);
        if (!current) return false;
        if (current.pinned !== pin) await current.run(pin);
        return true;
      });
      onCompleted(completed);
      const failed = pins.length - completed.size;
      if (failed === 0) {
        toast.success(
          t(pin ? 'sidebar.selection.pinned' : 'sidebar.selection.unpinned', {
            count: completed.size,
          }),
        );
      } else if (completed.size === 0) {
        toast.error(
          t(pin ? 'sidebar.selection.pinFailed' : 'sidebar.selection.unpinFailed', {
            count: failed,
          }),
        );
      } else {
        toast.error(
          t(pin ? 'sidebar.selection.pinPartial' : 'sidebar.selection.unpinPartial', {
            completed: completed.size,
            failed,
          }),
        );
      }
    });
  };

  return { pending, deleteCount: targets.length, askDelete, canPin, pin, setPinned };
}
