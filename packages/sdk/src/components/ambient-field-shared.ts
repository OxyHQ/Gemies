import type { SharedValue } from 'react-native-reanimated';
import type { AgentState } from '../types';

/** The blobs enter over 2.4s. */
export const ENTER_DURATION = 2400;
export const ENTER_CURVE = [0.22, 0.7, 0.24, 1] as const;
/** The enter keyframes reach full opacity at 60% of the run. */
export const ENTER_FADE_DURATION = ENTER_DURATION * 0.6;
/** Pointer parallax settle. */
export const PARALLAX_DURATION = 550;
export const PARALLAX_CURVE = [0.2, 0.7, 0.2, 1] as const;
/** Per-blob opacity — dark mode needs less to read the same. */
export const BLOB_OPACITY_LIGHT = 0.55;
export const BLOB_OPACITY_DARK = 0.4;
/** One blur over the whole field, not per blob. */
export const FIELD_BLUR = 70;
/** How long the intensity target takes to ramp, matching the voice overlay. */
export const INTENSITY_RAMP = 500;
/** Exit: the field sinks and dims while whatever is behind it rises. */
export const EXIT_OPACITY_DURATION = 800;
export const EXIT_TRANSFORM_DURATION = 900;
export const EXIT_CURVE = [0.2, 0.7, 0.2, 1] as const;
/**
 * A fast beat layered on top of the slow float, scaled by live amplitude.
 *
 * Removed once, for looking like a second canned animation, and put back: it is
 * part of how the field reads while DICTATING, which is the behaviour that was
 * asked for. Being scaled by the level is what makes it legitimate — at silence
 * the whole term is zero and the blob does not move at all.
 */
export const PULSE_DURATION = 900;

/**
 * How the field lays itself out in a container that is not a screen. The blobs are sized in
 * `vmax` of the field and laid out across its width, which on a short, wide card (the chat's
 * sheet) would make them half as big and pile them on the centre. The `sheet` layout draws
 * them at the size of a phone screen (`reference`), spread wider across the width (`spread`)
 * and shifted back toward the right (`shift`, a share of the width, since the spread leaves the
 * composition leaning left), cropped by the card's edges: the blue, warm and green of the
 * intro side by side. Asked for, not inferred from the height, so a short app screen is
 * never reinterpreted.
 */
export const SHEET_LAYOUT = { reference: 800, spread: 1.4, shift: 0.17 } as const;

/** One keyframe stop of a float loop: [translateX in vw, translateY in vh, scale]. */
export type FloatStop = readonly [number, number, number];

export type FlourishConfig = {
  /** Diameter, in vmax. */
  w: number;
  /** Where the blob enters from, in vw / vh. */
  sx: number;
  sy: number;
  /** Where it comes to rest, in vw / vh. */
  rx: number;
  ry: number;
  /** Entrance delay, in ms. */
  delay: number;
  /** Parallax reach at the pointer's extremes, in px. */
  px: number;
  py: number;
  /** Float loop period, in ms. */
  fdur: number;
  /** How strongly this blob answers the live amplitude. */
  amp: number;
  /** The float keyframes at 33% and 66%; both ends of the loop are the origin. */
  float: readonly [FloatStop, FloatStop];
};

/**
 * The three blobs are centred and then pushed down by `ry` (48–57vh), which is
 * what lays them along the bottom edge.
 */
export const FLOURISHES: readonly FlourishConfig[] = [
  {
    w: 51,
    sx: -52,
    sy: 70,
    rx: -22,
    ry: 50,
    delay: 850,
    px: 120,
    py: 72,
    fdur: 8000,
    amp: 1,
    float: [
      [4, 2, 1.08],
      [2, -3, 0.96],
    ],
  },
  {
    w: 47,
    sx: 52,
    sy: 72,
    rx: 20,
    ry: 48,
    delay: 1030,
    px: -144,
    py: 88,
    fdur: 11000,
    amp: 1.2,
    float: [
      [-4, 3, 0.94],
      [-2, -2, 1.06],
    ],
  },
  {
    w: 49,
    sx: 12,
    sy: 80,
    rx: -2,
    ry: 57,
    delay: 1190,
    px: 104,
    py: -76,
    fdur: 9500,
    amp: 0.9,
    float: [
      [-3, -3, 1.06],
      [2, 2, 0.95],
    ],
  },
];

/**
 * One hue per blob, per agent state. Idle and listening carry the field's own
 * triad; thinking and speaking keep the amber and indigo the voice visualiser
 * already established, so a call still reads as a call.
 *
 * These are literal hex values rather than theme tokens because the palette IS
 * the effect — a single themed hue collapses into a flat wash.
 */
export const PALETTES: Record<AgentState, readonly [string, string, string]> = {
  idle: ['#8b5ae0', '#b8c24a', '#f26a21'],
  listening: ['#8b5ae0', '#b8c24a', '#f26a21'],
  thinking: ['#92400e', '#eab308', '#fbbf24'],
  speaking: ['#1e2870', '#6366f1', '#9333ea'],
};

/** The warm ellipse low in the frame that keeps the bottom edge from going cold. */
export const REST_COLOR = '#c7a377';
export const REST_OPACITY_LIGHT = 0.122;
export const REST_OPACITY_DARK = 0.078;

export interface AmbientFieldProps {
  /** `screen` (default) fills a page; `sheet` is for a short card, see `SHEET_LAYOUT`. */
  layout?: 'screen' | 'sheet';
  /**
   * Combined amplitude from `useAmbientWave` — swells and brightens the blobs.
   * Omit where there is no audio (the intro) and the field simply rests.
   */
  waveAmplitude?: SharedValue<number>;
  /** Let the web field draw the idle breath and the optional thinking cycle alongside the live level. */
  ambientMotion?: 'idle' | 'thinking';
  /** Drives the palette. Defaults to the resting triad. */
  agentState?: AgentState;
  /** Overall opacity target; ramps over 500ms when it changes. */
  intensity?: number;
  isDarkMode?: boolean;
  /** Play the staggered 2.4s entrance. Off by default — only the intro wants it. */
  entrance?: boolean;
  /** Pointer parallax, normalised to -1..1. Omit for no parallax. */
  pointerX?: SharedValue<number>;
  /** @see pointerX */
  pointerY?: SharedValue<number>;
  /** Sink and dim the field while whatever sits behind it rises into view. */
  exiting?: boolean;
  /**
   * Stop the endless loops: the screen holding the field is not the one on
   * show (a route pushed over it keeps it mounted). The field also stops by
   * itself while the app is in the background or the browser tab is hidden.
   */
  paused?: boolean;
}
