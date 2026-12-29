import { Link } from "../router";

/** Plain-language guide to the process the API enforces. Kept in step with spec.md. */
export function Help() {
  return (
    <div className="screen help">
      <header className="screen-header">
        <h1>How this works</h1>
      </header>

      <section>
        <h2>The short version</h2>
        <p>
          Everything you save lands in <Link to="/backlog">Backlog</Link> and stays there quietly.
          Nothing asks about it again unless you gave it a day. When you feel like doing something,{" "}
          <Link to="/pick">Pick</Link> helps you choose.
        </p>
        <p>
          <strong>Now</strong> holds what you’ve chosen to work on, up to five things by default. It
          can also be empty.
        </p>
        <p>
          Already did it? Tap <strong>…</strong> next to an item in Backlog and choose{" "}
          <strong>Complete</strong>. No need to add it to Now first.
        </p>
      </section>

      <section>
        <h2>Choosing something</h2>
        <p>
          <Link to="/pick">Pick</Link> draws up to three things at random from Backlog. Open one to
          read your notes, shuffle, or leave. Looking changes nothing.
        </p>
        <ul>
          <li>
            <strong>Do this now</strong> adds it to Now and starts it in one go.
          </li>
          <li>
            <strong>Add to Now</strong> saves it for a bit later.
          </li>
          <li>
            Under <strong>…</strong>, say you already did it, bring it back another day, or drop it.
          </li>
        </ul>
        <p>
          Try a mood like <strong>Tinker</strong> or <strong>A quick win</strong>. Combine it with a
          situation like <strong>Cat on my lap</strong>, or describe your own and choose{" "}
          <strong>Find matches</strong>. Tap a selected chip again to take it off.
        </p>
        <p>
          Not quite right? Try <strong>Less effort</strong>, <strong>More fun</strong> or{" "}
          <strong>Totally different</strong>. These replace the mood but keep your situation.{" "}
          <strong>Surprise me</strong> opens just one pick without committing you to it.
        </p>
        <p>
          Matching and steering ask Workers AI about your available backlog (titles, note excerpts,
          sizes and Looks). Shuffling stays on this device. Leaving forgets your choices.{" "}
          <strong>What’s interesting here?</strong> asks about just the picks on screen. It might
          find a question worth exploring, or leave a title alone.
        </p>
        <p>
          Not sure how to begin? <strong>Where would I start?</strong> suggests one small first
          step, using the title and any notes you’ve left yourself. It’s on an opened pick and on
          everything in Now. A step you like comes along when you add the item to Now, and goes away
          when the item leaves.
        </p>
        <p>
          Already know how to start? <strong>I don’t wanna</strong> lets you name what’s in the way
          and try one idea for getting around it. Close it and it’s forgotten.
        </p>
      </section>

      <section>
        <h2>Bringing something back</h2>
        <p>
          <strong>Bring back</strong> puts a backlog item away until a day you choose. You can still
          find it in Backlog, but Pick leaves it out. On the day, it shows up on Now under{" "}
          <strong>You asked to see this again</strong>, where you can start it, pick another day, or
          leave it in Backlog. It isn’t a deadline.
        </p>
        <p>
          <strong>Do this again</strong>, when you complete something, brings a copy back after as
          many days as you like. Good for filters, bug spray and anything else that comes around.
        </p>
      </section>

      <section>
        <h2>Due dates</h2>
        <p>
          Give something a due date when missing it would matter. Now shows anything overdue or due
          in the next 24 hours, wherever it is, and so does the daily digest. A date without a time
          counts from the start of that day.
        </p>
        <p>
          If the check fails, tap <strong>Retry</strong>.
        </p>
      </section>

      <section>
        <h2>Working in Now</h2>
        <ul>
          <li>
            <strong>Work on this</strong> pins one item under <strong>Doing</strong> and tucks the
            rest away. <strong>Leave focus</strong> unpins it but keeps it in Now.
          </li>
          <li>
            <strong>That’s enough for now</strong> lets you leave yourself a line about where you
            stopped. The item stays in Now. Use <strong>Return to this</strong> to pick it up again.
            Stop with a blank line to clear it, or it goes away when the item leaves Now. A Look’s
            clock keeps running.
          </li>
          <li>
            <strong>Complete</strong> marks it done.
          </li>
          <li>
            <strong>Put aside</strong> sends it back to Backlog and asks why. Patterns uses the
            reasons to show what gets in the way.
          </li>
          <li>
            If Now is full, you can swap something out or cancel. <strong>Settings</strong> changes
            how many items fit.
          </li>
        </ul>
        <p>
          Sizes are optional. They’re a guess at how long something takes, and help Pick find what
          fits.
        </p>
      </section>

      <section>
        <h2>Looks</h2>
        <p>
          Some things are too vague to start: “figure out the garage”, “look into the weird noise”.
          Mark those as a <strong>look</strong>. A look is always 15 minutes, with a countdown. When
          it runs out, write down what you found, and turn it into follow-up items if there’s more
          to do.
        </p>
      </section>

      <section>
        <h2>Finding things</h2>
        <p>
          <strong>Search</strong> in Backlog or <Link to="/done">Done</Link> looks through titles,
          notes and what looks found, open or finished, however old. It’s the way to check when you
          last did something.
        </p>
        <p>
          To get a dropped item back, open it and choose <strong>Restore to backlog</strong>.
        </p>
      </section>

      <section>
        <h2>Adding things quickly</h2>
        <p>
          Use <strong>Capture</strong> on Now, or the box at the top of Backlog. In Capture, the
          first line is the title and the rest is the note. Unfinished captures stay on this device
          until you save or discard them. On iPhone, the Tasks shortcut adds from the share sheet or
          Siri. On Android, install this app from the browser menu and it shows up as a share
          target.
        </p>
      </section>

      <section>
        <h2>AI suggestions</h2>
        <p>
          Completing a look can suggest follow-ups from what you found, and <strong>Split</strong>{" "}
          on an item’s page can break up a big blob of text. Suggestions are only proposals: edit
          them, remove the ones you don’t want, and nothing is created until you confirm.
        </p>
        <p>
          Asking where to start or choosing what’s in the way sends that item’s title and note to
          Workers AI, along with your choice and any suggestions to avoid. It hasn’t seen the actual
          thing, so trust yourself over it.
        </p>
      </section>

      <section>
        <h2>Daily digest</h2>
        <p>
          Open <strong>Settings</strong> on Now to turn on notifications for this device and pick an
          hour. Once a day it names what’s due and what has come back, and counts what’s in Now and
          what you finished this week. When nothing is due, back or in Now, it stays quiet.
        </p>
      </section>

      <section>
        <h2>Patterns</h2>
        <p>
          <Link to="/patterns">Patterns</Link> shows how long things sit in Now, how often it fills
          up, and why items get put aside. It’s worth a look after a month, not a day.
        </p>
      </section>
    </div>
  );
}
