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
          something, you <strong>promote</strong> it into <strong>Now</strong>. Now is the only list
          you look at day to day, and it is small on purpose: it holds at most five things per
          person. Finish something and it is <strong>done</strong>. Change your mind and it goes
          back to the backlog, or gets <strong>dropped</strong>.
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
            <strong>Now is capped.</strong> When your Now is full, promoting one more thing asks you
            to swap something out. The swapped item goes back to the backlog.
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
      </section>

      <section>
        <h2>Leaving Now</h2>
        <ul>
          <li>
            <strong>Complete</strong> marks it done. Completing a look asks what you found.
          </li>
          <li>
            <strong>Demote</strong> sends it back to the backlog, and asks why: blocked, not today,
            wrong size, or swapped. The reasons are recorded so we can see what keeps going wrong.
          </li>
          <li>
            <strong>Reassign</strong> from Now hands it to the other person, in their backlog, not
            their Now. They decide when to pick it up.
          </li>
        </ul>
      </section>

      <section>
        <h2>Review</h2>
        <p>
          The <Link to="/review">Review</Link> screen shows backlog items nobody has touched in a
          week, oldest first, one at a time. For each one: <strong>keep</strong> it,{" "}
          <strong>promote</strong> it, turn it into a <strong>look</strong>, or{" "}
          <strong>drop</strong> it. A few minutes of this now and then keeps the backlog honest.
        </p>
      </section>

      <section>
        <h2>Due dates and the calendar</h2>
        <p>
          Give an item a due date and it appears on the shared calendar automatically. Change or
          clear the date and the calendar follows. Dropping the item removes the event. Completing
          it leaves the event in place. Nothing is ever read back from the calendar, so edit dates
          here, not there.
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
          The <Link to="/add">Add</Link> screen takes a title and optional note. On Android, install
          this app from the browser menu and it shows up as a share target: share a link or some
          text to Tasks and it lands in your backlog. On iPhone, the Tasks shortcut does the same
          from the share sheet or Siri.
        </p>
      </section>

      <section>
        <h2>Who sees what</h2>
        <p>
          Items are household only unless you tick <strong>Share with housemate</strong> when adding
          or editing one. Shared items show a "Shared" badge. A housemate sees and creates only
          shared items, and can hand them back to "Anyone" but not to a specific person.
        </p>
      </section>
    </div>
  );
}
