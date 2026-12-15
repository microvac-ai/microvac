# Archify 3.3.5 distribution inventory

Status: evidence for a candidate upstream archive, not clearance to distribute.
No Archify package is installed or bundled by this change. The future Microvac
plugin and its actual distribution manifest belong to the integration. That
integration must bind the delivered bytes to this inventory, keep the notices
with the package, and resolve the items below before distribution. This record
is not legal advice and does not establish commercial or trademark rights.

## Boundary and reproduction

The candidate is the complete upstream release asset
[archify.zip](https://github.com/tt-a1i/archify/releases/download/v3.3.5/archify.zip),
SHA-256 `9bd02384334090925b39bd08475b08853969c123bd8d120e85eefcc11c903277`.
The [v3.3.5 tag](https://github.com/tt-a1i/archify/tree/9045d28304f325409b5170198633bb653fc203b9)
peels to commit `9045d28304f325409b5170198633bb653fc203b9`; this does not
by itself prove that the release ZIP was built from that commit. The ZIP is
the authority for the 511 individual files and hashes in
[archive-files.json](archive-files.json). No inference is made that every
repository development dependency ships: both packaged package manifests have
no runtime `dependencies`, but bundled and generated dependencies do ship.
Node and operating-system dependencies, and any content added by a future
Microvac image or plugin, are outside this archive inventory and require their
own inventory. A subset, regenerated bundle or changed ZIP is a different
boundary and must be re-inventoried. Generated output may carry further notices.

Download the upstream asset without running its code, then run:

```
python3 scripts/archify/verify-distribution.py /path/to/archify.zip
```

This checks the archive hash, each non-directory file and hash, the packaged
manifest version and all preserved notice bytes. It does not discover unknown
copyrights, prove a build provenance, decide license compatibility, or verify
a future packaged product. Upstream files are retained verbatim under
[notices/](notices/), preserving their paths relative to `archify/`.

## Delivered components and sources

| Component | Version / source | Declared terms and evidence |
| --- | --- | --- |
| Archify skill | 3.3.5, [release and source](https://github.com/tt-a1i/archify/tree/9045d28304f325409b5170198633bb653fc203b9) | Apache-2.0 except specific files; historical MIT grants: [LICENSE](notices/LICENSE), [LICENSE-MIT](notices/LICENSE-MIT), [NOTICE](notices/NOTICE). |
| Code Analysis | 0.1.0-dev.1, [package](https://github.com/tt-a1i/archify/blob/9045d28304f325409b5170198633bb653fc203b9/archify/modules/code-analysis/package.json) | MIT: [license](notices/modules/code-analysis/LICENSE) and [notice](notices/modules/code-analysis/NOTICE). |
| Pyright parser portions | 1.1.414, [commit a28cce4](https://github.com/microsoft/pyright/tree/a28cce4077d87b80bead12de809f79845e39c8ba) | MIT, with upstream-documented modifications: [license](notices/modules/code-analysis/extract/py/upstream/LICENSE.txt); archive includes `UPSTREAM.json`. |
| parse5 / entities | [7.3.0](https://github.com/inikulin/parse5/tree/v7.3.0) / [6.0.1](https://github.com/fb55/entities/tree/v6.0.1) | MIT / BSD-2-Clause; bundled in `story/vendor/html-parser.mjs`; [licenses](notices/story/vendor/). |
| Pele | [1.3.0](https://github.com/obsidianmd/pele) | MIT; chart subset in `explainer/vendor/pele/`; [license](notices/explainer/vendor/pele/LICENSE). |
| three.js | [0.128.0 / r128](https://github.com/mrdoob/three.js/tree/r128) | MIT, minified Atlas 3D bundle; [license](notices/modules/code-analysis/overlay/vendor/THREE-LICENSE.txt). |
| CodeQL fingerprints | [commit 592d162b](https://github.com/github/codeql-action/blob/592d162ba3b2f5a3411d2cbf01df9f82c492f269/src/fingerprints.ts) | MIT, adapted algorithm; [license](notices/modules/code-analysis/import/vendor/CODEQL-LICENSE.txt). |
| OASIS SARIF schema | [2.1.0, commit 1742a253](https://github.com/oasis-tcs/sarif-spec/blob/1742a253eb654bf8a4ed7c60eaef7412b2c23553/sarif-2.1/schema/sarif-schema-2.1.0.json) | OASIS terms and RF on RAND policies, not assumed to be a standard SPDX license; [original terms](notices/modules/code-analysis/import/vendor/OASIS-LICENSE.md). |
| Simple Icons and embedded marks | [16.28.0](https://github.com/simple-icons/simple-icons/tree/16.28.0) | Collection CC0-1.0; individual marks may carry other rights, including CC-BY-NC-SA-4.0, CC-BY-SA and trademarks; [upstream notice](notices/THIRD_PARTY_NOTICES.md) and archive `renderers/shared/generated-brand-marks.mjs`. |
| JetBrains Mono | Version not established; [source](https://github.com/JetBrains/JetBrainsMono) | OFL-1.1; embedded subsets; [license](notices/assets/JetBrainsMono-OFL.txt). |
| OpenAI mark | Version not established; [brand guidelines](https://openai.com/brand/) | Rights and redistribution permission unresolved; see [upstream notice](notices/THIRD_PARTY_NOTICES.md). |

### Code Analysis bundled npm packages

The following are explicitly identified by the shipped
[`vendor/LICENSES.txt`](notices/modules/code-analysis/vendor/LICENSES.txt),
not guessed from devDependencies. It contains complete license texts and
copyright notices. The package links are primary registry metadata at the exact
versions. Inclusion does not establish that the list exhausts every byte of the
minified bundles; that remains an open item.

| Package | Version | Declared license | Source |
| --- | --- | --- | --- |
| @chevrotain/cst-dts-gen | 11.0.3 | Apache-2.0 | https://registry.npmjs.org/@chevrotain%2fcst-dts-gen/11.0.3 |
| @chevrotain/gast | 11.0.3 | Apache-2.0 | https://registry.npmjs.org/@chevrotain%2fgast/11.0.3 |
| @chevrotain/regexp-to-ast | 11.0.3 | Apache-2.0 | https://registry.npmjs.org/@chevrotain%2fregexp-to-ast/11.0.3 |
| @chevrotain/utils | 11.0.3 | Apache-2.0 | https://registry.npmjs.org/@chevrotain%2futils/11.0.3 |
| @xmldom/xmldom | 0.9.12 | MIT | https://registry.npmjs.org/@xmldom%2fxmldom/0.9.12 |
| ajv | 8.20.0 | MIT | https://registry.npmjs.org/ajv/8.20.0 |
| ajv-draft-04 | 1.0.0 | MIT | https://registry.npmjs.org/ajv-draft-04/1.0.0 |
| ajv-formats | 3.0.1 | MIT | https://registry.npmjs.org/ajv-formats/3.0.1 |
| chevrotain | 11.0.3 | Apache-2.0 | https://registry.npmjs.org/chevrotain/11.0.3 |
| chevrotain-allstar | 0.3.1 | MIT | https://registry.npmjs.org/chevrotain-allstar/0.3.1 |
| fast-deep-equal | 3.1.3 | MIT | https://registry.npmjs.org/fast-deep-equal/3.1.3 |
| fast-uri | 3.1.9 | BSD-3-Clause | https://registry.npmjs.org/fast-uri/3.1.9 |
| java-parser | 3.0.1 | Apache-2.0 | https://registry.npmjs.org/java-parser/3.0.1 |
| json-schema-traverse | 1.0.0 | MIT | https://registry.npmjs.org/json-schema-traverse/1.0.0 |
| lodash | 4.17.21 | MIT | https://registry.npmjs.org/lodash/4.17.21 |
| lodash-es | 4.17.21 | MIT | https://registry.npmjs.org/lodash-es/4.17.21 |
| typescript | 5.9.3 | Apache-2.0 | https://registry.npmjs.org/typescript/5.9.3 |

## Redistribution obligations and unresolved items

- Apache-2.0 §4 requires a license copy, notices of modifications, preservation
  of applicable source notices, and applicable NOTICE attribution as specified.
  MIT and BSD require preservation of the corresponding copyright and permission
  notices and disclaimers. The exact texts in `notices/` govern.
- OFL-1.1 has conditions for redistribution and modified fonts, including
  reserved font names where applicable. CC-BY and CC-BY-SA marks require their
  applicable attribution and license conditions; CC-BY-NC-SA raises an explicit
  noncommercial and share-alike risk. Trademarks are not cleared by these
  software licenses. OASIS terms and patent policies need specific assessment.
- Font version and OpenAI mark rights are unresolved; per-mark source metadata
  is not proof of permission for the intended use. The full embedded bundle
  provenance and all non-software assets require confirmation. Do not equate
  the presence of these notices with approval to redistribute.
- Before any release, identify the actual delivered subset and all generated
  artifacts; retain appropriate upstream texts and attribution, check additional
  dependencies and modified files, assess every mark and OASIS terms, and obtain
  independent legal review where needed. Fail closed if unresolved. The
  executor image fixture smoke is not evidence that Archify itself ran isolated.
