import { useEffect, useState } from "react";
import { Badge, Card, Icon, Modal, ModalActions, PageHeader } from "../../../components/common";
import { useDemo } from "../../../contexts/DemoStateContext";
import { adminRequest } from "../../../services/api";

const key = row => row.location_id + ":" + row.feature_id;

export function AdministrationPage() {
  const { notify, refreshDashboard } = useDemo();
  const [matrix, setMatrix] = useState(null);
  const [pending, setPending] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    let active = true;
    adminRequest("location-features")
      .then(data => { if (active) setMatrix(data); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  async function toggle() {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    setError("");
    try {
      const saved = await adminRequest("location-features", "PATCH", pending.change);
      setMatrix(prev => ({
        ...prev,
        settings: [...prev.settings.filter(row => key(row) !== key(saved)), saved],
      }));
      try {
        setMatrix(await adminRequest("location-features"));
      } catch {
        setError("Change saved. Reload the page to refresh the other settings.");
      }
      setPending(null);
      refreshDashboard();
      notify("Location feature configuration updated");
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!matrix) return error ? <p role="alert">{error}</p> : <p>Loading locations...</p>;
  const { locations, features, settings } = matrix;
  const enabled = new Set(settings.filter(row => row.is_enabled).map(key));
  const cancel = () => {
    if (saving) return;
    setSaveError("");
    setPending(null);
  };

  return (
    <>
      <PageHeader
        eyebrow="SYSTEM ADMINISTRATION"
        title="Locations & feature matrix"
        description="Configure which operational capabilities are available at each location."
      />
      {error && <div role="alert" className="inline-error">{error}</div>}
      <div className="location-cards">
        {locations.map((l, i) => (
          <div key={l.location_id}>
            <span>
              <Icon name={i === 0 ? "box" : i === 1 ? "store" : "dashboard"} />
            </span>
            <div>
              <b>{l.location_name}</b>
              <small>{l.location_type.replaceAll("_", " ")}</small>
            </div>
            <Badge>{l.is_active ? "Active" : "Inactive"}</Badge>
          </div>
        ))}
      </div>
      <Card
        title="Location feature matrix"
        subtitle="Important setting changes require confirmation"
      >
        <div className="matrix" style={{ "--features": features.length }}>
          <div className="matrix-row head">
            <b>Location</b>
            {features.map((f) => (
              <span key={f.feature_id}>{f.feature_name}</span>
            ))}
          </div>
          {locations.map((l) => (
            <div className="matrix-row" key={l.location_id}>
              <b>{l.location_name}</b>
              {features.map(f => {
                const pair = { location_id: l.location_id, feature_id: f.feature_id };
                const on = enabled.has(key(pair));
                const restricted = !on && f.feature_code === "CANTEEN_CREDIT" && l.location_type !== "CANTEEN";
                return (
                  <button key={f.feature_id} className={on ? "on" : ""}
                    disabled={saving || restricted}
                    title={restricted ? "Credit can only be enabled at a canteen" : undefined}
                    aria-label={l.location_name + " " + f.feature_name} aria-pressed={on}
                    onClick={() => setPending({
                      location: l.location_name,
                      feature: f.feature_name,
                      change: { ...pair, is_enabled: !on },
                    })}>
                    <i />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </Card>
      {pending && (
        <Modal
          title="Confirm feature change"
          description="This changes available navigation and workflows for the selected location."
          onClose={cancel}
        >
          <div className="confirm-summary">
            <span>
              <Icon name="settings" />
            </span>
            <div>
              <b>{pending.feature}</b>
              <p>{pending.location}</p>
            </div>
            <Badge>{pending.change.is_enabled ? "Enable" : "Disable"}</Badge>
          </div>
          {saveError && <p role="alert" className="inline-error">{saveError}</p>}
          <ModalActions close={cancel} submit={toggle} label={saving ? "Saving..." : "Confirm change"} />
        </Modal>
      )}
    </>
  );
}
