# Browser verification for web apps

Start from the user journey and its observable result. Use the existing
development server, seeded test data and browser harness. Confirm that the
browser can reach the app, including the correct port and origin.

1. Reproduce in the actual page. Use semantic roles, labels and stable test
   IDs. Check the resulting DOM or persisted state after each consequential
   action. Capture a screenshot when the visual layout matters.
2. For a failure, capture the first broken step, console exception, failed
   request/status or visible state. Identify whether the issue comes from
   UI, network, authorization or state restore. Avoid collecting credentials
   or unrelated browser activity.
3. Re-run the same journey after fixing it. Verify its error path and the
   relevant viewport and keyboard behavior. If an automated regression test
   is needed, extend the repository's existing browser test suite.

Report browser, viewport, build or URL, scenario and outcome. A successful
build and a screenshot alone cannot verify interactive behavior.

[Build Web Apps](https://github.com/openai/plugins/tree/main/plugins/build-web-apps) ·
[Chrome DevTools](https://developer.chrome.com/docs/devtools/)
