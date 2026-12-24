"use client";

export function UsageSection({ usage }: { usage: string }) {
  return (
    <div className="settings-section">
      <h3>Usage</h3>
      <p className="muted">
        Actual completed requests and provider-reported tokens for this account.
      </p>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Recent completed calls</strong>
          <span>{usage}</span>
        </div>
        <span className="pill">Reported</span>
      </div>

      <div className="settings-row">
        <div className="settings-row-info">
          <strong>Billing policy</strong>
          <span>
            Kado Managed Free mode is active. Inference runs strictly through the
            server-configured Kado provider.
          </span>
        </div>
        <span className="pill">Free-only</span>
      </div>
    </div>
  );
}
