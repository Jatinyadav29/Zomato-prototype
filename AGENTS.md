# Agent rules for FoodHub

Spec: docs/FoodHub-WhatsApp-SRS-v1.1.md (follow sections 8.1 to 8.3).

- Work only on the current task card. No card, no code changes.
- Edit only the files the card lists. Ask before touching any other.
- Write the failing test first and wait for approval of the tests.
- Never delete, skip or weaken an approved test to make code pass.
- Small commits on a feature branch: test, then feat, then refactor.
- Never push to main, merge, force-push, run the seed, or read .env files.
- No unrelated refactors, dependency upgrades or API format changes.
- Do not guess APIs, fields or Meta parameters. Check, or ask.
- Do not build anything from the SRS appendix.
- Report real test output and anything you could not verify.
- Exception: baseline tests for existing behaviour should pass immediately.
