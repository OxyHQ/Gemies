import { BREAKPOINTS } from '@oxy.so/bloom/styles';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Portal } from '@oxy.so/bloom/portal';
import { useWindowDimensions } from 'react-native';
import { CallModal, type CallPresentationProps } from './CallModal';

interface Pane {
  host: HTMLDivElement | null;
  setCovered: (covered: boolean) => void;
}

const PaneContext = createContext<Pane | null>(null);
const page: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
  position: 'relative',
};
const layer: CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 21 };
const surface: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100%',
  pointerEvents: 'auto',
  outline: 'none',
};

/** Each page owns its own outlet. Only the covered conversation becomes inert. */
export function CallPane({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [covered, setCovered] = useState(false);
  const pane = useMemo(() => ({ host, setCovered }), [host]);
  return (
    <PaneContext.Provider value={pane}>
      <div
        inert={covered}
        aria-hidden={covered || undefined}
        style={covered ? { ...page, opacity: 0 } : page}
      >
        {children}
      </div>
      <div ref={setHost} style={layer} />
    </PaneContext.Provider>
  );
}

export function CallPresentation(props: CallPresentationProps) {
  const pane = useContext(PaneContext);
  const { width } = useWindowDimensions();
  const host = width >= BREAKPOINTS.md ? pane?.host : null;
  const region = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!host || !pane) return;
    const previous = host.ownerDocument.activeElement;
    pane.setCovered(true);
    region.current?.focus({ preventScroll: true });
    return () => {
      pane.setCovered(false);
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [host, pane]);
  if (!host) return <CallModal {...props} />;
  return (
    <Portal container={host}>
      <section
        aria-label={props.name}
        ref={region}
        tabIndex={-1}
        style={surface}
        data-testid="gemie-call-pane"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            props.onMinimise();
          }
        }}
      >
        {props.children}
      </section>
    </Portal>
  );
}
