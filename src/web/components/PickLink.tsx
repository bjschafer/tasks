import { Link } from "../router";

export function ShuffleIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3.5-1.4 5-3.4M14 9.4C15.5 7.4 17 6 19 6h2m-3-3 3 3-3 3" />
    </svg>
  );
}

export function PickLink() {
  return (
    <Link to="/pick" className="pick-link">
      <ShuffleIcon />
      Help me pick something
    </Link>
  );
}
