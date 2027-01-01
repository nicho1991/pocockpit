import type { BrowserWindow, IpcMain } from 'electron';

import {
  EMPTY_CONVERSATION_SNAPSHOT,
  IPC_CHANNELS,
  parseConversationSendRequest,
  parseConversationSnapshotRequest,
} from '../shared/bridge';
import type { ConversationSendMode, ConversationSnapshot } from '../shared/bridge';
import { isFromWindow, sendToWindow } from './ipc-window';

export interface ConversationBridgeController {
  getConversationSnapshot(sessionId: string): ConversationSnapshot | Promise<ConversationSnapshot>;
  sendConversationMessage(sessionId: string, text: string, mode: ConversationSendMode): boolean;
  onConversationChanged(listener: (snapshot: ConversationSnapshot) => void): () => void;
}

export function registerConversationBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  controller: ConversationBridgeController,
): { dispose(): void } {
  const unsubscribe = controller.onConversationChanged((snapshot) => {
    sendToWindow(getWindow(), IPC_CHANNELS.conversationChanged, snapshot);
  });

  ipc.handle(
    IPC_CHANNELS.conversationSnapshot,
    (event, payload: unknown): ConversationSnapshot | Promise<ConversationSnapshot> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return EMPTY_CONVERSATION_SNAPSHOT;
      }
      const request = parseConversationSnapshotRequest(payload);
      if (request === null) {
        return EMPTY_CONVERSATION_SNAPSHOT;
      }
      return controller.getConversationSnapshot(request.sessionId);
    },
  );

  ipc.handle(IPC_CHANNELS.conversationSend, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseConversationSendRequest(payload);
    if (request === null) {
      return false;
    }
    return controller.sendConversationMessage(request.sessionId, request.text, request.mode);
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.conversationSnapshot);
      ipc.removeHandler(IPC_CHANNELS.conversationSend);
    },
  };
}
