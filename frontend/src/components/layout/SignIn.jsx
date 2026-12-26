import { useState } from "react";
import { useDemo } from "../../contexts/DemoStateContext";
import { Button, Field, Icon } from "../common";
import { loginUser } from "../../services/api";

export function SignIn() {
  const { signIn } = useDemo();
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const username = form.get("username")?.trim();
    const password = form.get("password");

    if (!username || !password) {
      setError("Enter your username and password to continue.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const response = await loginUser(username, password);
      // Automatic Role-Based Login: backend returns token, user, default_dashboard_route, and assignments
      signIn(response);
    } catch (err) {
      setError(err.message || "Invalid credentials or account issue.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth">
      <section className="auth-brand">
        <div className="auth-logo">
          <span>M</span>
          <div>
            <strong>MY TASTE</strong>
            <small>Enterprise Resource & Access Management</small>
          </div>
        </div>
        <div className="auth-message">
          <div className="auth-kicker">AUTOMATED RBAC LOGIN</div>
          <h1>
            Good food.
            <br />
            Secure operations.
          </h1>
          <p>
            Role-Based Access Control and location-level feature flags are automatically
            resolved from your PostgreSQL workspace account upon login.
          </p>
          <div className="benefits">
            {[
              ["Location-Scoped RBAC", "Access strictly validated at active locations"],
              ["Feature Flag Enforcement", "Branch modules governed by real-time policy"],
              ["Automated Login Routing", "Direct navigation to role-specific dashboards"],
            ].map(([t, d]) => (
              <div key={t}>
                <Icon name="check" />
                <span>
                  <b>{t}</b>
                  <small>{d}</small>
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="auth-footer">
          MY TASTE • Enterprise System <span>Module M04 · Neon PostgreSQL</span>
        </div>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-form">
          <div className="mobile-logo">
            <span>M</span>
            <strong>MY TASTE</strong>
          </div>
          <div className="eyebrow">M04 ACCESS CONTROL</div>
          <h2>Sign in to your workspace</h2>
          <p>Enter your username and password. Your role and permissions are resolved automatically.</p>
          <form onSubmit={submit}>
            <Field label="Username" required>
              <input
                name="username"
                defaultValue="admin"
                placeholder="Enter your username (e.g. admin, himashi.pos)"
                autoComplete="username"
              />
            </Field>
            <Field label="Password" required>
              <div className="password">
                <input
                  name="password"
                  defaultValue="mytaste2026"
                  type={show ? "text" : "password"}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                />
                <button type="button" onClick={() => setShow(!show)}>
                  {show ? "Hide" : "Show"}
                </button>
              </div>
            </Field>
            <div className="form-row between">
              <label className="checkbox">
                <input type="checkbox" defaultChecked /> Remember me
              </label>
              <button
                type="button"
                className="link"
                onClick={() => setError("Contact your System Administrator to reset access credentials.")}
              >
                Forgot password?
              </button>
            </div>
            {error && <div className="inline-error">{error}</div>}
            <Button className="sign-in" disabled={loading}>
              {loading ? (
                <>
                  <span className="spinner" /> Authenticating…
                </>
              ) : (
                <>
                  Sign In <Icon name="arrow" />
                </>
              )}
            </Button>
          </form>
          <small className="security-note">
            Authentication is secured by bcrypt hash verification and signed JSON Web Tokens (JWT).
          </small>
        </div>
      </section>
    </div>
  );
}
