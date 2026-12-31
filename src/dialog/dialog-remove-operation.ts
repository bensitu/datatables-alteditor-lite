import {
  InternalOperationAbort,
  normalizeOperationError,
} from '../core/error-normalization.js';
import { assertCurrentSnapshots } from '../core/readonly-row-view.js';
import { dispatchEditorEvent } from '../editor/editor-event.js';
import { readHostRecords } from '../host/host-record-reader.js';

import type { AltEditorLiteError } from '../core/alt-editor-lite-error.js';
import type { AltEditorLiteLanguage } from '../core/alt-editor-lite-language.js';
import type {
  AltEditorLiteOptions,
  EditorErrorHookContext,
} from '../core/alt-editor-lite-options.js';
import type {
  OperationOwner,
  OwnedOperationRequest,
} from '../core/editing/operation-owner.js';
import type { AltEditorLite } from '../editor/alt-editor-lite.js';
import type { EditorErrorReporter } from '../editor/editor-error-reporter.js';
import type { EditorHost } from '../host/editor-host.js';

export interface DialogRemovePresentation {
  startSubmission(): void;
  restoreAfterAbort(): void;
  showOperationError(error: AltEditorLiteError): void;
  completeSuccess(): void;
}

export interface DialogRemoveOperationArguments<
  TRow extends object,
  TFormValues extends object,
  TTarget,
> {
  readonly editor: AltEditorLite<TRow, TFormValues>;
  readonly host: EditorHost<TRow, TTarget>;
  readonly eventTarget: EventTarget;
  readonly options: Readonly<AltEditorLiteOptions<TRow, TFormValues>>;
  readonly language: Readonly<AltEditorLiteLanguage>;
  readonly operationOwner: OperationOwner;
  readonly errorReporter: EditorErrorReporter<TRow, TFormValues>;
  readonly onPresentationComplete: () => void;
}

/** Persists and commits removal of one captured row set. */
export class DialogRemoveOperation<
  TRow extends object,
  TFormValues extends object,
  TTarget,
> {
  public constructor(
    private readonly arguments_: DialogRemoveOperationArguments<
      TRow,
      TFormValues,
      TTarget
    >,
  ) {}

  /** Runs one Remove confirmation submission. */
  public async run(
    targets: readonly TTarget[],
    rows: readonly Readonly<TRow>[],
    presentation: DialogRemovePresentation,
  ): Promise<void> {
    const request = this.arguments_.operationOwner.begin('remove', 'dialog');
    let phase: EditorErrorHookContext['phase'] = 'submit';

    try {
      presentation.startSubmission();
      if (!this.owns(request)) return;
      await readHostRecords(
        this.arguments_.host,
        targets,
        request.abortController.signal,
      );
      if (!this.owns(request)) {
        return;
      }
      dispatchEditorEvent<TRow, TFormValues, 'alteditor-lite:submit'>(
        this.arguments_.eventTarget,
        'alteditor-lite:submit',
        {
          editor: this.arguments_.editor,
          mode: 'dialog',
          operation: 'remove',
          rows,
          type: 'submit',
        },
      );
      if (!this.owns(request)) {
        return;
      }

      phase = 'persistence';
      if (this.arguments_.options.operations?.remove !== undefined) {
        await this.arguments_.operationOwner.persist(
          request,
          this.arguments_.options.operations.remove.bind(
            this.arguments_.options.operations,
            rows,
            this.arguments_.operationOwner.context(request),
          ),
        );
      } else {
        const current = await readHostRecords(
          this.arguments_.host,
          targets,
          request.abortController.signal,
        );
        assertCurrentSnapshots(
          rows,
          current,
          this.arguments_.language.errors.targetUnavailable,
        );
      }
      if (!this.owns(request)) {
        return;
      }

      phase = 'commit';
      await this.arguments_.operationOwner.wait(
        request,
        this.arguments_.host.applyRemove(targets, {
          mode: 'dialog',
          operation: 'remove',
          signal: request.abortController.signal,
        }),
      );
      if (!this.owns(request)) {
        return;
      }
      dispatchEditorEvent<TRow, TFormValues, 'alteditor-lite:success'>(
        this.arguments_.eventTarget,
        'alteditor-lite:success',
        {
          editor: this.arguments_.editor,
          mode: 'dialog',
          operation: 'remove',
          rows,
          type: 'success',
        },
      );
      if (!this.owns(request)) {
        return;
      }

      try {
        presentation.completeSuccess();
      } catch (rawError: unknown) {
        this.reportPresentationFailure(rawError, request, true, 'commit');
      }
      if (!this.owns(request)) return;
      this.arguments_.operationOwner.complete(request);
      try {
        this.arguments_.onPresentationComplete();
      } catch (rawError: unknown) {
        this.reportPresentationFailure(rawError, request, true, 'commit');
      }
      await this.arguments_.errorReporter.runAfterSuccess(
        {
          mode: 'dialog',
          operation: 'remove',
          rows,
        },
        this.arguments_.operationOwner.errorContext(request, 'afterSuccess', true),
      );
    } catch (rawError: unknown) {
      this.handleFailure(presentation, request, rawError, phase);
    }
  }

  private owns(request: OwnedOperationRequest<'remove'>): boolean {
    return this.arguments_.operationOwner.owns(request);
  }

  private handleFailure(
    presentation: DialogRemovePresentation,
    request: OwnedOperationRequest<'remove'>,
    rawError: unknown,
    phase: EditorErrorHookContext['phase'],
  ): void {
    if (!this.owns(request)) {
      return;
    }

    const operationError = normalizeOperationError(
      rawError,
      request.abortController.signal,
      this.arguments_.language,
    );
    const isCommitted =
      request.persistenceOutcome === 'acknowledged' || phase === 'commit';
    this.arguments_.operationOwner.complete(request);
    if (operationError instanceof InternalOperationAbort) {
      presentation.restoreAfterAbort();
      return;
    }

    try {
      presentation.showOperationError(operationError);
    } catch (rawPresentationError: unknown) {
      this.reportPresentationFailure(rawPresentationError, request, isCommitted, phase);
    }
    this.arguments_.errorReporter.report(
      operationError,
      this.arguments_.operationOwner.errorContext(request, phase, isCommitted),
      true,
    );
  }

  private reportPresentationFailure(
    rawError: unknown,
    request: OwnedOperationRequest<'remove'>,
    committed: boolean,
    phase: EditorErrorHookContext['phase'],
  ): void {
    const presentationError = normalizeOperationError(
      rawError,
      request.abortController.signal,
      this.arguments_.language,
    );
    if (presentationError instanceof InternalOperationAbort) {
      return;
    }
    this.arguments_.errorReporter.report(
      presentationError,
      this.arguments_.operationOwner.errorContext(request, phase, committed),
      false,
    );
  }
}
