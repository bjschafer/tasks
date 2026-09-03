import { useApp } from "../App";
import { useMediaQuery } from "../hooks";
import { Link, useRouter } from "../router";

const LINKS: { to: string; label: string; matches: string[] }[] = [
  { to: "/", label: "Now", matches: ["now"] },
  { to: "/backlog", label: "Backlog", matches: ["backlog", "item"] },
  { to: "/review", label: "Review", matches: ["review"] },
  { to: "/add", label: "Add", matches: ["add"] },
  { to: "/done", label: "Done", matches: ["done"] },
];

/** "9+" once the count would otherwise crowd the tab bar. */
function badgeText(count: number): string {
  return count > 9 ? "9+" : String(count);
}

/**
 * Bottom tab bar on phones, top bar aligned to the content column on wider
 * screens (CSS decides). Help sits apart from the working screens: a
 * small "?" on phones, a right-aligned link on desktop. Inbox carries an
 * unread badge fed by App's poll, not one of its own (spec §14.5).
 */
export function Nav() {
  const { route } = useRouter();
  const { unread } = useApp();
  // The two-pane item view is wider than the single column, and the tab bar
  // has to line up with whichever is on screen.
  const twoPane = useMediaQuery("(min-width: 1080px)") && route.name === "item";
  const cls = (active: boolean, extra = "") =>
    `nav-link${active ? " active" : ""}${extra ? ` ${extra}` : ""}`;
  return (
    <nav className={twoPane ? "app-nav wide" : "app-nav"}>
      <div className="nav-inner">
        {LINKS.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className={cls(link.matches.includes(route.name))}
            current={link.matches.includes(route.name)}
          >
            {link.label}
          </Link>
        ))}
        <Link
          to="/inbox"
          className={cls(route.name === "inbox")}
          current={route.name === "inbox"}
          aria-label={unread > 0 ? `Inbox, ${unread} unread` : "Inbox"}
        >
          Inbox
          {unread > 0 && (
            <span className="nav-badge" aria-hidden="true">
              {badgeText(unread)}
            </span>
          )}
        </Link>
        <Link
          to="/help"
          className={cls(route.name === "help", "nav-help")}
          current={route.name === "help"}
          aria-label="Help"
        >
          <span className="nav-help-short" aria-hidden="true">
            ?
          </span>
          <span className="nav-help-long">Help</span>
        </Link>
      </div>
    </nav>
  );
}
