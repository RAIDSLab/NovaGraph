/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Origin of the AI frame, set for the app build. AI assist is off without it. */
  readonly VITE_AI_FRAME_ORIGIN?: string;
  /** Origin of the app, set for the AI frame build. The frame only talks to it. */
  readonly VITE_APP_ORIGIN?: string;
}
