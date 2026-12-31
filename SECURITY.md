# Security policy

## Report a vulnerability

Report a vulnerability privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability** ([direct link](https://github.com/ZarK/minnex.study/security/advisories/new)). Only the maintainer (`@ZarK`) sees the report.

Do not open a public issue, pull request, or discussion for a vulnerability.

Include:

- the version or commit;
- what an attacker can do, and what they need first (for example local access, a crafted file, or network access);
- the steps or a small test case that shows it.

Do not attach personal files, private notes, or other private data. Make a test case from synthetic or public files instead.

## What to expect

- An answer to the report within 7 days.
- A fix, or a plan with a date, within 30 days for a confirmed vulnerability.
- A GitHub security advisory when the fix is released, with credit if you want it.

## Supported versions

Security fixes go into the newest released version of Minnex Study. Older versions receive no fixes; update to the newest version.

## Scope

In scope: the Minnex Study desktop shell, web interface, local server, CLI/MCP surfaces, pack verification and storage pipelines in this repository. Examples: bypassing loopback authentication or same-origin protections, path traversal or writing outside managed data/cache/pack folders, accepting unverified pack assets, or sending private notes over the network without explicit user action.

Out of scope: other Minnex repositories (which have their own security policies) and issues in third-party bundled tools or libraries that do not affect Minnex Study (report those upstream).
