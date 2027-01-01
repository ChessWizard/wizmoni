# Third-party notices

wizmoni itself is licensed under the [Apache License 2.0](LICENSE). The parts below come from others and keep their own licences. Packages installed with npm carry theirs in `node_modules`.

## Font

The PNG pictures of charts and diagrams are drawn with a part of the letters of [Inter](https://github.com/rsms/inter) 3.12, under the SIL Open Font License 1.1. The files and the licence are in [src/services/documents/fonts](src/services/documents/fonts/OFL.txt).

## Security lists

`npm run security:data` reads the lists below and keeps a short form of them in `src/core/security/data`. Each file names the day it was read.

| File | What it holds | From | Licence |
|---|---|---|---|
| `vulnerabilities.json` | Known vulnerabilities of servers and frameworks | [Bitnami Vulnerability Database](https://github.com/bitnami/vulndb), read through [OSV](https://osv.dev) | Apache-2.0 |
| | | [Go Vulnerability Database](https://vuln.go.dev), read through OSV | CC BY 4.0 |
| | | [GitHub Advisory Database](https://github.com/advisories), read through OSV, and the [advisories of ClickHouse](https://github.com/ClickHouse/ClickHouse/security/advisories) | CC BY 4.0 |
| | Which of them are being used in attacks | [Known Exploited Vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) of CISA | CC0 1.0 |
| `libraries.json` | Known vulnerabilities of JavaScript libraries, and how to recognise their versions | [Retire.js](https://github.com/RetireJS/retire.js) | Apache-2.0 |
| `standards.json` | Numbers and names of the tests | [OWASP Web Security Testing Guide](https://wstg.owasp.org) | CC BY-SA 4.0 |
| | Numbers and names of weaknesses | [CWE](https://cwe.mitre.org) | Below |
| `fronts.json` | Networks that stand in front of websites | Published address lists of [Cloudflare](https://www.cloudflare.com/ips/), [Fastly](https://api.fastly.com/public-ip-list), [Amazon](https://ip-ranges.amazonaws.com/ip-ranges.json) and [Google Cloud](https://cloud.google.com/load-balancing/docs/firewall-rules) | — |

Results of a scan also name techniques of [MITRE ATT&CK](https://attack.mitre.org), risks of the OWASP Top 10 and the OWASP API Security Top 10, and the numbers of recommendations in the CIS Benchmarks. The names belong to their owners, who have no part in wizmoni.

### CWE

Copyright © 2006–2026, The MITRE Corporation. CWE, CWSS, CWRAF, and the CWE logo are trademarks of The MITRE Corporation.

The MITRE Corporation hereby grants you a non-exclusive, royalty-free license to use CWE for research, development, and commercial purposes. Any copy you make for such purposes is authorized on the condition that you reproduce MITRE's copyright designation and this license in any such copy.

### MITRE ATT&CK

© 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.

The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK® for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.
