# ValidationCheck status

Public, independent status monitor for https://validationcheck.net.

GitHub Actions checks exercise the production website, dashboard, API, and deterministic test-mode lookup routes. These checks do not measure external provider accuracy or live billing. The application source is maintained separately in a private repository.

## How often checks run

The workflow asks for a run every hour, but GitHub delays or drops scheduled runs. From November 6 to December 24, 2026 it ran 1 to 6 times a day, with a median gap of 7.6 hours and a longest gap of 26 hours. The page states how many checks ran in the last 24 hours rather than promising an interval. An outage can go unnoticed until the next run.

## Alerts

When a check fails, or the monitor can't run its checks, the workflow opens an issue labelled `status-alert` that mentions and is assigned to the repository owner, and the run fails. The issue is updated if different checks start failing and closes itself on the next clean run.

To test alerting, run the "Status page" workflow by hand and pick a check under `simulate_failure`. It opens a `[TEST]` issue labelled `status-alert-test` and leaves the public page alone. Close that issue by hand.

Run the tests with `npx tsx --test scripts/status/alert.test.ts`.

## Setup

The workflow requires a restricted test-mode `VC_TEST_KEY` repository secret and publishes generated status artifacts to the `gh-pages` branch. The intended custom domain is https://status.validationcheck.net.

The DNS-only CNAME points to `thebriangraf.github.io`. GitHub provisions the custom-domain certificate asynchronously. Each run checks TLS without bypassing certificate validation, then enables HTTPS enforcement once the certificate works.

Rotate the monitor's restricted test key before its expiry on November 6, 2027 UTC. The monitor account has no credit grants or live key.
