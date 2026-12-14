/** Window state the Linux glass-window caption buttons draw from. */
export interface WindowControlsState {
  readonly enabled: boolean;
  readonly maximized: boolean;
  readonly focused: boolean;
  readonly fullscreen: boolean;
}

export type WindowControlAction = "minimize" | "toggle-maximize" | "close";

export const DISABLED_WINDOW_CONTROLS_STATE: WindowControlsState = {
  enabled: false,
  maximized: false,
  focused: false,
  fullscreen: false,
};
