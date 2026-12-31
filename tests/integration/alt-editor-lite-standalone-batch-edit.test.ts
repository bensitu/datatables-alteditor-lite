import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AltEditorLiteError } from '../../src/core/alt-editor-lite-error.js';
import { AltEditorLite } from '../../src/editor/alt-editor-lite.js';
import { StandaloneHost } from '../../src/standalone/standalone-host.js';

import { installDialogElementSupport } from './standalone-test-fixture.js';

import type { HostBatchUpdate } from '../../src/host/editor-host.js';

interface RecordRow {
  readonly id: string;
  readonly name: string;
}

interface RecordValues {
  readonly name: string;
}

describe('AltEditorLite Standalone batch edit', () => {
  let editor: AltEditorLite<RecordRow, RecordValues, string> | undefined;
  let restoreDialogElement: () => void;

  beforeAll(() => {
    restoreDialogElement = installDialogElementSupport();
  });

  afterAll(() => {
    restoreDialogElement();
  });

  afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.body.replaceChildren();
  });

  it('invalidates pending close decisions for batch overrides and restoration', async () => {
    const beforeClose = vi.fn(() => new Promise<void>(() => undefined));
    const host = new StandaloneHost<RecordRow, string>({
      eventTarget: new EventTarget(),
      read: (id) => ({ id, name: 'Alpha' }),
      applyUpdates: vi.fn(),
    });
    editor = new AltEditorLite(host, {
      fields: [{ label: 'Name', name: 'name', type: 'text' }],
      hooks: { beforeClose },
    });
    await editor.openBatchEditDialog(['a', 'b']);
    const closing = editor.closeDialog();
    await vi.waitFor(() => {
      expect(beforeClose).toHaveBeenCalledOnce();
    });
    editor.getField('name')?.setValue('Beta');
    await closing;
    expect(editor.getState().status).toBe('open');
    const closingOverride = editor.closeDialog();
    await vi.waitFor(() => {
      expect(beforeClose).toHaveBeenCalledTimes(2);
    });
    document
      .querySelector<HTMLButtonElement>(
        '.alteditor-lite-batch-field__action:not([hidden])',
      )
      ?.click();
    await closingOverride;
    expect(editor.getState().status).toBe('open');
    await expect(editor.getField('name')?.getValue()).resolves.toBe('Alpha');
  });

  it('keeps the whole batch unchanged when a nested value changes before submission', async () => {
    let city = 'Osaka';
    const applyUpdates = vi.fn();
    const onError = vi.fn();
    const host = new StandaloneHost<RecordRow, string>({
      read: (id) => ({
        id,
        name: 'Alpha',
        profile: { city: id === 'a' ? 'Tokyo' : city },
      }),
      applyUpdates,
    });
    editor = new AltEditorLite(host, {
      fields: [{ label: 'Name', name: 'name', type: 'text' }],
      hooks: {
        beforeSubmit: () => {
          city = 'Kyoto';
        },
        onError,
      },
    });
    await editor.openBatchEditDialog(['a', 'b']);
    editor.getField('name')?.setValue('Updated');
    document
      .querySelector<HTMLFormElement>('.alteditor-lite-batch-form')
      ?.requestSubmit();
    await vi.waitFor(() => {
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'TARGET_UNAVAILABLE' }),
        expect.objectContaining({ committed: false }),
      );
    });
    expect(applyUpdates).not.toHaveBeenCalled();
  });

  it('applies one common value to ordered explicit targets', async () => {
    const records = new Map<string, RecordRow>([
      ['record-a', { id: 'record-a', name: 'Alpha' }],
      ['record-b', { id: 'record-b', name: 'Beta' }],
    ]);
    const lifecycle: string[] = [];
    const dirtyStates: boolean[] = [];
    const applyUpdates = vi.fn(
      (updates: readonly Readonly<HostBatchUpdate<RecordRow, string>>[]) => {
        lifecycle.push('apply');
        for (const { row, target } of updates) {
          records.set(target, row);
        }
      },
    );
    const eventTarget = new EventTarget();
    for (const eventName of [
      'alteditor-lite:open',
      'alteditor-lite:submit',
      'alteditor-lite:success',
      'alteditor-lite:close',
    ]) {
      eventTarget.addEventListener(eventName, () => {
        lifecycle.push(eventName);
      });
    }
    const host = new StandaloneHost<RecordRow, string>({
      applyUpdates,
      eventTarget,
      read: (target) => {
        const row = records.get(target);
        if (row === undefined) {
          throw new Error('The requested record is unavailable.');
        }
        return row;
      },
    });
    editor = new AltEditorLite(host, {
      editing: { dialog: { closeOnSuccess: false, enabled: true } },
      fields: [{ label: 'Name', name: 'name', type: 'text' }],
      hooks: {
        beforeClose: ({ dirty }) => {
          dirtyStates.push(dirty);
        },
      },
    });

    await editor.openBatchEditDialog(['record-a', 'record-b']);
    const batchField = document.querySelector<HTMLElement>(
      '[data-alteditor-lite-batch-field="name"]',
    );
    const setValueButton = batchField?.querySelector<HTMLButtonElement>(
      '.alteditor-lite-batch-field__state .alteditor-lite-batch-field__action',
    );
    const input = batchField?.querySelector<HTMLInputElement>('input');
    setValueButton?.click();
    if (input === null || input === undefined) {
      throw new Error('Expected a batch name input.');
    }
    input.value = 'Shared name';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document
      .querySelector<HTMLFormElement>('.alteditor-lite-batch-form')
      ?.requestSubmit();

    await vi.waitFor(() => {
      expect(editor?.getState().status).toBe('open');
    });
    expect([...records.values()].map(({ name }) => name)).toEqual([
      'Shared name',
      'Shared name',
    ]);
    expect(applyUpdates).toHaveBeenCalledOnce();
    expect(applyUpdates.mock.calls[0]?.[0].map(({ target }) => target)).toEqual([
      'record-a',
      'record-b',
    ]);
    expect(lifecycle).toEqual([
      'alteditor-lite:open',
      'alteditor-lite:submit',
      'apply',
      'alteditor-lite:success',
    ]);
    await editor.closeDialog();
    expect(dirtyStates).toEqual([false]);
    expect(lifecycle).toEqual([
      'alteditor-lite:open',
      'alteditor-lite:submit',
      'apply',
      'alteditor-lite:success',
      'alteditor-lite:close',
    ]);
  });

  it('presents retryable multi-record field errors before applying rows', async () => {
    const records = new Map<string, RecordRow>([
      ['record-a', { id: 'record-a', name: 'Alpha' }],
      ['record-b', { id: 'record-b', name: 'Beta' }],
    ]);
    let attempt = 0;
    const applyUpdates = vi.fn(
      (updates: readonly Readonly<HostBatchUpdate<RecordRow, string>>[]) => {
        for (const { row, target } of updates) {
          records.set(target, row);
        }
      },
    );
    const host = new StandaloneHost<RecordRow, string>({
      applyUpdates,
      read: (target) => {
        const row = records.get(target);
        if (row === undefined) {
          throw new Error('The requested record is unavailable.');
        }
        return row;
      },
    });
    editor = new AltEditorLite(host, {
      fields: [{ label: 'Name', name: 'name', type: 'text' }],
      operations: {
        updateMany: (changes, originals) => {
          attempt += 1;
          if (attempt === 1) {
            throw new AltEditorLiteError({
              code: 'VALIDATION',
              fieldErrors: { name: 'Duplicate shared name.' },
              message: 'The records could not be saved.',
              retryable: true,
            });
          }
          return originals.map((original) => ({
            ...original,
            name: changes.name ?? original.name,
          }));
        },
      },
    });

    await editor.openBatchEditDialog(['record-a', 'record-b']);
    const batchField = document.querySelector<HTMLElement>(
      '[data-alteditor-lite-batch-field="name"]',
    );
    const input = batchField?.querySelector<HTMLInputElement>('input');
    batchField
      ?.querySelector<HTMLButtonElement>(
        '.alteditor-lite-batch-field__state .alteditor-lite-batch-field__action',
      )
      ?.click();
    if (input === null || input === undefined) {
      throw new Error('Expected a batch name input.');
    }
    input.value = 'Duplicate';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document
      .querySelector<HTMLFormElement>('.alteditor-lite-batch-form')
      ?.requestSubmit();

    await vi.waitFor(() => {
      expect(editor?.getState().status).toBe('open');
    });
    expect(applyUpdates).not.toHaveBeenCalled();
    expect([...records.values()].map(({ name }) => name)).toEqual(['Alpha', 'Beta']);
    expect(batchField?.textContent).toContain('Duplicate shared name.');
    expect(
      document.querySelector('.alteditor-lite-form__submission-error')?.textContent,
    ).toBe('The records could not be saved.');
    expect(
      document.querySelector<HTMLButtonElement>('.alteditor-lite-dialog__button--submit')
        ?.disabled,
    ).toBe(false);

    input.value = 'Available';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document
      .querySelector<HTMLFormElement>('.alteditor-lite-batch-form')
      ?.requestSubmit();
    await vi.waitFor(() => {
      expect(editor?.getState().status).toBe('ready');
    });
    expect(applyUpdates).toHaveBeenCalledOnce();
    expect([...records.values()].map(({ name }) => name)).toEqual([
      'Available',
      'Available',
    ]);
  });
});
