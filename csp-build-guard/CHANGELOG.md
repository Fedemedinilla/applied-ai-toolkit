# @fedemedinilla/csp-build-guard

## 0.1.2

### Patch Changes

- 9108274: README corrections from the audit of 2026-12-13, with no code change. The sample output over the Caja build is now a dated run of 2026-12-13. Its secrets check searched 14 files, not 11, and its heaviest page is 19.5 kB gzip and 17.8 kB brotli, not 18.6 and 16.9. The test count is dated too, 175 tests in 9 files where it said 172, and the table of tests names the case of a lookbehind `files` list that matches no browser file.

## 0.1.1

### Patch Changes

- f547585: First release built and published from CI, with npm provenance. No code change.
