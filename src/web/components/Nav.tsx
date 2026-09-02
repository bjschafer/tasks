import { Link, useRouter } from "../router";

const LINKS: { to: string; label: string; matches: string[] }[] = [
  { to: "/", label: "Now", matches: ["now"] },
  { to: "/backlog", label: "Backlog", matches: ["backlog", "item"] },
  { to: "/review", label: "Review", matches: ["review"] },
  { to: "/add", label: "Add", matches: ["add"] },
  { to: "/help", label: "Help", matches: ["help"] },
];

export function Nav() {
  const { route } = useRouter();
  return (
    <nav className="bottom-nav">
      {LINKS.map((link) => (
        <Link
          key={link.to}
          to={link.to}
          className={link.matches.includes(route.name) ? "nav-link active" : "nav-link"}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
