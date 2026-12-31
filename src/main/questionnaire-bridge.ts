import type { BrowserWindow, IpcMain } from 'electron';

import {
  EMPTY_QUESTIONNAIRE_SNAPSHOT,
  IPC_CHANNELS,
  parseQuestionnaireDismissRequest,
  parseQuestionnaireSnapshotRequest,
  parseQuestionnaireSubmitRequest,
} from '../shared/bridge';
import type { QuestionnaireSnapshot } from '../shared/bridge';
import { isFromWindow, sendToWindow } from './ipc-window';

export interface QuestionnaireBridgeController {
  getQuestionnaireSnapshot(sessionId: string): QuestionnaireSnapshot;
  submitQuestionnaire(
    sessionId: string,
    id: string,
    answers: readonly string[],
    remarks: string,
  ): boolean;
  dismissQuestionnaire(sessionId: string, id: string): boolean;
  onQuestionnaireChanged(listener: (snapshot: QuestionnaireSnapshot) => void): () => void;
}

export function registerQuestionnaireBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  controller: QuestionnaireBridgeController,
): { dispose(): void } {
  const unsubscribe = controller.onQuestionnaireChanged((snapshot) => {
    sendToWindow(getWindow(), IPC_CHANNELS.questionnaireChanged, snapshot);
  });

  ipc.handle(
    IPC_CHANNELS.questionnaireSnapshot,
    (event, payload: unknown): QuestionnaireSnapshot => {
      if (!isFromWindow(event.sender, getWindow())) {
        return EMPTY_QUESTIONNAIRE_SNAPSHOT;
      }
      const request = parseQuestionnaireSnapshotRequest(payload);
      if (request === null) {
        return EMPTY_QUESTIONNAIRE_SNAPSHOT;
      }
      return controller.getQuestionnaireSnapshot(request.sessionId);
    },
  );

  ipc.handle(IPC_CHANNELS.questionnaireSubmit, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseQuestionnaireSubmitRequest(payload);
    if (request === null) {
      return false;
    }
    return controller.submitQuestionnaire(
      request.sessionId,
      request.id,
      request.answers,
      request.remarks,
    );
  });

  ipc.handle(IPC_CHANNELS.questionnaireDismiss, (event, payload: unknown): boolean => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const request = parseQuestionnaireDismissRequest(payload);
    if (request === null) {
      return false;
    }
    return controller.dismissQuestionnaire(request.sessionId, request.id);
  });

  return {
    dispose(): void {
      unsubscribe();
      ipc.removeHandler(IPC_CHANNELS.questionnaireSnapshot);
      ipc.removeHandler(IPC_CHANNELS.questionnaireSubmit);
      ipc.removeHandler(IPC_CHANNELS.questionnaireDismiss);
    },
  };
}
