import { sandboxTerminateConfirmation } from '../shared/sandbox-terminate';
import type { SandboxTerminateConfirmation } from '../shared/sandbox-terminate';
import type { SandboxRow } from '../shared/sandbox';

export interface SandboxTerminateDialogHandlers {
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

function dialogButton(className: string, label: string): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  return element;
}

export function createSandboxTerminateDialog(
  row: SandboxRow,
  handlers: SandboxTerminateDialogHandlers,
): HTMLElement {
  const copy: SandboxTerminateConfirmation = sandboxTerminateConfirmation(row);
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop sbx-confirm-backdrop';
  const dialog = document.createElement('div');
  dialog.className = 'confirm-dialog sbx-confirm';
  dialog.dataset['sandboxName'] = row.name;
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', copy.title);
  const heading = document.createElement('h2');
  heading.textContent = copy.title;
  const detail = document.createElement('p');
  detail.textContent = copy.detail;
  const actions = document.createElement('div');
  actions.className = 'confirm-actions';
  const cancel = dialogButton('btn sbx-confirm-cancel', copy.cancelLabel);
  cancel.dataset['action'] = 'cancel-terminate';
  cancel.addEventListener('click', handlers.onCancel);
  const confirm = dialogButton('btn btn-danger sbx-confirm-terminate', copy.confirmLabel);
  confirm.dataset['action'] = 'confirm-terminate';
  confirm.addEventListener('click', handlers.onConfirm);
  actions.append(cancel, confirm);
  dialog.append(heading, detail, actions);
  backdrop.append(dialog);
  return backdrop;
}
