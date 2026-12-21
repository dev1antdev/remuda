# Interface font

IBM Plex Sans, weights 400, 500 and 600, in the Latin-1 and Cyrillic subsets, as woff2.
Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"; licensed under the SIL Open
Font License 1.1 (`OFL.txt` beside this file). Taken unchanged from the npm package
`@ibm/plex-sans` 1.1.0 (`fonts/split/woff2/`), IBM's own release of the family
(https://github.com/IBM/plex). Nothing is fetched at build or run time: the files are
served from the binary, the page's CSP allows `font-src 'self'`.

| File | sha256 |
|---|---|
| IBMPlexSans-Regular-Latin1.woff2 | b5ad7bd39f996144915f0ad9849a90183b27d8c28ad97ed98af5b1bebc51f6b1 |
| IBMPlexSans-Regular-Cyrillic.woff2 | 23bfb7e9081dd8b2a312ef808b6775e7fca15410d6142612452954693e8ea898 |
| IBMPlexSans-Medium-Latin1.woff2 | b5610af04d0d4b5a14a621d96d974b993e945a065db1a8861918f69ef9321934 |
| IBMPlexSans-Medium-Cyrillic.woff2 | 18e0f4b1bcc0a814181673071f31581c25ffd2608da0fe23bf5a04e4b1dc6207 |
| IBMPlexSans-SemiBold-Latin1.woff2 | fff0ab3a88b0b4aa0b693e4f0201359a15183b08e3fa5696d1918d8f0ade8ad5 |
| IBMPlexSans-SemiBold-Cyrillic.woff2 | b992c62cfae2988a51d062c61c1c22f828248f76b421e32cf7f3b604450ddc5f |

Total 127 KB. A character outside these subsets (Greek, Latin Extended, Vietnamese) falls
back to the system font named after Plex in `--sans`. The terminal and code keep the
monospace stack (`--mono`); Plex Mono is not bundled.
