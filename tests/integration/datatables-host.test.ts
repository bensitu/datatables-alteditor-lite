import { createServer } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { EditorConfigurationError } from '../../src/core/alt-editor-lite-error.js';
import { resolveLogicalCellTarget } from '../../src/datatables/commit-inline-update.js';
import { DataTablesHost } from '../../src/datatables/datatables-host.js';
import { refreshDataTable } from '../../src/datatables/refresh-data-table.js';

import {
  destroyTestTables,
  createTestTable,
  type TestRow,
} from './datatables-test-fixture.js';
import { describeEditorHostContract } from './editor-host-contract.js';

afterEach(() => {
  destroyTestTables();
});

describeEditorHostContract('DataTablesHost', () => {
  const { api, tableElement } = createTestTable('host-record-contract');
  const host = new DataTablesHost(api);

  return {
    eventTarget: tableElement,
    host,
    initialTarget: host.resolveRecordTarget('#row-a'),
  };
});

describe('DataTablesHost', () => {
  it('rejects a retained target when a redraw introduces a duplicate id', () => {
    const { api } = createTestTable('duplicate-after-draw');
    const host = new DataTablesHost(api);
    try {
      const target = host.resolveRecordTarget('#row-a');
      api
        .row(1)
        .data({ ...api.row(1).data(), id: 'row-a' })
        .draw(false);
      expect(() => host.read(target)).toThrow();
      const entries = [...host.entries()];
      expect(entries[0]?.target).not.toBe(entries[1]?.target);
    } finally {
      host.destroy();
    }
  });

  it('releases unloaded row mappings on redraw while retained handles remain usable', () => {
    const { api } = createTestTable('host-unloaded-records');
    const host = new DataTablesHost(api);
    const previousRow = api.row('#row-a').data();
    const target = host.resolveRecordTarget('#row-a');
    api
      .clear()
      .rows.add([{ id: 'other', name: 'Other', rank: 3 }])
      .draw(false);
    expect(host.findRecordTarget(previousRow)).toBeUndefined();
    expect(() => host.read(target)).toThrow();
    api
      .clear()
      .rows.add([{ ...previousRow, name: 'Returned' }])
      .draw(false);
    expect(host.read(target).name).toBe('Returned');
    const currentTarget = host.resolveRecordTarget('#row-a');
    expect(currentTarget).not.toBe(target);
    expect(host.read(currentTarget)).toEqual(host.read(target));
    host.destroy();
  });

  it('preserves unique targets across external replacement and detaches read values', () => {
    const { api } = createTestTable('host-external-replacement');
    const host = new DataTablesHost(api);
    const target = host.resolveRecordTarget('#row-a');
    const original = host.read(target);
    const previousRow = api.row('#row-a').data();
    api.row('#row-a').data({ id: 'row-a', name: 'Replacement', rank: 2 });
    expect(host.findRecordTarget(previousRow)).toBeUndefined();
    expect(host.read(target).name).toBe('Replacement');
    expect(host.resolveRecordTarget('#row-a')).toBe(target);
    expect([...host.entries()].find(({ row }) => row.id === 'row-a')?.target).toBe(
      target,
    );
    expect(original.name).toBe('Alpha');
    host.destroy();
  });

  it('does not share targets between duplicate row ids', () => {
    const { api } = createTestTable('host-duplicate-identities');
    api.row(1).data({ ...api.row(1).data(), id: 'row-a' });
    const host = new DataTablesHost(api);
    const first = host.resolveRecordTarget(0);
    const second = host.resolveRecordTarget(1);
    expect(first).not.toBe(second);
    api.row(0).data({ ...api.row(0).data() });
    expect(() => host.read(first)).toThrow();
    host.destroy();
  });
  it('releases draw ownership when a committed redraw never completes', async () => {
    const { api } = createTestTable('host-draw-timeout');
    const nested = createTestTable('nested-draw-timeout');
    api.row('#row-a').child(nested.api.table().container()).show();
    const host = new DataTablesHost(api, 1250);
    const draw = vi.spyOn(api, 'draw').mockReturnValue(api);
    vi.useFakeTimers();
    try {
      const update = host.applyUpdate(
        host.resolveRecordTarget('#row-a'),
        { id: 'row-a', name: 'Updated', rank: 2 },
        {
          signal: new AbortController().signal,
          mode: 'dialog',
          operation: 'edit',
        },
      );
      const rejection = expect(update).rejects.toMatchObject({
        retryable: false,
        code: 'DRAW_TIMEOUT',
      });
      nested.api.draw(false);
      // Let the fake clock flush DataTables' deferred child-row state save.
      api.row('#row-a').child.remove();
      await vi.advanceTimersByTimeAsync(1250);
      await rejection;
      expect(vi.getTimerCount()).toBe(0);
      draw.mockRestore();
      await host.applyUpdate(
        host.resolveRecordTarget('#row-a'),
        { id: 'row-a', name: 'Recovered', rank: 2 },
        {
          signal: new AbortController().signal,
          mode: 'dialog',
          operation: 'edit',
        },
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      host.destroy();
    }
  });

  it('keeps a pending redraw when another host for the table is destroyed', async () => {
    const { api } = createTestTable('host-shared-table');
    const host = new DataTablesHost(api, 250);
    const secondHost = new DataTablesHost(api);
    const target = host.resolveRecordTarget('#row-a');
    const draw = vi.spyOn(api, 'draw').mockReturnValue(api);
    try {
      const update = host.applyUpdate(
        target,
        { id: 'row-a', name: 'Updated', rank: 2 },
        { signal: new AbortController().signal, mode: 'dialog', operation: 'edit' },
      );
      secondHost.destroy();
      draw.mockRestore();
      api.draw(false);
      await expect(update).resolves.toBe(target);
      expect(host.read(target).name).toBe('Updated');
    } finally {
      draw.mockRestore();
      secondHost.destroy();
      host.destroy();
    }
  });

  it.each([0, -1, NaN, Infinity, -Infinity, 2_147_483_648])(
    'rejects an invalid refresh timeout (%s)',
    (timeout) => {
      const { api } = createTestTable('host-invalid-timeout');
      expect(() => new DataTablesHost(api, timeout)).toThrow(EditorConfigurationError);
    },
  );

  it.each([undefined, 1_250])(
    'uses the configured refresh timeout (%s)',
    async (timeout) => {
      const { api } = createTestTable('host-refresh-timeout');
      const host = new DataTablesHost(api, timeout);
      vi.spyOn(api, 'init').mockReturnValue({ ajax: '/records' });
      vi.spyOn(api.ajax, 'reload').mockReturnValue(api);
      vi.useFakeTimers();
      try {
        const refresh = host.refresh(new AbortController().signal);
        const rejection = expect(refresh).rejects.toThrow(
          'DataTables Ajax refresh did not complete in time.',
        );
        await vi.advanceTimersByTimeAsync((timeout ?? 30_000) - 1);
        expect(vi.getTimerCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(1);
        await rejection;
      } finally {
        vi.useRealTimers();
        host.destroy();
      }
    },
  );

  it('reports a failed Ajax request and can reload again', async () => {
    const onAjaxError = vi.fn();
    const { api } = createTestTable('host-ajax-refresh', {
      ajax: { error: onAjaxError, url: '' },
    });
    const host = new DataTablesHost(api, 1_250);
    let responseStatus = 503;
    const requestReceived = Promise.withResolvers<() => void>();
    const server = createServer((_request, response) => {
      const respond = (): void => {
        response.writeHead(responseStatus, {
          'access-control-allow-origin': '*',
          'content-type': 'application/json',
        });
        response.end(
          JSON.stringify({ data: [{ id: 'row-a', name: 'Recovered', rank: 1 }] }),
        );
      };
      if (responseStatus === 503) requestReceived.resolve(respond);
      else respond();
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (address === null || typeof address === 'string')
        throw new Error('Missing HTTP port.');
      api.ajax.url(`http://127.0.0.1:${String(address.port)}/records`);
      const { signal } = new AbortController();
      const refresh = host.refresh(signal);
      const failure = expect(refresh).rejects.toMatchObject({
        message: 'DataTables Ajax refresh failed.',
        cause: { status: 503 },
      });
      const respond = await requestReceived.promise;
      api.draw(false);
      respond();
      await failure;
      expect(onAjaxError).toHaveBeenCalledOnce();

      responseStatus = 200;
      await expect(host.refresh(signal)).resolves.toBeUndefined();
      expect(api.row('#row-a').data().name).toBe('Recovered');
    } finally {
      host.destroy();
      server.close();
    }
  });

  it('waits for fresh records when an unrelated draw occurs during recovery', async () => {
    type Respond = (response: { data: TestRow[] }) => void;
    const responses: Respond[] = [];
    const { api } = createTestTable('batch-reload', {
      data: undefined,
      ajax: (_request: unknown, respond: Respond) => {
        responses.push(respond);
      },
    });
    responses.shift()?.({ data: [] });
    const settled = vi.fn<() => void>();
    const pending = refreshDataTable(
      api,
      new AbortController().signal,
      1250,
      new Error('Reload required.'),
    ).then(settled);
    api.draw(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(settled).not.toHaveBeenCalled();
    responses.shift()?.({ data: [{ id: 'row-a', name: 'Recovered', rank: 1 }] });
    await pending;
    expect(api.row('#row-a').data().name).toBe('Recovered');
  });

  it('cleans up an outstanding Ajax refresh when the host is destroyed', async () => {
    const { api } = createTestTable('host-destroy-refresh');
    const host = new DataTablesHost(api);
    vi.spyOn(api, 'init').mockReturnValue({ ajax: '/records' });
    vi.spyOn(api.ajax, 'reload').mockReturnValue(api);
    vi.useFakeTimers();
    try {
      const { signal } = new AbortController();
      const refresh = host.refresh(signal);
      expect(vi.getTimerCount()).toBe(1);
      host.destroy();
      await refresh;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      host.destroy();
      vi.useRealTimers();
    }
  });

  it('returns its owned DataTables API through the explicit escape hatch', () => {
    const { api } = createTestTable('host-unwrap');
    const host = new DataTablesHost(api);

    expect(host.unwrap()).toBe(api);

    host.destroy();
  });

  it('rebinds record targets when rows are replaced or removed', async () => {
    const { api } = createTestTable('host-record-rebinding');
    const host = new DataTablesHost(api);
    const target = host.resolveRecordTarget('#row-a');
    const previousRow = api.row('#row-a').data();
    const replacementRow = { ...previousRow, name: 'Updated Alpha' };
    const context = {
      mode: 'dialog',
      operation: 'edit',
      signal: new AbortController().signal,
    } as const;

    await host.applyUpdate(target, replacementRow, context);

    expect(host.findRecordTarget(previousRow)).toBeUndefined();
    expect(host.findRecordTarget(replacementRow)).toBe(target);
    expect(host.read(target)).toEqual(replacementRow);
    expect(host.read(target)).not.toBe(replacementRow);

    await host.applyRemove([target], { ...context, operation: 'remove' });

    expect(host.findRecordTarget(replacementRow)).toBeUndefined();
    host.destroy();
  });

  it('keeps record mappings unchanged when application is already cancelled', async () => {
    const { api } = createTestTable('host-cancelled-update');
    const host = new DataTablesHost(api);
    const target = host.resolveRecordTarget('#row-a');
    const original = api.row('#row-a').data();
    const replacement = { ...original, name: 'Cancelled replacement' };
    const abortController = new AbortController();
    abortController.abort();

    await host.applyUpdate(target, replacement, {
      mode: 'dialog',
      operation: 'edit',
      signal: abortController.signal,
    });

    expect(api.row('#row-a').data()).toBe(original);
    expect(host.findRecordTarget(original)).toBe(target);
    expect(host.findRecordTarget(replacement)).toBeUndefined();
    host.destroy();
  });

  it('resolves a committed cell by stable row id after row data is refreshed', () => {
    const { api } = createTestTable('host-refreshed-focus');
    const original = api.row('#row-a').data();
    const rowIndex = api.row('#row-a').index();
    api
      .row('#row-a')
      .data({ ...original })
      .draw(false);

    const cell = resolveLogicalCellTarget(
      api,
      {
        columnIndex: 0,
        row: original,
        rowId: 'row-a',
        rowIndex,
      },
      'The cell is unavailable.',
    );

    expect(cell).toBe(api.cell('#row-a', 0).node());
  });

  it('applies distinct replacement rows with one draw and refreshes their targets', async () => {
    const { api } = createTestTable('host-batch-update');
    const host = new DataTablesHost(api);
    const targets = host.resolveRecordTargets([0, 1]);
    const firstTarget = targets[0];
    const secondTarget = targets[1];
    if (firstTarget === undefined || secondTarget === undefined) {
      throw new Error('Expected two DataTables record targets.');
    }
    const first = api.row(0).data();
    const second = api.row(1).data();
    const firstReplacement = { ...first, name: 'Updated Alpha' };
    const secondReplacement = { ...second, name: 'Updated Beta' };
    const draw = vi.fn();
    api.on('draw', draw);

    await host.applyUpdates(
      [
        { row: firstReplacement, target: firstTarget },
        { row: secondReplacement, target: secondTarget },
      ],
      {
        mode: 'dialog',
        operation: 'batchEdit',
        signal: new AbortController().signal,
      },
    );

    expect(draw).toHaveBeenCalledOnce();
    expect(host.read(firstTarget)).toEqual(firstReplacement);
    expect(host.read(secondTarget)).toEqual(secondReplacement);
    expect(host.findRecordTarget(first)).toBeUndefined();
    expect(host.findRecordTarget(second)).toBeUndefined();
    host.destroy();
  });

  it('resolves every target before replacing any DataTables row', async () => {
    const { api } = createTestTable('host-batch-prevalidation');
    const { api: otherApi } = createTestTable('host-batch-foreign-target');
    const host = new DataTablesHost(api);
    const otherHost = new DataTablesHost(otherApi);
    const original = api.row(0).data();
    const target = host.resolveRecordTarget(0);
    const foreignTarget = otherHost.resolveRecordTarget(1);

    await expect(
      host.applyUpdates(
        [
          { row: { ...original, name: 'Changed' }, target },
          { row: otherApi.row(1).data(), target: foreignTarget },
        ],
        {
          mode: 'dialog',
          operation: 'batchEdit',
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toThrow('not created by this DataTables host');

    expect(api.row(0).data()).toBe(original);
    host.destroy();
    otherHost.destroy();
  });

  it('rejects duplicate batch targets before replacing a DataTables row', async () => {
    const { api } = createTestTable('host-batch-duplicate-target');
    const host = new DataTablesHost(api);
    const target = host.resolveRecordTarget(0);
    const original = api.row(0).data();

    await expect(
      host.applyUpdates(
        [
          { row: { ...original, name: 'First replacement' }, target },
          { row: { ...original, name: 'Second replacement' }, target },
        ],
        {
          mode: 'dialog',
          operation: 'batchEdit',
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toThrow('must identify distinct records');

    expect(api.row(0).data()).toBe(original);
    host.destroy();
  });

  it('supports batch replacement without stable row ids', async () => {
    const { api } = createTestTable('host-batch-without-row-id', {
      rowId: 'unavailableId',
    });
    const host = new DataTablesHost(api);
    const targets = host.resolveRecordTargets([0, 1]);
    const firstTarget = targets[0];
    const secondTarget = targets[1];
    if (firstTarget === undefined || secondTarget === undefined) {
      throw new Error('Expected two DataTables record targets.');
    }
    const firstReplacement = { ...api.row(0).data(), rank: 10 };
    const secondReplacement = { ...api.row(1).data(), rank: 20 };

    await host.applyUpdates(
      [
        { row: firstReplacement, target: firstTarget },
        { row: secondReplacement, target: secondTarget },
      ],
      {
        mode: 'dialog',
        operation: 'batchEdit',
        signal: new AbortController().signal,
      },
    );

    expect(host.read(firstTarget)).toEqual(firstReplacement);
    expect(host.read(secondTarget)).toEqual(secondReplacement);
    host.destroy();
  });
});
