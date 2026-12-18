# Questions that came up during development

Questions that came up while building. Nothing here was decided in code: where a choice was needed to keep going, the simplest behaviour that matches the spec was used and is written next to the question. roee decides, then the spec is updated.

## Stage 0: users

- **U1. A Google account whose email matches a user that is already linked to a different Google account.** Can happen if a user's Google account was replaced. For now the login is refused ("אין הרשאת כניסה"). Should an admin be able to reset the link?

## Stage 1: customers

- **C1. Gender values.** The ERD says `gender` is an ENUM but not which values. Built as 1 זכר, 2 נקבה. Add "other" / "not specified"?
- **C2. Required fields.** The ERD only says id_number is not required. Built with first name and last name required, everything else optional.
- **C3. Search match.** Built as an exact match (not case sensitive for text), as in the examples ("שם משפחה = כהן"). An empty value finds customers where the field is empty. Should text fields match partially ("contains", e.g. "כה" finds כהן)?

## Stage 2: flows

- **F1. Removing a state that events already passed through (Q3, Q5).** Until Q3/Q5 are decided, removing such a state is refused with an error ("יש אירועים שעברו במצב הזה"), because the event history points to it. A state no event used is removed with its transitions, as in the spec.
- **F2. A transition from a state to itself.** Refused as an error. Is that right?
- **F3. Editing an active flow.** Allowed, as the spec says (e.g. removing the only start state); the flow stays active even if it no longer passes the check. Should an active flow that becomes invalid be turned off?

## Stage 3: events

- **E1. "Who" in the history when an automation moves an event.** `changed_by_user_id` is left empty for automation steps and the screen shows "אוטומציה". Should the history point to the automation run instead?
- **E2. Undo at an end state (Q7).** Still open. For now undo works the same from any state, including an end state.
- **U2. Choosing an event owner.** Everyone can open events and change owners, but "רשימת משתמשים" is admin only. So there is a short list of active users (id and name only) that every user can read, used for the owner dropdown. Is that OK?
