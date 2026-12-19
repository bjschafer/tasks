import { Link } from "../router";

/** Plain-language guide to the process the API enforces. Kept in step with spec.md. */
export function Help() {
  return (
    <div className="screen help">
      <header className="screen-header">
        <h1>How this works</h1>
      </header>

      <section>
        <h2>Tasks and ideas</h2>
        <p>
          A task is something you intend to do, even if it has no deadline. An idea is something
          you’d like to remember without being asked about it. Both start in{" "}
          <strong>Backlog</strong>. Choose <strong>Just an idea</strong> under Details when you
          capture a possibility.
        </p>
        <p>
          <strong>Now</strong> holds what you’ve chosen to work on, up to five things by default. It
          can also be empty.
        </p>
        <p>
          Already did it? In <Link to="/backlog">Backlog</Link>, tap <strong>…</strong> next to a
          task or idea and choose <strong>Complete</strong>, or open the item and choose{" "}
          <strong>Complete</strong> there. No need to pick a size or add it to Now.
        </p>
      </section>

      <section>
        <h2>Choosing something</h2>
        <p>
          Open <Link to="/pick">Pick</Link> from the tab bar. It draws up to three things at random
          from all your tasks and ideas in Backlog. Open one to read your notes, shuffle, or leave.
          None of that counts as a review. Choose <strong>Add to Now</strong> when something sounds
          good.
        </p>
        <p>
          To narrow it down, tap a quick situation like <strong>Cat on my lap</strong>, or describe
          your own, such as “I’ve got my phone and ten quiet minutes,” and choose{" "}
          <strong>Find matches</strong>. Only those send your situation and backlog details (titles,
          note excerpts, sizes and Looks) to Workers AI. It checks what might fit, not what’s
          important. Shuffling those matches stays on this device. Leaving forgets the situation.
        </p>
      </section>

      <section>
        <h2>Getting into Now</h2>
        <ul>
          <li>
            <strong>It needs a size.</strong> Pick how long it will take: 15 minutes, an hour, half
            a day, or several days. Unsized work stays in the backlog. The size is a guess, not a
            promise.
          </li>
          <li>
            <strong>Now is capped.</strong> If you try to add something when Now is full, you’ll see
            the count and can choose an item to swap out or cancel.
          </li>
          <li>
            Open <strong>Settings</strong> on Now to change the check-in interval, how many items
            fit, and the daily digest.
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
        </ul>
      </section>

      <section>
        <h2>Checking in on Now</h2>
        <p>
          Now and Backlog cards show due dates, not how old an item is. After a few quiet days
          (three by default), a Now item is ready for a check-in. Open the item to see its last
          activity, or choose <strong>Check-ins</strong> in <Link to="/review">Review</Link>.
        </p>
        <p>
          The question is simply <strong>Still relevant?</strong> Keep it in Now, put it aside with
          a reason, turn it into a look, split it, or drop it. Keeping it is a real answer, and it
          is recorded like the rest.
        </p>
      </section>

      <section>
        <h2>Dates on Now</h2>
        <p>
          Now checks for overdue items and anything due in the next 24 hours, including items in
          Backlog. It checks only your open items.
        </p>
        <p>
          <strong>You asked to see this again</strong> means a Bring back day has arrived. It isn’t
          a deadline. If the item is also due, it appears only under due dates. Scheduling it for
          later or checking in on it never hides a deadline.
        </p>
        <p>
          The 24-hour window uses midnight UTC for dates without a time. If the check fails, tap{" "}
          <strong>Retry</strong>.
        </p>
      </section>

      <section>
        <h2>Doing one thing</h2>
        <p>
          Choose <strong>Work on this</strong> or start a Look to pin it under{" "}
          <strong>Doing</strong>. The other items stay tucked away until you want them.{" "}
          <strong>Leave focus</strong> clears the pin but keeps the item in Now. It doesn’t pause a
          Look. <strong>Put aside</strong>
          sends the item back to the backlog and asks why.
        </p>
      </section>

      <section>
        <h2>Review</h2>
        <p>
          The <Link to="/review">Review</Link> tab offers three decisions at a time, then a clean
          choice to go to Now or review three more. Leaving never changes items you have not seen.
          Recent captures and Check-ins are separate modes. For a backlog item, you can keep it for
          later, <strong>add it to Now</strong>, turn it into a <strong>look</strong>,{" "}
          <strong>split</strong> it, or <strong>drop</strong> it. Keeping it is recorded and the
          item will not come back for a week. Due and overdue dates stay visible while you decide.
          Ideas skip automatic reviews. If you choose <strong>Bring back</strong>, the idea returns
          to Check-ins on that day and counts toward the digest until you decide.
        </p>
        <p>
          <strong>Bring back</strong> lets you choose a day for a backlog item to return to Review's
          Check-ins mode. Until then it stays searchable in the backlog without appearing in Review.
          Once that day arrives, it also appears on Now. It does not change its due date.
        </p>
      </section>

      <section>
        <h2>Due dates</h2>
        <p>A due date appears on the item and lets you sort the backlog.</p>
        <p>
          An idea has no due date. Turn it into a task first; adding it to Now does that too. A
          backlog task with no date can be turned back into an idea.
        </p>
        <p>
          <strong>Do this again</strong> when completing an item creates a copy, due however many
          days out you choose.
        </p>
      </section>

      <section>
        <h2>Restoring a dropped item</h2>
        <p>
          Open a dropped item from Done and choose <strong>Restore to backlog</strong>. Its title,
          notes, size, and due date are retained.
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
          Use <strong>Capture</strong> in the Now header or the <Link to="/add">Add</Link> screen.
          Write the title on the first line and keep writing if you want to add a note. Open{" "}
          <strong>Details</strong> and tick <strong>Just an idea</strong> to save a possibility. In
          Backlog, choose <strong>Ideas</strong> to search titles and notes. Unfinished captures
          stay on this device for your account until you save or discard them. On Android, install
          this app from the browser menu and it shows up as a share target. On iPhone, the Tasks
          shortcut does the same from the share sheet or Siri.
        </p>
      </section>

      <section>
        <h2>Daily digest and notifications</h2>
        <p>
          Open <strong>Settings</strong> on Now to turn on notifications for this device and choose
          a daily digest hour. The controls appear where your browser supports push notifications.
        </p>
        <p>
          The daily digest is opt in: pick an hour, and once a day it reports where things stand:
          how many items are in Now, how many are waiting on a decision, how many finished this
          week. It never tells you to do anything, and it stays silent on a day when Now is empty
          and nothing is waiting, since there is nothing to say.
        </p>
      </section>

      <section>
        <h2>Patterns</h2>
        <p>
          <Link to="/patterns">Patterns</Link> shows how long things sit in Now, how often Now fills
          up, why items get sent back, how backlog items age. It is worth a look after a month, not
          a day; day to day, none of it should change what you do.
        </p>
      </section>
    </div>
  );
}
