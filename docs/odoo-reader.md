# Inspect Odoo addon dependencies


For scanned product directories containing an Odoo `__manifest__.py`, Infra Lens
maps a literal top-level `depends` list to directed addon dependencies. Each
edge cites the dependency string's line. Use the **Odoo dependencies** flow in
Studio or the usual `path --from ... --to ...` query. The edge means “requires
this addon,” not a Python call, model inheritance, installed configuration, or
runtime traffic.

Targets must match a unique scanned addon name (the manifest's parent
directory). Missing or ambiguous targets remain unresolved in
`evidence.odoo`. Dynamic or unsupported manifest forms are recorded without
guessing. The scanner does not import or execute Python. A flattened manifest
at the checkout root does not establish the addon's technical name.
