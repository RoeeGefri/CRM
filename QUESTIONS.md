# Questions that came up during development

Questions that came up while building. Nothing here was decided in code: where a choice was needed to keep going, the simplest behaviour that matches the spec was used and is written next to the question. roee decides, then the spec is updated.

## Stage 0: users

- **U1. A Google account whose email matches a user that is already linked to a different Google account.** Can happen if a user's Google account was replaced. For now the login is refused ("אין הרשאת כניסה"). Should an admin be able to reset the link?
