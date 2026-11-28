# Local legacy export check

`validate_legacy_export.py` checks that a local Google Sheets CSV export has
the expected tabs, required columns, and nonblank/unique legacy IDs. It prints
row counts and structural errors only; it never prints cell values, uploads
data, or connects to Supabase.

## Prepare an export

Export each tab as its own CSV into a private local directory. Name files using
their exact tab names. The checker expects these Apps Script tabs:

`Vehicles`, `Detections`, `Violations`, `Cameras`, `AuditLog`, `Users`,
`OwnerVehicles`, `Payments`, `Disputes`, `Fines`, `ChatSessions`, and
`ChatMessages`.

Run from the VERITAS project root:

```powershell
python .\supabase\import\validate_legacy_export.py C:\path\to\private\sheet-export
```

The script exits with code 0 when the export passes structural checks, or 1
when it finds missing sheets, columns, or invalid identifiers. It is only a
preflight check: dates, numeric fields, foreign-key references, identity
mapping, and field-by-field transformations still need review before import.

Do not add a service-role key to this script or to the browser. No data is
uploaded by this tool. The `Users.password_hash` column must not be imported
into `profiles`; existing accounts need the agreed Supabase Auth enrollment or
password reset path. Never put live export CSVs in the project ZIP or source
control.
