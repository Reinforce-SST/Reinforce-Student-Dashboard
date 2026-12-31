# Platform documentation

Start with the [repository overview](../README.md). These documents describe
the current contract and operational checks:

| Document | Use it for |
|---|---|
| [Firestore data contract](DATA_CONTRACT.md) | Shared Dashboard/YUVI documents and ownership rules |
| [Publications & reader auth](PUBLICATIONS.md) | Public `/articles` & `/research` hubs, `/write` studio, research review, XSS sandboxing, and two-tier Google OAuth |
| [SPG workflow](SPG_WORKFLOW.md) | Registration, creation, reports, and known gaps |
| [Admin roles](ADMIN_ROLES.md) | Admin claim and image-upload setup |
| [CI/CD test suite map](CI_TESTS_MAP.md) | Backend and frontend test coverage inventory |
| [Verification and rollout](verification.md) | Local checks and live acceptance |

[`BACKEND_DATA_MODEL_PROPOSAL.md`](BACKEND_DATA_MODEL_PROPOSAL.md),
[`CONTRIBUTION_SCHEMA.md`](CONTRIBUTION_SCHEMA.md), and files in
[`superpowers/`](superpowers/) and [`verification/landing/`](verification/landing/)
record earlier designs or test runs. Read their dates and commit references;
they are not deployment instructions.
