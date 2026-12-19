# Third-party notices

Paugera is released under the MIT License (see [LICENSE](LICENSE)),
copyright (c) 2026 Achmad Norcholis. It builds on the work and services
listed below. Each keeps its own license or terms.

## hukum-id-pro-skill

- Source: https://github.com/dimassrimerdeka-boop/hukum-id-pro-skill
- Author: dimassrimerdeka-boop
- License: MIT ([LICENSE](https://github.com/dimassrimerdeka-boop/hukum-id-pro-skill/blob/main/LICENSE))

What Paugera uses from it: the six persona protocols (Advokat, Paralegal,
Profesor Hukum, Notaris, Compliance Officer, Hakim Ad Hoc) and the command
list are adapted from this project. The original MIT copyright and
permission notice apply to those adapted parts. It is reproduced here:

```text
MIT License

Copyright (c) 2026 dimassrimerdeka-boop

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Pasal.id

- Website: https://pasal.id
- Role: source of the regulation texts, regulation status and Constitutional
  Court (MK) decisions that Paugera shows.

Paugera calls Pasal.id's public MCP service at https://mcp.pasal.id/mcp with
your own personal access token. It does not bundle or redistribute any
Pasal.id data, and it does not include any code from Pasal.id's MCP
repository (github.com/Aturio/pasal-id-mcp, which is AGPL-3.0). Use of the
service and its data is subject to Pasal.id's own terms. For higher quotas
or commercial use, contact halo@pasal.id.

Some texts on Pasal.id are machine-processed and marked as unverified.
Paugera flags these, but always check the official source.

## Browser libraries loaded at runtime

`index.html` loads these libraries and fonts from public CDNs when the page
opens. They are not copied into this repository.

| Library | Used for | License |
| --- | --- | --- |
| mammoth.js | Reading DOCX attachments | BSD-2-Clause |
| pdf.js (Mozilla) | Reading PDF attachments | Apache-2.0 |
| docx | Word export | MIT |
| Google Fonts: Instrument Sans, Instrument Serif, Newsreader | Typography | SIL Open Font License 1.1 |
