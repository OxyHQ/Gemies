import { restEasings } from './ambient-rest-curves.generated';
import {
  BLOB_OPACITY_DARK,
  BLOB_OPACITY_LIGHT,
  ENTER_CURVE,
  ENTER_DURATION,
  ENTER_FADE_DURATION,
  EXIT_CURVE,
  EXIT_OPACITY_DURATION,
  EXIT_TRANSFORM_DURATION,
  FIELD_BLUR,
  FLOURISHES,
  INTENSITY_RAMP,
  PARALLAX_CURVE,
  PARALLAX_DURATION,
  PULSE_DURATION,
  SHEET_LAYOUT,
  type FloatStop,
} from './ambient-field-shared';

const ease = (points: readonly number[]) => `cubic-bezier(${points.join(',')})`;
const translate = (x: number, y: number) => `translate(calc(${x} * var(--gx)), ${y}cqh)`;
const pose = ([x, y, scale]: FloatStop) => `${translate(x, y)} scale(${scale})`;
const sine = 'cubic-bezier(.3642,0,.6358,1)';

const BREATH_LAP = 7000;
const REST_LAP = 63000;
// Each float has the same four poses as the native field. The cubic is smoothstep
// with a linear time axis. The browser interpolates transforms without a JS clock.
const circles = FLOURISHES.map(
  (blob, i) => `
  @keyframes gemies-float-${i} {
    0%,100% { transform: ${pose([0, 0, 1])}; }
    33.333333% { transform: ${pose(blob.float[0])}; }
    66.666667% { transform: ${pose(blob.float[1])}; }
  }
  @keyframes gemies-enter-${i} {
    from { transform: ${translate(blob.sx, blob.sy)} scale(.55); }
    to { transform: ${translate(blob.rx, blob.ry)} scale(1); }
  }
  .gemies-field-b${i} {
    --gd:calc(${blob.w} * var(--gmax)); --gx-reach:${blob.px}px; --gy-reach:${blob.py}px;
    --gamp:${blob.amp}; --grest-easing:${restEasings[i]}; --glap:${blob.fdur}ms; --gdelay:${blob.delay}ms;
    --gfloat:gemies-float-${i}; --genter:gemies-enter-${i};
    transform: ${translate(blob.rx, blob.ry)};
  }
`,
).join('');

export const ambientFieldCss = `
@property --gemies-breath { syntax: "<number>"; inherits: true; initial-value: 0; }
@property --gemies-thinking { syntax: "<number>"; inherits: true; initial-value: 0; }
@keyframes gemies-breath { from { --gemies-breath:.04; } to { --gemies-breath:.09; } }
@keyframes gemies-thinking { from { --gemies-thinking:.08; } to { --gemies-thinking:.18; } }
@keyframes gemies-thinking-in { from { --gemies-thinking:0; } to { --gemies-thinking:.18; } }
@keyframes gemies-fade { from {opacity:0} to {opacity:1} }
@keyframes gemies-beat {
  from { transform:scale(calc(1 + var(--glevel) * (.3 * var(--gamp) - .15))); }
  to { transform:scale(calc(1 + var(--glevel) * (.3 * var(--gamp) + .15))); }
}
.gemies-field {
  position:absolute; inset:0; pointer-events:none; container-type:size;
  --gx:1cqw; --gmax:max(1cqw,1cqh); --gcenter:50%; --gopacity:${BLOB_OPACITY_LIGHT};
  --gexit-duration:${EXIT_OPACITY_DURATION}ms; --gexit-ease:${ease(EXIT_CURVE)}; --gplay:running;
  --gdelay-float:0ms;
}
.gemies-field[data-sheet] {
  --gx:${SHEET_LAYOUT.spread}cqw; --gmax:max(1cqw,1cqh,${SHEET_LAYOUT.reference / 100}px);
  --gcenter:${50 + SHEET_LAYOUT.shift * 100}%;
}
.gemies-field[data-dark] { --gopacity:${BLOB_OPACITY_DARK}; }
.gemies-field[data-paused] { --gplay:paused; }
.gemies-field[data-enter] .gemies-blob { --gdelay-float:calc(var(--gdelay) + ${ENTER_DURATION}ms); }
.gemies-field-level,.gemies-field-floor,.gemies-field-waves { position:absolute; inset:0; }
.gemies-field-level { opacity:var(--gintensity); transition:opacity ${INTENSITY_RAMP}ms cubic-bezier(.42,0,.58,1); }
.gemies-field-floor { width:100%; height:100%; transition:opacity var(--gexit-duration) var(--gexit-ease); }
.gemies-field-waves {
  filter:blur(${FIELD_BLUR}px);
  transition:opacity var(--gexit-duration) var(--gexit-ease), transform ${EXIT_TRANSFORM_DURATION}ms var(--gexit-ease);
}
.gemies-field[data-exit] .gemies-field-waves { opacity:.45; transform:translateY(12cqh) scale(1.1); }
.gemies-field[data-exit] .gemies-field-floor { opacity:.5; }
.gemies-field[data-motion] .gemies-field-waves { animation:gemies-breath 3500ms ${sine} infinite alternate var(--gplay); }
.gemies-field[data-motion="thinking"] .gemies-field-blobs {
  animation:gemies-thinking-in 1200ms ${sine} 1 var(--gplay), gemies-thinking 1200ms ${sine} 1200ms infinite alternate-reverse var(--gplay);
}
.gemies-blob {
  position:absolute; width:var(--gd); height:var(--gd);
  left:calc(var(--gcenter) - var(--gd) / 2); top:calc(50% - var(--gd) / 2);
  --glevel:max(var(--gemies-breath),var(--gemies-thinking),var(--gaudio,0));
  opacity:min(1, calc(var(--gopacity) * (1 + var(--glevel) * .5)));
}
.gemies-field[data-enter] .gemies-blob { animation:var(--genter) ${ENTER_DURATION}ms ${ease(ENTER_CURVE)} var(--gdelay) backwards; }
.gemies-field[data-enter] .gemies-blob-fade { animation:gemies-fade ${ENTER_FADE_DURATION}ms ${ease(ENTER_CURVE)} var(--gdelay) backwards; }
.gemies-blob-fade,.gemies-blob-pointer,.gemies-blob-float,.gemies-blob-shape { width:100%; height:100%; }
.gemies-blob-pointer {
  transform:translate(calc(var(--gpx,0) * var(--gx-reach)),calc(var(--gpy,0) * var(--gy-reach)));
  transition:transform ${PARALLAX_DURATION}ms ${ease(PARALLAX_CURVE)};
}
.gemies-blob-float { animation:var(--gfloat) var(--glap) cubic-bezier(.333333,0,.666667,1) var(--gdelay-float) infinite var(--gplay); mix-blend-mode:multiply; }
.gemies-field[data-dark] .gemies-blob-float { mix-blend-mode:screen; }
.gemies-blob-shape { display:block; }
.gemies-field[data-signal] .gemies-blob-shape { animation:gemies-beat ${PULSE_DURATION}ms ${sine} infinite alternate var(--gplay); }
@keyframes gemies-rest-scale { from { transform:scale(1); } to { transform:scale(1.05); } }
@keyframes gemies-rest-light { from { opacity:calc(var(--gopacity) * 1.02); } to { opacity:calc(var(--gopacity) * 1.045); } }
@media(prefers-reduced-motion:no-preference) {
  @supports (animation-timing-function:linear(0,1)) {
    .gemies-field[data-motion="idle"]:not([data-audio-active]) .gemies-field-waves { animation:none; }
    .gemies-field[data-motion="idle"]:not([data-audio-active]) .gemies-blob { opacity:1; }
    .gemies-field[data-motion="idle"]:not([data-audio-active]) .gemies-blob-pointer {
      animation:gemies-rest-light ${BREATH_LAP / 2}ms ${sine} infinite alternate var(--gplay);
    }
    .gemies-field[data-motion="idle"]:not([data-audio-active]) .gemies-blob-shape {
      animation:gemies-rest-scale ${REST_LAP}ms var(--grest-easing) infinite var(--gplay);
    }
  }
}
@media(prefers-reduced-motion:reduce) {
  .gemies-field *, .gemies-field[data-motion] .gemies-field-waves, .gemies-field[data-motion] .gemies-field-blobs,
  .gemies-field[data-enter] .gemies-blob, .gemies-field[data-enter] .gemies-blob-fade, .gemies-field[data-signal] .gemies-blob-shape {
    animation:none; transition:none;
  }
  .gemies-field .gemies-blob-pointer { transform:none; }
  .gemies-field[data-motion] .gemies-field-waves { --gemies-breath:.04; }
  .gemies-field[data-motion="thinking"] .gemies-field-blobs { --gemies-thinking:.08; }
  .gemies-field .gemies-blob-shape { transform:scale(calc(1 + var(--glevel) * (.3 * var(--gamp) - .15))); }
}
${circles}
`;
