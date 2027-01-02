import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { normalizeConfig, type SupportConfig } from './config';
import { createSupportController, type SupportController, type SupportState } from './controller';
import { mountSurface, type SurfacePart } from './surface';

const SupportContext = createContext<SupportController | null>(null);

export interface SupportProviderProps {
  config: SupportConfig;
  children?: ReactNode;
}

/**
 * Holds one support conversation for the tree below it. A new `tenantId` or `apiBaseUrl` starts a
 * new one; every other setting (locale, branding, callbacks) is picked up in place. An unusable
 * `tenantId` or `apiBaseUrl` throws while rendering, like any other wrong prop.
 */
export function SupportProvider({ config, children }: SupportProviderProps) {
  const key = `${config.tenantId}\n${config.apiBaseUrl ?? ''}`;
  const [entry, setEntry] = useState(() => ({
    key,
    controller: createSupportController(normalizeConfig(config)),
  }));
  let current = entry;
  if (entry.key !== key) {
    current = { key, controller: createSupportController(normalizeConfig(config)) };
    setEntry(current);
  }
  const { controller } = current;

  useEffect(() => {
    controller.setConfig(normalizeConfig(config));
  });
  useEffect(() => () => controller.stop(), [controller]);

  return <SupportContext.Provider value={controller}>{children}</SupportContext.Provider>;
}

function useController(): SupportController {
  const controller = useContext(SupportContext);
  if (controller === null) {
    throw new Error('Support components and useSupport() must be used inside <SupportProvider>.');
  }
  return controller;
}

export interface UseSupport {
  open(): void;
  close(): void;
  toggle(): void;
  /** Opens the widget on a fresh conversation with `draft` in the composer (it is not sent). */
  startConversation(draft?: string): void;
  isOpen: boolean;
  /** Answers that arrived while the widget was closed. */
  unread: number;
}

function useSupportState(controller: SupportController): SupportState {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}

export function useSupport(): UseSupport {
  const controller = useController();
  const { isOpen, unread } = useSupportState(controller);
  return useMemo(
    () => ({
      open: controller.open,
      close: controller.close,
      toggle: controller.toggle,
      startConversation: controller.startConversation,
      isOpen,
      unread,
    }),
    [controller, isOpen, unread],
  );
}

/** A host element whose Shadow root carries `parts` of the widget. */
function useSurface(parts: readonly SurfacePart[]) {
  const controller = useController();
  const host = useRef<HTMLDivElement>(null);
  const key = parts.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is `parts`, as a value.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    return mountSurface(element, controller, parts);
  }, [controller, key]);
  return host;
}

/**
 * The floating button that opens the chat: bottom-right, or bottom-left with
 * `branding.position`. Localized label and tooltip, and a dot when an answer arrived unseen.
 */
export function SupportLauncher() {
  const host = useSurface(['launcher']);
  return <div ref={host} data-oxy-support="launcher" />;
}

/**
 * The chat panel. Only its host element renders until the panel is opened for the first time; its
 * code is loaded then, so an app that mounts it pays nothing for a visitor who never asks.
 */
export function SupportWidget() {
  const host = useSurface(['panel']);
  return <div ref={host} data-oxy-support="widget" />;
}
