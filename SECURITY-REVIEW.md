# Provenance Security Review

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | src/lib/server/houdini/installer.ts | 44-52 | Curated tag mismatches could install data not approved by the catalog pin. | 9/10 |
| 2 | 🟡 MEDIUM | src/lib/server/houdini/git-checkout.ts | 29-61 | Existing destinations could retain a Git origin for a different repository. | 8/10 |
| 3 | 🟡 MEDIUM | src/lib/server/houdini/git-checkout.ts | 70-80 | Worktree bytes could differ from the Git blob validated by provenance. | 9/10 |

## Remediation Status

All three findings were addressed with hardened checkout and install validation:

- Curated tag and manifest mismatches are rejected.
- Existing destinations verify repository origin identity and are safely re-cloned when mismatched.
- Manifest worktree modifications and symlinks are rejected.
- Generated and manually corrected manifests are identified as derived content rather than exact blob-verified content.
- Safe temporary-repository and mocked adversarial tests cover provenance mismatches and repository identity.

## Provenance Model

HPM provenance has two trust levels:

- Curated repositories use source-controlled commit and manifest blob pins from the plugin catalog.
- Generic repositories have Git observations recorded from the resolved checkout, but no curated approval baseline.

Installed `hpm` metadata records management ownership and observed provenance. It does not replace Git object verification or cryptographic repository authentication. The trust root for curated plugins is the HPM catalog and the GitHub repository/checkout data used to validate it.
