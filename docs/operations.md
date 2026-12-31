# Operations

AltEditorLite performs non-optimistic mutations. A persistence callback must
finish successfully before the Host is asked to add, replace, or remove a record.
Supply functions for configured `operations` and `clientSide` callbacks. Omit
callbacks that the editor should handle through its defaults.

```ts
const editor = new AltEditorLite<UserRow, UserForm>(table, {
  fields,
  operations: {
    async create(values, context) {
      return await createUser(values, context.signal);
    },
    async update(values, original, context) {
      return await updateUser(original.id, values, context.signal);
    },
    async remove(rows, context) {
      await removeUsers(
        rows.map((row) => row.id),
        context.signal,
      );
    },
    async refresh(context) {
      const rows = await loadUsers(context.signal);
      table.clear().rows.add(rows).draw(false);
    },
  },
});
```

Each callback receives an `AbortSignal`, the current operation discriminator, the
initiating `mode` (`dialog`, `inline`, or `api`), and a stable neutral `target`
when Edit owns one. Contexts do not contain a DataTables API. DataTables
applications can retain `table` in application scope or retain a
`DataTablesHost` and call `unwrap()` explicitly. An active dialog submission
rejects close requests with `EditorOperationBusyError`. Destroying the editor
aborts its active request. Results from an aborted, replaced, or destroyed request
are ignored.

Cancellation stops editor-owned continuation, not an already completed remote
write. Callbacks must observe their signal before applying application-owned
state. Reconcile from the authoritative data source when completion is uncertain.

Consumer-owned callbacks also own their request deadlines. Apply an
application-appropriate timeout in the callback and use the supplied signal to
cancel underlying network work. The editor does not impose a fixed deadline on
Create, Edit, Remove, or Refresh operations.

## Create

`openCreateDialog()` validates and collects the form before publishing `submit`.
`operations.create` may be synchronous or asynchronous.
`clientSide.createRow` is synchronous. The returned value must be a complete row
object; form values are never cast to the row type.

When both Create implementations are absent, opening Create rejects with
`EditorConfigurationError`.

### Canonical row validation

Configure `rowValidation` when records have a custom business identifier,
nested required fields, or optional properties that may disappear on update.

```ts
rowValidation: {
  getId: (row) => row.accountNumber,
  validate: (row) =>
    typeof row.accountNumber === 'string' &&
    typeof row.profile?.name === 'string' &&
    Number.isFinite(row.balance),
},
```

The synchronous validator must return `true` for a complete record. It runs on
Create and Edit results before host application. Without a validator, updates
must retain all own top-level fields in the original snapshot. Create has no
original snapshot, so applications that require a specific schema must supply it.

Remote updates require a nonempty string or finite numeric ID. The editor uses
`getId`, the configured host identifier (DataTables `rowId` or AG Grid
`getRowId`), or the record's own `id` property. A custom business ID and an
existing host ID must both remain stable. Standalone host targets can remain
opaque. Local single-record mappings and declared-field updates can operate
on records without IDs.

## Edit

```ts
await editor.openEditDialog('#user-42');
```

The selector and identity rules below apply to the `/datatables` `AltEditorLite`
facade. The neutral root API instead accepts an opaque target understood by its
Host.

An explicit DataTables row selector does not require Select. When the selector is
omitted, Select must resolve exactly one selected row.

The target is captured before the dialog opens. Later selection changes do not
change it. At submission, AltEditorLite resolves identity in this order:

1. unique, nonempty public row ID, validated against the current loaded records;
2. connected row node owned by the same table;
3. captured row index only while the same live row object still occupies it.

If identity cannot be proven, `EditorTargetUnavailableError` is displayed and no
persistence callback or Host mutation occurs. Identity is checked again after an
asynchronous callback before application.

This policy intentionally fails closed. Without a configured public `rowId`, an
external deletion or row rebuild can invalidate a captured index even when another
row now has similar data. Configure a stable `rowId` when Edit or Remove must
tolerate unrelated external table changes; AltEditorLite never retargets by value.

Collected values supplied to operation callbacks copy and freeze plain objects
and arrays, without freezing application-owned values. Native objects and custom
class instances retain their identity and should be treated as read-only.

The `original` callback argument is a detached snapshot captured before opening.
Plain nested records and arrays are recursively copied and frozen, so callback code
cannot mutate the corresponding live row data through the snapshot.
Built-in objects such as `Date`, `Map`, `Set`, and `File`, and custom class
instances retain their identity; their mutable methods are not blocked. Treat
them as read-only or copy them before making application-owned changes.
The default update implementation copies only configured and collected field
paths. Edited nested branches become new plain objects, unrelated properties are
preserved, and the original row is not mutated. An enabled field explicitly
cleared to normalized `undefined` clears that property in the replacement row;
disabled or unrendered fields remain untouched. An empty [file input](fields.md#files)
preserves the stored attachment in the default merge.

When both `operations.update` and `clientSide.updateRow` are absent, Edit uses
that default merge and asks the Host to apply the complete replacement row. With
`DataTablesHost`, this updates the DataTables row locally. It does not persist the
change to a remote service.

Dialog and inline Edit use the same target validation, value collection,
persistence resolution, error normalization, row replacement, draw ownership,
and event ordering. Inline `replace-row` mode commits the complete returned row.
Inline `refresh` mode requires both `operations.update` and
`operations.refresh`; it persists first and then lets the refresh operation
provide the canonical table data.

### Concurrent changes

Without the corresponding `operations.update`, `operations.updateMany`, or
`operations.remove` callback, the editor compares the latest Host data with
the opening snapshot before applying a local change. This includes inline
edits and rows built by `clientSide.updateRow`. If any target has changed,
the editor reports `TARGET_UNAVAILABLE` and applies none of the changes.
Close the editor and reopen the affected records to review the latest values.

The comparison checks plain objects and arrays recursively. It compares native
objects and class instances by reference. Replace these values or increment
a record version when changing their contents in place.

For remote writes, use the original record version in a conditional request
such as HTTP `If-Match`. The server must check the version and perform the
write atomically. For a batch, check every version before committing any row.

## Multi-record Edit

```ts
await editor.openBatchEditDialog(['#user-42', '#user-43']);
```

The submitted `BatchChanges<TFormValues>` contains only fields assigned an
explicit common value. Preserved common values, preserved differing values,
hidden fields, unique fields, and file fields are not broadcast to other
records. An empty change set closes as unchanged without persistence, Host
application, or a success event.

Configure remote multi-record persistence with one callback:

```ts
operations: {
  async updateMany(changes, originals, context) {
    return await updateUsers(
      originals.map((row) => row.id),
      changes,
      context.signal,
    );
  },
},
```

`updateMany` receives the common changes, readonly original rows in target
order, and a `batchEdit` / `dialog` context. Each original ID must occur exactly
once in the response. Results may arrive in any order. The editor matches them by
ID and validates the entire batch before applying rows in target order.
Return an independent row object for each distinct record. Do not reuse one
mutable object for multiple results or mutate the supplied originals.

Resolution order is `operations.updateMany`, then synchronous
`clientSide.updateRow(original, changes)` for each original, then the safe
declared-field merge. If `operations.update` is configured without
`operations.updateMany`, multi-record editing is unavailable; the single-record
callback is never called repeatedly. Applications performing remote updates own
their service-side transaction and partial-failure policy.

`DataTablesHost` validates every target before replacement, performs one draw,
and attempts to restore independent plain-data snapshots for all attempted writes
if a setter throws, including a setter that mutates its input before failing.
Restored plain records and arrays remain writable so application-owned DataTables
updates can continue after recovery.
If any restoration fails, the error code is `ROW_ROLLBACK_FAILED`. Its
`AggregateError` cause contains the write error followed by the restoration
errors in attempt order. The editor publishes an error and blocks subsequent
batch writes on that host before calling persistence. Close the dialog and call
`editor.refresh()` to reload the authoritative records. For a local table,
provide an `operations.refresh` callback that replaces its data and rejects
if reloading fails. A local redraw alone cannot resume batch writes.

`AgGridHost` checks the requested and returned row IDs in each client-side
transaction and attempts local recovery after partial application.
`StandaloneHost` exposes the capability only when `applyUpdates` is
configured. These Host guarantees do not roll back remote persistence that has
already completed.

## Remove

```ts
await editor.openRemoveDialog(['#user-42', '#user-43']);
```

Remove always opens a confirmation dialog and never constructs a form controller.
All targets are captured before confirmation. A later selection change is
irrelevant. If any target becomes unavailable, the entire operation fails; partial
deletion is not performed. Explicit target lists must contain distinct records;
duplicates are rejected before hooks or persistence run.

`operations.remove` runs before Host application. Without it, AltEditorLite asks
the Host to remove the captured records locally after confirmation.

## Refresh

AG Grid recomputes the client-side row model by default. Supply
`operations.refresh` to replace row data from a remote source. See
[AG Grid refresh and cleanup](ag-grid.md#refresh-and-cleanup).

`refresh()` runs without a dialog. It safely cancels an active double-click
Inline session and rejects while a dialog is open or a hover Inline session
awaits Submit or Cancel. `DataTablesHost` waits for the public reload callback for Ajax tables and redraws local tables without
resetting paging. If an Ajax reload callback does not arrive within 30 seconds,
the editor reports a normalized error and releases refresh ownership.
DataTables does not expose an `AbortSignal` parameter for `ajax.reload()`, so aborting editor ownership cannot
guarantee cancellation of that transport. `StandaloneHost` invokes its optional
consumer-provided refresh callback. If both that callback and
`operations.refresh` are absent, the Host rejects with `EditorConfigurationError`.
Once refresh starts, the editor reports failures through `alteditor-lite:error`
and the optional `hooks.onError` callback, then resolves the promise. Listen for
`alteditor-lite:success` with `operation: 'refresh'` to confirm success.

Configure `operations.refresh(context)` when network-level cancellation is
required. The callback receives the owned signal, replaces the Host's default
refresh behavior, and is responsible for applying its result. Retain the
DataTables API or call `DataTablesHost.unwrap()` when that implementation uses
public DataTables methods. Aborted or superseded callback results do not publish
AltEditorLite success events. Refresh completion is published only while the
request still owns the operation; destruction suppresses that notification.

The `/datatables` facade accepts a positive timeout of up to 2,147,483,647
milliseconds.

```ts
const editor = new AltEditorLite(table, {
  fields,
  refreshTimeout: 10_000,
});
```

This bounds the built-in DataTables Ajax reload wait and the draw event awaited
after Create, Edit, or Remove application. The built-in Ajax transport waits
for the response's draw. A reported transport failure or Host destruction ends
the wait immediately. A missing commit draw reports
`DRAW_TIMEOUT`, releases draw ownership, and is not retryable: persistence or row
application may already have completed. Refresh from authoritative records before
continuing. It does not set a deadline for `operations.refresh` or any other
consumer callback.

Use HTTP 200 with a JSON response containing an empty data array when the Ajax
data source has no records. Server-side processing also requires its usual draw
and record counts. The native DataTables 3.1.6 Ajax transport can report a JSON
parsing error for an HTTP 204 response with no body.

## Errors and retry

Backend or domain validation should use the existing operation error path. It
does not require another public validation callback:

```ts
operations: {
  async update(values, original, { signal }) {
    const response = await save(values, original, signal);
    if (!response.valid) {
      throw new AltEditorLiteError({
        code: 'VALIDATION',
        fieldErrors: response.fieldErrors,
        message: 'The record could not be saved.',
        retryable: true,
      });
    }
    return response.row;
  },
},
```

Known field paths are presented beside their active controls, the general safe
message remains visible, and Host application does not begin. Retryable failures
keep the form and primary action available. The same behavior applies to
`updateMany` for multi-record editing. This pattern covers database uniqueness,
stale record versions, date overlaps, allocation totals, and other cross-record
business rules. Backend checks remain authoritative even when local or blur
validation provides earlier feedback.

Throw `AltEditorLiteError` when the callback owns safe user-facing text, field
errors, and retryability:

```ts
throw new AltEditorLiteError({
  code: 'EMAIL_CONFLICT',
  message: 'Correct the highlighted fields.',
  fieldErrors: {
    email: 'This email is already registered.',
  },
  retryable: true,
});
```

Ordinary `Error`, `TypeError`, plain objects, and other unknown values are shown
with the localized generic message; raw messages, stacks, response bodies, and
serialized values are not exposed. Convert only text that is safe for end users
into an `AltEditorLiteError`.

Only errors marked retryable keep the primary action enabled. Retrying creates a
new request identity and a new signal. Cancellation does not publish a normal
error. Errors raised after configured persistence completes or Host application
begins are reported with `committed: true`; remote or Host state may already be
updated. Mark such an error retryable only when repeating the complete
persistence operation is safe. Otherwise, close the presentation and reconcile
the Host with the authoritative data source.

A timeout, lost connection, or HTTP 503 can occur after the service has saved
the change. The error hook and event then carry `persistenceOutcome: 'unknown'`
even when `committed` is `false`. Close the failed editor and fetch the
authoritative record or operation status. A write still in progress can finish
after a read. Before offering a retry, confirm the first outcome or use a
server-enforced idempotency key shared by attempts for the same change.
Versioned updates can use a service-enforced version precondition.

If the editor cannot present an operation error, the original operation error
is still reported. The presentation failure is reported separately without
publishing a second error event.
