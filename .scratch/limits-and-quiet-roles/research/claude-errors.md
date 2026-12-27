# How Claude Code reports why a session ended (read 2026-12-27, Claude Code 2.1.358 on the Mac)

Sources: https://code.claude.com/docs/en/agent-sdk/typescript.md, .../headless.md, .../errors.md. Not seen live.

- `assistant` messages have an optional `error`: authentication_failed, oauth_org_not_allowed, account_on_hold, billing_error, rate_limit, overloaded, invalid_request, model_not_found, server_error, max_output_tokens, cloud_credential_error, unknown. When a 529 ends the turn it says server_error.
- `rate_limit_event`: `rate_limit_info.status` is allowed, allowed_warning or rejected, with an optional `resetsAt` (Unix seconds in this repo's test example) and `errorCode: credits_required`. `allowed` events come in healthy sessions too.
- `system` / `api_retry`: sent before each retry, with attempt, max_retries and the error. Up to 10 retries. temper counts these lines as activity.
- `result` has `is_error` and `api_error_status`.
- A session or weekly limit blocks requests until the reset. An Opus or Sonnet limit counts for that model family only.
