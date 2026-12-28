# Let the stall setting go below 15 minutes (TEMPER-152)

## Problem Statement

temper checks on a role that has gone quiet: it waits, then sends the Investigator to look. If the role stays quiet, temper waits again and looks again. The first wait is the stall setting, but it can't be shorter than 15 minutes. The second wait is always 15 minutes and can't be changed.

A live test that covers quiet roles has to sit through these waits. The live test of PR 2 of TEMPER-126 took about 5 hours. With short waits it would take about 2.

## Solution

The stall setting can be any whole number of minutes from 1, and it sets both waits. `temper limits stall 1` means a look after 1 quiet minute, and the next look 1 minute after that one ended. The default stays 15 minutes, so a user who sets nothing sees no change.

## User Stories

1. As a person running a live test, I want to set the stall time to 1 minute, so that I don't wait 15 minutes each time a role is quiet.
2. As a person running a live test, I want the wait before each next look to be short too, so that a test of several looks in a row is quick.
3. As a user who sets nothing, I want both waits to stay 15 minutes, so that my cards run as they do today.
4. As a user with a long stall time, I want the next looks to be that far apart too, so that one number tells me how long temper waits.
5. As a user, I want `temper limits` to show the time I set, so that I know what the watcher uses.
6. As a user, I want `temper limits stall off` to go back to 15 minutes and call it the default, so that I'm not told it is the shortest.
7. As a user, I want `temper limits stall 0` refused with a pointer to `off`, so that I can't switch looks into a loop by mistake.
8. As a user, I want values that aren't whole minutes refused, so that a typing mistake changes nothing.
9. As a user, I want the help of `temper limits` to state the smallest value and the default, so that I don't have to try values.
10. As a user, I want `temper status` and `temper tree` to show the stall time that is really used, so that they agree with `temper limits`.
11. As a user who edits `watch.json` by hand, I want a number below 15 to be used as written, so that the file means what it says.
12. As a user, I want the README to say that very short times are only for testing, so that I don't make temper stop healthy roles in real work.
13. As a reader of a card, I want "quiet for 1 minute" and not "1 minutes", so that the card reads well.
14. As a user whose usage limit is reached, I want temper to go on waiting until Claude takes requests again, so that a short stall time doesn't start looks that must fail.

## Implementation Decisions

- The decision module for quiet roles turns the stall setting into the quiet time: the number of minutes when one is set, else 15. It applies no minimum.
- The next look comes one quiet time after the last look ended. The separate fixed wait between looks goes away. The rest of that rule stays: a role that has spoken since gets its full quiet time again, and no look comes before Claude takes requests again.
- During an outage of Claude, looks back off as a waiting role does: 1, 2, 4, 8, then 15 minutes, never sooner than the stall time. At the default nothing changes.
- The rule for giving up stays: four looks in a row without progress, or one look that finds the role stuck.
- `temper limits stall <minutes>` stores the number as given. The code and messages for a time that is "too short" go away. After `off`, the answer calls 15 minutes the default, and also says when a running watcher uses it, as it does for every other value.
- `temper limits`, its help, `temper status` and `temper tree` go on using the one function that says which stall time is in use, so they can't disagree.
- The check of `watch.json` needs no change: it already accepts any positive whole number of minutes.
- Text that says how long a role was quiet, or how long a command has run, says "1 minute" for one. This covers the note to the Investigator, the card's STATUS and the card's INVESTIGATIONS.
- The README says the new rule in the list of commands, in Budgets, and in the table of files where it names the setting. Budgets says to use very short times only for testing, and why.
- No compatibility code: a number below 15 already in a `watch.json` takes effect.

## Testing Decisions

- A good test checks what a user or the watcher sees: the time of the next look, the text of a command, the text on a card. It doesn't check constants or private functions.
- No new seam is needed. The tests use the ones that exist:
  - the decision module for quiet roles, for when a look comes at stall times of 1, 15 and 60, first and next, and for the wait for Claude;
  - the `temper limits` command run with a fake VM, for what it stores and says;
  - the watcher's options, for the quiet time that comes from `watch.json`;
  - the quiet-role test of a card build with a moved clock, for one look after 1 minute and its wording on the card.
- `temper status` and `temper tree`: one status test with a value below 15.
- The tests of the 15-minute minimum, and the one saying that the next look comes after 15 minutes with a longer stall time, are replaced.
- No live test. CI on the draft pull request runs the gates.

## Out of Scope

- The longest time a look may take (15 minutes).
- How long upkeep of a pull request may keep failing before the card is Blocked (15 minutes).
- A separate setting for the wait between looks.
- A change to the four looks, or to how often the watcher polls.
- Setting the short stall time on the test box.

## Further Notes

- The watcher polls every 30 to 60 seconds, so at a stall time of 1 a look can start up to about a minute late.
- With a stall time of 1, four looks without progress can come within minutes, so temper may stop a slow but healthy role. That is accepted, and is why the README limits very short times to testing.
- When Claude isn't signed in or has a billing problem, a look fails and the next comes one stall time later, until the user puts it right. At a stall time of 1 that writes to the card every minute or two. That is accepted for a time meant for testing.
