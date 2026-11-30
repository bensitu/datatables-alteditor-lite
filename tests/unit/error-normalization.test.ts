import { describe, expect, it, vi } from 'vitest';

import { AltEditorLiteError } from '../../src/core/alt-editor-lite-error.js';
import { ENGLISH_LANGUAGE } from '../../src/core/alt-editor-lite-language.js';
import {
  InternalOperationAbort,
  normalizeOperationError,
} from '../../src/core/error-normalization.js';

function activeSignal(): AbortSignal {
  return new AbortController().signal;
}

describe('operation error normalization', () => {
  it('preserves public editor errors exactly', () => {
    const error = new AltEditorLiteError({
      code: 'DOMAIN',
      fieldErrors: { name: 'Already used.' },
      message: 'Correct the form.',
      retryable: true,
    });

    expect(normalizeOperationError(error, activeSignal(), ENGLISH_LANGUAGE)).toBe(error);
  });

  it('preserves an editor error created by another loaded copy', async () => {
    vi.resetModules();
    const other = await import('../../src/core/alt-editor-lite-error.js');
    const error = new other.AltEditorLiteError({ message: 'Please select a record.' });
    expect(error).not.toBeInstanceOf(AltEditorLiteError);
    expect(normalizeOperationError(error, activeSignal(), ENGLISH_LANGUAGE)).toBe(error);
  });

  it('normalizes only errors from an aborted operation internally', () => {
    const abortController = new AbortController();
    abortController.abort();

    expect(
      normalizeOperationError(
        new Error('ignored'),
        abortController.signal,
        ENGLISH_LANGUAGE,
      ),
    ).toBeInstanceOf(InternalOperationAbort);
    const cancelledPublicError = new AltEditorLiteError({
      code: 'LATE_FAILURE',
      message: 'Late failure.',
    });
    expect(
      normalizeOperationError(
        cancelledPublicError,
        abortController.signal,
        ENGLISH_LANGUAGE,
      ),
    ).toBeInstanceOf(InternalOperationAbort);
  });

  it('publishes an unrelated AbortError as a safe operation failure', () => {
    const rawError = new DOMException('Consumer cancellation.', 'AbortError');
    const normalized = normalizeOperationError(
      rawError,
      activeSignal(),
      ENGLISH_LANGUAGE,
    );

    expect(normalized).toBeInstanceOf(AltEditorLiteError);
    expect(normalized).toMatchObject({
      cause: rawError,
      code: 'UNKNOWN',
      message: ENGLISH_LANGUAGE.errors.generic,
      retryable: false,
    });
  });

  it('does not expose messages from structured objects or Error subclasses', () => {
    class StructuredOperationError extends Error {
      public readonly code = 'REMOTE_VALIDATION';

      public readonly fieldErrors = { name: 'Remote field detail.' };

      public readonly retryable = true;
    }

    const rawErrors = [
      { message: 'Remote response detail.' },
      {
        code: 'CONFLICT',
        fieldErrors: { name: 'Remote field detail.' },
        message: 'Remote response detail.',
        retryable: true,
      },
      new StructuredOperationError('Remote exception detail.'),
    ];

    for (const rawError of rawErrors) {
      expect(
        normalizeOperationError(rawError, activeSignal(), ENGLISH_LANGUAGE),
      ).toMatchObject({
        cause: rawError,
        code: 'UNKNOWN',
        message: ENGLISH_LANGUAGE.errors.generic,
        retryable: false,
      });
    }
  });

  it.each([
    null,
    'raw secret',
    [],
    {},
    Object.create({ message: 'inherited secret' }) as object,
    { message: 42 },
    { code: 42, message: 'invalid code' },
    { message: 'invalid retry', retryable: 'yes' },
    { fieldErrors: null, message: 'invalid fields' },
    { fieldErrors: [], message: 'invalid fields' },
    { fieldErrors: { name: 42 }, message: 'invalid fields' },
  ])('uses the generic safe error for an invalid value', (rawError) => {
    const normalized = normalizeOperationError(
      rawError,
      activeSignal(),
      ENGLISH_LANGUAGE,
    );

    expect(normalized).toBeInstanceOf(AltEditorLiteError);
    expect(normalized).toMatchObject({
      cause: rawError,
      code: 'UNKNOWN',
      message: ENGLISH_LANGUAGE.errors.generic,
      retryable: false,
    });
  });

  it('hides ordinary Error and TypeError messages while retaining the cause', () => {
    const ordinaryError = new Error('server secret');
    const typeError = new TypeError('programming defect');

    for (const rawError of [ordinaryError, typeError]) {
      const normalized = normalizeOperationError(
        rawError,
        activeSignal(),
        ENGLISH_LANGUAGE,
      );
      if (!(normalized instanceof AltEditorLiteError)) {
        throw new Error('Expected a public normalized error.');
      }

      expect(normalized.message).toBe(ENGLISH_LANGUAGE.errors.generic);
      expect(normalized.cause).toBe(rawError);
      expect(normalized.message).not.toContain(rawError.message);
    }
  });

  it('uses the generic error when hostile values reject inspection', () => {
    const rawError = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('descriptor secret');
        },
        getPrototypeOf() {
          throw new Error('prototype secret');
        },
      },
    );
    const normalized = normalizeOperationError(
      rawError,
      activeSignal(),
      ENGLISH_LANGUAGE,
    );

    expect(normalized).toBeInstanceOf(AltEditorLiteError);
    expect(normalized).toMatchObject({
      code: 'UNKNOWN',
      message: ENGLISH_LANGUAGE.errors.generic,
      retryable: false,
    });
    if (!(normalized instanceof AltEditorLiteError)) {
      throw new Error('Expected a public normalized error.');
    }
    expect(normalized.cause === rawError).toBe(true);
  });
});
