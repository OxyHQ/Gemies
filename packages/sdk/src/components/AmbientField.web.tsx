import { ServerStyleSheet } from '@oxy.so/bloom/styles';
import { memo, useEffect, useId, useRef, useSyncExternalStore, type CSSProperties } from 'react';
import { Easing, type SharedValue } from 'react-native-reanimated';
import { ambientFieldCss } from './ambient-field-css';
import {
  FLOURISHES,
  PALETTES,
  PARALLAX_CURVE,
  REST_COLOR,
  REST_OPACITY_DARK,
  REST_OPACITY_LIGHT,
  type AmbientFieldProps,
} from './ambient-field-shared';

export type { AmbientFieldProps } from './ambient-field-shared';
export { PARALLAX_DURATION } from './ambient-field-shared';
export const PARALLAX_EASE = Easing.bezier(...PARALLAX_CURVE);

const listenVisibility = (notify: () => void) => {
  document.addEventListener('visibilitychange', notify);
  return () => document.removeEventListener('visibilitychange', notify);
};
const hidden = () => document.hidden;
const visibleOnServer = () => false;
let nextListenerId = -1;

// Raw input events set CSS variables. The browser owns the interpolation, and
// a field without an input source installs no listeners or animation clock.
function connect(element: HTMLElement, property: string, signal?: SharedValue<number>) {
  if (!signal) {
    element.style.removeProperty(property);
    if (property === '--gaudio') element.removeAttribute('data-audio-active');
    return;
  }
  const id = nextListenerId--;
  const update = (value: number) => {
    element.style.setProperty(property, String(value));
    if (property === '--gaudio') element.toggleAttribute('data-audio-active', value > 0);
  };
  update(signal.value);
  signal.addListener(id, update);
  return () => signal.removeListener(id);
}

export const AmbientField = memo(function AmbientField({
  layout = 'screen',
  agentState = 'idle',
  ambientMotion,
  waveAmplitude,
  intensity = 1,
  isDarkMode = false,
  entrance = false,
  pointerX,
  pointerY,
  exiting = false,
  paused = false,
}: AmbientFieldProps) {
  const root = useRef<HTMLDivElement>(null);
  const prefix = `gemies-ambient-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const inBackground = useSyncExternalStore(listenVisibility, hidden, visibleOnServer);
  useEffect(() => {
    const el = root.current;
    if (!el || paused || inBackground) return;
    const level = connect(el, '--gaudio', waveAmplitude);
    const x = connect(el, '--gpx', pointerX);
    const y = connect(el, '--gpy', pointerY);
    return () => {
      level?.();
      x?.();
      y?.();
    };
  }, [waveAmplitude, pointerX, pointerY, paused, inBackground]);

  return (
    <div
      ref={root}
      aria-hidden="true"
      className="gemies-field"
      data-sheet={layout === 'sheet' || undefined}
      data-dark={isDarkMode || undefined}
      data-enter={entrance || undefined}
      data-exit={exiting || undefined}
      data-paused={paused || inBackground || undefined}
      data-motion={ambientMotion}
      data-signal={Boolean(waveAmplitude || ambientMotion) || undefined}
      style={{ '--gintensity': intensity } as CSSProperties}
    >
      <ServerStyleSheet id="gemies-ambient" css={ambientFieldCss} />
      <div className="gemies-field-level">
        <svg className="gemies-field-floor">
          <defs>
            <radialGradient id={`${prefix}-rest`} cx="50%" cy="92%" r="50%">
              <stop
                stopColor={REST_COLOR}
                stopOpacity={isDarkMode ? REST_OPACITY_DARK : REST_OPACITY_LIGHT}
              />
              <stop offset="70%" stopColor={REST_COLOR} stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${prefix}-rest)`} />
        </svg>
        <div className="gemies-field-waves">
          <div className="gemies-field-blobs">
            {FLOURISHES.map((blob, i) => (
              <div key={blob.w} className={`gemies-blob gemies-field-b${i}`}>
                <div className="gemies-blob-fade">
                  <div className="gemies-blob-pointer">
                    <div className="gemies-blob-float">
                      <svg className="gemies-blob-shape" viewBox="0 0 100 100">
                        <defs>
                          <radialGradient id={`${prefix}-blob-${i}`} cx="35%" cy="35%" r="64%">
                            <stop stopColor={PALETTES[agentState][i]} />
                            <stop
                              offset="100%"
                              stopColor={PALETTES[agentState][i]}
                              stopOpacity="0"
                            />
                          </radialGradient>
                        </defs>
                        <circle cx="50" cy="50" r="50" fill={`url(#${prefix}-blob-${i})`} />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
