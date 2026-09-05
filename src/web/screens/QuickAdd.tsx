import { useApp } from "../App";
import { CaptureForm } from "../components/CaptureForm";
import { Link } from "../router";

/**
 * Also the Web Share Target destination (public/manifest.webmanifest
 * share_target.action = "/add"): title/text/url arrive as query params.
 */
export function QuickAdd() {
  const { me } = useApp();

  return (
    <div className="screen">
      <Link to="/" className="back-link">
        ← Back to Now
      </Link>
      <h1>Quick add</h1>
      <p className="screen-caption">
        First line is the title. Everything after it becomes the note.
      </p>
      <CaptureForm key={me.email} />
    </div>
  );
}
