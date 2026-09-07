import { Link } from "../router";

/** Plain-language guide to the process the API enforces. Kept in step with spec.md. */
export function Help() {
  return (
    <div className="screen help">
      <header className="screen-header">
        <h1>How this works</h1>
      </header>

      <section>
        <h2>The idea</h2>
        <p>
          Everything starts in the <strong>Backlog</strong>. When you decide to actually do
          something, you <strong>add it to Now</strong>. Now is the only list you look at day to
          day, and it is small on purpose: it holds at most five things per person. Finish something
          and it is <strong>done</strong>. Change your mind and put it aside in the backlog, or{" "}
          <strong>drop</strong> it.
        </p>
        <p>
          The rules below are enforced by the server, not by this screen. If a button refuses to do
          something, the message it shows is the rule that got in the way.
        </p>
      </section>

      <section>
        <h2>Getting into Now</h2>
        <ul>
          <li>
            <strong>Someone has to own it.</strong> An item assigned to "Anyone" cannot go into Now.
            Claim it first, or reassign it.
          </li>
          <li>
            <strong>It needs a size.</strong> Pick how long it will take: 15 minutes, an hour, half
            a day, or several days. Unsized work stays in the backlog. The size is a guess, not a
            promise.
          </li>
          <li>
            <strong>Now is capped.</strong> When your Now is full, adding one more thing asks you to
            put something else aside in the backlog.
          </li>
          <li>
            Tap the cap badge (the "n/5" in the corner) to open the Now settings: how many items
            fit, and how many quiet days pass before an item is ready for a check-in.
          </li>
        </ul>
      </section>

      <section>
        <h2>Looks</h2>
        <p>
          Some things are too vague to size: "figure out the garage", "look into the weird noise".
          Mark those as a <strong>look</strong>. A look is always 15 minutes. You spend the 15
          minutes, then write down what you found. Completing a look asks for that note and offers
          to create a follow-up item with a real size. That is how vague work turns into sized work
          without clogging up Now.
        </p>
        <p>
          A look sitting in Now has a <strong>Start</strong> button. It runs a 15-minute countdown
          right on the card, and when the clock runs out the card asks what you found.
        </p>
      </section>

      <section>
        <h2>Leaving Now</h2>
        <ul>
          <li>
            <strong>Complete</strong> marks it done. Completing a look asks what you found.
          </li>
          <li>
            <strong>Put aside</strong> sends it back to the backlog, and asks why: blocked, not
            today, wrong size, or swapped. The reasons are recorded so Patterns can show what gets
            in the way.
          </li>
          <li>
            <strong>Reassign</strong> from Now hands it to the other person, in their backlog, not
            their Now. They decide when to pick it up.
          </li>
        </ul>
      </section>

      <section>
        <h2>Checking in on Now</h2>
        <p>
          An item with no activity for a few days (three by default) becomes ready for a check-in.
          The card says so where it sits, and <Link to="/review">Review</Link> puts it first, ahead
          of anything else waiting.
        </p>
        <p>
          The question is simply <strong>Still relevant?</strong> Keep it in Now, put it aside with
          a reason, turn it into a look, split it, or drop it. Keeping it is a real answer, and it
          is recorded like the rest.
        </p>
      </section>

      <section>
        <h2>Doing one thing</h2>
        <p>
          Pin one item in Now as the thing you are doing right now. It sits at the top of the list,
          in its own slot, so there is never a question of what you meant to be working on. The pin
          clears itself the moment that item leaves Now.
        </p>
      </section>

      <section>
        <h2>Review</h2>
        <p>
          The <Link to="/review">Review</Link> screen offers three decisions at a time, then a clean
          choice to go to Now or review three more. Leaving never changes items you have not seen.
          Recent captures and check-ins are separate modes, and a <strong>Mine / Anyone</strong>
          chip switches between what is yours and everyone's. For a backlog item, you can keep it
          for later, <strong>add it to Now</strong>, turn it into a <strong>look</strong>,{" "}
          <strong>split</strong> it, or <strong>drop</strong> it. Keeping it is recorded and the
          item will not come back for a week. Due and overdue dates stay visible while you decide.
        </p>
        <p>
          <strong>Bring back</strong> lets you choose a day for a backlog item to return to
          Check-ins. Until then it stays searchable in the backlog without appearing in Review. This
          follows the item if it is reassigned and does not change its due date or put it on the
          household calendar.
        </p>
      </section>

      <section>
        <h2>Due dates and the calendar</h2>
        <p>
          A due date is just a date. It sorts the backlog and shows up in the daily digest, and it
          does nothing to the shared calendar on its own.
        </p>
        <p>
          The calendar is for the few things the whole household needs to see at a time. Open an
          item, give it a date, and tick <strong>On the household calendar</strong> to put it there.
          After that the event follows the item: move the date and it moves, clear the date or
          untick the box and it goes away, and dropping the item removes it. Completing leaves the
          event in place. Nothing is ever read back from the calendar, so edit dates here, not
          there. A card that is on the calendar says so.
        </p>
        <p>
          <strong>Do this again</strong> when completing an item creates a copy, due however many
          days out you choose. The copy goes on the calendar only if the item you just completed was
          on it.
        </p>
      </section>

      <section>
        <h2>Restoring a dropped item</h2>
        <p>
          Open a dropped item from Done and choose <strong>Restore to backlog</strong>. Its title,
          notes, size, and due date are retained. If it was on the household calendar before it was
          dropped, putting it back on the calendar is a separate choice.
        </p>
      </section>

      <section>
        <h2>AI suggestions</h2>
        <p>
          Completing a look can suggest follow-up items based on what you found. A big blob of text
          captured in a hurry can be split into several items from Review or the item page.
          Suggestions are only proposals: edit them, remove the ones you do not want, and nothing is
          created until you confirm.
        </p>
      </section>

      <section>
        <h2>Adding things quickly</h2>
        <p>
          Use Capture from Now or the <Link to="/add">Add</Link> screen. Write the title on the
          first line and keep writing if you want to add a note. Unfinished captures stay on this
          device for your account until you save or discard them. On Android, install this app from
          the browser menu and it shows up as a share target. On iPhone, the Tasks shortcut does the
          same from the share sheet or Siri.
        </p>
      </section>

      <section>
        <h2>Who sees what</h2>
        <p>
          Items are household only unless you tick <strong>Share with Tony</strong> when adding or
          editing one. Shared items show a "Shared" badge. Tony sees and creates only shared items,
          and can hand them back to "Anyone" but not to a specific person.
        </p>
      </section>

      <section>
        <h2>Notifications</h2>
        <p>
          The <Link to="/inbox">Inbox</Link> lists what has happened to your items: things assigned
          to you, things finished that you had a hand in. Turn on push there to get the same as a
          notification instead of having to check.
        </p>
        <p>
          The Inbox also has a daily digest: opt in, pick an hour, and once a day it reports where
          things stand: how many items are in Now, how many are waiting on a decision, how many
          finished this week. It never tells you to do anything, and it stays silent on a day when
          Now is empty and nothing is waiting, since there is nothing to say.
        </p>
      </section>

      <section>
        <h2>Patterns</h2>
        <p>
          <Link to="/patterns">Patterns</Link> is the only place the log gets read back: how long
          things sit in Now, how often Now fills up, why items get sent back, how backlog items age.
          It is worth a look after a month, not a day; day to day, none of it should change what you
          do.
        </p>
      </section>
    </div>
  );
}
