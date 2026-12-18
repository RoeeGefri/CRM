# Questions that came up during development

Questions that came up while building. Nothing here was decided in code: where a choice was needed to keep going, the simplest behaviour that matches the spec was used and is written next to the question. roee decides, then the spec is updated.

## Stage 0: users

- **U1. A Google account whose email matches a user that is already linked to a different Google account.** Can happen if a user's Google account was replaced. For now the login is refused ("אין הרשאת כניסה"). Should an admin be able to reset the link?

## Stage 1: customers

- **C1. Gender values.** The ERD says `gender` is an ENUM but not which values. Built as 1 זכר, 2 נקבה. Add "other" / "not specified"?
- **C2. Required fields.** The ERD only says id_number is not required. Built with first name and last name required, everything else optional.
- **C3. Search match.** Built as an exact match (not case sensitive for text), as in the examples ("שם משפחה = כהן"). An empty value finds customers where the field is empty. Should text fields match partially ("contains", e.g. "כה" finds כהן)?
