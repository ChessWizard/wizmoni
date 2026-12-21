# Security policy

## Supported versions

wizmoni is in beta. Security fixes go into the latest release; please upgrade to it before reporting.

| Version | Supported |
|---|---|
| Latest `0.1.0-beta` release | Yes |
| Older releases | No |

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue, discussion or pull request for it.

Include what you can of:

- the version (Settings shows it, as does the image tag),
- what an attacker can do, and what they need first (a role in the console, network access, a token),
- the steps or a proof of concept,
- how you would fix it, if you have an idea.

You can expect an acknowledgement within a few days and a fix or a plan within two weeks for confirmed issues. We will credit you in the release notes unless you prefer otherwise.

## Scope

In scope: the console, its API routes, the container image, the install scripts and the server kit in `deploy/`. Out of scope: vulnerabilities in the systems wizmoni monitors, and findings that need an already compromised host or an owner account.
