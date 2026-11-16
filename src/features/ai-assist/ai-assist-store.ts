import { makeAutoObservable } from "mobx";

import type { AiStatus } from "../../../shared/ai-protocol";

import { AI_FRAME_ORIGIN } from "./config";
import { AiFrameClient } from "./frame-client";

class AiAssistStore {
  /** Null until the frame has connected. */
  status: AiStatus | null = null;
  settingsOpen = false;
  readonly client: AiFrameClient | null;

  constructor() {
    this.client = AI_FRAME_ORIGIN
      ? new AiFrameClient(AI_FRAME_ORIGIN, (status) => this.setStatus(status))
      : null;
    makeAutoObservable(this, { client: false });
  }

  get ready() {
    return this.status?.configured === true;
  }

  setStatus(status: AiStatus | null) {
    this.status = status;
  }

  openSettings() {
    this.settingsOpen = true;
  }

  closeSettings() {
    this.settingsOpen = false;
  }
}

export const aiAssist = new AiAssistStore();
