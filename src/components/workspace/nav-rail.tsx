"use client";
import { useState } from "react";
import Link from "next/link";
import {
  MessageSquare,
  Bot,
  Code2,
  Clock,
  Sparkles,
  Users,
  FlaskConical,
  Settings,
  User,
} from "lucide-react";
import type { View } from "@/lib/workspace";
import { OriveloLogo } from "@/components/orivelo-logo";
import { BRAND } from "@/lib/brand";

const primaryItems: [View, string, typeof MessageSquare][] = [
  ["assistant", BRAND.products.chat, MessageSquare],
  ["agent", BRAND.products.agent, Bot],
  ["studio", BRAND.products.studio, Code2],
  ["operations", "Automations", Clock],
  ["skills", "Skills", Sparkles],
  ["team", "Dev Team", Users],
  ["lab", BRAND.products.labs, FlaskConical],
];

export function NavRail({
  view,
  navigate,
  avatarUrl = null,
  name = "Account",
}: {
  view: View;
  navigate: (v: View, fresh?: boolean) => void;
  avatarUrl?: string | null;
  name?: string;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);

  return (
    <nav className="nav-rail" aria-label="Workspace navigation">
      <Link
        href="/"
        className="rail-brand"
        title={`${BRAND.name} Home`}
        aria-label={`${BRAND.name} Home`}
      >
        <OriveloLogo size={26} />
      </Link>

      <div className="rail-group">
        {primaryItems.map(([id, label, Icon]) => {
          const active = view === id;
          return (
            <button
              key={id}
              type="button"
              className={`rail-btn ${active ? "active" : ""}`}
              onClick={() => navigate(id)}
              title={label}
              aria-label={label}
              aria-current={active ? "page" : undefined}
            >
              <Icon size={17} strokeWidth={active ? 2.1 : 1.75} />
            </button>
          );
        })}
      </div>

      <div className="rail-bottom">
        <button
          type="button"
          className={`rail-btn ${view === "settings" ? "active" : ""}`}
          onClick={() => navigate("settings")}
          title="Settings"
          aria-label="Settings"
          aria-current={view === "settings" ? "page" : undefined}
        >
          <Settings size={17} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className={`rail-btn rail-avatar-btn ${view === "profile" ? "active" : ""}`}
          onClick={() => navigate("profile")}
          title={name || "Profile"}
          aria-label="Profile"
          aria-current={view === "profile" ? "page" : undefined}
        >
          {avatarUrl && !avatarFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt=""
              className="rail-avatar"
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <User size={16} strokeWidth={1.75} />
          )}
        </button>
      </div>
    </nav>
  );
}
