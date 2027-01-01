import { useState } from "react";
import { Button, Field, Modal } from "../common";
import { adminRequest } from "../../services/api";

import { canUseCredit, previewAssignment, routesFor } from "../../utils/access";
import { navMeta } from "../../utils/constants";

export function UserModal({ user, roles, locations, matrix, close, refresh }) {
  const editing = Boolean(user.user_id);
  const [name, setName] = useState(user.full_name ?? "");
  const [role, setRole] = useState(user.role_id ?? "");
  const [location, setLocation] = useState(user.location_id ?? "");
  const [active, setActive] = useState(user.account_status !== "SUSPENDED");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [credentials, setCredentials] = useState(null);
  const [copied, setCopied] = useState(false);
  const [verified, setVerified] = useState(null);

  const selectedRole = roles.find(r => String(r.role_id) === String(role));
  const selectedLocation = locations.find(l => String(l.location_id) === String(location));
  const preview = matrix?.settings && selectedRole && selectedLocation
    ? previewAssignment(matrix, selectedRole, selectedLocation) : null;
  const modules = routesFor(preview).filter(route => !["dashboard", "notifications"].includes(route))
    .map(route => navMeta[route].label);
  if (canUseCredit(preview)) modules.push("Employee credit payments");

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await adminRequest(
        editing ? "users/" + user.user_id : "users",
        editing ? "PATCH" : "POST",
        {
          assignment_id: editing ? user.assignment_id : undefined,
          full_name: name.trim(),
          role_id: Number(role),
          location_id: Number(location),
          account_status: active ? "ACTIVE" : "SUSPENDED",
        }
      );
      if (!result.generated_password) {
        await refresh();
        close("User access saved");
      } else {
        const id = result.user.user_id;
        setCredentials({ id, username: result.username, password: result.generated_password });
        setVerified(Boolean(await refresh(id)));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(
        "Username: " + credentials.username + "\nPassword: " + credentials.password
      );
      setCopied(true);
      setError("");
    } catch {
      setError("Clipboard unavailable. Select and copy the credentials manually.");
    }
  }

  if (credentials) {
    return (
      <Modal title={(editing ? "Credentials updated · ID " : "User created · ID ") + credentials.id} description="Share these credentials securely. The password is shown only once."
        onClose={event => { if (event.type === "click") close(); }}>
        <p role="status">{verified === null ? "Checking the user list..." :
          verified ? "Confirmed in the database user list." :
          "The server reported success, but the list could not confirm it. Check the user ID before retrying."}</p>
        <Field label="Username"><input readOnly value={credentials.username} /></Field>
        <Field label={editing ? "New password" : "Initial password"}><input readOnly value={credentials.password} /></Field>
        {error && <div role="alert" className="inline-error">{error}</div>}
        <div className="modal-actions">
          <Button variant="secondary" onClick={close}>Close</Button>
          <Button onClick={copy}>{copied ? "Copied" : "Copy credentials"}</Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={editing ? "Edit user access" : "Add a new user"}
      description="Assign a role and authorized operational location."
      onClose={busy ? undefined : close}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Full name" required>
            <input required value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Role" required>
            <select required value={role} onChange={e => setRole(e.target.value)}>
              <option value="">Select role</option>
              {roles.map(r => <option key={r.role_id} value={r.role_id}>{r.role_name}</option>)}
            </select>
          </Field>
          <Field label="Assigned location" required>
            <select required value={location} onChange={e => setLocation(e.target.value)}>
              <option value="">Select location</option>
              {locations.filter(l => l.is_active).map(l => (
                <option key={l.location_id} value={l.location_id}>{l.location_name}</option>
              ))}
            </select>
          </Field>
        </div>
        {role && location && (
          <p aria-live="polite">
            <b>Access at this location</b><br />
            {!active ? "Suspended accounts cannot sign in." :
              !preview ? "Feature preview unavailable." :
              modules.join(", ") || "No operational modules enabled for this role here."}
          </p>
        )}
        {editing && role && String(role) !== String(user.role_id) && (
          <p role="status">Changing the role replaces the username and password for all locations on this account. Copy the new credentials after saving.</p>
        )}
        <label className="switch-row">
          <span><b>Active account</b><small>User can sign in and access assigned modules</small></span>
          <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
        </label>
        {error && <div role="alert" className="inline-error">{error}</div>}
        <div className="modal-actions">
          <Button disabled={busy} type="button" variant="secondary" onClick={close}>Cancel</Button>
          <Button disabled={busy || !name.trim()} type="submit">{busy ? "Saving..." : editing ? "Save changes" : "Save user"}</Button>
        </div>
      </form>
    </Modal>
  );
}
