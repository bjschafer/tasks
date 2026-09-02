import type { ReactNode } from "react";
import type { Item } from "../../shared/api";
import { ANYONE } from "../../shared/api";
import { relativeTime, sizeLabel } from "../format";
import { useApp } from "../App";
import { Link } from "../router";

interface Props {
  item: Item;
  actions?: ReactNode;
}

/** Compact row used by Now and Backlog. Looks are visually distinct with a badge and the 15-minute rule. */
export function ItemCard({ item, actions }: Props) {
  const { me } = useApp();
  return (
    <li className="item-card">
      <div className="item-card-main">
        <Link to={`/items/${item.id}`} className="item-title">
          {item.title}
        </Link>
        <div className="item-meta">
          {item.is_look && <span className="badge badge-look">Look</span>}
          <span className="item-size">{sizeLabel(item.size)}</span>
          {item.assignee === ANYONE && <span className="badge">Anyone</span>}
          {me.role === "member" && item.scope === "all" && <span className="badge">Shared</span>}
          <span className="item-age">Added {relativeTime(item.created_at)}</span>
        </div>
        {item.is_look && <p className="look-rule">15 minutes, then write down what you found.</p>}
      </div>
      {actions && <div className="item-card-actions">{actions}</div>}
    </li>
  );
}
